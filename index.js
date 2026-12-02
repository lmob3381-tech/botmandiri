process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import { spawn } from "child_process";
import fs from "fs";
import readline from "readline";
import {
  makeWASocket,
  fetchLatestBaileysVersion,
  DisconnectReason,
  useMultiFileAuthState,
  makeCacheableSignalKeyStore,
  jidDecode,
  Browsers
} from "baileys";
import Pino from "pino";
import { msgHandler as initialMsgHandler } from "./handler.js";
import moment from "moment-timezone";
import chokidar from "chokidar";
import { Messages } from "./lib/Messages.js";
import { initAutoBackupScheduler } from "./lib/autoBackup.js";
import setting from "./setting.js";

const RESTART_EXIT_CODE = 42;

if (process.env.BOT_WORKER !== "1") {
  let child = null;

  const startWorker = () => {
    child = spawn(process.execPath, [process.argv[1], ...process.argv.slice(2)], {
      stdio: "inherit",
      env: { ...process.env, BOT_WORKER: "1" }
    });

    child.on("exit", (code) => {
      if (code === RESTART_EXIT_CODE) {
        console.log("\n[UPDATER] Memuat ulang bot dengan file terbaru...\n");
        setTimeout(startWorker, 1000);
      } else {
        process.exit(code ?? 0);
      }
    });
  };

  process.on("SIGINT", () => {
    if (child) child.kill("SIGINT");
  });
  process.on("SIGTERM", () => {
    if (child) child.kill("SIGTERM");
  });

  startWorker();
} else {
  let msgHandler = initialMsgHandler;
  moment.tz.setDefault("Asia/Jakarta").locale("id");

  // Baileys
  const logger = Pino({
    level: "silent"
  });

  let cachedPhoneNumber = (setting.botNumber || "").replace(/[^0-9]/g, "");

  function normalizePhoneNumber(input) {
    let num = String(input || "").replace(/[^0-9]/g, "");
    if (num.startsWith("0")) {
      num = "62" + num.slice(1);
    }
    return num;
  }

  function askQuestion(question) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    return new Promise((resolve) => {
      rl.question(question, (answer) => {
        rl.close();
        resolve(answer);
      });
    });
  }

  async function getPhoneNumber() {
    if (cachedPhoneNumber) return cachedPhoneNumber;
    console.log("\n[PAIRING] Bot belum terhubung ke WhatsApp.");
    while (true) {
      console.log("[PAIRING] Silakan ketik nomor WhatsApp bot (contoh: 6281234567890) lalu tekan Enter:");
      const input = await askQuestion("");
      const normalized = normalizePhoneNumber(input);
      if (normalized.length >= 10) {
        cachedPhoneNumber = normalized;
        console.log(`[PAIRING] Nomor diterima: ${normalized}. Meminta pairing code...`);
        return normalized;
      }
      console.log("[PAIRING] Nomor tidak valid. Gunakan format angka dengan kode negara (contoh: 6281234567890).");
    }
  }

  const customPairingCode = (setting.pairingCode || "ILMI-BOTZ")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 8);

  async function connectToWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState(`./session`);
    const { version } = await fetchLatestBaileysVersion();

    let phoneNumber = "";
    if (!state.creds.registered) {
      phoneNumber = await getPhoneNumber();
    }

    const sock = makeWASocket({
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      retryRequestDelayMs: 300,
      maxMsgRetryCount: 10,
      version: version,
      logger: logger,
      markOnlineOnConnect: true,
      generateHighQualityLinkPreview: true,
      browser: Browsers.macOS("Chrome")
    });

    let pairingRequested = false;

    sock.ev.process(async (ev) => {
      if (ev["creds.update"]) {
        await saveCreds();
      }

      if (ev["connection.update"]) {
        const update = ev["connection.update"];
        const { connection, lastDisconnect, qr } = update;
        const status = lastDisconnect?.error?.output?.statusCode;

        if (qr && !sock.authState.creds.registered && !pairingRequested) {
          pairingRequested = true;
          try {
            const code = await sock.requestPairingCode(phoneNumber, customPairingCode);
            const formattedCode = code?.match(/.{1,4}/g)?.join("-") || code;
            console.log(`\n========================================`);
            console.log(`  Pairing Code : ${formattedCode}`);
            console.log(`  Nomor WA     : ${phoneNumber}`);
            console.log(`========================================`);
            console.log(`Buka WhatsApp > Perangkat Tertaut > Tautkan Perangkat > Tautkan dengan nomor telepon.\n`);
          } catch (err) {
            pairingRequested = false;
            console.error("Gagal meminta pairing code:", err?.message || err);
          }
        }

        if (connection === "close") {
          const reason = Object.entries(DisconnectReason).find(i => i[1] === status)?.[0] || "unknown";

          console.log(`session | Closed connection, status: ${reason} (${status})`);

          switch (reason) {
            case "multideviceMismatch":
            case "loggedOut":
              console.error(lastDisconnect.error);
              fs.rmSync(`./session`, { recursive: true, force: true });
              cachedPhoneNumber = "";
              break;
            default:
              if (status === 403) {
                console.error(lastDisconnect.error);
                fs.rmSync(`./session`, { recursive: true, force: true });
                cachedPhoneNumber = "";
              } else {
                console.error(lastDisconnect.error?.message);
                connectToWhatsApp();
              }
          }
        } else if (connection === "open") {
          console.log(`session Connected: ${jidDecode(sock?.user?.id)?.user}`);
        }
      }

      const upsert = ev["messages.upsert"];
      if (upsert) {
        if (upsert.type !== "notify") return;
        const message = Messages(upsert, sock);
        if (message.key && message.key.remoteJid === "status@broadcast") return;
        if (message.key.fromMe) return;
        if (!message) return;
        msgHandler(upsert, sock, message);
      }

      if (ev["call"]) {
        const call = ev["call"];
        let { id, chatId, isGroup } = call[0];
        if (isGroup) return;
        await sock.rejectCall(id, chatId);
        // await sleep(3000);
        // await sock.updateBlockStatus(chatId, "block"); // Block user
        await sock.sendMessage(
          chatId,
          {
            text: "Tidak bisa menerima panggilan suara/video.",
          },
          { ephemeralExpiration: upsert?.messages[0]?.contextInfo?.expiration }
        );
      }
    });
  }

  connectToWhatsApp();
  initAutoBackupScheduler();
  // Baileys

  // Watch for changes in ./handler.js
  const watcher = chokidar.watch("./handler.js", {
    ignored: /(^|[\/\\])\../, // ignore dotfiles
    persistent: true
  });

  watcher.on("change", async (path) => {
    console.log(`File ${path} has been changed`);
    try {
      const newHandlerModule = await import(`./handler.js?cacheBust=${Date.now()}`);
      console.log("Updated handler module");
      msgHandler = newHandlerModule.msgHandler;
    } catch (err) {
      console.error("Error updating handler module:", err);
    }
  });
}
