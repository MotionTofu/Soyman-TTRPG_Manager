import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { backupVersion } from "@soyman/shared";
import type AdmZip from "adm-zip";

export const MAX_BACKUP_BYTES = 500 * 1024 * 1024;
const MAX_ENTRIES = 10000;
const MAX_TOTAL = 1024 * 1024 * 1024;
export class BackupError extends Error {}

export function hasZipSlipEntry(entryName: string): boolean {
  if (!entryName) return true;
  if (entryName.includes("\0")) return true;
  let decoded = entryName;
  try { decoded = decodeURIComponent(entryName); } catch {}
  // Windows ADS and device names must not enter a portable backup, even when
  // imported on another OS. Check decoded names as well as raw archive bytes.
  if (/[\0<>:"|?*]/.test(decoded)) return true;
  if (decoded.replace(/\\/g, "/").split("/").some(segment =>
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment) || /[ .]$/.test(segment))) return true;
  // U+202E etc
  if (/[\u202A-\u202E\u200B-\u200F\uFEFF]/.test(decoded)) return true;
  const normalized = path.posix.normalize(decoded.replace(/\\/g, "/"));
  if (path.isAbsolute(decoded) || path.isAbsolute(normalized)) return true;
  if (normalized.split("/").includes("..")) return true;
  if (decoded.split(/[\\/]/).includes("..")) return true;
  if (/^[a-zA-Z]:/.test(decoded) || /^[a-zA-Z]:/.test(normalized)) return true;
  if (decoded.startsWith("/") || decoded.startsWith("\\") || normalized.startsWith("/")) return true;
  if (decoded.startsWith("\\\\") || normalized.startsWith("//")) return true;
  if (decoded.includes(":") && /^[a-zA-Z]:/.test(decoded)) return true;
  return false;
}

export function checkEntries(entries: AdmZip.IZipEntry[]) {
  let total = 0;
  const seen = new Set<string>();
  if (entries.length > MAX_ENTRIES) throw new BackupError("Слишком много файлов в архиве");
  for (const entry of entries) {
    const name = entry.entryName;
    const canonical = path.win32.normalize(name).toLowerCase();
    if (hasZipSlipEntry(name) || seen.has(canonical) ||
        !["app.db", "manifest.json"].includes(name) && !name.startsWith("RPG-Vault/")) {
      throw new BackupError("Недопустимый путь в архиве: " + name);
    }
    seen.add(canonical);
    if (((entry.header.attr >>> 16) & 0o170000) === 0o120000) throw new BackupError("Симлинк в архиве запрещён");
    total += entry.header.size;
    if (total > MAX_TOTAL) throw new BackupError("Архив распаковывается в >1GB");
  }
}

function sha(file: string) {
  const fd = fs.openSync(file, "r");
  try {
    const block = Buffer.alloc(256 * 1024);
    const hash = crypto.createHash("sha256");
    for (;;) {
      const n = fs.readSync(fd, block);
      if (!n) return hash.digest("hex");
      hash.update(block.subarray(0,n));
    }
  } finally { fs.closeSync(fd); }
}

// Источник и снимок обходятся синхронно. До завершения стадии копирования
// цикл событий не передаст управление следующей записи приложения.
export function inventory(root: string, vault: string, copy = false) {
  let bytes = fs.statSync(path.join(root,"app.db")).size;
  let count = 2;
  const files: Record<string,string> = { "app.db": sha(path.join(root,"app.db")) };
  function visit(dir: string, name: string) {
    if (++count > MAX_ENTRIES || bytes > MAX_TOTAL) throw new BackupError("Превышен лимит восстановления");
    if (hasZipSlipEntry(name)) throw new BackupError("Непереносимое имя " + name);
    const stat = fs.lstatSync(dir);
    const out = path.join(root,name);
    if (stat.isDirectory()) {
      if (copy) fs.mkdirSync(out);
      for (const child of fs.readdirSync(dir).sort()) visit(path.join(dir,child),name + "/" + child);
    } else if (stat.isFile()) {
      bytes += stat.size;
      if (bytes > MAX_TOTAL) throw new BackupError("Объём распакованной копии больше 1 ГБ");
      if (copy) fs.copyFileSync(dir, out, fs.constants.COPYFILE_EXCL);
      files[name] = sha(out);
      if (copy && files[name] !== sha(dir)) throw new BackupError("Файл изменился во время копирования");
    } else throw new BackupError("Нельзя включить ссылку или специальный файл");
  }
  visit(vault,"RPG-Vault");
  return { version: 1, files };
}

export function verifyInventory(root: string) {
  const file = path.join(root,"manifest.json");
  if (!fs.existsSync(file)) return; // архив ГП-0
  const manifest = JSON.parse(fs.readFileSync(file,"utf8"));
  if (!backupVersion(manifest.version) || JSON.stringify(manifest) !== JSON.stringify(inventory(root,path.join(root,"RPG-Vault"))))
    throw new BackupError("Не совпадают формат, состав или контрольные суммы копии");
}
