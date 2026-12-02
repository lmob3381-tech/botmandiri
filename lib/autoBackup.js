import fs from "fs";
import path from "path";
import axios from "axios";
import setting from "../setting.js";

const REPO_NAME = "botmandiri";
const BACKUP_INTERVAL_MS = 3 * 60 * 60 * 1000; // 3 jam
const INITIAL_DELAY_MS = 15 * 1000; // 15 detik setelah bot aktif
const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB batas aman per file

const EXCLUDED_DIRS = new Set([
  "node_modules",
  "session",
  ".git",
  ".npm",
  ".backup_temp",
  "data",
  "bin",
  ".cache",
  "tmp",
  "temp"
]);

const EXCLUDED_FILES = new Set([
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  "package-lock.json"
]);

const TEXT_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".json",
  ".md",
  ".txt",
  ".yml",
  ".yaml",
  ".sh",
  ".env",
  ".html",
  ".css",
  ".xml",
  ".gitignore"
]);

let isBackupRunning = false;
let schedulerStarted = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function ghHeaders(pat) {
  return {
    Authorization: `Bearer ${pat}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

function getKnownSecrets() {
  const secrets = new Set();
  const candidates = [
    setting?.cloud?.githubPat,
    setting?.cloud?.tailscaleApiKey,
    setting?.cloud?.tailscaleAuthKey,
    setting?.cloud?.vpsSshPass,
    process.env.GITHUB_PAT,
    process.env.TAILSCALE_API_KEY,
    process.env.TAILSCALE_AUTH_KEY,
    process.env.VPS_SSH_PASS,
    process.env.GEMINI_API_KEY,
    ...(Array.isArray(setting?.ai?.apiKeys) ? setting.ai.apiKeys : [])
  ];

  for (const val of candidates) {
    const s = String(val || "").trim();
    if (s.length >= 6 && s !== "[DISENSOR]") {
      secrets.add(s);
    }
  }
  return [...secrets].sort((a, b) => b.length - a.length);
}

function censorSettingJs(content) {
  let out = content;

  // Sensor array apiKeys di setting.js
  out = out.replace(
    /apiKeys\s*:\s*\[[\s\S]*?\]/,
    "apiKeys: [\n      // [DISENSOR]\n    ]"
  );

  // Sensor field sensitif di setting.js (dengan atau tanpa process.env fallback)
  const envFields = [
    ["githubPat", "GITHUB_PAT"],
    ["tailscaleApiKey", "TAILSCALE_API_KEY"],
    ["tailscaleAuthKey", "TAILSCALE_AUTH_KEY"],
    ["vpsSshPass", "VPS_SSH_PASS"]
  ];

  for (const [field, envName] of envFields) {
    const envRe = new RegExp(
      `(${field}\\s*:\\s*process\\.env\\.${envName}\\s*\\|\\|\\s*)(["'\`])[^"'\`]*\\2`,
      "g"
    );
    out = out.replace(envRe, `$1"[DISENSOR]"`);

    const directRe = new RegExp(
      `(${field}\\s*:\\s*)(["'\`])(?!\\[DISENSOR\\])[^"'\`]*\\2`,
      "g"
    );
    out = out.replace(directRe, `$1"[DISENSOR]"`);
  }

  return out;
}

function censorTextSecrets(text, relPath, knownSecrets) {
  let out = text;

  if (relPath === "setting.js") {
    out = censorSettingJs(out);
  }

  // Ganti seluruh secret literal yang diketahui dari setting/env
  for (const secret of knownSecrets) {
    if (out.includes(secret)) {
      out = out.split(secret).join("[DISENSOR]");
    }
  }

  // Fallback regex untuk pola token/API key umum agar tidak ada key yang lolos
  const patterns = [
    /github_pat_[A-Za-z0-9_]{20,}/g,
    /gh[pousr]_[A-Za-z0-9_]{20,}/g,
    /tskey-(?:api|auth)-[A-Za-z0-9-]+/g,
    /AIza[0-9A-Za-z\-_]{25,}/g,
    /AQ\.[A-Za-z0-9\-_]{20,}/g,
    /sk-(?:proj-)?[A-Za-z0-9\-_]{24,}/g,
    /gsk_[A-Za-z0-9]{20,}/g
  ];

  for (const re of patterns) {
    out = out.replace(re, "[DISENSOR]");
  }

  return out;
}

function isTextFile(relPath) {
  const base = path.basename(relPath);
  if (base === ".gitignore" || base === "Dockerfile") return true;
  const ext = path.extname(relPath).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

function collectProjectFiles(rootDir, currentDir = rootDir, list = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name) || entry.name.startsWith(".npm")) continue;
      collectProjectFiles(rootDir, fullPath, list);
      continue;
    }

    if (!entry.isFile()) continue;
    if (EXCLUDED_FILES.has(entry.name)) continue;
    if (entry.name.endsWith(".log") || entry.name.endsWith(".zip")) continue;

    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }
    if (stat.size > MAX_FILE_SIZE_BYTES) continue;

    list.push({ fullPath, relPath });
  }
  return list;
}

async function resolveOwnerAndRepo(pat) {
  const headers = ghHeaders(pat);
  const userRes = await axios.get("https://api.github.com/user", {
    headers,
    timeout: 20000
  });
  const owner = userRes.data?.login?.trim();
  if (!owner) {
    throw new Error("Gagal membaca username GitHub dari PAT di setting.js.");
  }

  const repoUrl = `https://api.github.com/repos/${owner}/${REPO_NAME}`;
  let branch = "main";

  try {
    const repoRes = await axios.get(repoUrl, { headers, timeout: 20000 });
    branch = repoRes.data?.default_branch || "main";
  } catch (err) {
    if (err.response?.status === 404) {
      const createRes = await axios.post(
        "https://api.github.com/user/repos",
        {
          name: REPO_NAME,
          description: "Auto backup bot WhatsApp (sensitive keys censored)",
          private: true,
          auto_init: true
        },
        { headers, timeout: 25000 }
      );
      branch = createRes.data?.default_branch || "main";
      await sleep(2500);
    } else {
      throw new Error(
        `Gagal mengakses repo ${owner}/${REPO_NAME}: HTTP ${err.response?.status || err.message}`
      );
    }
  }

  // Pastikan repo memiliki minimal 1 commit di branch default
  try {
    await axios.get(`${repoUrl}/git/ref/heads/${branch}`, { headers, timeout: 20000 });
  } catch (err) {
    if (err.response?.status === 404 || err.response?.status === 409) {
      await axios.put(
        `${repoUrl}/contents/README.md`,
        {
          message: "chore: initialize backup repository",
          content: Buffer.from(`# ${REPO_NAME}\nAuto backup repository.\n`, "utf8").toString("base64"),
          branch
        },
        { headers, timeout: 25000 }
      );
      await sleep(1500);
    } else {
      throw err;
    }
  }

  return { owner, repo: REPO_NAME, branch };
}

/**
 * Menjalankan satu siklus backup ke GitHub repository 'botmandiri'.
 * Semua API key/PAT/token/password disensor sebelum dikirim dan node_modules tidak ikut.
 */
export async function runAutoBackup() {
  if (isBackupRunning) {
    console.log("[AutoBackup] Proses backup sebelumnya masih berjalan, dilewati.");
    return { skipped: true, reason: "already_running" };
  }

  isBackupRunning = true;
  try {
    const pat = String(process.env.GITHUB_PAT || setting?.cloud?.githubPat || "").trim();
    if (!pat || pat === "[DISENSOR]") {
      console.log("[AutoBackup] GitHub PAT belum diatur di setting.js, backup dilewati.");
      return { skipped: true, reason: "no_pat" };
    }

    const headers = ghHeaders(pat);
    const { owner, repo, branch } = await resolveOwnerAndRepo(pat);
    const baseApi = `https://api.github.com/repos/${owner}/${repo}`;

    console.log(`[AutoBackup] Memulai backup ke https://github.com/${owner}/${repo} (branch: ${branch})...`);

    const refRes = await axios.get(`${baseApi}/git/ref/heads/${branch}`, {
      headers,
      timeout: 20000
    });
    const latestCommitSha = refRes.data?.object?.sha;
    if (!latestCommitSha) {
      throw new Error("Gagal mendapatkan SHA commit terakhir di repo target.");
    }

    const commitRes = await axios.get(`${baseApi}/git/commits/${latestCommitSha}`, {
      headers,
      timeout: 20000
    });
    const latestTreeSha = commitRes.data?.tree?.sha;

    const projectRoot = process.cwd();
    const files = collectProjectFiles(projectRoot);
    const knownSecrets = getKnownSecrets();

    const treeItems = [];
    for (const file of files) {
      let fileBuffer;
      if (isTextFile(file.relPath)) {
        const rawText = fs.readFileSync(file.fullPath, "utf8");
        const sanitizedText = censorTextSecrets(rawText, file.relPath, knownSecrets);
        fileBuffer = Buffer.from(sanitizedText, "utf8");
      } else {
        fileBuffer = fs.readFileSync(file.fullPath);
      }

      const blobRes = await axios.post(
        `${baseApi}/git/blobs`,
        {
          content: fileBuffer.toString("base64"),
          encoding: "base64"
        },
        { headers, timeout: 60000, maxBodyLength: Infinity }
      );

      treeItems.push({
        path: file.relPath,
        mode: "100644",
        type: "blob",
        sha: blobRes.data.sha
      });
    }

    if (treeItems.length === 0) {
      console.log("[AutoBackup] Tidak ada file untuk dibackup.");
      return { skipped: true, reason: "no_files" };
    }

    const newTreeRes = await axios.post(
      `${baseApi}/git/trees`,
      { tree: treeItems },
      { headers, timeout: 30000 }
    );
    const newTreeSha = newTreeRes.data?.sha;

    if (latestTreeSha && newTreeSha === latestTreeSha) {
      console.log("[AutoBackup] Tidak ada perubahan file sejak backup terakhir. Dilewati.");
      return { skipped: true, reason: "no_changes", repo: `${owner}/${repo}` };
    }

    const nowWib = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
    const newCommitRes = await axios.post(
      `${baseApi}/git/commits`,
      {
        message: `Auto Backup Bot (${nowWib} WIB) - ${treeItems.length} files`,
        tree: newTreeSha,
        parents: [latestCommitSha]
      },
      { headers, timeout: 30000 }
    );
    const newCommitSha = newCommitRes.data?.sha;

    await axios.patch(
      `${baseApi}/git/refs/heads/${branch}`,
      { sha: newCommitSha, force: true },
      { headers, timeout: 20000 }
    );

    console.log(
      `[AutoBackup] Backup berhasil ke ${owner}/${repo} (${treeItems.length} file, commit ${newCommitSha.slice(0, 7)}, semua key disensor).`
    );
    return {
      skipped: false,
      repo: `${owner}/${repo}`,
      branch,
      filesCount: treeItems.length,
      commitSha: newCommitSha
    };
  } catch (error) {
    const status = error.response?.status;
    const msg = error.response?.data?.message || error.message;
    console.error(`[AutoBackup] Gagal melakukan backup otomatis${status ? ` (HTTP ${status})` : ""}: ${msg}`);
    return { skipped: false, error: msg };
  } finally {
    isBackupRunning = false;
  }
}

/**
 * Mengaktifkan scheduler backup otomatis setiap 3 jam.
 */
export function initAutoBackupScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const firstTimer = setTimeout(() => {
    runAutoBackup().catch(() => {});
  }, INITIAL_DELAY_MS);
  if (firstTimer.unref) firstTimer.unref();

  const intervalTimer = setInterval(() => {
    runAutoBackup().catch(() => {});
  }, BACKUP_INTERVAL_MS);
  if (intervalTimer.unref) intervalTimer.unref();

  console.log("[AutoBackup] Scheduler aktif: Backup otomatis ke repo 'botmandiri' setiap 3 jam.");
}
