import crypto from "node:crypto";
import AdmZip from "adm-zip";
import { finished } from "node:stream/promises";
import { BackupError, checkEntries, inventory, MAX_BACKUP_BYTES } from "../services/backupFormat";
import { Router } from "express";
import fs from "fs";
import path from "path";
import { db } from "../db/db";
import { VAULT_ROOT, isVaultPath } from "../services/filesystem";
import { syncAllPdfNoteDocuments } from "../services/pdfNoteMarkdown";

export const backupRouter = Router();

// archiver ships as an ESM-only package. A static `import` (and even a
// TS-transpiled dynamic `import()`, which tsc rewrites to a plain require()
// under module=CommonJS) fails to load it on Node builds without
// require(esm) support — notably the Node version bundled with Electron.
// Going through `new Function` hides the import() call from tsc's rewriter
// so the emitted JS keeps a real dynamic import, which always uses the ESM
// loader regardless of Node version.
const nativeImport = new Function("specifier", "return import(specifier)") as (
  specifier: string
) => Promise<typeof import("archiver")>;
export const loadArchiver = () => {
  // Recent Node versions can require ESM directly. This also works inside
  // Vitest's VM, where a Function-created import has no dynamic-import hook.
  // Older Electron runtimes still use the native import fallback.
  try { return Promise.resolve(require("archiver") as typeof import("archiver")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ERR_REQUIRE_ESM") throw error;
    return nativeImport("archiver");
  }
};

const backupDirectory = () =>
  process.env.BACKUP_DIR || path.join(path.dirname(VAULT_ROOT), "RPG-Backups");

function isValidBackupPath(p: string): boolean {
  if (!p || typeof p !== "string" || p.includes("\0") || p.length > 1024) return false;
  if (/[\u202A-\u202E\u200B-\u200F\uFEFF]/.test(p)) return false;
  if (!path.isAbsolute(p)) return false;
  if (p.startsWith("\\\\") || p.startsWith("//") || p.includes("\\\\?\\")) return false;
  if (p.split(/[\\/]/).includes("..")) return false;
  const normalized = path.resolve(path.normalize(p));
  if (normalized.split(path.sep).includes("..")) return false;
  return true;
}

backupRouter.get("/info", (_req, res) => {
  res.json({ defaultDir: backupDirectory() });
});

backupRouter.post("/", async (req, res) => {
  try {
    // Optional custom destination: { dir } (folder) or { filePath / path } (exact zip file)
    const body = (req.body ?? {}) as { dir?: string; filePath?: string; path?: string };
    const rawDir = typeof body.dir === "string" ? body.dir.trim() : "";
    const rawFile = typeof body.filePath === "string" ? body.filePath.trim() : typeof body.path === "string" ? body.path.trim() : "";

    let targetDir = backupDirectory();
    let targetFile: string | null = null;

    if (rawFile) {
      if (!isValidBackupPath(rawFile)) {
        return res.status(400).json({ error: "Недопустимый путь файла" });
      }
      if (path.extname(rawFile).toLowerCase() !== ".zip") {
        return res.status(400).json({ error: "Путь должен указывать на .zip файл" });
      }
      targetFile = rawFile;
      targetDir = path.dirname(rawFile);
    } else if (rawDir) {
      if (!isValidBackupPath(rawDir)) {
        return res.status(400).json({ error: "Недопустимый путь папки" });
      }
      targetDir = rawDir;
    }

    if (isVaultPath(targetDir,true)) return res.status(400).json({ error: "Выберите папку вне хранилища" });
    fs.mkdirSync(targetDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/:/g,"-") + "-" + crypto.randomUUID();
    const zipPath = targetFile ?? path.join(targetDir, "rpg-backup-" + stamp + ".zip");
    if (fs.existsSync(zipPath)) return res.status(409).json({ error: "Файл уже существует" });
    const stage = fs.mkdtempSync(path.join(targetDir,".soyman-"));
    const partial = path.join(stage,"archive.part");
    try {
      syncAllPdfNoteDocuments();
      const snapshot = path.join(stage,"app.db");
      db.prepare("VACUUM INTO ?").run(snapshot);
      const manifest = inventory(stage, VAULT_ROOT, true);
      const { ZipArchive } = await loadArchiver();
      const archive = new ZipArchive({ zlib: { level: 6 } });
      const output = fs.createWriteStream(partial, { flags: "wx" });
      const done = finished(output);
      archive.on("warning", (err: Error) => output.destroy(err));
      archive.on("error", (err: Error) => output.destroy(err));
      archive.pipe(output);
      archive.file(snapshot, { name: "app.db" });
      archive.directory(path.join(stage,"RPG-Vault"), "RPG-Vault");
      archive.append(JSON.stringify(manifest), { name:"manifest.json" });
      try {
        await Promise.all([done, archive.finalize()]);
      } catch (error) {
        archive.abort();
        output.destroy();
        await done.catch(() => {});
        throw error;
      }
      const size = fs.statSync(partial).size;
      if (size > MAX_BACKUP_BYTES) throw new BackupError("ZIP превышает лимит импорта 500 МБ");
      const zip = new AdmZip(partial);
      checkEntries(zip.getEntries());
      for (const [file, hash] of Object.entries(manifest.files)) {
        const bytes = zip.readFile(file);
        if (!bytes || crypto.createHash("sha256").update(bytes).digest("hex") !== hash)
          throw new BackupError("Ошибка проверки ZIP");
      }
      // Публикуем без перезаписи, в том числе при гонке за заданное имя.
      fs.linkSync(partial, zipPath);
      res.json({ path: zipPath, size });
    } finally {
      fs.rmSync(stage, { recursive:true, force:true });
    }
  } catch (err) {
    if (!res.headersSent) res.status(err instanceof BackupError ? 413 : 500).json({ error: String(err) });
  }
});
