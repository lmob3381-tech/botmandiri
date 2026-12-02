import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import axios from "axios";
import moment from "moment-timezone";
import {
  getVpsStatus,
  startNewVps,
  stopActiveVps,
  generateStudioTts,
  VOICE_PRESET_IDS
} from "./cloudStudio.js";
import { downloadTikTok } from "./tiktok.js";

const execFileAsync = promisify(execFile);

const PROJECT_ROOT = path.resolve(process.cwd());
const DATA_DIR = path.join(PROJECT_ROOT, "data");
const KEYS_FILE = path.join(DATA_DIR, "ai-keys.json");
const WORKSPACE_DIR = path.join(PROJECT_ROOT, "workspace");
const SKILLS_DIR = path.join(WORKSPACE_DIR, "skills");
const MEMORY_FILE = path.join(WORKSPACE_DIR, "MEMORY.md");

const PROTECTED_TOP_DIRS = new Set([
  "session",
  "node_modules",
  "data",
  ".git",
  "bin"
]);

const chatHistories = new Map();
const MAX_HISTORY_TURNS = 16;
let roundRobinIndex = 0;

// ==========================================
// MANAJEMEN API KEY GOOGLE AI STUDIO
// ==========================================
function loadStoredKeys() {
  try {
    if (!fs.existsSync(KEYS_FILE)) return [];
    const data = JSON.parse(fs.readFileSync(KEYS_FILE, "utf8"));
    return Array.isArray(data.keys) ? data.keys.filter((k) => typeof k === "string" && k.trim()) : [];
  } catch {
    return [];
  }
}

function saveStoredKeys(keys) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(KEYS_FILE, JSON.stringify({ keys }, null, 2), "utf8");
}

export function getAllApiKeys(aiCfg = {}) {
  const fromSetting = Array.isArray(aiCfg.apiKeys)
    ? aiCfg.apiKeys.map((k) => String(k || "").trim()).filter(Boolean)
    : [];
  const fromEnv = process.env.GEMINI_API_KEY ? [process.env.GEMINI_API_KEY.trim()] : [];
  const fromFile = loadStoredKeys().map((k) => k.trim()).filter(Boolean);

  const merged = [];
  const seen = new Set();
  for (const key of [...fromSetting, ...fromEnv, ...fromFile]) {
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(key);
    }
  }
  return merged;
}

export function maskApiKey(key) {
  const s = String(key || "").trim();
  if (s.length <= 10) return "***";
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

export function addApiKey(rawKey, aiCfg = {}) {
  const key = String(rawKey || "").trim();
  if (key.length < 20 || /\s/.test(key)) {
    throw new Error("Format API key tidak valid. Pastikan salin API key lengkap dari Google AI Studio.");
  }
  const existingAll = getAllApiKeys(aiCfg);
  if (existingAll.includes(key)) {
    throw new Error("API key tersebut sudah terdaftar.");
  }
  const stored = loadStoredKeys();
  stored.push(key);
  saveStoredKeys(stored);
  return {
    masked: maskApiKey(key),
    total: existingAll.length + 1
  };
}

export function removeApiKeyByIndex(oneBasedIndex, aiCfg = {}) {
  const all = getAllApiKeys(aiCfg);
  const idx = Number(oneBasedIndex) - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= all.length) {
    throw new Error(`Nomor key tidak valid. Gunakan angka 1 sampai ${all.length}.`);
  }
  const target = all[idx];
  const stored = loadStoredKeys();
  if (!stored.includes(target)) {
    throw new Error("Key ini berasal dari setting.js atau environment variable. Hapus langsung di setting.js.");
  }
  const next = stored.filter((k) => k !== target);
  saveStoredKeys(next);
  return {
    masked: maskApiKey(target),
    total: all.length - 1
  };
}

// ==========================================
// LOADER SKILL PICOCLAW (workspace/skills/*/SKILL.md)
// ==========================================
export function loadPicoSkills() {
  const skills = [];
  if (!fs.existsSync(SKILLS_DIR)) return skills;

  for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillFile = path.join(SKILLS_DIR, entry.name, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;

    try {
      const content = fs.readFileSync(skillFile, "utf8");
      const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
      let name = entry.name;
      let description = "";
      let body = content.trim();

      if (fmMatch) {
        const fm = fmMatch[1];
        body = fmMatch[2].trim();
        const nameMatch = fm.match(/^name:\s*(.+)$/m);
        const descMatch = fm.match(/^description:\s*(.+)$/m);
        if (nameMatch) name = nameMatch[1].trim().replace(/^['"]|['"]$/g, "");
        if (descMatch) description = descMatch[1].trim().replace(/^['"]|['"]$/g, "");
      }

      skills.push({ name, description, body, dir: entry.name });
    } catch {
      // abaikan file rusak
    }
  }
  return skills;
}

// ==========================================
// SELF-CODER SANDBOX & VALIDATOR
// ==========================================
function resolveSafeProjectPath(relPath) {
  const cleaned = String(relPath || "").trim().replace(/^\/+/, "");
  if (!cleaned) throw new Error("Path file tidak boleh kosong.");
  const abs = path.resolve(PROJECT_ROOT, cleaned);
  if (abs !== PROJECT_ROOT && !abs.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error("Akses di luar folder proyek ditolak.");
  }
  const rel = path.relative(PROJECT_ROOT, abs);
  const topSegment = rel.split(path.sep)[0];
  if (PROTECTED_TOP_DIRS.has(topSegment)) {
    throw new Error(`Folder "${topSegment}" dilindungi dan tidak boleh diakses/diubah.`);
  }
  return { abs, rel: rel.replace(/\\/g, "/") };
}

function listProjectFiles(subDir = "") {
  let startAbs = PROJECT_ROOT;
  if (subDir && String(subDir).trim()) {
    startAbs = resolveSafeProjectPath(subDir).abs;
  }
  if (!fs.existsSync(startAbs)) {
    throw new Error(`Direktori tidak ditemukan: ${subDir}`);
  }

  const results = [];
  const walk = (dir, depth = 0) => {
    if (depth > 4) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(PROJECT_ROOT, full).replace(/\\/g, "/");
      const top = rel.split("/")[0];
      if (PROTECTED_TOP_DIRS.has(top)) continue;
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else {
        results.push(rel);
      }
    }
  };
  walk(startAbs);
  return results.sort();
}

async function validateFileSyntax(relPath, content) {
  const ext = path.extname(relPath).toLowerCase();
  if (ext === ".json") {
    try {
      JSON.parse(content);
    } catch (err) {
      throw new Error(`Format JSON tidak valid: ${err.message}`);
    }
    return;
  }
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    const tmpFile = path.join(os.tmpdir(), `pico_check_${Date.now()}_${Math.random().toString(36).slice(2)}${ext}`);
    try {
      fs.writeFileSync(tmpFile, content, "utf8");
      await execFileAsync(process.execPath, ["--check", tmpFile], { timeout: 10000 });
    } catch (err) {
      const detail = (err.stderr || err.message || "").toString().trim().split("\n").slice(0, 4).join("\n");
      throw new Error(`Syntax error JS (file tidak disimpan):\n${detail}`);
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  }
}

async function safeWriteProjectFile(relPath, content) {
  const { abs, rel } = resolveSafeProjectPath(relPath);
  const text = String(content ?? "");
  await validateFileSyntax(rel, text);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, "utf8");
  return { file: rel, bytes: Buffer.byteLength(text, "utf8") };
}

async function safeEditProjectFile(relPath, oldText, newText) {
  const { abs, rel } = resolveSafeProjectPath(relPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`File tidak ditemukan: ${rel}`);
  }
  const current = fs.readFileSync(abs, "utf8");
  if (!oldText || !current.includes(oldText)) {
    throw new Error(`Teks target (oldText) tidak ditemukan di ${rel}. Baca ulang file dengan read_file terlebih dahulu.`);
  }
  const updated = current.replace(oldText, String(newText ?? ""));
  await validateFileSyntax(rel, updated);
  fs.writeFileSync(abs, updated, "utf8");
  return { file: rel, bytes: Buffer.byteLength(updated, "utf8") };
}

// ==========================================
// PERSONAL MEMORY (workspace/MEMORY.md)
// ==========================================
function readMemoryNotes() {
  try {
    if (!fs.existsSync(MEMORY_FILE)) return "Belum ada catatan tersimpan.";
    const txt = fs.readFileSync(MEMORY_FILE, "utf8").trim();
    return txt || "Belum ada catatan tersimpan.";
  } catch {
    return "Belum ada catatan tersimpan.";
  }
}

function addMemoryNote(note) {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  const stamp = moment().tz("Asia/Jakarta").format("DD/MM/YYYY HH:mm");
  const line = `- [${stamp}] ${String(note || "").trim()}\n`;
  fs.appendFileSync(MEMORY_FILE, line, "utf8");
  return "Catatan berhasil disimpan ke MEMORY.md.";
}

function clearMemoryNotes() {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  fs.writeFileSync(MEMORY_FILE, "", "utf8");
  return "Semua catatan di MEMORY.md telah dihapus.";
}

// ==========================================
// WEB SEARCH RINGKAS (DUCKDUCKGO HTML)
// ==========================================
async function runWebSearch(query) {
  try {
    const res = await axios.get("https://html.duckduckgo.com/html/", {
      params: { q: String(query || "").trim() },
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36"
      },
      timeout: 15000
    });
    const html = String(res.data || "");
    const results = [];
    const blockRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = blockRegex.exec(html)) !== null && results.length < 5) {
      const title = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      const snippet = m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (title || snippet) {
        results.push(`${results.length + 1}. ${title}\n${snippet}`);
      }
    }
    if (results.length === 0) return "Tidak ditemukan hasil pencarian yang relevan.";
    return results.join("\n\n");
  } catch (err) {
    return `Gagal mencari di web: ${err.message}`;
  }
}

// ==========================================
// DEKLARASI TOOL AGENT PICOCLAW
// ==========================================
const AGENT_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "list_files",
        description: "Lihat daftar file di dalam proyek bot WhatsApp (folder session/node_modules/data otomatis disembunyikan).",
        parameters: {
          type: "OBJECT",
          properties: {
            dir: { type: "STRING", description: "Opsional: subfolder (misal 'lib' atau 'workspace/skills')" }
          }
        }
      },
      {
        name: "read_file",
        description: "Baca isi file proyek bot (mendukung startLine dan endLine untuk file panjang).",
        parameters: {
          type: "OBJECT",
          properties: {
            path: { type: "STRING", description: "Path relatif file, misal 'handler.js' atau 'setting.js'" },
            startLine: { type: "INTEGER", description: "Opsional: baris awal (mulai dari 1)" },
            endLine: { type: "INTEGER", description: "Opsional: baris akhir" }
          },
          required: ["path"]
        }
      },
      {
        name: "edit_file",
        description: "Edit sebagian teks di file proyek bot dengan mengganti oldText (harus cocok persis) dengan newText. Otomatis cek sintaks JS/JSON sebelum menyimpan.",
        parameters: {
          type: "OBJECT",
          properties: {
            path: { type: "STRING", description: "Path relatif file" },
            oldText: { type: "STRING", description: "Potongan teks lama yang persis ada di file" },
            newText: { type: "STRING", description: "Potongan teks baru pengganti" }
          },
          required: ["path", "oldText", "newText"]
        }
      },
      {
        name: "write_file",
        description: "Buat file baru atau tulis ulang file di proyek bot (misal modul lib baru atau workspace/skills/<nama>/SKILL.md). Otomatis cek sintaks JS/JSON.",
        parameters: {
          type: "OBJECT",
          properties: {
            path: { type: "STRING", description: "Path relatif file" },
            content: { type: "STRING", description: "Isi lengkap file" }
          },
          required: ["path", "content"]
        }
      },
      {
        name: "install_package",
        description: "Pasang library npm baru ke proyek bot menggunakan npm install.",
        parameters: {
          type: "OBJECT",
          properties: {
            packageName: { type: "STRING", description: "Nama package npm (contoh: 'cheerio' atau 'qrcode')" }
          },
          required: ["packageName"]
        }
      },
      {
        name: "restart_bot",
        description: "Jadwalkan restart worker bot (exit code 42) setelah pesan balasan dikirim agar perubahan kode langsung aktif.",
        parameters: {
          type: "OBJECT",
          properties: {
            reason: { type: "STRING", description: "Alasan singkat restart" }
          }
        }
      },
      {
        name: "vps_control",
        description: "Kelola VPS Ubuntu 22.04 (6 Jam + Tailscale): cek status, nyalakan VPS baru, lihat daftar device Tailscale, atau matikan VPS.",
        parameters: {
          type: "OBJECT",
          properties: {
            action: {
              type: "STRING",
              enum: ["status", "start", "list", "stop"],
              description: "Aksi VPS yang ingin dilakukan"
            }
          },
          required: ["action"]
        }
      },
      {
        name: "studio_tts",
        description: "Buat suara Studio Voice TTS (MP3) dari teks dan kirim langsung sebagai audio ke chat WhatsApp pengguna.",
        parameters: {
          type: "OBJECT",
          properties: {
            text: { type: "STRING", description: "Teks narasi yang akan diubah menjadi suara" },
            voice: {
              type: "STRING",
              description: "Opsional: ID preset suara (contoh: char_dokumenter, id_ardi_pro, id_gadis_natural)"
            }
          },
          required: ["text"]
        }
      },
      {
        name: "tiktok_download",
        description: "Unduh video (mp4) atau audio (mp3) dari link TikTok menggunakan yt-dlp dan kirim langsung ke chat WhatsApp.",
        parameters: {
          type: "OBJECT",
          properties: {
            url: { type: "STRING", description: "Link URL TikTok" },
            mode: { type: "STRING", enum: ["mp4", "mp3"], description: "Format unduhan (mp4 atau mp3)" }
          },
          required: ["url"]
        }
      },
      {
        name: "memory_notes",
        description: "Baca, tambah, atau hapus catatan memori permanen pengguna di workspace/MEMORY.md.",
        parameters: {
          type: "OBJECT",
          properties: {
            action: { type: "STRING", enum: ["read", "add", "clear"] },
            note: { type: "STRING", description: "Isi catatan (wajib jika action = add)" }
          },
          required: ["action"]
        }
      },
      {
        name: "web_search",
        description: "Cari informasi terkini di internet via DuckDuckGo.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Kata kunci pencarian" }
          },
          required: ["query"]
        }
      },
      {
        name: "bot_info",
        description: "Ambil informasi waktu WIB sekarang, uptime bot, penggunaan RAM, dan daftar skill PicoClaw yang aktif.",
        parameters: {
          type: "OBJECT",
          properties: {}
        }
      }
    ]
  }
];

function describeToolStep(call) {
  const { name, args = {} } = call;
  switch (name) {
    case "list_files":
      return `Melihat daftar file${args.dir ? ` (${args.dir})` : ""}...`;
    case "read_file":
      return `Membaca ${args.path || "file"}...`;
    case "edit_file":
      return `Mengedit ${args.path || "file"}...`;
    case "write_file":
      return `Menulis ${args.path || "file"}...`;
    case "install_package":
      return `Memasang package ${args.packageName || "npm"}...`;
    case "restart_bot":
      return `Menjadwalkan restart bot...`;
    case "vps_control":
      return `Menjalankan VPS (${args.action || "status"})...`;
    case "studio_tts":
      return `Merender Studio Voice TTS...`;
    case "tiktok_download":
      return `Mengunduh TikTok (${args.mode || "mp4"})...`;
    case "memory_notes":
      return `Mengakses catatan memori (${args.action || "read"})...`;
    case "web_search":
      return `Mencari di web: "${String(args.query || "").slice(0, 40)}"...`;
    case "bot_info":
      return `Mengecek info bot...`;
    default:
      return `Menjalankan ${name}...`;
  }
}

async function executeAgentTool(call, context) {
  const { name, args = {} } = call;
  const { setting, sock, message, isOwner, state } = context;
  const cloudCfg = setting.cloud || {};

  if (["list_files", "read_file", "edit_file", "write_file", "install_package", "restart_bot"].includes(name)) {
    if (setting.cloudOwnerOnly && !isOwner) {
      return { error: "Akses Self-Coder (ubah file bot) hanya untuk owner bot." };
    }

    if (name === "list_files") {
      return { files: listProjectFiles(args.dir || "") };
    }

    if (name === "read_file") {
      const { abs, rel } = resolveSafeProjectPath(args.path);
      if (!fs.existsSync(abs)) return { error: `File tidak ditemukan: ${rel}` };
      const allLines = fs.readFileSync(abs, "utf8").split("\n");
      const totalLines = allLines.length;
      const start = Math.max(1, Number(args.startLine || 1));
      const end = Math.min(totalLines, Number(args.endLine || Math.min(totalLines, start + 199)));
      const slice = allLines
        .slice(start - 1, end)
        .map((line, i) => `${start + i}: ${line}`)
        .join("\n");
      return {
        file: rel,
        totalLines,
        showing: `${start}-${end}`,
        content: slice.slice(0, 14000)
      };
    }

    if (name === "edit_file") {
      return await safeEditProjectFile(args.path, args.oldText, args.newText);
    }

    if (name === "write_file") {
      return await safeWriteProjectFile(args.path, args.content);
    }

    if (name === "install_package") {
      const pkg = String(args.packageName || "").trim();
      if (!/^[@a-zA-Z0-9._\/-]+$/.test(pkg)) {
        return { error: "Nama package npm tidak valid." };
      }
      const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
      await execFileAsync(npmBin, ["install", pkg], {
        cwd: PROJECT_ROOT,
        timeout: 3 * 60 * 1000,
        maxBuffer: 10 * 1024 * 1024
      });
      return { status: `Package ${pkg} berhasil dipasang.` };
    }

    if (name === "restart_bot") {
      state.shouldRestart = true;
      return { status: "Restart dijadwalkan setelah pesan balasan terkirim." };
    }
  }

  if (name === "bot_info") {
    const skills = loadPicoSkills().map((s) => s.name);
    const rssMB = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
    return {
      botName: setting.name || "ILMI-BOTZ",
      timeWIB: moment().tz("Asia/Jakarta").format("dddd, DD MMMM YYYY HH:mm:ss") + " WIB",
      uptimeSeconds: Math.floor(process.uptime()),
      ramMB: rssMB,
      skills,
      apiKeyCount: getAllApiKeys(setting.ai).length
    };
  }

  if (name === "memory_notes") {
    if (args.action === "add") return { status: addMemoryNote(args.note) };
    if (args.action === "clear") return { status: clearMemoryNotes() };
    return { notes: readMemoryNotes() };
  }

  if (name === "web_search") {
    const res = await runWebSearch(args.query);
    return { results: res };
  }

  if (name === "vps_control") {
    if (setting.cloudOwnerOnly && !isOwner) {
      return { error: "Akses VPS hanya untuk owner bot." };
    }
    const act = String(args.action || "status").toLowerCase();
    if (act === "status") {
      const st = await getVpsStatus(cloudCfg);
      return {
        repo: `${st.owner}/${st.repo}`,
        online: Boolean(st.onlineDevice),
        booting: !st.onlineDevice && st.hasRun,
        device: st.onlineDevice,
        remaining: st.activeRun?.remainingStr || null,
        sshUser: cloudCfg.vpsSshUser || "root",
        sshPass: cloudCfg.vpsSshPass || "[DISENSOR]"
      };
    }
    if (act === "start") {
      const vps = await startNewVps(cloudCfg);
      return vps;
    }
    if (act === "list") {
      const st = await getVpsStatus(cloudCfg);
      return { devices: st.devices };
    }
    if (act === "stop") {
      return await stopActiveVps(cloudCfg);
    }
    return { error: "Aksi VPS tidak dikenali." };
  }

  if (name === "studio_tts") {
    if (setting.cloudOwnerOnly && !isOwner) {
      return { error: "Akses Studio TTS hanya untuk owner bot." };
    }
    const voice = VOICE_PRESET_IDS.has(args.voice) ? args.voice : "char_dokumenter";
    const res = await generateStudioTts(cloudCfg, args.text, voice, `tts_${Date.now()}`);
    await sock.sendMessage(
      message.chat,
      { audio: res.mp3Buffer, mimetype: "audio/mpeg", fileName: res.mp3Name },
      { quoted: message, ephemeralExpiration: message.contextInfo?.expiration }
    );
    return { status: "Audio MP3 berhasil dibuat dan dikirim ke chat.", voice: res.voiceKey };
  }

  if (name === "tiktok_download") {
    const mode = args.mode === "mp3" ? "mp3" : "mp4";
    const res = await downloadTikTok(args.url, mode);
    if (res.mode === "mp3") {
      await sock.sendMessage(
        message.chat,
        { audio: res.buffer, mimetype: res.mimetype, fileName: res.fileName },
        { quoted: message, ephemeralExpiration: message.contextInfo?.expiration }
      );
    } else {
      await sock.sendMessage(
        message.chat,
        { video: res.buffer, mimetype: res.mimetype, fileName: res.fileName },
        { quoted: message, ephemeralExpiration: message.contextInfo?.expiration }
      );
    }
    return { status: `Media TikTok (${res.mode}) berhasil dikirim.`, title: res.title, sizeMB: res.sizeMB };
  }

  return { error: `Tool tidak dikenal: ${name}` };
}

// ==========================================
// PEMANGGILAN GEMINI API (MULTI-KEY + FALLBACK MODEL)
// ==========================================
async function callGeminiWithFailover(aiCfg, payload) {
  const keys = getAllApiKeys(aiCfg);
  if (keys.length === 0) {
    throw new Error("API key Google AI Studio belum diisi. Tambahkan di setting.js atau ketik .addaikey <api_key>");
  }

  const models = Array.isArray(aiCfg.models) && aiCfg.models.length > 0
    ? aiCfg.models
    : ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"];

  let lastError = null;
  const startKeyIdx = roundRobinIndex % keys.length;
  roundRobinIndex = (roundRobinIndex + 1) % keys.length;

  for (const model of models) {
    for (let offset = 0; offset < keys.length; offset++) {
      const apiKey = keys[(startKeyIdx + offset) % keys.length];
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const res = await axios.post(url, payload, {
          headers: { "Content-Type": "application/json" },
          timeout: 60000
        });
        return { data: res.data, model };
      } catch (err) {
        const status = err.response?.status;
        const msg = err.response?.data?.error?.message || err.message;
        lastError = new Error(`[${model}] ${msg}`);

        if (status === 404) break;
        if ([400, 401, 403, 429, 500, 503].includes(status)) continue;
      }
    }
  }

  throw lastError || new Error("Semua API key dan model Gemini gagal merespons.");
}

function buildSystemInstruction(setting, pushname) {
  const skills = loadPicoSkills();
  const skillText = skills.length > 0
    ? skills.map((s) => `## Skill: ${s.name}\n${s.description}\n${s.body}`).join("\n\n")
    : "Tidak ada skill tambahan.";

  const basePrompt = setting.ai?.systemPrompt ||
    `Kamu adalah ${setting.name || "ILMI-BOTZ"}, asisten AI Agent bergaya PicoClaw di WhatsApp. Jawab dengan bahasa Indonesia yang santai, natural, ramah, jelas, dan ringkas (cocok dibaca di WhatsApp). Jangan pakai markdown yang berantakan. Jika pengguna meminta aksi yang cocok dengan tool/skill yang tersedia, langsung jalankan tool tersebut secara efisien.`;

  const nowWIB = moment().tz("Asia/Jakarta").format("DD/MM/YYYY HH:mm") + " WIB";

  return [
    basePrompt,
    `Pengguna saat ini: ${pushname}. Waktu sekarang: ${nowWIB}.`,
    `Daftar Skill PicoClaw aktif:\n${skillText}`
  ].join("\n\n");
}

function extractVisibleText(parts) {
  return (parts || [])
    .filter((p) => typeof p.text === "string" && !p.thought)
    .map((p) => p.text)
    .join("\n")
    .trim();
}

export function resetChatHistory(chatId) {
  chatHistories.delete(chatId);
}

export async function runPicoClawAgent({
  text,
  chatId,
  pushname,
  setting,
  sock,
  message,
  isOwner,
  onProgress = null
}) {
  const aiCfg = setting.ai || {};
  const history = chatHistories.get(chatId) || [];
  const state = { shouldRestart: false };
  const executedLogs = [];
  const maxSteps = 15;

  const contents = [
    ...history,
    { role: "user", parts: [{ text: String(text || "").trim() }] }
  ];

  const systemInstruction = {
    parts: [{ text: buildSystemInstruction(setting, pushname) }]
  };

  let finalText = "";
  let lastFinishReason = "";
  const workingContents = [...contents];

  for (let step = 0; step < maxSteps; step++) {
    const payload = {
      systemInstruction,
      contents: workingContents,
      tools: AGENT_TOOLS,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 8192
      }
    };

    const { data } = await callGeminiWithFailover(aiCfg, payload);
    const candidate = data?.candidates?.[0];
    lastFinishReason = candidate?.finishReason || data?.promptFeedback?.blockReason || "";
    const parts = candidate?.content?.parts || [];

    const functionCalls = parts.filter((p) => p.functionCall);
    if (functionCalls.length > 0) {
      workingContents.push({ role: "model", parts });

      const responseParts = [];
      for (const fcPart of functionCalls) {
        const stepLabel = describeToolStep(fcPart.functionCall);
        executedLogs.push(stepLabel.replace(/\.\.\.$/, ""));
        if (onProgress) {
          await onProgress(`PicoClaw sedang bekerja (${step + 1}/${maxSteps})...\n- ${stepLabel}`);
        }

        let toolOutput;
        try {
          toolOutput = await executeAgentTool(fcPart.functionCall, { setting, sock, message, isOwner, state });
        } catch (err) {
          toolOutput = { error: err.message };
        }
        responseParts.push({
          functionResponse: {
            name: fcPart.functionCall.name,
            response: { result: toolOutput }
          }
        });
      }

      workingContents.push({ role: "user", parts: responseParts });
      continue;
    }

    finalText = extractVisibleText(parts);
    break;
  }

  // Jika kehabisan step saat masih memanggil tool, minta rangkuman final tanpa tool
  if (!finalText && executedLogs.length > 0) {
    try {
      if (onProgress) {
        await onProgress("Menyusun ringkasan hasil pengerjaan...");
      }
      workingContents.push({
        role: "user",
        parts: [{ text: "Rangkum singkat semua langkah yang sudah berhasil dijalankan dan apa yang belum selesai." }]
      });
      const { data } = await callGeminiWithFailover(aiCfg, {
        systemInstruction,
        contents: workingContents,
        generationConfig: {
          temperature: 0.5,
          maxOutputTokens: 2048
        }
      });
      finalText = extractVisibleText(data?.candidates?.[0]?.content?.parts || []);
    } catch {
      // lanjut ke fallback detail di bawah
    }
  }

  if (!finalText) {
    const reasonInfo = lastFinishReason ? ` (Status: ${lastFinishReason})` : "";
    const logInfo = executedLogs.length > 0
      ? `\n\nLangkah yang sempat dijalankan:\n${executedLogs.slice(-6).map((l) => `- ${l}`).join("\n")}`
      : "";
    finalText = `PicoClaw tidak menerima teks akhir dari Gemini${reasonInfo}.${logInfo}\n\nCoba ulangi permintaan atau pecah jadi langkah lebih kecil.`;
  }

  const nextHistory = [
    ...history,
    { role: "user", parts: [{ text: String(text || "").trim() }] },
    { role: "model", parts: [{ text: finalText }] }
  ].slice(-MAX_HISTORY_TURNS * 2);

  chatHistories.set(chatId, nextHistory);

  if (state.shouldRestart) {
    setTimeout(() => {
      process.exit(42);
    }, 1500);
  }

  return {
    text: finalText,
    usedTools: executedLogs.length > 0
  };
}
