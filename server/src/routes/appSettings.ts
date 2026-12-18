import { Router } from "express";
import multer from "multer";
import fs from "fs";
import { activeLan } from "../services/lan";
import path from "path";
import { db } from "../db/db";
import { ensureSubfolder, toFileUrl, VAULT_ROOT, writeReplacingOldFile } from "../services/filesystem";
import { requireAuth } from "../services/auth";

export const appSettingsRouter = Router();
const ALLOWED_IMAGE_MIMES = /^image\/(jpeg|png|gif|webp|avif)$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (ALLOWED_IMAGE_MIMES.test(file.mimetype)) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  },
});

function getValue(key: string): string | null {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

function setValue(key: string, value: string | null): void {
  if (value === null) {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
  } else {
    db.prepare(
      "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(key, value);
  }
}

appSettingsRouter.get("/", (_req, res) => {
  const homeBackgroundPath = getValue("home_background_path");
  const fadeDurationMs = Number(getValue("fade_duration_ms"));
  res.json({
    base_currency: getValue("base_currency") || "RUB",
    home_background_path: homeBackgroundPath,
    home_background_url: homeBackgroundPath ? toFileUrl(homeBackgroundPath) : null,
    fade_duration_ms: Number.isFinite(fadeDurationMs) && fadeDurationMs >= 0 ? fadeDurationMs : 0,
  });
});

appSettingsRouter.put("/base-currency", requireAuth("gm"), (req,res)=>{
  const currency=req.body?.base_currency;
  if (typeof currency!=="string" || !currency.trim() || currency.trim().length>16)
    return res.status(400).json({error:"Укажите основную валюту"});
  setValue("base_currency",currency.trim());
  res.json({base_currency:currency.trim()});
});

appSettingsRouter.put("/fade-duration", (req, res) => {
  const { fade_duration_ms } = req.body as { fade_duration_ms?: number };
  const ms = Math.max(0, Math.round(Number(fade_duration_ms) || 0));
  setValue("fade_duration_ms", String(ms));
  res.json({ fade_duration_ms: ms });
});

appSettingsRouter.post("/home-background", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "file is required" });
  const folder = ensureSubfolder(VAULT_ROOT, "App");
  const ext = path.extname(req.file.originalname) || ".jpg";
  const target = path.join(folder, `home-background${ext}`);
  await writeReplacingOldFile(target, req.file.buffer, getValue("home_background_path"), "background");
  setValue("home_background_path", target);
  res.json({ home_background_path: target, home_background_url: toFileUrl(target) });
});

appSettingsRouter.delete("/home-background", (_req, res) => {
  setValue("home_background_path", null);
  res.json({ ok: true });
});

// QR сообщает только действующий вход, без паролей и токенов.
appSettingsRouter.get("/network-addresses", requireAuth("gm"), (_req, res) => {
  const lan = activeLan();
  res.json({addresses:lan ? [lan.address] : [], port:lan?.port ?? null});
});
