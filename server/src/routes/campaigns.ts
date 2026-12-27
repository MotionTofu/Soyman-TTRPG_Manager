import { active, book, meetingPrice } from "../services/ledger";
import { calendarDay } from "@soyman/shared";
import { withAvatarUrl } from "./settingBeings";
import { Router } from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import os from "os";
import { db } from "../db/db";
import {placeProjectWorkbooks} from "../services/projectWorkbooks";
import type {AuthedRequest} from "../services/auth";
import { eventSessions, withEventParticipants, withEventSessions } from "../services/chronicle";
import { SESSION_NUMBER_SQL } from "../services/sessionNumber";
import { debtsForCampaign, restoreCampaignPayments, settleCampaignDebt, unpaidCountBySession, type PaidBefore } from "../services/finance";
import { campaignNow, defaultStatus, timePatch } from "../services/eventTime";
import { campaignFolder, toFileUrl, VAULT_ROOT, vaultAbs, vaultRel, writeReplacingOldFile } from "../services/filesystem";
import {
  campaignPresentationFolder,
  cleanupUpload,
  containFitGeometry,
  layerFileName,
  presentationUpload,
  processPresentationImage,
  readCampaignCover,
  storePresentationFile,
  validateLayerPatch,
  validatePresentationPatch,
} from "../story/presentation";
import { renameEntityFolder } from "../services/vaultPaths";
import { FOLDER_MISSING_ERROR, folderMissing, repairCampaignFolder } from "../services/folderRepair";
import { campaignEarnings } from "../services/finance";
import { requireAuth } from "../services/auth";
import { broadcastCharacterUpdate, broadcastToCampaign } from "../services/realtime";
import { parseCampaignPassport } from "../services/settingWorld";
import { campaignMaterials, mergeCampaignPassport, passportMaterials } from "../services/campaignPassport";
import { parseDueSession, withDue } from "../services/reminderDue";
import { campaignSpotlight } from "../services/battles";

import { partyRouter } from "./campaignParty";
export const campaignsRouter = Router();
campaignsRouter.use(partyRouter);
const ALLOWED_IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif"]);
const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"]);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, os.tmpdir()),
    filename: (_req, file, cb) => cb(null, `rpg-upload-${Date.now()}-${Math.random().toString(36).slice(2)}${path.extname(file.originalname)}`),
  }),
  limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 10 },
  fileFilter(_req, file, cb) {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype)) cb(null, true);
    else cb(new Error("Недопустимый тип файла — разрешены только JPG/PNG/GIF/WebP/AVIF"));
  },
});
function getFileBuffer(file: Express.Multer.File): Buffer {
  if ((file as unknown as { buffer?: Buffer }).buffer) return (file as unknown as { buffer: Buffer }).buffer;
  const p = (file as unknown as { path?: string }).path;
  if (p && fs.existsSync(p)) return fs.readFileSync(p);
  return Buffer.alloc(0);
}
function cleanupFile(file: Express.Multer.File | undefined) {
  const p = (file as unknown as { path?: string })?.path;
  if (p) try { fs.unlinkSync(p); } catch {}
}

function withBgUrl<T extends { background_image_path?: string | null; thumbnail_image_path?: string | null }>(
  row: T
) {
  return {
    ...row,
    background_image_url: row.background_image_path ? toFileUrl(row.background_image_path) : null,
    thumbnail_image_url: row.thumbnail_image_path ? toFileUrl(row.thumbnail_image_path) : null,
  };
}

// Пропавшая папка видна там, где Мастер работает, а не только на «Здоровье»:
// один statSync на кампанию — дешевле любого запроса к базе на той же странице,
// а кэшировать признак нельзя, он нужен свежим ровно в момент починки.
function withFolderState<T extends { folder_path?: string | null }>(row: T) {
  return { ...row, folder_missing: folderMissing(row.folder_path) };
}

campaignsRouter.get("/", (req, res) => {
  const { setting_id, system_id } = req.query as { setting_id?: string; system_id?: string };
  const clauses = ["c.archived_at IS NULL"];
  const params: Record<string, string> = {};
  if (setting_id) {
    clauses.push("c.setting_id = @setting_id");
    params.setting_id = setting_id;
  }
  if (system_id) {
    clauses.push("c.system_id = @system_id");
    params.system_id = system_id;
  }
  const rows = db
    .prepare(
      `SELECT c.*, s.name as system_name, st.name as setting_name,
              (SELECT COUNT(*) FROM campaign_roster cr
                 JOIN players p ON p.id = cr.player_id
                 WHERE cr.campaign_id = c.id AND cr.status = 'active' AND p.archived_at IS NULL) as player_count,
              (SELECT COUNT(*) FROM sessions s2
                 WHERE s2.campaign_id = c.id AND s2.status = 'held' AND s2.archived_at IS NULL) as held_sessions_count,
              (SELECT MIN(s3.date) FROM sessions s3
                 WHERE s3.campaign_id = c.id AND s3.status = 'planned' AND s3.archived_at IS NULL
                   AND s3.date >= date('now')) as next_planned_date,
              (SELECT MAX(s4.date) FROM sessions s4
                 WHERE s4.campaign_id = c.id AND s4.status = 'held' AND s4.archived_at IS NULL
                   AND EXISTS (SELECT 1 FROM session_scenes ss WHERE ss.session_id = s4.id)) as last_played_date
       FROM campaigns c
       LEFT JOIN systems s ON s.id = c.system_id
       LEFT JOIN settings st ON st.id = c.setting_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY (next_planned_date IS NULL), next_planned_date, c.created_at DESC`
    )
    .all(params) as { background_image_path: string | null; folder_path: string | null }[];
  res.json(rows.map((r) => withFolderState(withBgUrl(r))));
});

campaignsRouter.get("/:id", (req, res) => {
  const row = db
    .prepare(
      `SELECT c.*, s.name as system_name, st.name as setting_name
       FROM campaigns c
       LEFT JOIN systems s ON s.id = c.system_id
       LEFT JOIN settings st ON st.id = c.setting_id
       WHERE c.id = ?`
    )
    .get(req.params.id) as { background_image_path: string | null; folder_path: string | null; passport: string; setting_id: number | null } | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  const roster = db
    .prepare(
      // Последняя сыгранная встреча игрока в этой кампании — строка дела
      // «Последняя игра · дата · присутствовал» (гриллинг «Партия», Q12).
      `SELECT p.*, cr.status as roster_status, last.date as last_session_date, last.attended as last_session_attended
       FROM campaign_roster cr
       JOIN players p ON p.id = cr.player_id
       LEFT JOIN (
         SELECT sa.player_id, s.date, sa.attended,
                ROW_NUMBER() OVER (PARTITION BY sa.player_id ORDER BY s.date DESC, s.id DESC) AS rn
         FROM session_attendance sa JOIN sessions s ON s.id = sa.session_id
         WHERE s.campaign_id = ? AND s.status = 'held' AND s.archived_at IS NULL
       ) last ON last.player_id = p.id AND last.rn = 1
       WHERE cr.campaign_id = ? AND p.archived_at IS NULL
       ORDER BY p.name`
    )
    .all(req.params.id, req.params.id) as { thumbnail_image_path: string | null }[];
  const finance = campaignEarnings(Number(req.params.id));
  res.json({
    ...withFolderState(withBgUrl(row)),
    passport: parseCampaignPassport(row.passport),
    passport_materials: passportMaterials(row),
    roster: roster.map(withBgUrl),
    finance,
  });
});

// «Сверх сессий» (спека campaign-paper, Q33/Q37): деньги кампании мимо
// сессий. Входят в заработок, долг не гасят.
const extraPaymentBody = (body: Record<string, unknown>) => {
  const amount = typeof body.amount === "number" && Number.isFinite(body.amount) ? body.amount : null;
  const date = calendarDay(body.date) ? body.date : null;
  const playerId = typeof body.player_id === "number" && Number.isInteger(body.player_id) ? body.player_id : null;
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 500) : "";
  return { amount, date, playerId, comment };
};

campaignsRouter.get("/:id/extra-payments", (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT e.*, p.name AS player_name FROM campaign_extra_payments e
           LEFT JOIN players p ON p.id = e.player_id
          WHERE e.campaign_id = ? ORDER BY e.date DESC, e.id DESC`
      )
      .all(req.params.id)
  );
});

// Прежние маршруты совместимости не должны изменять источник уже перенесённого журнала.
campaignsRouter.use(["/:id/extra-payments","/:id/debts/:playerId","/extra-payments/:paymentId"],(req,res,next)=>{
  if (req.method==="GET") return next();
  const id = "paymentId" in req.params ? db.prepare("SELECT campaign_id FROM campaign_extra_payments WHERE id=?").pluck().get(req.params.paymentId) : req.params.id;
  if (active(Number(id)) || (req as AuthedRequest).user) return res.status(409).json({error:"Откройте журнал оплаты кампании"});
  next();
});

campaignsRouter.post("/:id/extra-payments", (req, res) => {
  if (!db.prepare("SELECT 1 FROM campaigns WHERE id = ?").get(req.params.id)) return res.status(404).json({ error: "not found" });
  const b = extraPaymentBody((req.body ?? {}) as Record<string, unknown>);
  if (b.amount == null || b.amount <= 0 || !b.date) return res.status(400).json({ error: "Нужны дата и сумма больше нуля" });
  const info = db
    .prepare("INSERT INTO campaign_extra_payments (campaign_id, player_id, date, amount, comment) VALUES (?, ?, ?, ?, ?)")
    .run(req.params.id, b.playerId, b.date, b.amount, b.comment);
  res.status(201).json(db.prepare("SELECT * FROM campaign_extra_payments WHERE id = ?").get(info.lastInsertRowid));
});

campaignsRouter.put("/extra-payments/:paymentId", (req, res) => {
  const row = db.prepare("SELECT id FROM campaign_extra_payments WHERE id = ?").get(req.params.paymentId);
  if (!row) return res.status(404).json({ error: "not found" });
  const b = extraPaymentBody((req.body ?? {}) as Record<string, unknown>);
  if (b.amount == null || b.amount <= 0 || !b.date) return res.status(400).json({ error: "Нужны дата и сумма больше нуля" });
  db.prepare("UPDATE campaign_extra_payments SET player_id = ?, date = ?, amount = ?, comment = ? WHERE id = ?").run(
    b.playerId,
    b.date,
    b.amount,
    b.comment,
    req.params.paymentId
  );
  res.json(db.prepare("SELECT * FROM campaign_extra_payments WHERE id = ?").get(req.params.paymentId));
});

campaignsRouter.delete("/extra-payments/:paymentId", (req, res) => {
  db.prepare("DELETE FROM campaign_extra_payments WHERE id = ?").run(req.params.paymentId);
  res.json({ ok: true });
});

campaignsRouter.get("/:id/passport/materials", (req, res) => {
  const row = db.prepare("SELECT setting_id FROM campaigns WHERE id = ?").get(req.params.id) as { setting_id: number | null } | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(campaignMaterials(row.setting_id));
});

campaignsRouter.put("/:id/passport", (req, res) => {
  const row = db.prepare("SELECT passport, setting_id FROM campaigns WHERE id = ?").get(req.params.id) as { passport: string; setting_id: number | null } | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  const result = mergeCampaignPassport(row, req.body?.passport, req.body?.before);
  if (!result.json) return res.status(409).json({ error: result.error });
  db.prepare("UPDATE campaigns SET passport = ? WHERE id = ?").run(result.json, req.params.id);
  res.json({ passport: parseCampaignPassport(result.json), passport_materials: passportMaterials({ ...row, passport: result.json }) });
});

campaignsRouter.post("/:id/background", upload.single("file"), async (req, res) => {
  const campaign = db
    .prepare("SELECT folder_path, background_image_path FROM campaigns WHERE id = ?")
    .get(req.params.id) as { folder_path: string; background_image_path: string | null } | undefined;
  if (!campaign) return res.status(404).json({ error: "not found" });
  if (folderMissing(campaign.folder_path)) { cleanupFile(req.file); return res.status(409).json({ error: FOLDER_MISSING_ERROR }); }
  if (!req.file) return res.status(400).json({ error: "file is required" });

  const rawExt = path.extname(req.file.originalname).toLowerCase() || ".jpg";
  if (!ALLOWED_IMAGE_EXTS.has(rawExt)) { cleanupFile(req.file); return res.status(400).json({ error: "Недопустимое расширение файла" }); }
  const ext = rawExt;
  const target = path.join(campaign.folder_path, `background${ext}`);
  try {
    await writeReplacingOldFile(target, getFileBuffer(req.file), campaign.background_image_path, "background");
  } finally { cleanupFile(req.file); }

  db.prepare("UPDATE campaigns SET background_image_path = ? WHERE id = ?").run(
    target,
    req.params.id
  );
  res.json(withBgUrl({ background_image_path: target }));
});

campaignsRouter.post("/:id/thumbnail", upload.single("file"), async (req, res) => {
  const campaign = db
    .prepare("SELECT folder_path, thumbnail_image_path FROM campaigns WHERE id = ?")
    .get(req.params.id) as { folder_path: string; thumbnail_image_path: string | null } | undefined;
  if (!campaign) return res.status(404).json({ error: "not found" });
  if (folderMissing(campaign.folder_path)) { cleanupFile(req.file); return res.status(409).json({ error: FOLDER_MISSING_ERROR }); }
  if (!req.file) return res.status(400).json({ error: "file is required" });

  const rawExt = path.extname(req.file.originalname).toLowerCase() || ".jpg";
  if (!ALLOWED_IMAGE_EXTS.has(rawExt)) { cleanupFile(req.file); return res.status(400).json({ error: "Недопустимое расширение файла" }); }
  const ext = rawExt;
  const target = path.join(campaign.folder_path, `thumbnail${ext}`);
  try {
    await writeReplacingOldFile(target, getFileBuffer(req.file), campaign.thumbnail_image_path, "thumbnail");
  } finally { cleanupFile(req.file); }

  db.prepare("UPDATE campaigns SET thumbnail_image_path = ? WHERE id = ?").run(
    target,
    req.params.id
  );
  res.json(withBgUrl({ thumbnail_image_path: target }));
});

campaignsRouter.delete("/:id/background", (req, res) => {
  const campaign = db.prepare("SELECT background_image_path FROM campaigns WHERE id = ?").get(req.params.id) as
    | { background_image_path: string | null }
    | undefined;
  if (!campaign) return res.status(404).json({ error: "not found" });
  if (campaign.background_image_path) {
    try {
      const abs = path.resolve(vaultAbs(campaign.background_image_path));
      const root = path.resolve(VAULT_ROOT);
      if (abs !== root && abs.startsWith(root + path.sep) && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {}
    db.prepare("UPDATE campaigns SET background_image_path = NULL WHERE id = ?").run(req.params.id);
  }
  res.json({ ok: true });
});

campaignsRouter.delete("/:id/thumbnail", (req, res) => {
  const campaign = db.prepare("SELECT thumbnail_image_path FROM campaigns WHERE id = ?").get(req.params.id) as
    | { thumbnail_image_path: string | null }
    | undefined;
  if (!campaign) return res.status(404).json({ error: "not found" });
  if (campaign.thumbnail_image_path) {
    try {
      const abs = path.resolve(vaultAbs(campaign.thumbnail_image_path));
      const root = path.resolve(VAULT_ROOT);
      if (abs !== root && abs.startsWith(root + path.sep) && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {}
    db.prepare("UPDATE campaigns SET thumbnail_image_path = NULL WHERE id = ?").run(req.params.id);
  }
  res.json({ ok: true });
});

campaignsRouter.post("/", (req, res) => {
  const { name, role, system_id, setting_id, type, payment_type, payment_frequency, rate_split, session_rate, currency } =
    req.body as {
      name: string;
      role?: string;
      system_id?: number;
      setting_id?: number;
      type?: string;
      payment_type?: string;
      payment_frequency?: string;
      rate_split?: string;
      session_rate?: number;
      currency?: string;
    };
  if (!name) return res.status(400).json({ error: "name is required" });
  const folder = campaignFolder(name);
  const info = db.transaction(()=>{const created = db
    .prepare(
      `INSERT INTO campaigns (name, role, system_id, setting_id, type, payment_type, payment_frequency, rate_split, session_rate, currency, folder_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      role === "player" ? "player" : "gm",
      system_id ?? null,
      setting_id ?? null,
      type === "oneshot" ? "oneshot" : "campaign",
      payment_type ?? "free",
      payment_frequency ?? "per_session",
      rate_split ?? "per_person",
      session_rate ?? 0,
      currency ?? "RUB",
      folder
    );
  return created;})();
  res.status(201).json(db.prepare("SELECT * FROM campaigns WHERE id = ?").get(info.lastInsertRowid));
});

campaignsRouter.put("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM campaigns WHERE id = ?")
    .get(req.params.id) as
    | { folder_path: string; name: string; currency: string | null; passport: string; setting_id: number | null }
    | undefined;
  if (!existing) return res.status(404).json({ error: "not found" });
  const {
    name,
    role,
    system_id,
    setting_id,
    status,
    type,
    payment_type,
    payment_frequency,
    rate_split,
    session_rate,
    currency,
    group_theme_litm,
  } = req.body as {
    name?: string;
    role?: string;
    system_id?: number | null;
    setting_id?: number | null;
    status?: string;
    type?: string;
    payment_type?: string;
    payment_frequency?: string;
    rate_split?: string;
    session_rate?: number;
    currency?: string;
    group_theme_litm?: string | null;
  };
  // В старой схеме валюта хранится только на кампании. Проверка должна
  // предшествовать и UPDATE, и переносу папки при одновременной смене имени.
  if ("currency" in req.body && currency !== existing.currency) {
    const paid = db.prepare(`
      SELECT 1 FROM campaign_extra_payments WHERE campaign_id = ? AND amount <> 0
      UNION ALL
      SELECT 1 FROM session_attendance a JOIN sessions s ON s.id = a.session_id
      WHERE s.campaign_id = ? AND (a.amount_paid <> 0 OR a.amount_forgiven <> 0)
      LIMIT 1
    `).get(req.params.id, req.params.id);
    if (paid && !active(Number(req.params.id))) return res.status(409).json({
      error: "В кампании уже есть платежи или прощённые суммы. Смена валюты изменила бы их историю. Сохраните прежнюю валюту.",
    });
  }
  if (active(Number(req.params.id)) && role==="player") return res.status(409).json({error:"Кампания содержит журнал мастера"});
  const edited = req.body.passport_patch === undefined ? null : mergeCampaignPassport(existing, req.body.passport_patch, req.body.before);
  if (edited && !edited.json) return res.status(409).json({error: edited.error});
  let folderPath = existing.folder_path;
  if (name && name !== existing.name) {
    // Папка пропала: молча завести новую нельзя — если её просто перенесли,
    // старая с файлами осталась бы сиротой. Чиним осознанно, кнопкой в профиле.
    if (folderMissing(existing.folder_path)) return res.status(409).json({ error: FOLDER_MISSING_ERROR });
    folderPath = renameEntityFolder(existing.folder_path, name);
  }
  // C-P0-5: COALESCE(NULL, col)=col — нельзя отвязать system_id/setting_id. Собираем SET только по ключам, присутствующим в body (явный null = отвязать).
  const body = req.body as Record<string, unknown>;
  const sets: string[] = [];
  const vals: unknown[] = [];
  function setIfPresent(key: string, col: string) {
    if (key in body) { sets.push(`${col} = ?`); vals.push(body[key] as unknown); }
  }
  // name/role/type/status/payment_* — тоже через presence, чтобы не затирать, но и дать шанс очистить группу тем
  if (edited) { sets.push("passport = ?"); vals.push(edited.json); }
  setIfPresent("name", "name");
  setIfPresent("role", "role");
  setIfPresent("system_id", "system_id");
  setIfPresent("setting_id", "setting_id");
  setIfPresent("status", "status");
  setIfPresent("type", "type");
  setIfPresent("payment_type", "payment_type");
  setIfPresent("payment_frequency", "payment_frequency");
  setIfPresent("rate_split", "rate_split");
  setIfPresent("session_rate", "session_rate");
  setIfPresent("currency", "currency");
  setIfPresent("group_theme_litm", "group_theme_litm");
  sets.push("folder_path = ?");
  vals.push(folderPath);
  if (sets.length > 1 || vals.length > 1) {
    db.prepare(`UPDATE campaigns SET ${sets.join(", ")} WHERE id = ?`).run(...vals, req.params.id);
  } else {
    db.prepare(`UPDATE campaigns SET folder_path = ? WHERE id = ?`).run(folderPath, req.params.id);
  }
  placeProjectWorkbooks(db,"campaign",Number(req.params.id));
  res.json(db.prepare("SELECT * FROM campaigns WHERE id = ?").get(req.params.id));
});

// POST /api/campaigns/:id/folder/repair — вернуть кампании папку в хранилище.
campaignsRouter.post("/:id/folder/repair", (req, res) => {
  const campaign = db
    .prepare("SELECT id, name, folder_path FROM campaigns WHERE id = ?")
    .get(req.params.id) as { id: number; name: string; folder_path: string | null } | undefined;
  if (!campaign) return res.status(404).json({ error: "not found" });
  if (!folderMissing(campaign.folder_path)) return res.status(409).json({ error: "папка кампании на месте" });
  const { folder, bound } = repairCampaignFolder(campaign.id, campaign.name, campaign.folder_path);
  res.json({ folder_path: folder, bound });
});

campaignsRouter.put("/:id/pinned-calendar", (req, res) => {
  const { year, month } = req.body as { year: number | null; month: number | null };
  db.prepare("UPDATE campaigns SET pinned_calendar_year = ?, pinned_calendar_month = ? WHERE id = ?").run(
    year ?? null,
    month ?? null,
    req.params.id
  );
  res.json({ pinned_calendar_year: year ?? null, pinned_calendar_month: month ?? null });
});

// Sets the campaign's shared LitM group theme and overwrites the `fellowshipTheme`
// field on every litm_character statblock belonging to this campaign's characters
// (Fellowship Theme is meant to be shared across the party, so this is what
// "group theme" / "team theme" refers to in the UI).
campaignsRouter.post("/:id/group-theme/apply", (req, res) => {
  const { theme } = req.body as { theme?: unknown };
  if (!theme) return res.status(400).json({ error: "theme is required" });
  const themeJson = JSON.stringify(theme);

  db.prepare("UPDATE campaigns SET group_theme_litm = ? WHERE id = ?").run(themeJson, req.params.id);

  const rows = db
    .prepare(
      `SELECT s.id, s.content, s.owner_id FROM statblocks s
       JOIN characters c ON c.id = s.owner_id
       WHERE s.owner_type = 'character' AND s.format = 'litm_character' AND c.campaign_id = ?`
    )
    .all(req.params.id) as { id: number; content: string; owner_id: number }[];

  const update = db.prepare("UPDATE statblocks SET content = ? WHERE id = ?");
  for (const row of rows) {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(row.content || "{}");
    } catch {
      data = {};
    }
    data.fellowshipTheme = theme;
    update.run(JSON.stringify(data), row.id);
  }

  // Листы переписаны из-под открытых окон: без события персонажа игрок видел
  // бы прежнюю тему до перезагрузки — сигнал кампании лист не задевает.
  for (const id of new Set(rows.map((r) => r.owner_id))) broadcastCharacterUpdate(id, "sheet");

  res.json({ ok: true, updatedCharacters: rows.length });
});

campaignsRouter.delete("/:id", (req, res) => {
  db.prepare(
    "UPDATE campaigns SET archived_at = datetime('now') WHERE id = ?"
  ).run(req.params.id);
  res.json({ ok: true });
});

campaignsRouter.put("/:id/restore", (req, res) => {
  db.prepare("UPDATE campaigns SET archived_at = NULL WHERE id = ?").run(req.params.id);
  res.json(db.prepare("SELECT * FROM campaigns WHERE id = ?").get(req.params.id));
});

// GM reminders broadcast to every player in this campaign, on their
// player-app Главная. See gm_reminders in schema.sql.
campaignsRouter.get("/:id/reminders", (req, res) => {
  const rows = db
    .prepare("SELECT * FROM gm_reminders WHERE target_type = 'campaign' AND target_id = ? ORDER BY created_at DESC")
    .all(req.params.id) as { due_session_id: number | null }[];
  res.json(withDue(rows));
});

campaignsRouter.post("/:id/reminders", (req, res) => {
  const { message, due_session_id } = req.body as { message?: string; due_session_id?: number | null };
  if (!message) return res.status(400).json({ error: "message is required" });
  const due = parseDueSession(due_session_id, Number(req.params.id));
  if (due === "invalid") return res.status(400).json({ error: "due_session_id: нужна запланированная сессия этой кампании" });
  const info = db
    .prepare("INSERT INTO gm_reminders (target_type, target_id, message, due_session_id) VALUES ('campaign', ?, ?, ?)")
    .run(req.params.id, message, due);
  const row = db.prepare("SELECT * FROM gm_reminders WHERE id = ?").get(info.lastInsertRowid) as { due_session_id: number | null };
  res.status(201).json(withDue([row])[0]);
});

campaignsRouter.delete("/:id/reminders/:reminderId", (req, res) => {
  db.prepare("DELETE FROM gm_reminders WHERE id = ? AND target_type = 'campaign' AND target_id = ?").run(
    req.params.reminderId,
    req.params.id
  );
  res.json({ ok: true });
});

// Pushes an image to every connected player device in this campaign in
// real time (mobile GM's "показать изображение" button) — a no-op when
// nobody's listening (local desktop GM app, or no player has the mobile app
// open). Auth is always on — see services/auth.
campaignsRouter.post("/:id/show-image", requireAuth("gm"), (req, res) => {
  const { url } = req.body as { url?: string };
  if (!url) return res.status(400).json({ error: "url is required" });
  broadcastToCampaign(Number(req.params.id), "show-image", { url });
  res.json({ ok: true });
});

// Roster management
campaignsRouter.post("/:id/roster/:playerId", (req, res) => {
  db.prepare(
    "INSERT OR IGNORE INTO campaign_roster (campaign_id, player_id) VALUES (?, ?)"
  ).run(req.params.id, req.params.playerId);
  res.json({ ok: true });
});

campaignsRouter.delete("/:id/roster/:playerId", (req, res) => {
  db.prepare(
    "DELETE FROM campaign_roster WHERE campaign_id = ? AND player_id = ?"
  ).run(req.params.id, req.params.playerId);
  res.json({ ok: true });
});

// Заявки персонажей «без кампании» (гриллинг «персонаж = лист», Q11/Q18):
// игрок подаёт из своей библиотеки, Мастер решает в «Составе». Принятие —
// единственный путь игрока в кампанию: сам он персонажа не привязывает.
campaignsRouter.post("/:id/character-requests/:characterId/:decision(accept|decline)", (req, res) => {
  const character = db
    .prepare("SELECT id FROM characters WHERE id = ? AND requested_campaign_id = ? AND archived_at IS NULL")
    .get(req.params.characterId, req.params.id) as { id: number } | undefined;
  if (!character) return res.status(404).json({ error: "заявки нет — игрок её отозвал или она уже решена" });
  if (req.params.decision === "accept") {
    // ponytail: папка персонажа остаётся в папке игрока, в папку кампании не переезжает.
    db.prepare("UPDATE characters SET campaign_id = requested_campaign_id, requested_campaign_id = NULL WHERE id = ?").run(character.id);
  } else {
    db.prepare("UPDATE characters SET requested_campaign_id = NULL WHERE id = ?").run(character.id);
  }
  broadcastCharacterUpdate(character.id);
  res.json({ ok: true });
});

campaignsRouter.put("/:id/roster/:playerId", (req, res) => {
  const { status } = req.body as { status: string };
  if (!status) return res.status(400).json({ error: "status is required" });
  db.prepare(
    "UPDATE campaign_roster SET status = ? WHERE campaign_id = ? AND player_id = ?"
  ).run(status, req.params.id, req.params.playerId);
  res.json({ ok: true });
});

campaignsRouter.get("/:id/finance", (req, res) => {
  res.json(campaignEarnings(Number(req.params.id)));
});

// Кто должен по этой кампании. Смотрят сюда перед игрой, поэтому долг стоит
// рядом с составом, а не только в профиле игрока.
// Спотлайт за кампанию по героям LitM (Д33, Q15): из логов «Вызовов вечера».
campaignsRouter.get("/:id/litm-spotlight", (req, res) => {
  res.json(campaignSpotlight(Number(req.params.id)));
});

campaignsRouter.get("/:id/debts", (req, res) => {
  const campaignId = Number(req.params.id);
  if (!Number.isFinite(campaignId)) return res.status(400).json({ error: "bad id" });
  res.json(debtsForCampaign(campaignId));
});

// «Оплатил»: весь долг игрока по кампании закрыт полной ставкой. В ответе —
// прежние суммы: с ними клиент делает «Отменить».
campaignsRouter.post("/:id/debts/:playerId/settle", (req, res) => {
  const campaignId = Number(req.params.id);
  const playerId = Number(req.params.playerId);
  if (!Number.isFinite(campaignId) || !Number.isFinite(playerId)) return res.status(400).json({ error: "bad id" });
  res.json({ before: settleCampaignDebt(campaignId, playerId) });
});

campaignsRouter.post("/:id/debts/:playerId/restore", (req, res) => {
  const campaignId = Number(req.params.id);
  const playerId = Number(req.params.playerId);
  const rows = (req.body as { before?: unknown })?.before;
  const valid =
    Array.isArray(rows) &&
    rows.every((r) => r && Number.isFinite((r as PaidBefore).session_id) && Number.isFinite((r as PaidBefore).amount_paid));
  if (!Number.isFinite(campaignId) || !Number.isFinite(playerId) || !valid) return res.status(400).json({ error: "bad request" });
  restoreCampaignPayments(campaignId, playerId, rows as PaidBefore[]);
  res.json({ ok: true });
});

// Путевые заметки игроков кампании — мастерский read-only вид (решение
// владельца 2026-09-07): как игроки понимают сюжет и что им важно. Только
// чтение: ни создания, ни правок, ни удаления здесь нет — дневник остаётся
// инструментом игрока, мастер по нему готовится, а не пишет в него.
// Сюда же попадают ничьи записи (character_id IS NULL) — с пометкой.
campaignsRouter.get("/:id/player-journals", (req, res) => {
  const campaignId = Number(req.params.id);
  if (!Number.isFinite(campaignId)) return res.status(400).json({ error: "bad id" });
  const rows = db
    .prepare(
      `SELECT e.id, e.campaign_id, e.player_id, e.character_id, e.kind, e.name,
              e.description, e.created_at, e.session_id,
              p.name as player_name, c.character_name as character_name
       FROM world_exploration_entries e
       LEFT JOIN players p ON p.id = e.player_id
       LEFT JOIN characters c ON c.id = e.character_id
       WHERE e.campaign_id = ? AND e.archived_at IS NULL
       ORDER BY e.created_at DESC, e.id DESC`
    )
    .all(campaignId);
  res.json(rows);
});

campaignsRouter.get("/:id/sessions", (req, res) => {
  const campaign = db
    .prepare("SELECT payment_type FROM campaigns WHERE id = ?")
    .get(req.params.id) as { payment_type: string } | undefined;
  const rows = db
    .prepare(
      `SELECT s.*,
              ${SESSION_NUMBER_SQL} as session_number,
              -- Лента сессии одним текстом: хроника кампании и фильтр списка.
              (SELECT group_concat(text, char(10)) FROM (SELECT text FROM session_notes n WHERE n.session_id = s.id ORDER BY n.created_at, n.id)) as notes_text,
              -- Хвосты строки на вкладке «Сессии»: «3 из 4» при неявке.
              (SELECT COUNT(*) FROM session_attendance a WHERE a.session_id = s.id AND a.attended = 1) as attended_count,
              (SELECT COUNT(*) FROM session_attendance a WHERE a.session_id = s.id) as attendance_total
       FROM sessions s
       WHERE s.campaign_id = ? AND s.archived_at IS NULL
       ORDER BY s.date`
    )
    .all(req.params.id) as Record<string, unknown>[];
  const unpaid = unpaidCountBySession(Number(req.params.id));
  const journal = active(Number(req.params.id)) ? book(Number(req.params.id)) : null;
  const types = new Map<number, string>();
  if (journal) {
    for (const meeting of journal.meetings) {
      const { model } = meetingPrice(journal, meeting);
      types.set(meeting.id, model === "free" ? "free" : model === "gift" ? "negotiable" : "paid");
    }
  }
  const withPaymentType = rows.map((r) => ({
    ...r,
    effective_payment_type: types.get(r.id as number) || (r.payment_override as string) || campaign?.payment_type || "free",
    unpaid_count: unpaid.get(r.id as number) ?? 0,
  }));
  res.json(withPaymentType);
});

// Хроника кампании — частный случай хроники сеттинга (спека campaign-paper,
// Q28): свои события кампании (`source: "campaign"`) и события её сеттинга
// живыми (`source: "setting"`). Скрытые кампанией приходят с `hidden: 1` —
// их показывает только список «Скрытые», ось и календарь их не рисуют.
campaignsRouter.get("/:id/calendar-events", (req, res) => {
  const own = db
    .prepare(
      `SELECT *, 'campaign' AS source, 0 AS hidden FROM campaign_calendar_events WHERE campaign_id = ?
       ORDER BY important DESC, inworld_year, inworld_month, inworld_day`
    )
    .all(req.params.id);
  const fromSetting = db
    .prepare(
      `SELECT e.*, 'setting' AS source,
              CASE WHEN h.event_id IS NULL THEN 0 ELSE 1 END AS hidden
         FROM setting_calendar_events e
         JOIN campaigns c ON c.setting_id = e.setting_id AND c.id = ?
         LEFT JOIN campaign_hidden_events h ON h.campaign_id = c.id AND h.event_id = e.id
        ORDER BY e.important DESC, e.inworld_year, e.inworld_month, e.inworld_day`
    )
    .all(req.params.id);
  res.json([...withEventParticipants(withEventSessions(own as { id: number }[], "campaign_event", Number(req.params.id)), "campaign_event"),
    ...withEventParticipants(withEventSessions(fromSetting as { id: number }[], "setting_event", Number(req.params.id)), "setting_event")]);
});

// Скрыть событие сеттинга у кампании и вернуть его (Q28). Удалить его отсюда
// нельзя — оно принадлежит миру.
campaignsRouter.put("/:id/hidden-events/:eventId", (req, res) => {
  const ok = db
    .prepare(
      `SELECT 1 FROM setting_calendar_events e JOIN campaigns c ON c.setting_id = e.setting_id
        WHERE c.id = ? AND e.id = ?`
    )
    .get(req.params.id, req.params.eventId);
  if (!ok) return res.status(404).json({ error: "not found" });
  const hidden = (req.body as { hidden?: unknown })?.hidden !== false;
  if (hidden)
    db.prepare("INSERT OR IGNORE INTO campaign_hidden_events (campaign_id, event_id) VALUES (?, ?)").run(req.params.id, req.params.eventId);
  else db.prepare("DELETE FROM campaign_hidden_events WHERE campaign_id = ? AND event_id = ?").run(req.params.id, req.params.eventId);
  res.json({ hidden });
});

campaignsRouter.get("/calendar-events/:eventId", (req, res) => {
  const event = db.prepare(`SELECT e.*, c.name AS campaign_name, c.setting_id, st.name AS setting_name
    FROM campaign_calendar_events e JOIN campaigns c ON c.id = e.campaign_id
    LEFT JOIN settings st ON st.id = c.setting_id WHERE e.id = ?`)
    .get(req.params.eventId) as { id: number; campaign_id: number; avatar_image_path?: string | null; thumbnail_image_path?: string | null } | undefined;
  if (!event) return res.status(404).json({ error: "not found" });
  res.json({ ...withAvatarUrl(event), sessions: eventSessions("campaign_event", event.id, event.campaign_id) });
});

function campaignEventProfileError(body: Record<string, unknown>): string | null {
  if (body.visible_to_players !== undefined && typeof body.visible_to_players !== "boolean")
    return "visible_to_players must be boolean";
  for (const key of ["full_description", "consequences", "player_text"] as const) {
    if (body[key] !== undefined && (typeof body[key] !== "string" || (body[key] as string).length > 5000))
      return `${key} must be text up to 5000 characters`;
  }
  return null;
}

function saveCampaignEventProfile(id: number, body: Record<string, unknown>) {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  for (const key of ["full_description", "consequences", "player_text"] as const) {
    if (body[key] !== undefined) { sets.push(`${key} = ?`); values.push(body[key] as string); }
  }
  if (body.visible_to_players !== undefined) {
    sets.push("visible_to_players = ?"); values.push(body.visible_to_players ? 1 : 0);
  }
  if (sets.length) db.prepare(`UPDATE campaign_calendar_events SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
}

campaignsRouter.post("/:id/calendar-events", (req, res) => {
  if (!db.prepare("SELECT 1 FROM campaigns WHERE id = ?").get(req.params.id)) return res.status(404).json({ error: "not found" });
  const sessionId = req.body.session_id;
  if (sessionId !== undefined && (!Number.isInteger(sessionId) || !db.prepare(
    "SELECT 1 FROM sessions WHERE id = ? AND campaign_id = ? AND archived_at IS NULL"
  ).get(sessionId, req.params.id))) return res.status(400).json({ error: "Сессия не принадлежит кампании" });
  const profileError = campaignEventProfileError(req.body);
  if (profileError) return res.status(400).json({ error: profileError });
  const { title, description, inworld_year, inworld_month, inworld_day, important } =
    req.body as {
      title: string;
      description?: string;
      inworld_year: number;
      inworld_month: number;
      inworld_day: number;
      important?: boolean;
    };
  const trimmedTitle = typeof title === "string" ? title.trim() : "";
  if (!trimmedTitle || inworld_year == null || inworld_month == null || inworld_day == null) {
    return res
      .status(400)
      .json({ error: "title, inworld_year, inworld_month, inworld_day are required" });
  }
  if (trimmedTitle.length > 200 || (description && description.length > 5000)) {
    return res.status(400).json({ error: "title or description too long" });
  }
  const y = Number(inworld_year); const m = Number(inworld_month); const d = Number(inworld_day);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d) || m < 1 || m > 36 || d < 1 || d > 60) {
    return res.status(400).json({ error: "invalid inworld date" });
  }
  // «Сейчас» кампании — закреплённая дата, а без неё последняя проведённая
  // сессия: у расписания будущее и есть основной случай, и ставить всему
  // «случилось» значило бы врать почти каждой записи.
  const status = defaultStatus(y, m, campaignNow(Number(req.params.id)));
  const created = db.transaction(() => {
  const info = db
    .prepare(
      `INSERT INTO campaign_calendar_events
         (campaign_id, title, description, inworld_year, inworld_month, inworld_day, important, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.params.id,
      trimmedTitle,
      description ?? "",
      y,
      m,
      d,
      important ? 1 : 0,
      status
    );
  const id = Number(info.lastInsertRowid);
  saveCampaignEventProfile(id, req.body);
  const time = timePatch(req.body);
  if (time.sets.length) db.prepare(`UPDATE campaign_calendar_events SET ${time.sets.join(", ")} WHERE id = ?`).run(...time.values, id);
  if (sessionId !== undefined) db.prepare("INSERT INTO generic_links (from_type, from_id, to_type, to_id, section) VALUES ('session', ?, 'campaign_event', ?, 'session_events')").run(sessionId, id);
  return db.prepare("SELECT * FROM campaign_calendar_events WHERE id = ?").get(id);
  })();
  res.status(201).json(created);
});

campaignsRouter.put("/calendar-events/:eventId", (req, res) => {
  const profileError = campaignEventProfileError(req.body);
  if (profileError) return res.status(400).json({ error: profileError });
  const { title, description, inworld_year, inworld_month, inworld_day, important } =
    req.body as {
      title?: string;
      description?: string;
      inworld_year?: number;
      inworld_month?: number;
      inworld_day?: number;
      important?: boolean;
    };
  const existing = db.prepare("SELECT campaign_id FROM campaign_calendar_events WHERE id = ?").get(req.params.eventId) as { campaign_id: number } | undefined;
  if (!existing) return res.status(404).json({ error: "not found" });
  if (title !== undefined && typeof title === "string" && title.trim().length === 0) {
    return res.status(400).json({ error: "title cannot be empty" });
  }
  if (title !== undefined && typeof title === "string" && title.trim().length > 200) {
    return res.status(400).json({ error: "title too long" });
  }
  if (description !== undefined && typeof description === "string" && description.length > 5000) {
    return res.status(400).json({ error: "description too long" });
  }
  for (const [k, v] of [["inworld_month", inworld_month], ["inworld_day", inworld_day]] as const) {
    if (v !== undefined && v !== null) {
      const n = Number(v);
      if (!Number.isFinite(n) || (k === "inworld_month" && (n < 1 || n > 36)) || (k === "inworld_day" && (n < 1 || n > 60))) {
        return res.status(400).json({ error: `invalid ${k}` });
      }
    }
  }
  db.prepare(
    `UPDATE campaign_calendar_events SET
       title = COALESCE(?, title),
       description = COALESCE(?, description),
       inworld_year = COALESCE(?, inworld_year),
       inworld_month = COALESCE(?, inworld_month),
       inworld_day = COALESCE(?, inworld_day),
       important = COALESCE(?, important)
     WHERE id = ?`
  ).run(
    title !== undefined ? (title === null ? null : String(title).trim() || null) : null,
    description ?? null,
    inworld_year ?? null,
    inworld_month ?? null,
    inworld_day ?? null,
    important === undefined ? null : important ? 1 : 0,
    req.params.eventId
  );
  saveCampaignEventProfile(Number(req.params.eventId), req.body);
  const time = timePatch(req.body as Record<string, unknown>);
  if (time.sets.length > 0) {
    db.prepare(`UPDATE campaign_calendar_events SET ${time.sets.join(", ")} WHERE id = ?`).run(
      ...time.values,
      req.params.eventId
    );
  }
  res.json(db.prepare("SELECT * FROM campaign_calendar_events WHERE id = ?").get(req.params.eventId));
});

campaignsRouter.delete("/calendar-events/:eventId", (req, res) => {
  const existing = db.prepare("SELECT id FROM campaign_calendar_events WHERE id = ?").get(req.params.eventId) as { id: number } | undefined;
  if (!existing) return res.status(404).json({ error: "not found" });
  db.prepare("DELETE FROM campaign_calendar_events WHERE id = ?").run(req.params.eventId);
  res.json({ ok: true });
});

// Preproduction (1:1 per campaign, upserted)
campaignsRouter.get("/:id/preproduction", (req, res) => {
  const row = db
    .prepare("SELECT * FROM preproduction WHERE campaign_id = ?")
    .get(req.params.id);
  res.json(
    row ?? {
      campaign_id: Number(req.params.id),
      adventure_challenge: "",
      gameplay_styles: "",
      background: "",
      adventure_stakes_hooks: "",
      threads_clues_lore: "",
    }
  );
});

campaignsRouter.put("/:id/preproduction", (req, res) => {
  const {
    adventure_challenge,
    gameplay_styles,
    background,
    adventure_stakes_hooks,
    threads_clues_lore,
  } = req.body as Record<string, string | undefined>;

  const existing = db
    .prepare("SELECT id FROM preproduction WHERE campaign_id = ?")
    .get(req.params.id) as { id: number } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE preproduction SET
         adventure_challenge = COALESCE(?, adventure_challenge),
         gameplay_styles = COALESCE(?, gameplay_styles),
         background = COALESCE(?, background),
         adventure_stakes_hooks = COALESCE(?, adventure_stakes_hooks),
         threads_clues_lore = COALESCE(?, threads_clues_lore)
       WHERE campaign_id = ?`
    ).run(
      adventure_challenge ?? null,
      gameplay_styles ?? null,
      background ?? null,
      adventure_stakes_hooks ?? null,
      threads_clues_lore ?? null,
      req.params.id
    );
  } else {
    db.prepare(
      `INSERT INTO preproduction
         (campaign_id, adventure_challenge, gameplay_styles, background, adventure_stakes_hooks, threads_clues_lore)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      req.params.id,
      adventure_challenge ?? "",
      gameplay_styles ?? "",
      background ?? "",
      adventure_stakes_hooks ?? "",
      threads_clues_lore ?? ""
    );
  }
  res.json(
    db.prepare("SELECT * FROM preproduction WHERE campaign_id = ?").get(req.params.id)
  );
});

// ------------------------------------------------- заглавное представление
//
// Та же структура, что представление сцены, но владелец — кампания: фон +
// слои для показа на второй экран до первого представления сцены (см.
// .scratch/presentation/spec.md). Копирования здесь нет — заглавное одно.

function campaignCoverPatch(body: Record<string, unknown>): { sets: string; values: unknown[]; error: string | null } {
  const { patch, error } = validatePresentationPatch(body);
  if (error) return { sets: "", values: [], error };
  const sets = Object.keys(patch)
    .map((k) => `cover_${k} = ?`)
    .join(", ");
  return { sets, values: Object.values(patch), error: null };
}

campaignsRouter.get("/:id/cover", (req, res) => {
  const data = readCampaignCover(Number(req.params.id));
  if (!data) return res.status(404).json({ error: "not found" });
  res.json(data);
});

campaignsRouter.put("/:id/cover", (req, res) => {
  const exists = db.prepare("SELECT id FROM campaigns WHERE id = ?").get(req.params.id);
  if (!exists) return res.status(404).json({ error: "not found" });
  const { sets, values, error } = campaignCoverPatch(req.body ?? {});
  if (error) return res.status(400).json({ error });
  if (sets) db.prepare(`UPDATE campaigns SET ${sets} WHERE id = ?`).run(...values, req.params.id);
  res.json(readCampaignCover(Number(req.params.id)));
});

campaignsRouter.post("/:id/cover/background", (req, res) => {
  presentationUpload(req, res, async (err: unknown) => {
    if (err) return res.status(400).json({ error: err instanceof Error ? err.message : "upload failed" });
    const file = (req as unknown as { file?: Express.Multer.File }).file;
    if (!file) return res.status(400).json({ error: "file is required" });
    try {
      const campaignId = Number(req.params.id);
      const campaign = db.prepare("SELECT cover_background_path FROM campaigns WHERE id = ?").get(campaignId) as
        | { cover_background_path: string | null }
        | undefined;
      if (!campaign) return res.status(404).json({ error: "not found" });
      let folder: string;
      try {
        folder = campaignPresentationFolder(campaignId);
      } catch (e) {
        return res.status(400).json({ error: e instanceof Error ? e.message : "no folder" });
      }
      const { buffer, ext } = await processPresentationImage(file);
      const dest = path.join(folder, `background${ext}`);
      await storePresentationFile(buffer, dest, campaign.cover_background_path);
      db.prepare("UPDATE campaigns SET cover_background_path = ? WHERE id = ?").run(vaultRel(dest), campaignId);
      res.json(readCampaignCover(campaignId));
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : "upload failed" });
    } finally {
      cleanupUpload(file);
    }
  });
});

campaignsRouter.post("/:id/cover/layers", (req, res) => {
  presentationUpload(req, res, async (err: unknown) => {
    if (err) return res.status(400).json({ error: err instanceof Error ? err.message : "upload failed" });
    const file = (req as unknown as { file?: Express.Multer.File }).file;
    if (!file) return res.status(400).json({ error: "file is required" });
    try {
      const campaignId = Number(req.params.id);
      if (!db.prepare("SELECT id FROM campaigns WHERE id = ?").get(campaignId)) {
        return res.status(404).json({ error: "not found" });
      }
      const body = req.body as Record<string, unknown>;
      const { patch, error } = validateLayerPatch(body, true);
      if (error) return res.status(400).json({ error });
      let folder: string;
      try {
        folder = campaignPresentationFolder(campaignId);
      } catch (e) {
        return res.status(400).json({ error: e instanceof Error ? e.message : "no folder" });
      }
      const { buffer, ext, width, height } = await processPresentationImage(file);
      const dest = path.join(folder, layerFileName(ext));
      await storePresentationFile(buffer, dest, null);
      const position = (
        db.prepare("SELECT MAX(position) as m FROM campaign_presentation_layers WHERE campaign_id = ?").get(campaignId) as {
          m: number | null;
        }
      ).m ?? -1;
      // Как у сцен: новый слой — по размеру картинки, явно присланное главнее.
      const fit = containFitGeometry(width, height);
      const info = db
        .prepare(
          `INSERT INTO campaign_presentation_layers
             (campaign_id, name, image_path, has_button, visible_on_enter, position, x_pct, y_pct, w_pct, h_pct)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          campaignId,
          patch.name,
          vaultRel(dest),
          (patch.has_button as number | undefined) ?? 1,
          (patch.visible_on_enter as number | undefined) ?? 0,
          position + 1,
          (patch.x_pct as number | undefined) ?? fit.x_pct,
          (patch.y_pct as number | undefined) ?? fit.y_pct,
          (patch.w_pct as number | undefined) ?? fit.w_pct,
          (patch.h_pct as number | undefined) ?? fit.h_pct
        );
      const created = db.prepare("SELECT * FROM campaign_presentation_layers WHERE id = ?").get(info.lastInsertRowid) as {
        image_path: string;
      } & Record<string, unknown>;
      res.status(201).json({ ...created, image_url: created.image_path ? toFileUrl(created.image_path) : "" });
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : "upload failed" });
    } finally {
      cleanupUpload(file);
    }
  });
});

campaignsRouter.put("/:id/cover/layers/reorder", (req, res) => {
  const campaignId = Number(req.params.id);
  if (!db.prepare("SELECT id FROM campaigns WHERE id = ?").get(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  const { order } = req.body as { order: number[] };
  if (!Array.isArray(order) || order.length === 0 || order.length > 500) {
    return res.status(400).json({ error: "order must be non-empty array ≤500" });
  }
  if (order.some((id) => typeof id !== "number" || !Number.isInteger(id) || id <= 0)) {
    return res.status(400).json({ error: "order contains invalid id" });
  }
  if (new Set(order).size !== order.length) return res.status(400).json({ error: "order contains duplicates" });
  const rows = db
    .prepare(`SELECT id FROM campaign_presentation_layers WHERE id IN (${order.map(() => "?").join(",")}) AND campaign_id = ?`)
    .all(...order, campaignId) as { id: number }[];
  if (rows.length !== order.length) return res.status(400).json({ error: "all ids must belong to this campaign" });
  const upd = db.prepare("UPDATE campaign_presentation_layers SET position = ? WHERE id = ?");
  db.transaction((ids: number[]) => ids.forEach((id, i) => upd.run(i, id)))(order);
  res.json(readCampaignCover(campaignId)?.layers ?? []);
});

// Литеральный reorder — строго раньше :lid, иначе "reorder" разберётся как id слоя.
campaignsRouter.put("/:id/cover/layers/:lid", (req, res) => {
  const campaignId = Number(req.params.id);
  const layer = db.prepare("SELECT * FROM campaign_presentation_layers WHERE id = ?").get(req.params.lid) as
    | { campaign_id: number }
    | undefined;
  if (!layer || layer.campaign_id !== campaignId) return res.status(404).json({ error: "not found" });
  const { patch, error } = validateLayerPatch(req.body ?? {}, false);
  if (error) return res.status(400).json({ error });
  if (Object.keys(patch).length > 0) {
    const sets = Object.keys(patch)
      .map((k) => `${k} = ?`)
      .join(", ");
    db.prepare(`UPDATE campaign_presentation_layers SET ${sets} WHERE id = ?`).run(...Object.values(patch), req.params.lid);
  }
  res.json(db.prepare("SELECT * FROM campaign_presentation_layers WHERE id = ?").get(req.params.lid));
});

campaignsRouter.delete("/:id/cover/layers/:lid", (req, res) => {
  const campaignId = Number(req.params.id);
  const layer = db.prepare("SELECT * FROM campaign_presentation_layers WHERE id = ?").get(req.params.lid) as
    | { campaign_id: number }
    | undefined;
  if (!layer || layer.campaign_id !== campaignId) return res.status(404).json({ error: "not found" });
  // Только строка, файл остаётся (см. сцены выше).
  db.prepare("DELETE FROM campaign_presentation_layers WHERE id = ?").run(req.params.lid);
  res.json({ ok: true });
});
