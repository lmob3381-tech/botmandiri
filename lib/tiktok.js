import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import axios from "axios";

const execFileAsync = promisify(execFile);

export const TIKTOK_URL_REGEX = /https?:\/\/(?:(?:www|m|vm|vt)\.)?tiktok\.com\/[^\s]+/i;

export function extractTikTokUrl(text) {
  const match = String(text || "").match(TIKTOK_URL_REGEX);
  return match ? match[0].replace(/[),.;]+$/, "") : null;
}

async function commandExists(cmd) {
  try {
    await execFileAsync("which", [cmd], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function getLocalYtDlpPath() {
  return path.join(process.cwd(), "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
}

function getYtDlpDownloadUrl() {
  if (process.platform === "win32") {
    return "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
  }
  if (process.platform === "darwin") {
    return "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos";
  }
  if (process.arch === "arm64") {
    return "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64";
  }
  if (process.arch === "x64") {
    return "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";
  }
  return "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp";
}

async function ensureYtDlp(onStatus = null) {
  if (await commandExists("yt-dlp")) {
    return "yt-dlp";
  }

  const localBin = getLocalYtDlpPath();
  if (fs.existsSync(localBin)) {
    try {
      fs.chmodSync(localBin, 0o755);
    } catch {}
    return localBin;
  }

  if (onStatus) {
    await onStatus("Menyiapkan yt-dlp untuk pertama kali...");
  }

  fs.mkdirSync(path.dirname(localBin), { recursive: true });
  const url = getYtDlpDownloadUrl();
  const res = await axios.get(url, {
    responseType: "arraybuffer",
    timeout: 120000,
    maxContentLength: Infinity,
    maxBodyLength: Infinity
  });

  fs.writeFileSync(localBin, Buffer.from(res.data));
  if (process.platform !== "win32") {
    fs.chmodSync(localBin, 0o755);
  }
  return localBin;
}

export async function downloadTikTok(url, mode = "mp4", onStatus = null) {
  const cleanMode = String(mode || "mp4").toLowerCase() === "mp3" ? "mp3" : "mp4";
  const ytDlpBin = await ensureYtDlp(onStatus);
  const hasFfmpeg = await commandExists("ffmpeg");

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ttdl_"));
  const outTemplate = path.join(tempDir, "media.%(ext)s");

  try {
    const args = [
      "--no-playlist",
      "--no-warnings",
      "--retries", "5",
      "--socket-timeout", "20",
      "--add-header", "Referer:https://www.tiktok.com/",
      "--write-info-json",
      "-o", outTemplate
    ];

    if (cleanMode === "mp3") {
      if (hasFfmpeg) {
        args.push("-x", "--audio-format", "mp3", "--audio-quality", "192K");
      } else {
        args.push("-f", "bestaudio[ext=m4a]/bestaudio/best");
      }
    } else {
      // Utamakan H.264 (avc) MP4 agar langsung bisa diputar di WhatsApp Android/iOS
      if (hasFfmpeg) {
        args.push(
          "-f", "bv*[vcodec^=avc][ext=mp4]+ba[ext=m4a]/b[vcodec^=avc][ext=mp4]/b[ext=mp4]/b",
          "--merge-output-format", "mp4"
        );
      } else {
        args.push("-f", "b[vcodec^=avc][ext=mp4]/b[ext=mp4]/b");
      }
    }

    args.push(url);

    await execFileAsync(ytDlpBin, args, {
      timeout: 3 * 60 * 1000,
      maxBuffer: 10 * 1024 * 1024
    });

    const files = fs.readdirSync(tempDir);
    const infoFile = files.find((f) => f.endsWith(".info.json"));
    const mediaFile = files.find((f) => !f.endsWith(".info.json") && !f.endsWith(".part"));

    if (!mediaFile) {
      throw new Error("File hasil unduhan tidak ditemukan.");
    }

    let title = "TikTok Media";
    let uploader = "";
    if (infoFile) {
      try {
        const meta = JSON.parse(fs.readFileSync(path.join(tempDir, infoFile), "utf8"));
        title = (meta.title || meta.description || title).replace(/\s+/g, " ").trim().slice(0, 80);
        uploader = meta.uploader || meta.creator || meta.uploader_id || "";
      } catch {}
    }

    const fullPath = path.join(tempDir, mediaFile);
    const buffer = fs.readFileSync(fullPath);
    const ext = path.extname(mediaFile).toLowerCase();

    const isMp3 = cleanMode === "mp3";
    const mimetype = isMp3
      ? (ext === ".mp3" ? "audio/mpeg" : "audio/mp4")
      : "video/mp4";

    const safeStem = `tiktok_${Date.now()}`;
    const fileName = isMp3
      ? `${safeStem}${ext === ".mp3" ? ".mp3" : ext || ".m4a"}`
      : `${safeStem}.mp4`;

    return {
      buffer,
      fileName,
      mimetype,
      mode: cleanMode,
      title,
      uploader,
      sizeMB: (buffer.length / 1024 / 1024).toFixed(2)
    };
  } catch (err) {
    const stderr = err.stderr ? String(err.stderr).trim().split("\n").slice(-2).join(" ") : "";
    throw new Error(stderr || err.message || "Gagal mengunduh dari TikTok.");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
