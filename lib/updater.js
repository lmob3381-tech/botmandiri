import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";
import AdmZip from "adm-zip";

const execAsync = promisify(exec);

const IGNORED_TOP = new Set([
  "__MACOSX",
  ".git",
  "node_modules",
  "session",
  "data",
  "bin"
]);

const IGNORED_FILES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini"
]);

const BOT_ROOT_MARKERS = new Set([
  "package.json",
  "index.js",
  "handler.js",
  "setting.js"
]);

function readDependencies(pkgPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return {
      ...(raw.dependencies || {}),
      ...(raw.devDependencies || {})
    };
  } catch {
    return {};
  }
}

function diffDependencies(oldDeps, newDeps) {
  const added = [];
  const updated = [];
  for (const [name, ver] of Object.entries(newDeps)) {
    if (!(name in oldDeps)) {
      added.push(`${name}@${ver}`);
    } else if (String(oldDeps[name]) !== String(ver)) {
      updated.push(`${name} (${oldDeps[name]} -> ${ver})`);
    }
  }
  return { added, updated };
}

export async function applyBotUpdate(zipBuffer, onStep = null) {
  const projectRoot = process.cwd();
  const zip = new AdmZip(zipBuffer);
  const rawEntries = zip.getEntries().filter((e) => !e.isDirectory);

  const cleaned = [];
  for (const entry of rawEntries) {
    const parts = entry.entryName.replace(/\\/g, "/").split("/").filter(Boolean);
    if (parts.length === 0) continue;
    if (parts.some((p) => IGNORED_TOP.has(p))) continue;
    const base = parts[parts.length - 1];
    if (IGNORED_FILES.has(base)) continue;
    cleaned.push({ parts, entry });
  }

  if (cleaned.length === 0) {
    throw new Error("File ZIP kosong atau tidak berisi file proyek yang valid.");
  }

  // Auto-detect apakah dibungkus folder atau langsung di root
  const hasRootMarker = (list) =>
    list.some((item) => item.parts.length === 1 && BOT_ROOT_MARKERS.has(item.parts[0]));

  const unwrappedFolders = [];
  let current = cleaned;

  while (!hasRootMarker(current)) {
    const topDirs = new Set(current.filter((i) => i.parts.length > 1).map((i) => i.parts[0]));
    const rootFiles = current.filter((i) => i.parts.length === 1);
    if (topDirs.size === 1 && rootFiles.length === 0) {
      const onlyDir = [...topDirs][0];
      unwrappedFolders.push(onlyDir);
      current = current.map((i) => ({ parts: i.parts.slice(1), entry: i.entry }));
    } else {
      break;
    }
  }

  // Cek perubahan dependencies pada package.json sebelum menimpa
  const oldPkgPath = path.join(projectRoot, "package.json");
  const oldDeps = readDependencies(oldPkgPath);
  const newPkgItem = current.find((i) => i.parts.length === 1 && i.parts[0] === "package.json");

  let addedDeps = [];
  let updatedDeps = [];
  if (newPkgItem) {
    try {
      const newPkgJson = JSON.parse(newPkgItem.entry.getData().toString("utf8"));
      const newDeps = {
        ...(newPkgJson.dependencies || {}),
        ...(newPkgJson.devDependencies || {})
      };
      const diff = diffDependencies(oldDeps, newDeps);
      addedDeps = diff.added;
      updatedDeps = diff.updated;
    } catch {
      throw new Error("package.json di dalam ZIP tidak valid (format JSON rusak).");
    }
  }

  if (onStep) {
    const folderNote = unwrappedFolders.length
      ? `Terdeteksi dibungkus folder (${unwrappedFolders.join("/")}), otomatis dibuka ke root.`
      : "Struktur langsung di root (tidak dibungkus folder).";
    await onStep(`Mengekstrak ${current.length} file...\n${folderNote}`);
  }

  // Ekstrak file (melindungi folder session/, node_modules/, data/, bin/, dan workspace/MEMORY.md)
  let writtenFiles = 0;
  for (const item of current) {
    if (IGNORED_TOP.has(item.parts[0])) continue;
    if (item.parts.join("/") === "workspace/MEMORY.md") continue;
    const relPath = path.join(...item.parts);
    const destPath = path.resolve(projectRoot, relPath);
    if (!destPath.startsWith(path.resolve(projectRoot) + path.sep) && destPath !== path.resolve(projectRoot)) {
      continue;
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, item.entry.getData());
    writtenFiles++;
  }

  // Auto-install jika ada library baru atau versi berubah
  const needInstall = addedDeps.length > 0 || updatedDeps.length > 0;
  let installNote = "Tidak ada library baru";

  if (needInstall) {
    const depSummary = [...addedDeps, ...updatedDeps].join(", ");
    if (onStep) {
      await onStep(`File diekstrak (${writtenFiles} file).\nTerdeteksi library baru/berubah: ${depSummary}\nMenjalankan npm install...`);
    }
    await execAsync("npm install", {
      cwd: projectRoot,
      timeout: 5 * 60 * 1000,
      maxBuffer: 10 * 1024 * 1024
    });
    installNote = `Terpasang otomatis (${depSummary})`;
  }

  return {
    writtenFiles,
    wrappedFolder: unwrappedFolders.length ? unwrappedFolders.join("/") : null,
    addedDeps,
    updatedDeps,
    needInstall,
    installNote
  };
}
