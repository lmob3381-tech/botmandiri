import {
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  getContentType,
  Browsers
} from "baileys";
import moment from "moment-timezone";
import anyAscii from "any-ascii";
import Pino from "pino";
import axios from "axios";

import { msgFilter, color } from "./lib/utils.js";
import {
  VOICE_PRESETS,
  VOICE_PRESET_IDS,
  getVpsStatus,
  startNewVps,
  stopActiveVps,
  buildApkFromZip,
  generateStudioTts,
  renderJsVideo
} from "./lib/cloudStudio.js";
import { applyBotUpdate } from "./lib/updater.js";
import { extractTikTokUrl, downloadTikTok } from "./lib/tiktok.js";
import {
  getAllApiKeys,
  maskApiKey,
  addApiKey,
  removeApiKeyByIndex,
  loadPicoSkills,
  resetChatHistory,
  runPicoClawAgent
} from "./lib/picoclaw.js";

import setting from "./setting.js";
moment.tz.setDefault("Asia/Jakarta").locale("id");

const silentLogger = Pino({ level: "silent" });
const pendingUpdates = new Map();

function formatUptime(seconds) {
  const total = Math.floor(seconds);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}h`);
  if (hours > 0 || days > 0) parts.push(`${hours}j`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${minutes}m`);
  parts.push(`${secs}d`);
  return parts.join(" ");
}

function buildMenu(p, pushname = "User") {
  const mem = process.memoryUsage();
  const rssMB = (mem.rss / 1024 / 1024).toFixed(1);

  const categories = [
    {
      title: "Main Menu",
      commands: [
        `${p}menu`,
        `${p}ping`,
        `${p}update`
      ]
    },
    {
      title: "AI Agent Menu",
      commands: [
        `${p}addaikey`,
        `${p}aikeys`,
        `${p}delaikey`,
        `${p}skills`,
        `${p}resetai`
      ]
    },
    {
      title: "Downloader Menu",
      commands: [
        `${p}tiktok`
      ]
    },
    {
      title: "Utility Menu",
      commands: [
        `${p}say`,
        `${p}resend`
      ]
    },
    {
      title: "VPS Menu",
      commands: [
        `${p}vps`
      ]
    },
    {
      title: "Cloud Studio Menu",
      commands: [
        `${p}buildapk`,
        `${p}tts`,
        `${p}ttslist`,
        `${p}render`
      ]
    }
  ];

  const header = [
    `❏ *INFO*`,
    `▢ Hai Kak : ${pushname}`,
    `▢ Asisten : ${setting.name || "Bot"}`,
    `▢ Owner : ${setting.owner}`,
    `▢ Uptime : ${formatUptime(process.uptime())}`,
    `▢ RAM : ${rssMB} MB`,
    `▢ AI Agent : PicoClaw`,
    `▢ Library : Baileys`
  ].join("\n");

  const body = categories
    .map((cat) => {
      const items = cat.commands.map((cmd) => `│ ◦ _${cmd}_`).join("\n");
      return `┌─── • *${cat.title}*\n${items}\n└─────────── •`;
    })
    .join("\n\n");

  return `${header}\n\n${body}`;
}

function buildVoiceList(p) {
  const grouped = new Map();
  for (const v of VOICE_PRESETS) {
    if (!grouped.has(v.group)) grouped.set(v.group, []);
    grouped.get(v.group).push(v);
  }
  const sections = [];
  for (const [group, items] of grouped.entries()) {
    const lines = items.map((i) => `│ ◦ _${i.id}_`).join("\n");
    sections.push(`┌─── • *${group}*\n${lines}\n└─────────── •`);
  }
  return `❏ *TTS PRESET*\n▢ Contoh : ${p}tts id_ardi_pro | Halo\n\n${sections.join("\n\n")}`;
}

function extractDocumentSource(message) {
  const directDoc = message.message?.documentMessage;
  if (directDoc) {
    return {
      msgForDownload: { message: { documentMessage: directDoc } },
      fileName: directDoc.fileName || "file",
      mimetype: directDoc.mimetype || ""
    };
  }

  const qMsg = message.quoted?.message;
  if (qMsg) {
    const quotedDoc = qMsg.documentMessage || (qMsg.fileName || qMsg.mediaKey ? qMsg : null);
    if (quotedDoc) {
      return {
        msgForDownload: { message: { documentMessage: quotedDoc } },
        fileName: quotedDoc.fileName || "file",
        mimetype: quotedDoc.mimetype || ""
      };
    }
  }
  return null;
}

async function createProgressMessage(sock, message, initialText) {
  const sent = await sock.sendMessage(
    message.chat,
    { text: initialText },
    { quoted: message, ephemeralExpiration: message.contextInfo?.expiration }
  );
  return {
    edit: async (newText) => {
      if (!sent?.key) return;
      await sock.sendMessage(message.chat, {
        text: String(newText),
        edit: sent.key
      });
    }
  };
}

async function reactResult(sock, message, ok = true) {
  try {
    await sock.sendMessage(message.chat, {
      react: { text: ok ? "✅" : "❌", key: message.key }
    });
  } catch {
    // abaikan jika gagal kirim reaksi
  }
}

async function handleTikTokDownload(sock, message, ttUrl, mode = "mp4") {
  const cleanMode = String(mode || "mp4").toLowerCase() === "mp3" ? "mp3" : "mp4";
  const progress = await createProgressMessage(
    sock,
    message,
    `Mengunduh TikTok (${cleanMode.toUpperCase()}) dengan yt-dlp...`
  );

  try {
    const res = await downloadTikTok(ttUrl, cleanMode, async (st) => {
      await progress.edit(st);
    });

    const lines = [
      `*TikTok ${res.mode.toUpperCase()} Selesai*`,
      "",
      `Judul  : ${res.title}`
    ];
    if (res.uploader) lines.push(`Author : ${res.uploader}`);
    lines.push(`Ukuran : ${res.sizeMB} MB`);

    await progress.edit(lines.join("\n"));

    if (res.mode === "mp3") {
      await sock.sendMessage(
        message.chat,
        {
          audio: res.buffer,
          mimetype: res.mimetype,
          fileName: res.fileName
        },
        { quoted: message, ephemeralExpiration: message.contextInfo?.expiration }
      );
    } else {
      await sock.sendMessage(
        message.chat,
        {
          video: res.buffer,
          mimetype: res.mimetype,
          fileName: res.fileName
        },
        { quoted: message, ephemeralExpiration: message.contextInfo?.expiration }
      );
    }
    await reactResult(sock, message, true);
  } catch (err) {
    await progress.edit(`Gagal mengunduh TikTok: ${err.message}`);
    await reactResult(sock, message, false);
  }
}

async function runUpdateFromDoc(sock, message, doc) {
  const progress = await createProgressMessage(
    sock,
    message,
    `Mengunduh ${doc.fileName} dan memeriksa isi ZIP update...`
  );

  try {
    const zipBuffer = await downloadMediaMessage(
      doc.msgForDownload,
      "buffer",
      {},
      { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
    );

    const result = await applyBotUpdate(zipBuffer, async (stepText) => {
      await progress.edit(stepText);
    });

    const folderInfo = result.wrappedFolder
      ? `Dibungkus folder (${result.wrappedFolder}) -> dibuka ke root`
      : `Langsung di root`;

    const summary = [
      "*Update Bot Selesai*",
      "",
      `File     : ${result.writtenFiles} file diperbarui`,
      `Struktur : ${folderInfo}`,
      `Library  : ${result.installNote}`,
      "",
      `Bot akan restart otomatis untuk memuat perubahan.`
    ].join("\n");

    await progress.edit(summary);
    await reactResult(sock, message, true);

    setTimeout(() => {
      process.exit(42);
    }, 1500);
  } catch (err) {
    await progress.edit(`Update bot gagal: ${err.message}`);
    await reactResult(sock, message, false);
  }
}

let msgHandler = async (upsert, sock, message) => {
  try {
    let { text } = message;
    // handle sender kosong
    if (message.sender === "") return;
    const t = message.messageTimestamp;
    const verifquoted = message.quoted ? true : false;
    const msg = verifquoted ? { message: message.quoted.message } : { message: message.message };
    let quotedMsg = message.quoted ? message.quoted : message;
    const groupMetadata = message.isGroup
    ? await sock.groupMetadata(message.chat)
    : {};
    const isGroup = message.isGroup;
    let sender = message.key.addressingMode === "pn" ? message.sender : message.key.remoteJidAlt;

    // LID
    let isGroupAdmins
    let isBotGroupAdmins
    if (isGroup) {
      if (message.key.addressingMode === "pn") {
        sender = message.sender;
      isGroupAdmins = groupMetadata.participants
        .filter((participant) => participant.admin)
        .map((participant) => participant.id)
        .includes(sender)
      isBotGroupAdmins = groupMetadata.participants
        .filter((participant) => participant.admin)
        .map((participant) => participant.id)
        .includes(sock.user.id)
      } else {
        sender = message.key.participantAlt
      isGroupAdmins = groupMetadata.participants
        .filter((participant) => participant.admin)
        .map((participant) => participant.phoneNumber)
        .includes(sender)
      isBotGroupAdmins = groupMetadata.participants
        .filter((participant) => participant.admin)
        .map((participant) => participant.phoneNumber)
        .includes(sock.user.id)
      }
    }
    // LID

    const groupName = isGroup ? groupMetadata.subject : "";
    const pushname = message.pushName || sender;
    const botNumber = sock.user.id;
    if (!sender) return
    const ownerNumber = setting.owner + "@s.whatsapp.net";
    const isOwner = sender === ownerNumber || sender?.split("@")[0] === setting.owner;

    // Tangkap pengiriman file .zip jika user sedang dalam sesi tunggu .update
    const pendingKey = `${message.chat}:${sender}`;
    const pendingSession = pendingUpdates.get(pendingKey);
    if (pendingSession) {
      if (Date.now() > pendingSession.expiresAt) {
        pendingUpdates.delete(pendingKey);
      } else {
        const directDoc = extractDocumentSource(message);
        if (directDoc && directDoc.fileName.toLowerCase().endsWith(".zip")) {
          pendingUpdates.delete(pendingKey);
          await sock.readMessages([message.key]);
          await runUpdateFromDoc(sock, message, directDoc);
          return;
        }
      }
    }

    let budy = (typeof message.text == 'string' ? message.text : '')
    const cmd = budy || "";

    let command;
    if (cmd.startsWith(". ") || cmd.startsWith("! ") || cmd.startsWith("# ") || cmd.startsWith("/ ")) {
      const parts = cmd.toLowerCase().split(" ");
      command = parts[0] + parts[1];
    } else {
      command = cmd.toLowerCase().split(" ")[0] || "";
    }
    command = anyAscii(command).toLowerCase()
    const prefixMatch = /^[.#!]/.test(command) ? command.match(/^[.#!]/gi) : "/";
    const prefix = Array.isArray(prefixMatch) ? prefixMatch[0] : prefixMatch;
    const arg = budy.trim().substring(budy.indexOf(" ") + 1);
    let args;
    if (cmd.startsWith(". ") || cmd.startsWith("! ") || cmd.startsWith("# ") || cmd.startsWith("/ ")) {
      args = budy.trim().split(/ +/).slice(2);
    } else {
      args = budy.trim().split(/ +/).slice(1);
    }
    const string = args.slice().join(" ");
    const isCmd = budy.startsWith(prefix);
    const url = args.length !== 0 ? args[0] : "";
    const q = args.join(" ");
    const isImage = message.mtype === "image/jpeg" || message.mtype === "image/png";
    const isVideo = message.mtype === "video/mp4" || message.mtype === "image/gif";
    const isQuotedImage = quotedMsg && (quotedMsg.mtype === "image/jpeg" || quotedMsg.mtype === "image/png");
    const isQuotedVideo = quotedMsg && (quotedMsg.mtype === "video/mp4" || quotedMsg.mtype === "image/gif");
    const isQuotedVandI = quotedMsg && (quotedMsg.mtype === "video/mp4" || quotedMsg.mtype === "image/gif" || quotedMsg.mtype === "image/jpeg" || quotedMsg.mtype === "image/png");
    const isQuotedGif = quotedMsg && quotedMsg.mtype === "video/mp4";
    const isQuotedSticker = quotedMsg && quotedMsg.mtype === "image/webp";
    const isQuotedAudio = quotedMsg && (quotedMsg.mtype === "audio/mpeg" || quotedMsg.mtype === "audio/ogg; codecs=opus" || quotedMsg.mtype === "audio/mp4");
    const isQuotedAudioVn = quotedMsg && quotedMsg.mtype === "audio/mpeg";
    const isQuotedFile = quotedMsg && (quotedMsg.mtype === "video/mp4" || quotedMsg.mtype === "image/jpeg" || quotedMsg.mtype === "image/png");
    const isQuotedText = quotedMsg && quotedMsg.mtype === "conversation";
    const isQuotedpdf = quotedMsg && quotedMsg.mtype === "application/pdf";
    const stickerName = "SΛNSΞKΛI Bot";
    const stickerAuthor = "Cek nomor bot wa yang aktif di web https://s.id/mybot";

        if (isGroup) {
          const listBlocked = await sock.fetchBlocklist()
        const isBlocked = listBlocked.includes(sender)
        if (isBlocked) return; 
    }

    // 1. Auto-download TikTok MP4 jika user langsung kirim link TikTok tanpa command
    if (!isCmd && setting.autoTiktok !== false) {
      const autoTtUrl = extractTikTokUrl(budy);
      if (autoTtUrl) {
        if (msgFilter.isFiltered(message.chat)) return;
        msgFilter.addFilter(message.chat, 3000);
        await sock.readMessages([message.key]);
        console.log(color("[AUTO-TT]"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), autoTtUrl, "from", color(pushname));
        await handleTikTokDownload(sock, message, autoTtUrl, "mp4");
        return;
      }
    }

    // 2. AI Agent PicoClaw tanpa prefix (mis. "hai", "cek status vps", dll)
    if (!isCmd && budy.trim().length > 0 && setting.ai?.enabled !== false) {
      const shouldReplyAI = !isGroup
        || setting.ai?.replyInGroup === true
        || message.mentionMe
        || Boolean(message.quoted?.key?.fromMe);

      if (shouldReplyAI) {
        if (msgFilter.isFiltered(message.chat)) return;
        msgFilter.addFilter(message.chat, 1500);
        await sock.readMessages([message.key]);
        console.log(color("[PICOCLAW]"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), budy.slice(0, 60), "from", color(pushname));

        try {
          await sock.sendPresenceUpdate("composing", message.chat);
        } catch {}

        let progressMsg = null;
        const updateLiveProgress = async (statusText) => {
          try {
            if (!progressMsg) {
              progressMsg = await createProgressMessage(sock, message, statusText);
            } else {
              await progressMsg.edit(statusText);
            }
          } catch {}
        };

        const slowTimer = setTimeout(() => {
          updateLiveProgress("PicoClaw sedang memproses permintaanmu...");
        }, 4000);

        try {
          const result = await runPicoClawAgent({
            text: budy.trim(),
            chatId: message.chat,
            pushname,
            setting,
            sock,
            message,
            isOwner,
            onProgress: updateLiveProgress
          });
          clearTimeout(slowTimer);

          if (progressMsg) {
            await progressMsg.edit(result.text);
            await reactResult(sock, message, true);
          } else {
            await message.reply(result.text);
          }
        } catch (err) {
          clearTimeout(slowTimer);
          if (progressMsg) {
            await progressMsg.edit(`PicoClaw AI error: ${err.message}`);
            await reactResult(sock, message, false);
          } else {
            await message.reply(`PicoClaw AI error: ${err.message}`);
          }
        } finally {
          try {
            await sock.sendPresenceUpdate("paused", message.chat);
          } catch {}
        }
        return;
      }
    }

    if (isCmd && msgFilter.isFiltered(message.chat) && !isGroup) {
      return console.log(color("[SPAM]", "red"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), color(`${command} [${args.length}]`), "from", color(pushname));
    }
    if (isCmd && msgFilter.isFiltered(message.chat) && isGroup) {
      return console.log(color("[SPAM]", "red"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), color(`${command} [${args.length}]`), "from", color(pushname), "in", color(groupName));
    }
     
    if (!isCmd && !isGroup) return;
    if (!isCmd && isGroup) return;
    if (isCmd && !isGroup) {
      console.log(color("[EXEC]"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), color(`${command} [${args.length}]`), "from", color(pushname));
    }
    if (isCmd && isGroup) {
      console.log(color("[EXEC]"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), color(`${command} [${args.length}]`), "from", color(pushname), "in", color(groupName));
    }
    
    await sock.readMessages([message.key]) // Auto read

    const cloudCfg = setting.cloud || {};
    const checkCloudAccess = async (needGithub = true) => {
      if (setting.cloudOwnerOnly && !isOwner) {
        await message.reply("Fitur ini khusus owner bot.");
        return false;
      }
      if (needGithub && !cloudCfg.githubPat) {
        await message.reply("GITHUB_PAT belum diatur di setting.js.");
        return false;
      }
      return true;
    };

    // fitur
  switch (command) {
    case prefix + "menu":
    case prefix + "help":
      await message.reply(buildMenu(prefix, pushname));
      break;

    case prefix + "ping": case prefix + "test": case prefix + "tes":
      await message.reply(`Pong!\n\nSpeed: ${Date.now() - t * 1000} ms`);
      break;

    case prefix + "say":
      if (!q) return message.reply(`Cara pakai: ${prefix}say <teks>`);
      await message.reply(q);
      break;

    case prefix + "resend": // contoh fitur download video atau gambar
      if ((isImage || isQuotedImage) || (isVideo || isQuotedVideo)) {
        const type = Object.keys(quotedMsg.message || quotedMsg)[0];
        try {
          const buffer = await downloadMediaMessage(msg, "buffer", {}, { logger: silentLogger, reuploadRequest: sock.updateMediaMessage });
          await sock.sendMessage(
            message.chat,
            { [type.includes("image") ? "image" : "video"]: buffer, caption: "*Success Resend*" },
            { quoted: message, ephemeralExpiration: message.contextInfo.expiration }
          );
        } catch (err) {
          console.log(err);
          message.reply("ada yang error!");
        }
      } else {
        message.reply(`Reply gambar atau video yang ingin diresend`);
      }
      break;

    // ==========================================
    // AI AGENT PICOCLAW (GOOGLE AI STUDIO)
    // ==========================================
    case prefix + "addaikey": {
      if (!(await checkCloudAccess(false))) break;
      if (!args[0]) {
        await message.reply(`Cara pakai:\n${prefix}addaikey <google_ai_studio_api_key>`);
        break;
      }
      try {
        const added = addApiKey(args[0], setting.ai);
        await message.reply(`API key Google AI Studio berhasil ditambahkan (${added.masked}).\nTotal API key aktif: ${added.total}`);
        await reactResult(sock, message, true);
      } catch (err) {
        await message.reply(`Gagal menambahkan API key: ${err.message}`);
        await reactResult(sock, message, false);
      }
      break;
    }

    case prefix + "aikeys":
    case prefix + "listaikey": {
      if (!(await checkCloudAccess(false))) break;
      const keys = getAllApiKeys(setting.ai);
      if (keys.length === 0) {
        await message.reply(`Belum ada API key Google AI Studio.\nTambah dengan: ${prefix}addaikey <api_key>`);
        break;
      }
      const list = keys.map((k, i) => `${i + 1}. ${maskApiKey(k)}`).join("\n");
      await message.reply(`*Daftar API Key Google AI Studio*\n\n${list}\n\nTambah: ${prefix}addaikey <key>\nHapus: ${prefix}delaikey <nomor>`);
      break;
    }

    case prefix + "delaikey": {
      if (!(await checkCloudAccess(false))) break;
      if (!args[0]) {
        await message.reply(`Cara pakai:\n${prefix}delaikey <nomor_urut>\n\nCek nomor urut di ${prefix}aikeys`);
        break;
      }
      try {
        const res = removeApiKeyByIndex(args[0], setting.ai);
        await message.reply(`API key ${res.masked} berhasil dihapus.\nSisa API key aktif: ${res.total}`);
        await reactResult(sock, message, true);
      } catch (err) {
        await message.reply(`Gagal menghapus API key: ${err.message}`);
        await reactResult(sock, message, false);
      }
      break;
    }

    case prefix + "skills": {
      const skills = loadPicoSkills();
      if (skills.length === 0) {
        await message.reply("Belum ada skill PicoClaw di folder workspace/skills/.");
        break;
      }
      const lines = skills.map((s) => `- *${s.name}*: ${s.description || "-"}`).join("\n");
      await message.reply(`*Daftar Skill PicoClaw (${skills.length})*\n\n${lines}`);
      break;
    }

    case prefix + "resetai":
    case prefix + "clearai": {
      resetChatHistory(message.chat);
      await message.reply("Riwayat obrolan PicoClaw AI untuk chat ini sudah direset.");
      await reactResult(sock, message, true);
      break;
    }

    // ==========================================
    // TIKTOK DOWNLOADER (YT-DLP)
    // ==========================================
    case prefix + "tiktok":
    case prefix + "tt": {
      const ttUrl = extractTikTokUrl(q) || extractTikTokUrl(message.quoted?.text || "");
      if (!ttUrl) {
        await message.reply(
          `Format:\n${prefix}tiktok <link> mp4\n${prefix}tiktok <link> mp3\n\nAtau langsung kirim link TikTok untuk auto-download MP4.`
        );
        break;
      }

      const wantsMp3 = args.some((a) => a.toLowerCase() === "mp3" || a.toLowerCase() === "audio");
      await handleTikTokDownload(sock, message, ttUrl, wantsMp3 ? "mp3" : "mp4");
      break;
    }

    // ==========================================
    // SELF-UPDATE BOT VIA ZIP
    // ==========================================
    case prefix + "update": {
      if (!(await checkCloudAccess(false))) break;
      const sub = (args[0] || "").toLowerCase();
      if (sub === "batal" || sub === "cancel") {
        pendingUpdates.delete(pendingKey);
        await message.reply("Sesi update dibatalkan.");
        break;
      }

      const doc = extractDocumentSource(message);
      if (doc && doc.fileName.toLowerCase().endsWith(".zip")) {
        pendingUpdates.delete(pendingKey);
        await runUpdateFromDoc(sock, message, doc);
        break;
      }

      pendingUpdates.set(pendingKey, {
        chat: message.chat,
        expiresAt: Date.now() + 5 * 60 * 1000
      });
      await message.reply(
        `Silakan kirim file .zip update bot sekarang (batas waktu 5 menit).\nKetik ${prefix}update batal untuk membatalkan.`
      );
      break;
    }

    // ==========================================
    // VPS UBUNTU 22.04 (6 JAM + TAILSCALE)
    // ==========================================
    case prefix + "vps": {
      if (!(await checkCloudAccess())) break;
      if (!args[0]) {
        await message.reply(
          [
            `*Cara Pakai ${prefix}vps*`,
            "",
            `- ${prefix}vps status : Cek status VPS aktif`,
            `- ${prefix}vps start : Nyalakan VPS baru (6 jam + Tailscale)`,
            `- ${prefix}vps list : Lihat daftar device Tailscale`,
            `- ${prefix}vps stop : Matikan VPS aktif`
          ].join("\n")
        );
        break;
      }
      const sub = args[0].toLowerCase();

      if (sub === "status") {
        const progress = await createProgressMessage(
          sock,
          message,
          "Mengecek status VPS di GitHub Actions dan Tailscale..."
        );
        try {
          const st = await getVpsStatus(cloudCfg);
          const lines = [
            "*Status VPS Ubuntu 22.04*",
            "",
            `Repo   : ${st.owner}/${st.repo}`
          ];
          if (st.onlineDevice) {
            const d = st.onlineDevice;
            const rem = st.activeRun ? st.activeRun.remainingStr : "Cek Tailscale";
            lines.push(`Status : ONLINE`);
            lines.push(`Host   : ${d.hostname}`);
            lines.push(`IP     : ${d.ip}:${d.port}`);
            lines.push(`User   : ${cloudCfg.vpsSshUser || "root"}`);
            lines.push(`Pass   : ${cloudCfg.vpsSshPass || "[DISENSOR]"}`);
            lines.push(`Sisa   : ${rem}`);
            lines.push("");
            lines.push(`SSH    : ssh ${cloudCfg.vpsSshUser || "root"}@${d.ip} -p ${d.port}`);
          } else if (st.hasRun) {
            lines.push(`Status : BOOTING (${String(st.activeRun.status).toUpperCase()})`);
            lines.push(`Sisa   : ${st.activeRun.remainingStr}`);
          } else {
            lines.push(`Status : OFFLINE`);
            lines.push("");
            lines.push(`Ketik ${prefix}vps start untuk menyalakan VPS baru.`);
          }
          await progress.edit(lines.join("\n"));
          await reactResult(sock, message, true);
        } catch (err) {
          await progress.edit(`Gagal cek status VPS: ${err.message}`);
          await reactResult(sock, message, false);
        }
      } else if (sub === "start") {
        const progress = await createProgressMessage(
          sock,
          message,
          "Menyalakan VPS Ubuntu 22.04 (6 jam + Tailscale). Tunggu 45-90 detik sampai IP Tailscale aktif..."
        );
        try {
          const vps = await startNewVps(cloudCfg);
          const info = [
            "*VPS Ubuntu 22.04 Online*",
            "",
            `Hostname : ${vps.hostname}`,
            `IP       : ${vps.ip}`,
            `Port     : ${vps.port}`,
            `User     : ${vps.user}`,
            `Pass     : ${vps.pass}`,
            `Durasi   : ${vps.remaining}`,
            `CLI      : agy (Antigravity CLI)`,
            "",
            `Perintah SSH:`,
            `ssh ${vps.user}@${vps.ip} -p ${vps.port}`,
            "",
            `Di dalam VPS tersedia /new (sesi tmux baru) dan /out (detach sesi).`
          ].join("\n");
          await progress.edit(info);
          await reactResult(sock, message, true);
        } catch (err) {
          await progress.edit(`Gagal menyalakan VPS: ${err.message}`);
          await reactResult(sock, message, false);
        }
      } else if (sub === "list") {
        const progress = await createProgressMessage(
          sock,
          message,
          "Mengambil daftar device VPS di Tailscale..."
        );
        try {
          const st = await getVpsStatus(cloudCfg);
          if (!st.devices.length) {
            await progress.edit("Belum ada device gh-vps-* di Tailscale.");
            await reactResult(sock, message, true);
            break;
          }
          const rows = st.devices.map(
            (d, i) => `${i + 1}. ${d.hostname} | ${d.ip || "-"}:${d.port} | ${d.online ? "ONLINE" : "OFFLINE"}`
          );
          await progress.edit(`*Daftar Device VPS Tailscale*\n\n${rows.join("\n")}`);
          await reactResult(sock, message, true);
        } catch (err) {
          await progress.edit(`Gagal mengambil daftar Tailscale: ${err.message}`);
          await reactResult(sock, message, false);
        }
      } else if (sub === "stop") {
        const progress = await createProgressMessage(
          sock,
          message,
          "Menghentikan VPS aktif di GitHub Actions..."
        );
        try {
          const res = await stopActiveVps(cloudCfg);
          if (res.total === 0) {
            await progress.edit("Tidak ada VPS aktif yang sedang berjalan.");
          } else {
            await progress.edit(`Sinyal stop dikirim ke ${res.cancelled}/${res.total} VPS aktif.`);
          }
          await reactResult(sock, message, true);
        } catch (err) {
          await progress.edit(`Gagal mematikan VPS: ${err.message}`);
          await reactResult(sock, message, false);
        }
      } else {
        await message.reply(`Format: ${prefix}vps [status|start|list|stop]`);
      }
      break;
    }

    // ==========================================
    // ANDROID APK BUILDER (REPO_BUILD)
    // ==========================================
    case prefix + "buildapk":
    case prefix + "apk": {
      if (!(await checkCloudAccess())) break;
      const doc = extractDocumentSource(message);
      if (!doc || !doc.fileName.toLowerCase().endsWith(".zip")) {
        await message.reply(`Kirim atau reply file .zip source proyek dengan perintah:\n${prefix}buildapk release\natau\n${prefix}buildapk debug`);
        break;
      }

      const mode = (args[0] || "release").toLowerCase() === "debug" ? "debug" : "release";
      const progress = await createProgressMessage(
        sock,
        message,
        `Mengunduh ${doc.fileName} dan memulai build APK (${mode}) di GitHub Actions. Mohon tunggu...`
      );

      try {
        const zipBuffer = await downloadMediaMessage(
          doc.msgForDownload,
          "buffer",
          {},
          { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
        );
        const built = await buildApkFromZip(cloudCfg, zipBuffer, doc.fileName, mode);
        const sizeMB = (built.apkBuffer.length / 1024 / 1024).toFixed(2);
        const summary = [
          "*Build APK Selesai*",
          "",
          `Nama   : ${built.apkName}`,
          `Tipe   : ${built.projectType}`,
          `Mode   : ${built.mode.toUpperCase()}`,
          `Ukuran : ${sizeMB} MB`
        ].join("\n");

        await progress.edit(summary);
        await sock.sendMessage(
          message.chat,
          {
            document: built.apkBuffer,
            mimetype: "application/vnd.android.package-archive",
            fileName: built.apkName
          },
          { quoted: message, ephemeralExpiration: message.contextInfo.expiration }
        );
        await reactResult(sock, message, true);
      } catch (err) {
        await progress.edit(`Build APK gagal: ${err.message}`);
        await reactResult(sock, message, false);
      }
      break;
    }

    // ==========================================
    // STUDIO VOICE TTS (REPO_TTS)
    // ==========================================
    case prefix + "ttslist": {
      await message.reply(buildVoiceList(prefix));
      break;
    }

    case prefix + "tts": {
      if (!(await checkCloudAccess())) break;
      if (!q) {
        await message.reply(
          `Format Studio Voice TTS:\n${prefix}tts <teks>\n${prefix}tts <preset> | <teks>\n\nKetik ${prefix}ttslist untuk melihat 25 preset suara.`
        );
        break;
      }

      let voiceKey = "char_dokumenter";
      let ttsText = q.trim();
      if (q.includes("|")) {
        const [rawVoice, ...rest] = q.split("|");
        const candVoice = rawVoice.trim();
        const candText = rest.join("|").trim();
        if (candText) {
          if (!VOICE_PRESET_IDS.has(candVoice)) {
            await message.reply(`Preset "${candVoice}" tidak ditemukan. Ketik ${prefix}ttslist untuk melihat daftar preset.`);
            break;
          }
          voiceKey = candVoice;
          ttsText = candText;
        }
      }

      const progress = await createProgressMessage(
        sock,
        message,
        `Merender Studio Voice TTS (${voiceKey}) di Cloud...`
      );
      try {
        const res = await generateStudioTts(cloudCfg, ttsText, voiceKey, `tts_${Date.now()}`);
        await progress.edit(`Studio Voice TTS selesai (${res.voiceKey}).`);
        await sock.sendMessage(
          message.chat,
          {
            audio: res.mp3Buffer,
            mimetype: "audio/mpeg",
            fileName: res.mp3Name
          },
          { quoted: message, ephemeralExpiration: message.contextInfo.expiration }
        );
        await reactResult(sock, message, true);
      } catch (err) {
        await progress.edit(`Gagal generate TTS: ${err.message}`);
        await reactResult(sock, message, false);
      }
      break;
    }

    // ==========================================
    // RENDER VIDEO JS (REPO_RENDER)
    // ==========================================
    case prefix + "render": {
      if (!(await checkCloudAccess())) break;
      const doc = extractDocumentSource(message);
      let jsBuffer = null;
      let originalName = "render.js";

      if (doc) {
        originalName = doc.fileName || "render.js";
        try {
          jsBuffer = await downloadMediaMessage(
            doc.msgForDownload,
            "buffer",
            {},
            { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
          );
        } catch (err) {
          await message.reply(`Gagal mengunduh file JS: ${err.message}`);
          break;
        }
      } else if (message.quoted?.text) {
        jsBuffer = Buffer.from(message.quoted.text, "utf8");
      } else {
        await message.reply(`Kirim/reply file .js (atau reply pesan berisi kode JS) dengan perintah:\n${prefix}render [nama_output]`);
        break;
      }

      const outputName = args[0] || "";
      const progress = await createProgressMessage(
        sock,
        message,
        `Mengunggah ${originalName} dan merender video di GitHub Actions. Mohon tunggu...`
      );

      try {
        const rendered = await renderJsVideo(cloudCfg, jsBuffer, originalName, outputName);
        const sizeMB = (rendered.mp4Buffer.length / 1024 / 1024).toFixed(2);
        await progress.edit(`*Render Video JS Selesai*\n\nFile   : ${rendered.mp4Name}\nUkuran : ${sizeMB} MB`);
        await sock.sendMessage(
          message.chat,
          {
            video: rendered.mp4Buffer,
            mimetype: "video/mp4",
            fileName: rendered.mp4Name
          },
          { quoted: message, ephemeralExpiration: message.contextInfo.expiration }
        );
        await reactResult(sock, message, true);
      } catch (err) {
        await progress.edit(`Render video JS gagal: ${err.message}`);
        await reactResult(sock, message, false);
      }
      break;
    }

    default:
      if (isCmd) {
        console.log(color("[ERROR]", "red"), color(moment(t * 1000).format("DD/MM/YY HH:mm:ss"), "yellow"), "Unregistered Command from", color(pushname));
      }
      break; 
  }
  } catch (err) {
    console.log(color("[ERROR]", "red"), err);
  }
};

export { msgHandler };
export default {
  msgHandler,
};
