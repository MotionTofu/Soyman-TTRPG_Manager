import { withAvatarUrl } from "./settingBeings";
import { Router } from "express";
import { eventSessions, withEventSessions, validCyclePointColor } from "../services/chronicle";
import multer from "multer";
import fs from "fs";
import path from "path";
import os from "os";
import { isGalleryResource } from "@soyman/shared";
import { db } from "../db/db";
import { requireKind } from "../db/entityKinds";
import {placeProjectWorkbooks} from "../services/projectWorkbooks";
import type {AuthedRequest} from "../services/auth";
import { defaultStatus, settingNow, timePatch } from "../services/eventTime";
import { buildAdventureExportData, importAdventureExport } from "./story";
import {
  beingFolder,
  communityFolder,
  ensureSubfolder,
  locationFolder,
  openInFileExplorer,
  readFileAsBase64,
  settingFolder,
  settingGeographyRoot,
  toFileUrl,
  VAULT_ROOT,
  isVaultPath,
  vaultAbs,
  writeBase64File,
  writeReplacingOldFile,
} from "../services/filesystem";
import { renameEntityFolder } from "../services/vaultPaths";
import { parsePassport, updatePassport } from "../services/settingWorld";
import {
  CALENDAR_PRESETS,
  applyCalendarPreset,
  resolvePreset,
} from "../services/calendarPresets";
import {
  ImportedEntities,
  cleanCode,
  codeTakenBy,
  exportMention,
  idOfUid,
  suggestCode,
  rewritePayload,
  uidOf,
} from "../services/mentions";

export const settingsRouter = Router();
// Фаза 1: лимит 15 MB + строгий fileFilter + allowlist расширений (C-P0-2). Клиентский accept недостаточен.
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

function withBgUrl<T extends { background_image_path?: string | null; thumbnail_image_path?: string | null; genres?: string | null; passport?: unknown }>(
  row: T
) {
  const { genres: rawGenres, passport: rawPassport, ...rest } = row;
  let genres: unknown = null;
  if (rawGenres) {
    try {
      genres = JSON.parse(rawGenres);
    } catch {
      // Повреждённая колонка genres — не валим весь GET 500 (C-P0-5)
      genres = null;
    }
  }
  return {
    ...rest,
    background_image_url: row.background_image_path ? toFileUrl(row.background_image_path) : null,
    thumbnail_image_url: row.thumbnail_image_path ? toFileUrl(row.thumbnail_image_path) : null,
    genres,
    // Ответ загрузки фона собран из одного пути — паспорта в нём нет, и
    // пустой объект затёр бы настоящий в кэше.
    ...("passport" in row ? { passport: parsePassport(rawPassport) } : {}),
  };
}

settingsRouter.get("/", (_req, res) => {
  const rows = db
    .prepare("SELECT * FROM settings WHERE archived_at IS NULL ORDER BY name")
    .all() as { background_image_path: string | null }[];
  res.json(rows.map(withBgUrl));
});

// Перекрёстные ссылки переехали в общий /api/cross-links: проход стал шаговым
// и научился искать за пределами одного сеттинга, поэтому привязка маршрута к
// владельцу больше не имеет смысла.

// Объявлено до «/:id»: иначе Express примет «calendar-presets» за номер
// сеттинга и вернёт 404.
// Список заготовок календаря для формы создания сеттинга.
settingsRouter.get("/calendar-presets", (_req, res) => {
  res.json(
    CALENDAR_PRESETS.map((p) => ({
      key: p.key,
      label: p.label,
      hint: p.hint,
      months: p.months.length,
      weekdays: p.weekdays.length,
      era: p.era?.name ?? null,
    }))
  );
});

settingsRouter.get("/:id", (req, res) => {
  const row = db
    .prepare("SELECT * FROM settings WHERE id = ?")
    .get(req.params.id) as { background_image_path: string | null } | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(withBgUrl(row));
});

settingsRouter.post("/", (req, res) => {
  const { name, description, calendar } = req.body as {
    name: string;
    description?: string;
    // Заготовка календаря: без неё сеттинг заводится с пустым календарём, как
    // и раньше, и хроника мира до заполнения месяцев ничего не показывает.
    calendar?: {
      preset?: string;
      withEra?: boolean;
      months?: number;
      daysPerMonth?: number;
      weekdays?: number;
    };
  };
  if (!name) return res.status(400).json({ error: "name is required" });
  const folder = settingFolder(name);
  const info = db
    .prepare(
      "INSERT INTO settings (name, description, folder_path, code) VALUES (?, ?, ?, ?)"
    )
    .run(name, description || "", folder, suggestCode("settings", name));
  const newId = info.lastInsertRowid as number;
  const preset = calendar ? resolvePreset(calendar) : null;
  if (preset) applyCalendarPreset(newId, preset, calendar?.withEra === true);
  res.status(201).json(withBgUrl(db.prepare("SELECT * FROM settings WHERE id = ?").get(newId) as { background_image_path: string | null; thumbnail_image_path: string | null; genres: string | null }));
});

// Пакетное создание сеттинга визардом: сам сеттинг, дерево локаций,
// сообщества и НПЦ со связями — одной транзакцией. Полусозданный мир хуже
// несозданного: повторить оборвавшийся визард нечем, а руками разбирать, что
// успело записаться, а что нет, Мастер не должен.
//
// Ссылки между черновыми записями идут по временным ключам (`key`), которые
// присвоил клиент: настоящих id до вставки не существует.
//
// Оговорка: папки в хранилище создаются по ходу и откатом транзакции не
// убираются — при обрыве в хранилище остаются пустые каталоги. Это дешевле,
// чем удалять их вручную в catch, рискуя снести чужое.
settingsRouter.post("/wizard", (req, res) => {
  const body = req.body as {
    name: string;
    description?: string;
    calendar?: {
      preset?: string;
      withEra?: boolean;
      months?: number;
      daysPerMonth?: number;
      weekdays?: number;
    };
    locations?: { key: number; parent_key: number | null; name: string }[];
    communities?: { key: number; name: string }[];
    beings?: {
      name: string;
      category?: string;
      location_key?: number | null;
      community_keys?: number[];
    }[];
  };
  if (!body?.name?.trim()) return res.status(400).json({ error: "name is required" });

  const locations = (body.locations ?? []).filter((l) => l.name.trim());
  const communities = (body.communities ?? []).filter((c) => c.name.trim());
  const beings = (body.beings ?? []).filter((b) => b.name.trim());

  try {
    const settingId = db.transaction(() => {
      const settingName = body.name.trim();
      const folder = settingFolder(settingName);
      const info = db
        .prepare("INSERT INTO settings (name, description, folder_path, code) VALUES (?, ?, ?, ?)")
        .run(settingName, body.description || "", folder, suggestCode("settings", settingName));
      const newId = info.lastInsertRowid as number;

      const preset = body.calendar ? resolvePreset(body.calendar) : null;
      if (preset) applyCalendarPreset(newId, preset, body.calendar?.withEra === true);

      // Локации: родитель обязан быть вставлен раньше ребёнка — от него
      // берётся папка. Клиент присылает список в порядке обхода дерева
      // сверху вниз, но полагаться на это нельзя, поэтому вставляем
      // уровнями, пока список не иссякнет.
      const locationIds = new Map<number, number>();
      const locationFolderById = new Map<number, string>();
      const geographyRoot = settingGeographyRoot(folder);
      let pending = locations;
      while (pending.length > 0) {
        const next: typeof pending = [];
        for (const loc of pending) {
          const parentId = loc.parent_key === null ? null : locationIds.get(loc.parent_key);
          if (loc.parent_key !== null && parentId === undefined) {
            next.push(loc);
            continue;
          }
          const base = parentId ? (locationFolderById.get(parentId) ?? geographyRoot) : geographyRoot;
          const folderPath = locationFolder(base, loc.name.trim());
          const created = db
            .prepare(
              "INSERT INTO setting_locations (setting_id, parent_id, name, folder_path) VALUES (?, ?, ?, ?)"
            )
            .run(newId, parentId ?? null, loc.name.trim(), folderPath);
          const newLocId = created.lastInsertRowid as number;
          locationIds.set(loc.key, newLocId);
          locationFolderById.set(newLocId, folderPath);
        }
        // Ни одна строка не разрешилась — остались ссылки на выброшенных
        // родителей; такие локации поднимаются в корень, а не теряются.
        if (next.length === pending.length) {
          for (const loc of next) loc.parent_key = null;
        }
        pending = next;
      }

      const communityIds = new Map<number, number>();
      for (const community of communities) {
        const communityName = community.name.trim();
        const created = db
          .prepare(
            "INSERT INTO setting_communities (setting_id, name, folder_path) VALUES (?, ?, ?)"
          )
          .run(newId, communityName, communityFolder(folder, communityName));
        communityIds.set(community.key, created.lastInsertRowid as number);
      }

      const insertBeingCommunity = db.prepare(
        "INSERT OR IGNORE INTO being_communities (being_id, community_id) VALUES (?, ?)"
      );
      const insertBeingLocation = db.prepare(
        "INSERT OR IGNORE INTO being_locations (being_id, location_id) VALUES (?, ?)"
      );
      for (const being of beings) {
        const beingName = being.name.trim();
        const locationId =
          being.location_key == null ? null : locationIds.get(being.location_key) ?? null;
        const created = db
          .prepare(
            `INSERT INTO setting_beings (setting_id, name, category, location_id, folder_path)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(newId, beingName, being.category || "key_figure", locationId, beingFolder(folder, beingName));
        const beingId = created.lastInsertRowid as number;
        if (locationId) insertBeingLocation.run(beingId, locationId);
        for (const key of being.community_keys ?? []) {
          const communityId = communityIds.get(key);
          if (communityId) insertBeingCommunity.run(beingId, communityId);
        }
      }

      return newId;
    })();
    res.status(201).json(db.prepare("SELECT * FROM settings WHERE id = ?").get(settingId));
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

function getCalendar(settingId: string | number) {
  const months = db
    .prepare("SELECT * FROM setting_calendar_months WHERE setting_id = ? ORDER BY position")
    .all(settingId);
  const weekdays = db
    .prepare("SELECT * FROM setting_calendar_weekdays WHERE setting_id = ? ORDER BY position")
    .all(settingId);
  const setting = db
    .prepare("SELECT calendar_era FROM settings WHERE id = ?")
    .get(settingId) as { calendar_era: string } | undefined;
  return { months, weekdays, era: setting?.calendar_era ?? "" };
}

settingsRouter.get("/:id/calendar", (req, res) => {
  const exists = db.prepare("SELECT id FROM settings WHERE id = ?").get(req.params.id);
  if (!exists) return res.status(404).json({ error: "not found" });
  res.json(getCalendar(req.params.id));
});

settingsRouter.put("/:id/calendar", (req, res) => {
  const { months, weekdays, era } = req.body as {
    months?: { name: string; days: number }[];
    weekdays?: { name: string }[];
    era?: string;
  };
  if (months) {
    db.prepare("DELETE FROM setting_calendar_months WHERE setting_id = ?").run(req.params.id);
    const insert = db.prepare(
      "INSERT INTO setting_calendar_months (setting_id, position, name, days) VALUES (?, ?, ?, ?)"
    );
    months.forEach((m, i) => insert.run(req.params.id, i + 1, m.name, m.days || 30));
  }
  if (weekdays) {
    db.prepare("DELETE FROM setting_calendar_weekdays WHERE setting_id = ?").run(req.params.id);
    const insert = db.prepare(
      "INSERT INTO setting_calendar_weekdays (setting_id, position, name) VALUES (?, ?, ?)"
    );
    weekdays.forEach((w, i) => insert.run(req.params.id, i + 1, w.name));
  }
  if (era !== undefined) {
    db.prepare("UPDATE settings SET calendar_era = ? WHERE id = ?").run(era, req.params.id);
  }
  res.json(getCalendar(req.params.id));
});

const SETTING_IMPORTANT_DATES = `SELECT d.*, b.name as owner_name FROM important_dates d
       JOIN setting_beings b ON b.id = d.owner_id AND d.owner_type = 'being'
       WHERE b.setting_id = @setting_id AND b.archived_at IS NULL
       UNION ALL
       SELECT d.*, c.name as owner_name FROM important_dates d
       JOIN setting_communities c ON c.id = d.owner_id AND d.owner_type = 'community'
       WHERE c.setting_id = @setting_id AND c.archived_at IS NULL
       UNION ALL
       SELECT d.*, l.name as owner_name FROM important_dates d
       JOIN setting_locations l ON l.id = d.owner_id AND d.owner_type = 'location'
       WHERE l.setting_id = @setting_id AND l.archived_at IS NULL
       UNION ALL
       SELECT d.*, NULL as owner_name FROM important_dates d
       WHERE d.owner_type = 'setting' AND d.owner_id = @setting_id`;

// Даты сеттинга и его сущностей видны и в календаре сеттинга, и в кампаниях.
settingsRouter.get("/:id/important-dates", (req, res) => {
  res.json(db.prepare(SETTING_IMPORTANT_DATES).all({ setting_id: req.params.id }));
});

settingsRouter.post("/:id/important-dates", (req, res) => {
  const { owner_type, owner_id, title, description, date_type, color, recurrence, year, month, day, custom_rule } = req.body;
  if (!title?.trim() || day == null) {
    return res.status(400).json({ error: "title and day are required" });
  }
  const safeOwnerType = owner_type || "setting";
  // Общесеттинговая дата принадлежит ЭТОМУ сеттингу, а не «сеттингу вообще».
  // Раньше здесь стоял ноль, и выборка выше искала тоже по нулю — то есть
  // праздники одного мира показывались в календаре всех остальных, а уборка
  // сирот снесла бы их как принадлежащие несуществующему сеттингу №0.
  const safeOwnerId = safeOwnerType === "setting" ? Number(req.params.id) : (owner_id || 0);
  const info = db.prepare(
    `INSERT INTO important_dates (owner_type, owner_id, title, description, date_type, color, recurrence, year, month, day, custom_rule)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(safeOwnerType, safeOwnerId, title.trim(), description ?? "", date_type ?? "", color ?? "", recurrence ?? "once", year ?? null, month ?? null, day, custom_rule ?? "");
  res.status(201).json(db.prepare("SELECT * FROM important_dates WHERE id = ?").get(info.lastInsertRowid));
});

settingsRouter.put("/important-dates/:dateId", (req, res) => {
  const { title, description, date_type, color, recurrence, year, month, day, custom_rule } = req.body;
  db.prepare(
    `UPDATE important_dates SET
       title = COALESCE(?, title),
       description = COALESCE(?, description),
       date_type = COALESCE(?, date_type),
       color = COALESCE(?, color),
       recurrence = COALESCE(?, recurrence),
       year = ?,
       month = ?,
       day = COALESCE(?, day),
       custom_rule = COALESCE(?, custom_rule)
     WHERE id = ?`
  ).run(title ?? null, description ?? null, date_type ?? null, color ?? null, recurrence ?? null, year ?? null, month ?? null, day ?? null, custom_rule ?? null, req.params.dateId);
  res.json(db.prepare("SELECT * FROM important_dates WHERE id = ?").get(req.params.dateId));
});

settingsRouter.delete("/important-dates/:dateId", (req, res) => {
  db.prepare("DELETE FROM important_dates WHERE id = ?").run(req.params.dateId);
  res.json({ ok: true });
});

function settingHasGallery(settingId: number, viewerId: number): boolean {
  if (db.prepare("SELECT 1 FROM albums WHERE setting_id = ? LIMIT 1").get(settingId)) return true;

  const resources = db.prepare(`
    SELECT r.category, r.type, r.file_path, r.link_url, r.name FROM resources r
    WHERE r.scope = 'setting' AND r.archived_at IS NULL AND r.type <> 'statblock_template'
      AND (r.setting_id = @setting_id OR r.id IN (
        SELECT owner_id FROM resource_setting_links WHERE owner_type = 'resource' AND setting_id = @setting_id
      ))
      AND (r.type <> 'pdf_notes' OR EXISTS (
        SELECT 1 FROM pdf_note_documents d WHERE d.markdown_resource_id = r.id AND d.author_user_id = @viewer_id
      ))
  `).iterate({ setting_id: settingId, viewer_id: viewerId }) as Iterable<{
    category: string | null;
    type: string;
    file_path: string | null;
    link_url: string | null;
    name: string;
  }>;
  for (const resource of resources) {
    const fileUrl = resource.file_path && resource.type !== "pdf_notes"
      ? `/files/${encodeURIComponent(path.win32.basename(resource.file_path))}`
      : null;
    if (isGalleryResource(resource.category, fileUrl || resource.link_url || resource.name)) return true;
  }
  return false;
}

// Счётчики и наличие содержимого для полосы вкладок и «Обзора».
settingsRouter.get("/:id/counts", (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const count = (sql: string, ...params: unknown[]) => (db.prepare(sql).get(...params) as { n: number }).n;
  const events = count("SELECT COUNT(*) n FROM setting_calendar_events WHERE setting_id = ?", id);
  const hasChronicle = events > 0 || !!db.prepare(`
    SELECT 1 FROM setting_cycles WHERE setting_id = @setting_id AND campaign_id IS NULL
    UNION ALL SELECT 1 FROM setting_cycle_groups WHERE setting_id = @setting_id AND campaign_id IS NULL
    UNION ALL SELECT 1 FROM setting_calendar_eras WHERE setting_id = @setting_id AND campaign_id IS NULL
    UNION ALL SELECT 1 FROM setting_calendar_timelines WHERE setting_id = @setting_id AND campaign_id IS NULL
    UNION ALL SELECT 1 FROM (${SETTING_IMPORTANT_DATES})
    LIMIT 1
  `).get({ setting_id: id });
  const adventures = count(
    "SELECT COUNT(*) n FROM story_arcs WHERE setting_id = ? AND archived_at IS NULL AND campaign_id IS NULL AND parent_id IS NULL AND kind = 'adventure' AND is_default = 0",
    id
  );
  // Пустой служебный контейнер создаётся автоматически. Сцены в нём,
  // включая ещё не перенесённые старые сцены, считаются содержимым вкладки.
  const hasAdventures = adventures > 0 || !!db.prepare(`
    SELECT 1 FROM story_scenes s
    LEFT JOIN story_arcs a ON a.id = s.arc_id
    WHERE s.setting_id = ? AND s.archived_at IS NULL AND s.campaign_id IS NULL
      AND (s.arc_id IS NULL OR (a.is_default = 1 AND a.archived_at IS NULL AND a.campaign_id IS NULL))
    LIMIT 1
  `).get(id);
  res.json({
    places: count("SELECT COUNT(*) n FROM setting_locations WHERE setting_id = ? AND archived_at IS NULL", id),
    beings: count("SELECT COUNT(*) n FROM setting_beings WHERE setting_id = ? AND archived_at IS NULL", id),
    communities: count("SELECT COUNT(*) n FROM setting_communities WHERE setting_id = ? AND archived_at IS NULL", id),
    events,
    adventures,
    world: count("SELECT COUNT(*) n FROM setting_entries WHERE setting_id = ? AND category <> 'notes'", id),
    hasChronicle,
    hasAdventures,
    hasGallery: settingHasGallery(id, req.user!.id),
  });
});

settingsRouter.get("/:id/entities", (req, res) => {
  const beings = db.prepare("SELECT id, name FROM setting_beings WHERE setting_id = ? AND archived_at IS NULL ORDER BY name").all(req.params.id);
  const communities = db.prepare("SELECT id, name FROM setting_communities WHERE setting_id = ? AND archived_at IS NULL ORDER BY name").all(req.params.id);
  const locations = db.prepare("SELECT id, name FROM setting_locations WHERE setting_id = ? AND archived_at IS NULL ORDER BY name").all(req.params.id);
  res.json({ beings, communities, locations });
});

settingsRouter.get("/:id/date-types", (req, res) => {
  const rows = db.prepare(
    `SELECT DISTINCT date_type, color FROM important_dates WHERE date_type != '' AND date_type IS NOT NULL`
  ).all();
  res.json(rows);
});

// In-world calendar events owned by the setting itself ("Хроника мира"),
// created from the setting's calendar tab. Кампании этого сеттинга видят их
// живыми и могут только скрыть у себя (campaign_hidden_events).
settingsRouter.get("/:id/calendar-events", (req, res) => {
  const rows = db
    .prepare(
      `SELECT * FROM setting_calendar_events WHERE setting_id = ?
       ORDER BY important DESC, inworld_year, inworld_month, inworld_day`
    )
    .all(req.params.id);
  res.json(withEventSessions(rows as { id: number }[], "setting_event"));
});

// Одиночное событие — для его профиля. Участники и локации своей таблицы не
// заводят: они живут в общем графе (generic_links) со стороной setting_event,
// откуда их и берёт карточка «Участники и локации».
settingsRouter.get("/calendar-events/:eventId", (req, res) => {
  const event = db
    .prepare(
      `SELECT e.*, s.name as setting_name FROM setting_calendar_events e
       JOIN settings s ON s.id = e.setting_id
       WHERE e.id = ?`
    )
    .get(req.params.eventId) as Record<string, unknown> | undefined;
  if (!event) return res.status(404).json({ error: "not found" });
  res.json({ ...withAvatarUrl(event), sessions: eventSessions("setting_event", Number(req.params.eventId)) });
});

// When a setting-calendar event's description @-mentions a being/location/
// community, that date is also copied into the mentioned entity's own
// "Важные даты" list — tagged with source_event_id so re-saving the event
// (or deleting it) keeps that copy in sync instead of piling up duplicates.
const MENTION_RE = /\[\[(\w+):(\d+)\|[^\]]+\]\]/g;

function syncImportantDatesFromMentions(
  eventId: number,
  title: string,
  description: string,
  year: number,
  month: number,
  day: number
) {
  // C-P1-2: транзакция + лимит 100 уникальных упоминаний, чтобы половина не записалась
  const run = db.transaction(() => {
    db.prepare("DELETE FROM important_dates WHERE source_event_id = ?").run(eventId);
    const seen = new Set<string>();
    const insert = db.prepare(
      `INSERT INTO important_dates (owner_type, owner_id, title, recurrence, year, month, day, source_event_id)
        VALUES (?, ?, ?, 'once', ?, ?, ?, ?)`
    );
    for (const m of description.matchAll(MENTION_RE)) {
      if (seen.size >= 100) break;
      const type = m[1];
      const id = Number(m[2]);
      if (type !== "being" && type !== "location" && type !== "community") continue;
      const key = `${type}:${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      insert.run(type, id, title, year, month, day, eventId);
    }
  });
  run();
}

settingsRouter.post("/:id/calendar-events", (req, res) => {
  const {
    title, description, inworld_year, inworld_month, inworld_day, important,
    full_description, consequences,
  } = req.body as {
      title: string;
      description?: string;
      inworld_year: number;
      inworld_month: number;
      inworld_day: number;
      important?: boolean;
      full_description?: string;
      consequences?: string;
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
  // Кросс-валидация: день не больше длины месяца в календаре сеттинга.
  // Если календарь не настроен (нет месяцев) — пропускаем, длина диапазона уже проверена.
  const months = db.prepare("SELECT position, days FROM setting_calendar_months WHERE setting_id = ? ORDER BY position").all(req.params.id) as { position: number; days: number }[];
  if (months.length > 0) {
    const monthDef = months.find((mo) => mo.position === m);
    if (monthDef && d > monthDef.days) {
      return res.status(400).json({ error: `day ${d} exceeds ${monthDef.days} days in month ${monthDef.position}` });
    }
  }
  const newId = db.transaction(() =>
    insertSettingEvent(Number(req.params.id), {
      title: trimmedTitle,
      description: description ?? "",
      full_description: full_description ?? "",
      consequences: consequences ?? "",
      year: y,
      month: m,
      day: d,
      important: important === true,
    })
  )();
  res
    .status(201)
    .json(db.prepare("SELECT * FROM setting_calendar_events WHERE id = ?").get(newId));
});

/**
 * Событие мира с копиями в кампаниях сеттинга и важными датами упомянутых.
 * Звать внутри транзакции: всё это должно встать атомарно.
 */
function insertSettingEvent(
  settingId: number,
  e: { title: string; description: string; full_description?: string; consequences?: string; year: number; month: number; day: number; important: boolean }
): number {
  const status = defaultStatus(e.year, e.month, settingNow(settingId));
  const info = db
    .prepare(
      `INSERT INTO setting_calendar_events
         (setting_id, title, description, full_description, consequences,
          inworld_year, inworld_month, inworld_day, important, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      settingId,
      e.title,
      e.description,
      e.full_description ?? "",
      e.consequences ?? "",
      e.year,
      e.month,
      e.day,
      e.important ? 1 : 0,
      status
    );
  const newId = Number(info.lastInsertRowid);
  // Кампании видят событие живым (спека campaign-paper, Q28) — копий нет.
  syncImportantDatesFromMentions(newId, e.title, e.description, e.year, e.month, e.day);
  return newId;
}

settingsRouter.put("/calendar-events/:eventId", (req, res) => {
  const {
    title, description, inworld_year, inworld_month, inworld_day, important, visible_to_players,
    full_description, consequences, player_text,
  } = req.body as {
      title?: string;
      description?: string;
      inworld_year?: number;
      inworld_month?: number;
      inworld_day?: number;
      important?: boolean;
      visible_to_players?: boolean;
      full_description?: string;
      consequences?: string;
      // Игроцкий текст (Кабинет игрока, шаг 2): что Мастер рассказывает игрокам.
      player_text?: string;
    };
  if (title !== undefined && typeof title === "string" && title.trim().length === 0) {
    return res.status(400).json({ error: "title cannot be empty" });
  }
  if (title !== undefined && typeof title === "string" && title.trim().length > 200) {
    return res.status(400).json({ error: "title too long" });
  }
  if (description !== undefined && typeof description === "string" && description.length > 5000) {
    return res.status(400).json({ error: "description too long" });
  }
  if (player_text !== undefined && typeof player_text === "string" && player_text.length > 5000) {
    return res.status(400).json({ error: "player_text too long" });
  }
  for (const [k, v] of [["inworld_month", inworld_month], ["inworld_day", inworld_day]] as const) {
    if (v !== undefined && v !== null) {
      const n = Number(v);
      if (!Number.isFinite(n) || (k === "inworld_month" && (n < 1 || n > 36)) || (k === "inworld_day" && (n < 1 || n > 60))) {
        return res.status(400).json({ error: `invalid ${k}` });
      }
    }
  }
  const existing = db.prepare("SELECT id, setting_id FROM setting_calendar_events WHERE id = ?").get(req.params.eventId) as { id: number; setting_id: number } | undefined;
  if (!existing) return res.status(404).json({ error: "not found" });
  // Кросс-валидация: день не больше длины месяца в календаре сеттинга.
  if (inworld_month != null && inworld_day != null) {
    const mCheck = Number(inworld_month); const dCheck = Number(inworld_day);
    if (Number.isFinite(mCheck) && Number.isFinite(dCheck)) {
      const months = db.prepare("SELECT position, days FROM setting_calendar_months WHERE setting_id = ? ORDER BY position").all(existing.setting_id) as { position: number; days: number }[];
      if (months.length > 0) {
        const monthDef = months.find((mo) => mo.position === mCheck);
        if (monthDef && dCheck > monthDef.days) {
          return res.status(400).json({ error: `day ${dCheck} exceeds ${monthDef.days} days in month ${monthDef.position}` });
        }
      }
    }
  }
  db.prepare(
    `UPDATE setting_calendar_events SET
       title = COALESCE(?, title),
       description = COALESCE(?, description),
       inworld_year = COALESCE(?, inworld_year),
       inworld_month = COALESCE(?, inworld_month),
       inworld_day = COALESCE(?, inworld_day),
       important = COALESCE(?, important),
       visible_to_players = COALESCE(?, visible_to_players),
       full_description = COALESCE(?, full_description),
       consequences = COALESCE(?, consequences),
       player_text = COALESCE(?, player_text)
     WHERE id = ?`
  ).run(
    title !== undefined ? (title === null ? null : String(title).trim() || null) : null,
    description ?? null,
    inworld_year ?? null,
    inworld_month ?? null,
    inworld_day ?? null,
    important === undefined ? null : important === true ? 1 : 0,
    visible_to_players === undefined ? null : visible_to_players === true ? 1 : 0,
    full_description ?? null,
    consequences ?? null,
    player_text ?? null,
    req.params.eventId
  );
  // Точность, конец периода, статус и «чем отменилось» — отдельным патчем:
  // конец периода надо уметь СНЯТЬ, а COALESCE не отличает «не передали» от
  // «очистили».
  const time = timePatch(req.body as Record<string, unknown>);
  if (time.sets.length > 0) {
    db.prepare(`UPDATE setting_calendar_events SET ${time.sets.join(", ")} WHERE id = ?`).run(
      ...time.values,
      req.params.eventId
    );
  }
  const updated = db
    .prepare("SELECT * FROM setting_calendar_events WHERE id = ?")
    .get(req.params.eventId) as {
    id: number;
    title: string;
    description: string;
    inworld_year: number;
    inworld_month: number;
    inworld_day: number;
  };
  syncImportantDatesFromMentions(
    updated.id,
    updated.title,
    updated.description,
    updated.inworld_year,
    updated.inworld_month,
    updated.inworld_day
  );
  res.json(updated);
});

// ------------------------------------------------------------- циклы

// Обобщённый цикл сеттинга: «каждые N дней, начиная с такой-то даты», с
// необязательными именованными точками внутри. Приложению не нужно знать, что
// такое луна: ему нужно считать «каждые N дней» и подписывать точки — тогда
// та же механика берёт приливы, ярмарку раз в десять дней и смену стражи.

// Циклы кампании (разбор 2026-10-02, Q9–Q13): `?campaign=` добавляет к циклам
// сеттинга циклы этой кампании; без него — только циклы сеттинга. Кампания,
// переехавшая в другой сеттинг, своих циклов там не увидит.
// ponytail: циклы кампании привязаны и к сеттингу; перенос кампании их не тащит.
function campaignOf(raw: unknown, settingId: number): number | null | "foreign" {
  if (raw == null || raw === "") return null;
  const id = Number(raw);
  const row = db.prepare("SELECT setting_id FROM campaigns WHERE id = ?").get(id) as { setting_id: number | null } | undefined;
  return row && row.setting_id === settingId ? id : "foreign";
}

const CYCLE_SCOPE = "setting_id = ? AND (campaign_id IS NULL OR campaign_id = ?)";

settingsRouter.get("/:id/cycles", (req, res) => {
  const settingId = Number(req.params.id);
  const campaignId = campaignOf(req.query.campaign, settingId);
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  const cycles = db
    .prepare(`SELECT * FROM setting_cycles WHERE ${CYCLE_SCOPE} ORDER BY campaign_id IS NOT NULL, position, id`)
    .all(settingId, campaignId) as { id: number }[];
  const points = db.prepare(
    "SELECT * FROM setting_cycle_points WHERE cycle_id = ? ORDER BY day_offset, position, id"
  );
  res.json(cycles.map((c) => ({ ...c, points: points.all(c.id) })));
});

settingsRouter.post("/:id/cycles", (req, res) => {
  const { name, period_days, anchor_year, anchor_month, anchor_day, campaign_id } = req.body as {
    name?: string;
    period_days?: number;
    anchor_year?: number;
    anchor_month?: number;
    anchor_day?: number;
    campaign_id?: number | null;
  };
  if (!name?.trim() || !period_days || period_days < 1) {
    return res.status(400).json({ error: "нужны название и период в днях" });
  }
  const campaignId = campaignOf(campaign_id, Number(req.params.id));
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  const position =
    ((db.prepare("SELECT MAX(position) m FROM setting_cycles WHERE setting_id = ?").get(req.params.id) as {
      m: number | null;
    }).m ?? -1) + 1;
  const info = db
    .prepare(
      `INSERT INTO setting_cycles (setting_id, name, period_days, anchor_year, anchor_month, anchor_day, position, campaign_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.params.id,
      name.trim(),
      Math.round(period_days),
      anchor_year ?? 1,
      anchor_month ?? 1,
      anchor_day ?? 1,
      position,
      campaignId
    );
  res.status(201).json(db.prepare("SELECT * FROM setting_cycles WHERE id = ?").get(info.lastInsertRowid));
});

settingsRouter.put("/cycles/:cycleId", (req, res) => {
  const { name, period_days, anchor_year, anchor_month, anchor_day } = req.body as Record<
    string,
    unknown
  >;
  db.prepare(
    `UPDATE setting_cycles SET
       name = COALESCE(?, name),
       period_days = COALESCE(?, period_days),
       anchor_year = COALESCE(?, anchor_year),
       anchor_month = COALESCE(?, anchor_month),
       anchor_day = COALESCE(?, anchor_day)
     WHERE id = ?`
  ).run(
    name === undefined ? null : String(name).trim(),
    period_days === undefined ? null : Math.max(1, Math.round(Number(period_days))),
    anchor_year === undefined ? null : Number(anchor_year),
    anchor_month === undefined ? null : Number(anchor_month),
    anchor_day === undefined ? null : Number(anchor_day),
    req.params.cycleId
  );
  res.json(db.prepare("SELECT * FROM setting_cycles WHERE id = ?").get(req.params.cycleId));
});

// Q13: цикл, придуманный в игре, становится частью мира — его видят все
// кампании сеттинга. Членство в группах кампании остаётся.
settingsRouter.post("/cycles/:cycleId/to-setting", (req, res) => {
  const info = db.prepare("UPDATE setting_cycles SET campaign_id = NULL WHERE id = ?").run(req.params.cycleId);
  if (info.changes === 0) return res.status(404).json({ error: "not found" });
  res.json(db.prepare("SELECT * FROM setting_cycles WHERE id = ?").get(req.params.cycleId));
});

settingsRouter.delete("/cycles/:cycleId", (req, res) => {
  db.prepare("DELETE FROM setting_cycles WHERE id = ?").run(req.params.cycleId);
  res.json({ ok: true });
});

// День за пределами оборота — почти наверняка опечатка, и молча свернуть его
// по модулю значило бы поставить точку не туда, где Мастер её ждёт. Конец
// необязателен (null — отметка одного дня); меньше начала — через конец оборота.
function cycleDayError(day: unknown, period: number, optional: boolean): string | null {
  if (optional && day === null) return null;
  const n = Number(day);
  return Number.isInteger(n) && n >= 0 && n < period ? null : `день должен быть от 0 до ${period - 1}`;
}

settingsRouter.post("/cycles/:cycleId/points", (req, res) => {
  const { name, day_offset, day_end = null, color = null } = req.body as { name?: string; day_offset?: number; day_end?: number | null; color?: unknown };
  if (!validCyclePointColor(color)) return res.status(400).json({ error: "unknown cycle point color" });
  if (!name?.trim() || day_offset == null) {
    return res.status(400).json({ error: "нужны название и день внутри оборота" });
  }
  const cycle = db.prepare("SELECT period_days FROM setting_cycles WHERE id = ?").get(req.params.cycleId) as
    | { period_days: number }
    | undefined;
  if (!cycle) return res.status(404).json({ error: "not found" });
  const error = cycleDayError(day_offset, cycle.period_days, false) ?? cycleDayError(day_end, cycle.period_days, true);
  if (error) return res.status(400).json({ error });
  const info = db
    .prepare("INSERT INTO setting_cycle_points (cycle_id, name, day_offset, day_end, color) VALUES (?, ?, ?, ?, ?)")
    .run(req.params.cycleId, name.trim(), Number(day_offset), day_end === null ? null : Number(day_end), color);
  res.status(201).json(db.prepare("SELECT * FROM setting_cycle_points WHERE id = ?").get(info.lastInsertRowid));
});

settingsRouter.put("/cycle-points/:pointId", (req, res) => {
  const point = db
    .prepare("SELECT p.*, c.period_days FROM setting_cycle_points p JOIN setting_cycles c ON c.id = p.cycle_id WHERE p.id = ?")
    .get(req.params.pointId) as { name: string; day_offset: number; day_end: number | null; color: string | null; period_days: number } | undefined;
  if (!point) return res.status(404).json({ error: "not found" });
  const body = req.body as { name?: string; day_offset?: number; day_end?: number | null; color?: unknown };
  const color = body.color === undefined ? point.color : body.color;
  if (!validCyclePointColor(color)) return res.status(400).json({ error: "unknown cycle point color" });
  const next = {
    name: body.name !== undefined ? String(body.name).trim() : point.name,
    day_offset: body.day_offset !== undefined ? body.day_offset : point.day_offset,
    day_end: body.day_end !== undefined ? body.day_end : point.day_end,
  };
  if (!next.name) return res.status(400).json({ error: "нужно название" });
  const error = cycleDayError(next.day_offset, point.period_days, false) ?? cycleDayError(next.day_end, point.period_days, true);
  if (error) return res.status(400).json({ error });
  db.prepare("UPDATE setting_cycle_points SET name = ?, day_offset = ?, day_end = ?, color = ? WHERE id = ?").run(
    next.name,
    Number(next.day_offset),
    next.day_end === null ? null : Number(next.day_end),
    color,
    req.params.pointId
  );
  res.json(db.prepare("SELECT * FROM setting_cycle_points WHERE id = ?").get(req.params.pointId));
});

settingsRouter.delete("/cycle-points/:pointId", (req, res) => {
  db.prepare("DELETE FROM setting_cycle_points WHERE id = ?").run(req.params.pointId);
  res.json({ ok: true });
});

// Группы циклов (разбор 2026-10-02, Q23): многие-ко-многим — луна может быть
// и в «Небе», и в «Приливах». Группа — только фильтр панели циклов в Хронике.

function cycleGroupOut(id: number | bigint) {
  const group = db.prepare("SELECT id, name, position, campaign_id FROM setting_cycle_groups WHERE id = ?").get(id) as
    | { id: number; name: string; position: number; campaign_id: number | null }
    | undefined;
  if (!group) return undefined;
  const members = db.prepare("SELECT cycle_id FROM setting_cycle_group_members WHERE group_id = ? ORDER BY cycle_id").all(id) as { cycle_id: number }[];
  return { ...group, cycle_ids: members.map((m) => m.cycle_id) };
}

// Чужие циклы молча отбрасываются: группа берёт только видимые её владельцу —
// циклы сеттинга, а группа кампании ещё и циклы этой кампании (Q12).
function setCycleGroupMembers(groupId: number | bigint, settingId: number, campaignId: number | null, cycleIds: unknown) {
  if (!Array.isArray(cycleIds)) return;
  const own = new Set(
    (db.prepare(`SELECT id FROM setting_cycles WHERE ${CYCLE_SCOPE}`).all(settingId, campaignId) as { id: number }[]).map((c) => c.id)
  );
  db.prepare("DELETE FROM setting_cycle_group_members WHERE group_id = ?").run(groupId);
  const insert = db.prepare("INSERT OR IGNORE INTO setting_cycle_group_members (group_id, cycle_id) VALUES (?, ?)");
  for (const id of cycleIds.map(Number)) if (own.has(id)) insert.run(groupId, id);
}

settingsRouter.get("/:id/cycle-groups", (req, res) => {
  const settingId = Number(req.params.id);
  const campaignId = campaignOf(req.query.campaign, settingId);
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  const groups = db
    .prepare(`SELECT id FROM setting_cycle_groups WHERE ${CYCLE_SCOPE} ORDER BY campaign_id IS NOT NULL, position, id`)
    .all(settingId, campaignId) as { id: number }[];
  res.json(groups.map((g) => cycleGroupOut(g.id)));
});

settingsRouter.post("/:id/cycle-groups", (req, res) => {
  const { name, cycle_ids, campaign_id } = req.body as { name?: string; cycle_ids?: unknown; campaign_id?: number | null };
  if (!name?.trim()) return res.status(400).json({ error: "нужно название группы" });
  const settingId = Number(req.params.id);
  if (!db.prepare("SELECT 1 FROM settings WHERE id = ?").get(settingId)) return res.status(404).json({ error: "not found" });
  const campaignId = campaignOf(campaign_id, settingId);
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  const id = db.transaction(() => {
    const position =
      ((db.prepare("SELECT MAX(position) m FROM setting_cycle_groups WHERE setting_id = ?").get(settingId) as { m: number | null }).m ?? -1) + 1;
    const groupId = db
      .prepare("INSERT INTO setting_cycle_groups (setting_id, name, position, campaign_id) VALUES (?, ?, ?, ?)")
      .run(settingId, name.trim(), position, campaignId).lastInsertRowid;
    setCycleGroupMembers(groupId, settingId, campaignId, cycle_ids);
    return groupId;
  })();
  res.status(201).json(cycleGroupOut(id));
});

settingsRouter.put("/cycle-groups/:groupId", (req, res) => {
  const { name, cycle_ids } = req.body as { name?: unknown; cycle_ids?: unknown };
  const group = db.prepare("SELECT setting_id, campaign_id FROM setting_cycle_groups WHERE id = ?").get(req.params.groupId) as
    | { setting_id: number; campaign_id: number | null }
    | undefined;
  if (!group) return res.status(404).json({ error: "not found" });
  if (name !== undefined && !String(name).trim()) return res.status(400).json({ error: "нужно название группы" });
  db.transaction(() => {
    if (name !== undefined) db.prepare("UPDATE setting_cycle_groups SET name = ? WHERE id = ?").run(String(name).trim(), req.params.groupId);
    setCycleGroupMembers(Number(req.params.groupId), group.setting_id, group.campaign_id, cycle_ids);
  })();
  res.json(cycleGroupOut(Number(req.params.groupId)));
});

settingsRouter.delete("/cycle-groups/:groupId", (req, res) => {
  db.prepare("DELETE FROM setting_cycle_groups WHERE id = ?").run(req.params.groupId);
  res.json({ ok: true });
});

settingsRouter.delete("/calendar-events/:eventId", (req, res) => {
  db.transaction(() => deleteSettingEvent(Number(req.params.eventId)))();
  res.json({ ok: true });
});

type EventKey = { setting_id: number; title: string; inworld_year: number; inworld_month: number; inworld_day: number };
const eventKey = (eventId: number) =>
  db.prepare("SELECT setting_id, title, inworld_year, inworld_month, inworld_day FROM setting_calendar_events WHERE id = ?").get(eventId) as EventKey | undefined;

/** Снимает событие со всем, что на нём держится. Звать внутри транзакции. */
function deleteSettingEvent(eventId: number) {
  db.prepare("DELETE FROM setting_calendar_events WHERE id = ?").run(eventId);
  db.prepare(`DELETE FROM generic_links WHERE (from_type = 'setting_event' AND from_id = ?) OR (to_type = 'setting_event' AND to_id = ?)`).run(eventId, eventId);
  db.prepare("DELETE FROM important_dates WHERE source_event_id = ?").run(eventId);
  // Копий в кампаниях больше нет (спека campaign-paper, Q28): скрытия у
  // кампаний уходят каскадом.
}

// Повторяющееся ⇄ обычное событие (разбор 2026-10-02, Q1–Q7): перенос между
// таблицами, модель не меняется. Что уйдёт — окно спрашивает заранее.

/** Что держится на событии и уйдёт вместе с ним при переносе. */
settingsRouter.get("/calendar-events/:eventId/footprint", (req, res) => {
  const id = Number(req.params.eventId);
  const event = eventKey(id);
  if (!event) return res.status(404).json({ error: "not found" });
  const n = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  res.json({
    links: n(`SELECT COUNT(*) n FROM generic_links WHERE (from_type = 'setting_event' AND from_id = ?) OR (to_type = 'setting_event' AND to_id = ?)`, id, id),
    // Копий в кампаниях больше нет (спека campaign-paper, Q28) — поле для старых клиентов.
    campaign_copies: 0,
    mention_dates: n("SELECT COUNT(*) n FROM important_dates WHERE source_event_id = ?", id),
  });
});

settingsRouter.post("/calendar-events/:eventId/to-recurring", (req, res) => {
  const { recurrence, day } = req.body as { recurrence?: string; day?: number };
  if (recurrence !== "annual" && recurrence !== "monthly" && recurrence !== "weekly") {
    return res.status(400).json({ error: "повтор: annual, monthly или weekly" });
  }
  const event = db.prepare("SELECT * FROM setting_calendar_events WHERE id = ?").get(req.params.eventId) as
    | { id: number; setting_id: number; title: string; description: string; inworld_month: number; inworld_day: number; date_precision: string | null; inworld_year_end: number | null }
    | undefined;
  if (!event) return res.status(404).json({ error: "not found" });
  // Q7: повторять неточное или растянутое не по чему.
  if ((event.date_precision ?? "day") !== "day") return res.status(400).json({ error: "уточните дату до дня" });
  if (event.inworld_year_end != null) return res.status(400).json({ error: "уберите конец периода" });
  // День недели знает клиент (дни недели и их порядок — его календарь).
  const weekday = Number(day);
  if (recurrence === "weekly" && !Number.isInteger(weekday)) return res.status(400).json({ error: "нужен день недели" });
  const dateId = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO important_dates (owner_type, owner_id, title, description, recurrence, year, month, day)
         VALUES ('setting', ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(event.setting_id, event.title, event.description ?? "", recurrence, recurrence === "annual" ? event.inworld_month : null, recurrence === "weekly" ? weekday : event.inworld_day);
    deleteSettingEvent(event.id);
    return info.lastInsertRowid;
  })();
  res.status(201).json(db.prepare("SELECT * FROM important_dates WHERE id = ?").get(dateId));
});

// Владелец важной даты — существо, место или сообщество; таблицы из реестра видов.
const OWNER_TABLES: Record<string, string> = Object.fromEntries(
  (["being", "location", "community"] as const).map((k) => [k, requireKind(k).table])
);

settingsRouter.post("/:id/important-dates/:dateId/to-event", (req, res) => {
  const settingId = Number(req.params.id);
  // Название и описание — из окна, если их поправили перед переносом.
  const { year, month, day, title, description: text } = req.body as { year?: number; month?: number; day?: number; title?: string; description?: string };
  const y = Number(year), m = Number(month), d = Number(day);
  if (![y, m, d].every(Number.isInteger) || m < 1 || d < 1) return res.status(400).json({ error: "нужна дата события" });
  const date = db.prepare("SELECT * FROM important_dates WHERE id = ?").get(req.params.dateId) as
    | { id: number; owner_type: string; owner_id: number; title: string; description: string | null }
    | undefined;
  if (!date) return res.status(404).json({ error: "not found" });
  // Дата должна принадлежать этому сеттингу — самому или его сущности.
  const owner =
    date.owner_type === "setting"
      ? { setting_id: date.owner_id, name: null as string | null }
      : OWNER_TABLES[date.owner_type]
        ? (db.prepare(`SELECT setting_id, name FROM ${OWNER_TABLES[date.owner_type]} WHERE id = ?`).get(date.owner_id) as { setting_id: number; name: string } | undefined)
        : undefined;
  if (!owner || owner.setting_id !== settingId) return res.status(404).json({ error: "not found" });
  // Q5: владелец-сущность остаётся упоминанием в описании.
  const mention = owner.name ? `[[${date.owner_type}:${date.owner_id}|${owner.name.replace(/[\]|]/g, "")}]]` : "";
  const description = [(typeof text === "string" ? text : date.description)?.trim(), mention].filter(Boolean).join("\n\n");
  const eventId = db.transaction(() => {
    const id = insertSettingEvent(settingId, { title: title?.trim() || date.title, description, year: y, month: m, day: d, important: false });
    db.prepare("DELETE FROM important_dates WHERE id = ?").run(date.id);
    return id;
  })();
  res.status(201).json(db.prepare("SELECT * FROM setting_calendar_events WHERE id = ?").get(eventId));
});

// Эпохи for grouping the Хроника мира event list (Эпоха > Столетие >
// Десятилетие > Года > События) — an era spans from its own start_year up
// to the next era's start_year (by ascending start_year), so ordering alone
// defines the ranges without a redundant end_year column.
function calendarOwnerError(table: "setting_calendar_eras" | "setting_calendar_timelines", id: string, rawCampaign: unknown): string | null {
  const row = db.prepare(`SELECT setting_id, campaign_id FROM ${table} WHERE id = ?`).get(id) as { setting_id: number; campaign_id: number | null } | undefined;
  if (!row) return "not found";
  const context = campaignOf(rawCampaign, row.setting_id);
  return context === "foreign" || row.campaign_id !== context ? "Эта запись доступна здесь только для чтения" : null;
}

function validEraTimeline(settingId: number, campaignId: number | null, timelineId: unknown): boolean {
  if (timelineId == null) return true;
  return !!db.prepare(`SELECT 1 FROM setting_calendar_timelines WHERE id = ? AND ${CYCLE_SCOPE}`).get(timelineId, settingId, campaignId);
}

// Эпохи кампании — как циклы: `?campaign=` добавляет её свои к эпохам сеттинга.
settingsRouter.get("/:id/calendar-eras", (req, res) => {
  const settingId = Number(req.params.id);
  const campaignId = campaignOf(req.query.campaign, settingId);
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  const rows = db
    .prepare(`SELECT * FROM setting_calendar_eras WHERE ${CYCLE_SCOPE} ORDER BY start_year`)
    .all(settingId, campaignId);
  res.json(rows);
});

settingsRouter.post("/:id/calendar-eras", (req, res) => {
  const { name, start_year, timeline_id, campaign_id } = req.body as { name: string; start_year: number; timeline_id?: number | null; campaign_id?: number | null };
  if (!name || start_year == null) return res.status(400).json({ error: "name and start_year are required" });
  const campaignId = campaignOf(campaign_id, Number(req.params.id));
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  if (!validEraTimeline(Number(req.params.id), campaignId, timeline_id)) return res.status(400).json({ error: "Таймлайн не принадлежит кампании или её сеттингу" });
  const info = db
    .prepare("INSERT INTO setting_calendar_eras (setting_id, name, start_year, timeline_id, campaign_id) VALUES (?, ?, ?, ?, ?)")
    .run(req.params.id, name, start_year, timeline_id ?? null, campaignId);
  res.status(201).json(db.prepare("SELECT * FROM setting_calendar_eras WHERE id = ?").get(info.lastInsertRowid));
});

settingsRouter.put("/calendar-eras/:eraId", (req, res) => {
  const ownerError = calendarOwnerError("setting_calendar_eras", req.params.eraId, req.query.campaign);
  if (ownerError) return res.status(ownerError === "not found" ? 404 : 403).json({ error: ownerError });
  const { name, start_year, timeline_id } = req.body as { name?: string; start_year?: number; timeline_id?: number | null };
  const owner = db.prepare("SELECT setting_id, campaign_id FROM setting_calendar_eras WHERE id = ?").get(req.params.eraId) as { setting_id: number; campaign_id: number | null };
  if (!validEraTimeline(owner.setting_id, owner.campaign_id, timeline_id)) return res.status(400).json({ error: "Таймлайн не принадлежит кампании или её сеттингу" });
  db.prepare("UPDATE setting_calendar_eras SET name = COALESCE(?, name), start_year = COALESCE(?, start_year), timeline_id = CASE WHEN ? THEN ? ELSE timeline_id END WHERE id = ?").run(
    name ?? null,
    start_year ?? null,
    timeline_id !== undefined ? 1 : 0,
    timeline_id ?? null,
    req.params.eraId
  );
  res.json(db.prepare("SELECT * FROM setting_calendar_eras WHERE id = ?").get(req.params.eraId));
});

settingsRouter.delete("/calendar-eras/:eraId", (req, res) => {
  const ownerError = calendarOwnerError("setting_calendar_eras", req.params.eraId, req.query.campaign);
  if (ownerError) return res.status(ownerError === "not found" ? 404 : 403).json({ error: ownerError });
  db.prepare("DELETE FROM setting_calendar_eras WHERE id = ?").run(req.params.eraId);
  res.json({ ok: true });
});

settingsRouter.get("/:id/calendar-timelines", (req, res) => {
  const settingId = Number(req.params.id);
  const campaignId = campaignOf(req.query.campaign, settingId);
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  res.json(db.prepare(`SELECT * FROM setting_calendar_timelines WHERE ${CYCLE_SCOPE} ORDER BY position, id`).all(settingId, campaignId));
});

settingsRouter.post("/:id/calendar-timelines", (req, res) => {
  const { name, campaign_id } = req.body as { name: string; campaign_id?: number | null };
  if (typeof name !== "string" || !name.trim()) return res.status(400).json({ error: "name is required" });
  const settingId = Number(req.params.id);
  const campaignId = campaignOf(campaign_id, settingId);
  if (campaignId === "foreign") return res.status(400).json({ error: "кампания не из этого сеттинга" });
  const maxPos = db.prepare("SELECT COALESCE(MAX(position), -1) as p FROM setting_calendar_timelines WHERE setting_id = ?").get(settingId) as { p: number };
  const info = db.prepare("INSERT INTO setting_calendar_timelines (setting_id, name, position, campaign_id) VALUES (?, ?, ?, ?)")
    .run(settingId, name.trim(), maxPos.p + 1, campaignId);
  res.status(201).json(db.prepare("SELECT * FROM setting_calendar_timelines WHERE id = ?").get(info.lastInsertRowid));
});

settingsRouter.put("/calendar-timelines/:timelineId", (req, res) => {
  const ownerError = calendarOwnerError("setting_calendar_timelines", req.params.timelineId, req.query.campaign);
  if (ownerError) return res.status(ownerError === "not found" ? 404 : 403).json({ error: ownerError });
  const { name, position } = req.body as { name?: string; position?: number };
  db.prepare("UPDATE setting_calendar_timelines SET name = COALESCE(?, name), position = COALESCE(?, position) WHERE id = ?").run(
    name ?? null,
    position ?? null,
    req.params.timelineId
  );
  res.json(db.prepare("SELECT * FROM setting_calendar_timelines WHERE id = ?").get(req.params.timelineId));
});

settingsRouter.delete("/calendar-timelines/:timelineId", (req, res) => {
  const ownerError = calendarOwnerError("setting_calendar_timelines", req.params.timelineId, req.query.campaign);
  if (ownerError) return res.status(ownerError === "not found" ? 404 : 403).json({ error: ownerError });
  db.prepare("UPDATE setting_calendar_eras SET timeline_id = NULL WHERE timeline_id = ?").run(req.params.timelineId);
  db.prepare("DELETE FROM setting_calendar_timelines WHERE id = ?").run(req.params.timelineId);
  res.json({ ok: true });
});

settingsRouter.put("/:id/pinned-calendar", (req, res) => {
  const { year, month } = req.body as { year: number | null; month: number | null };
  db.prepare("UPDATE settings SET pinned_calendar_year = ?, pinned_calendar_month = ? WHERE id = ?").run(
    year ?? null,
    month ?? null,
    req.params.id
  );
  res.json({ pinned_calendar_year: year ?? null, pinned_calendar_month: month ?? null });
});

settingsRouter.post("/:id/background", upload.single("file"), async (req, res) => {
  const setting = db
    .prepare("SELECT folder_path, background_image_path FROM settings WHERE id = ?")
    .get(req.params.id) as { folder_path: string; background_image_path: string | null } | undefined;
  if (!setting) return res.status(404).json({ error: "not found" });
  if (!req.file) return res.status(400).json({ error: "file is required" });

  const rawExt = path.extname(req.file.originalname).toLowerCase() || ".jpg";
  if (!ALLOWED_IMAGE_EXTS.has(rawExt)) { cleanupFile(req.file); return res.status(400).json({ error: "Недопустимое расширение файла" }); }
  const ext = rawExt;
  const target = path.join(setting.folder_path, `background${ext}`);
  try { await writeReplacingOldFile(target, getFileBuffer(req.file), setting.background_image_path, "background"); } finally { cleanupFile(req.file); }

  db.prepare("UPDATE settings SET background_image_path = ? WHERE id = ?").run(
    target,
    req.params.id
  );
  res.json(withBgUrl({ background_image_path: target }));
});

settingsRouter.post("/:id/thumbnail", upload.single("file"), async (req, res) => {
  const setting = db
    .prepare("SELECT folder_path, thumbnail_image_path FROM settings WHERE id = ?")
    .get(req.params.id) as { folder_path: string; thumbnail_image_path: string | null } | undefined;
  if (!setting) return res.status(404).json({ error: "not found" });
  if (!req.file) return res.status(400).json({ error: "file is required" });

  const rawExt = path.extname(req.file.originalname).toLowerCase() || ".jpg";
  if (!ALLOWED_IMAGE_EXTS.has(rawExt)) { cleanupFile(req.file); return res.status(400).json({ error: "Недопустимое расширение файла" }); }
  const ext = rawExt;
  const target = path.join(setting.folder_path, `thumbnail${ext}`);
  try { await writeReplacingOldFile(target, getFileBuffer(req.file), setting.thumbnail_image_path, "thumbnail"); } finally { cleanupFile(req.file); }

  db.prepare("UPDATE settings SET thumbnail_image_path = ? WHERE id = ?").run(
    target,
    req.params.id
  );
  res.json(withBgUrl({ thumbnail_image_path: target }));
});

// Слоты «Фон профиля» и «Обложка» берут картинку из галереи сеттинга
// (разбор профиля сеттинга, Q12/Q28): файл копируется, ресурс остаётся в
// галерее, как был.
settingsRouter.post("/:id/:kind(background|thumbnail)/from-resource", async (req, res) => {
  const kind = req.params.kind as "background" | "thumbnail";
  const column = kind === "background" ? "background_image_path" : "thumbnail_image_path";
  const setting = db
    .prepare(`SELECT folder_path, ${column} AS current FROM settings WHERE id = ?`)
    .get(req.params.id) as { folder_path: string; current: string | null } | undefined;
  if (!setting) return res.status(404).json({ error: "not found" });
  const resource = db
    .prepare("SELECT file_path FROM resources WHERE id = ? AND archived_at IS NULL")
    .get(Number((req.body as { resource_id?: unknown }).resource_id)) as { file_path: string | null } | undefined;
  if (!resource?.file_path) return res.status(400).json({ error: "У ресурса нет файла" });
  const source = vaultAbs(resource.file_path);
  const ext = path.extname(source).toLowerCase();
  if (!isVaultPath(source) || !fs.existsSync(source) || !ALLOWED_IMAGE_EXTS.has(ext))
    return res.status(400).json({ error: "Файл ресурса недоступен или не картинка" });
  const target = path.join(setting.folder_path, `${kind}${ext}`);
  await writeReplacingOldFile(target, fs.readFileSync(source), setting.current, kind);
  db.prepare(`UPDATE settings SET ${column} = ? WHERE id = ?`).run(target, req.params.id);
  res.json(withBgUrl(kind === "background" ? { background_image_path: target } : { thumbnail_image_path: target }));
});

settingsRouter.delete("/:id/background", (req, res) => {
  const setting = db.prepare("SELECT background_image_path FROM settings WHERE id = ?").get(req.params.id) as
    | { background_image_path: string | null }
    | undefined;
  if (!setting) return res.status(404).json({ error: "not found" });
  if (setting.background_image_path) {
    try {
      const abs = path.resolve(vaultAbs(setting.background_image_path));
      const root = path.resolve(VAULT_ROOT);
      if (abs !== root && abs.startsWith(root + path.sep) && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {}
    db.prepare("UPDATE settings SET background_image_path = NULL WHERE id = ?").run(req.params.id);
  }
  res.json({ ok: true });
});

settingsRouter.delete("/:id/thumbnail", (req, res) => {
  const setting = db.prepare("SELECT thumbnail_image_path FROM settings WHERE id = ?").get(req.params.id) as
    | { thumbnail_image_path: string | null }
    | undefined;
  if (!setting) return res.status(404).json({ error: "not found" });
  if (setting.thumbnail_image_path) {
    try {
      const abs = path.resolve(vaultAbs(setting.thumbnail_image_path));
      const root = path.resolve(VAULT_ROOT);
      if (abs !== root && abs.startsWith(root + path.sep) && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {}
    db.prepare("UPDATE settings SET thumbnail_image_path = NULL WHERE id = ?").run(req.params.id);
  }
  res.json({ ok: true });
});

settingsRouter.put("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM settings WHERE id = ?")
    .get(req.params.id) as { folder_path: string; name: string; passport: string } | undefined;
  if (!existing) return res.status(404).json({ error: "not found" });
  const { name, description, code, genres, passport } = req.body as {
    name?: string;
    description?: string;
    code?: string;
    genres?: { genre: string; subgenre?: string }[];
    passport?: import("../services/settingWorld").Passport;
  };
  if (passport?.world_folders !== undefined && !parsePassport(JSON.stringify(passport)).world_folders) {
    return res.status(400).json({ error: "Проверьте категории мира" });
  }
  if (passport?.pinned_entries !== undefined) {
    const targets = new Set((db.prepare("SELECT id FROM setting_entries WHERE setting_id = ? AND category <> 'notes'").all(req.params.id) as {id:number}[]).map(r => r.id));
    if (!Array.isArray(passport.pinned_entries) || passport.pinned_entries.some(id => !targets.has(id))) {
      return res.status(400).json({ error: "В паспорте можно закрепить только записи этого мира" });
    }
  }
  let folderPath = existing.folder_path;
  if (name && name !== existing.name) {
    folderPath = renameEntityFolder(existing.folder_path, name);
  }
  // C-P0-5: валидация жанров — MAX 3, форма, обрезка мусора
  let genresJson: string | null = null;
  if (genres !== undefined) {
    if (!Array.isArray(genres)) {
      return res.status(400).json({ error: "genres must be array" });
    }
    if (genres.length > 3) {
      return res.status(400).json({ error: "слишком много жанров — максимум 3" });
    }
    const cleaned = genres
      .filter((g) => g && typeof g.genre === "string" && g.genre.trim())
      .map((g) => ({
        genre: g.genre.trim(),
        ...(g.subgenre && typeof g.subgenre === "string" && g.subgenre.trim() ? { subgenre: g.subgenre.trim() } : {}),
      }))
      .slice(0, 3);
    genresJson = JSON.stringify(cleaned);
  }
  db.prepare(
    "UPDATE settings SET name = COALESCE(?, name), description = COALESCE(?, description), folder_path = ?, code = COALESCE(?, code), genres = COALESCE(?, genres), passport = COALESCE(?, passport) WHERE id = ?"
  ).run(name ?? null, description ?? null, folderPath, code == null ? null : cleanCode(code), genresJson, passport === undefined ? null : updatePassport(existing.passport, passport), req.params.id);
  placeProjectWorkbooks(db,"setting",Number(req.params.id));
  // Двойник кода не запрещается, только называется: код — подсказка человеку в
  // окне неработающей ссылки, а не ключ. Резолв идёт по uid цели, и совпадение
  // кодов ни на что не влияет, кроме понятности фразы «поставьте модуль wdh».
  res.json({
    ...withBgUrl(db.prepare("SELECT * FROM settings WHERE id = ?").get(req.params.id) as { background_image_path: string | null; thumbnail_image_path: string | null; genres: string | null }),
    code_taken_by: code ? codeTakenBy(code, "settings", Number(req.params.id)) : null,
  });
});

settingsRouter.delete("/:id", (req, res) => {
  db.prepare(
    "UPDATE settings SET archived_at = datetime('now') WHERE id = ?"
  ).run(req.params.id);
  res.json({ ok: true });
});

settingsRouter.put("/:id/restore", (req, res) => {
  db.prepare("UPDATE settings SET archived_at = NULL WHERE id = ?").run(req.params.id);
  res.json(withBgUrl(db.prepare("SELECT * FROM settings WHERE id = ?").get(req.params.id) as { background_image_path: string | null; thumbnail_image_path: string | null; genres: string | null }));
});

// Reveals the setting's "Resources" folder in the OS file explorer — mirrors
// sessions.ts's /:id/reveal-resources for the same UI (ResourcesSection.tsx).
settingsRouter.post("/:id/reveal-resources", (req, res) => {
  const row = db
    .prepare("SELECT folder_path FROM settings WHERE id = ?")
    .get(req.params.id) as { folder_path: string | null } | undefined;
  if (!row || !row.folder_path) return res.status(404).json({ error: "not found" });
  const folder = ensureSubfolder(row.folder_path, "Resources");
  openInFileExplorer(folder, false);
  res.json({ ok: true });
});

// --- Export/import: geography + population + communities (always), plus
// calendar and setting-scoped resources/artifacts as opt-in via ?include=.
// By default this is metadata only, no uploaded files — pass "images" in
// `include` to additionally embed every avatar/background/thumbnail/resource
// file as base64 (same idea as systems.ts's ?images=1, just folded into the
// existing include-list param instead of a separate flag).
/**
 * Досылает в только что вставленную строку всё, что приехало в файле, но не
 * попало в перечень колонок `INSERT`.
 *
 * Выгрузка строится через `SELECT *` и несёт все колонки таблицы, а вставки
 * перечисляют их поимённо — и всё незанесённое в перечень терялось молча:
 * описания существ, синонимы, оригинальные названия, короткие имена,
 * настройки масштаба карт, редкость предметов. Копирование по пересечению
 * «что приехало» с «что есть в таблице» закрывает это разом и не потребует
 * правки, когда в таблицу добавят следующую колонку.
 */
const NEVER_COPY = new Set([
  "id",
  "uid",
  "created_at",
  "archived_at",
  "imported_at",
  "folder_path",
  // Принадлежность и родство расставляются с пересчётом id, копировать их
  // как есть значило бы притащить чужие номера.
  "setting_id",
  "campaign_id",
  "session_id",
  "system_id",
  "parent_id",
  "location_id",
  "being_id",
  "community_id",
  "artifact_id",
  "base_monster_id",
  // Альбом галереи — номер из базы-источника; альбомы с модулем не едут.
  "album_id",
  // Пути к файлам пишутся при распаковке вложений, а не переносятся строкой.
  "avatar_image_path",
  "thumbnail_image_path",
  "background_image_path",
  "map_image_path",
  "file_path",
  // Backlink «сделана из точки»: сырой id из чужой базы, пересчитывается
  // отдельным проходом через locationIdMap (план «Зоны», этап 9).
  "origin_location_id",
]);

function copyPlainFields(table: string, newId: number, row: Record<string, unknown>): void {
  const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[])
    .map((c) => c.name)
    .filter((c) => !NEVER_COPY.has(c) && c in row);
  const usable = cols.filter((c) => {
    const v = row[c];
    return v === null || ["string", "number", "boolean"].includes(typeof v);
  });
  if (!usable.length) return;
  db.prepare(`UPDATE ${table} SET ${usable.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).run(
    ...usable.map((c) => (typeof row[c] === "boolean" ? (row[c] ? 1 : 0) : (row[c] as string | number | null))),
    newId
  );
}

/** Главы сущности, с пересчётом владельца. */
function insertChapters(
  table: string,
  ownerColumn: string,
  ownerId: number,
  chapters: ChapterData[] | undefined
): void {
  if (!chapters?.length) return;
  const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
    (c) => c.name
  );
  for (const ch of chapters) {
    const fields = ["title", "content", "section", "important", "visible_to_players"].filter(
      (f) => cols.includes(f) && ch[f as keyof ChapterData] != null
    );
    db.prepare(
      `INSERT INTO ${table} (${ownerColumn}${fields.length ? ", " + fields.join(", ") : ""})
       VALUES (?${fields.map(() => ", ?").join("")})`
    ).run(ownerId, ...fields.map((f) => ch[f as keyof ChapterData] as string | number));
  }
}

/**
 * Наполнение «что внутри» (план «Зоны локаций», этап 9): чистка строк
 * выгрузки (тип из словаря, текст обрезан) — дальше вставка или слияние.
 */
const LOCATION_CONTENT_KIND_SET = new Set(["secret", "loot", "trap", "feature"]);

function cleanLocationContent(
  items: { kind: string; text: string }[] | undefined
): { kind: string; text: string }[] {
  if (!items?.length) return [];
  return items
    .filter(
      (c) => c && LOCATION_CONTENT_KIND_SET.has(String(c.kind)) && String(c.text ?? "").trim()
    )
    .map((c) => ({ kind: String(c.kind), text: String(c.text).trim().slice(0, 2000) }));
}

function insertLocationContent(
  ownerId: number,
  items: { kind: string; text: string }[] | undefined
): void {
  const clean = cleanLocationContent(items);
  if (!clean.length) return;
  const stmt = db.prepare("INSERT INTO location_content (location_id, kind, text) VALUES (?, ?, ?)");
  for (const c of clean) stmt.run(ownerId, c.kind, c.text);
}

/** Слияние для merge-импорта: дописываем только то, чего точно нет (вид+текст). */
function mergeLocationContent(
  ownerId: number,
  items: { kind: string; text: string }[] | undefined
): void {
  const clean = cleanLocationContent(items);
  if (!clean.length) return;
  const existing = new Set(
    (
      db
        .prepare("SELECT kind, text FROM location_content WHERE location_id = ?")
        .all(ownerId) as { kind: string; text: string }[]
    ).map((r) => `${r.kind}\n${r.text}`)
  );
  const fresh = clean.filter((c) => !existing.has(`${c.kind}\n${c.text}`));
  if (fresh.length) insertLocationContent(ownerId, fresh);
}

/**
 * Всё, что связывает уже вставленные строки друг с другом: принадлежность
 * личностей и сообществ, отношения, ссылки на компендиум, события хроники.
 *
 * Отдельным проходом, потому что каждой из этих таблиц нужны готовые карты
 * пересчёта id — раньше их не существовало, и вся эта часть сеттинга при
 * переносе просто исчезала.
 */
function linkImportedSetting(
  body: SettingExportData,
  maps: {
    locationIdMap: Map<number, number>;
    beingIdMap: Map<number, number>;
    communityIdMap: Map<number, number>;
    newSettingId: number;
  }
): void {
  const { locationIdMap, beingIdMap, communityIdMap, newSettingId } = maps;

  const linkBeingLocation = db.prepare(
    "INSERT OR IGNORE INTO being_locations (being_id, location_id) VALUES (?, ?)"
  );
  const linkBeingCommunity = db.prepare(
    "INSERT OR IGNORE INTO being_communities (being_id, community_id) VALUES (?, ?)"
  );
  const linkCommunityLocation = db.prepare(
    "INSERT OR IGNORE INTO community_locations (community_id, location_id) VALUES (?, ?)"
  );
  const linkCompendium = db.prepare(
    "INSERT OR IGNORE INTO being_compendium_links (being_id, compendium_entry_id) VALUES (?, ?)"
  );

  for (const b of body.beings ?? []) {
    const newBeingId = beingIdMap.get(b.id);
    if (!newBeingId) continue;
    for (const oldId of b.inLocations ?? []) {
      const to = locationIdMap.get(oldId);
      if (to) linkBeingLocation.run(newBeingId, to);
    }
    for (const oldId of b.inCommunities ?? []) {
      const to = communityIdMap.get(oldId);
      if (to) linkBeingCommunity.run(newBeingId, to);
    }
    // Записи компендиума живут в другом модуле — системе. Ссылка приезжает
    // глобальным ключом и оживает, только если эта система на устройстве
    // стоит; иначе тихо пропускается, как и подвешенный меншен.
    if (b.baseMonsterUid) {
      const entryId = idOfUid("compendium_entry", b.baseMonsterUid);
      if (entryId) {
        db.prepare("UPDATE setting_beings SET base_monster_id = ? WHERE id = ?").run(
          entryId,
          newBeingId
        );
      }
    }
    for (const uid of b.compendiumUids ?? []) {
      const entryId = idOfUid("compendium_entry", uid);
      if (entryId) linkCompendium.run(newBeingId, entryId);
    }
  }

  for (const c of body.communities ?? []) {
    const newCommunityId = communityIdMap.get(c.id);
    if (!newCommunityId) continue;
    for (const oldId of c.inLocations ?? []) {
      const to = locationIdMap.get(oldId);
      if (to) linkCommunityLocation.run(newCommunityId, to);
    }
  }

  return;
}

import { parseExitFields } from "../services/locationExits";

/**
 * Выходы из файла — по пересчитанным id мест. Слияние зовут повторно, поэтому
 * путь, который уже есть (те же концы и то же «как»), второй раз не заводится.
 */
function linkLocationExits(body: SettingExportData, locationIdMap: Map<number, number>): void {
  if (!body.exits?.length) return;
  const exists = db.prepare(
    "SELECT 1 FROM location_exits WHERE from_location_id = ? AND to_location_id = ? AND how = ?"
  );
  const insert = db.prepare(
    `INSERT INTO location_exits (from_location_id, to_location_id, how, travel_time, one_way, secret, note)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const e of body.exits) {
    const from = locationIdMap.get(e.from_id);
    const to = locationIdMap.get(e.to_id);
    if (!from || !to || from === to) continue;
    const parsed = parseExitFields(e as unknown as Record<string, unknown>, false);
    if ("error" in parsed) continue;
    const f = parsed.fields as Required<typeof parsed.fields>;
    if (exists.get(from, to, f.how)) continue;
    insert.run(from, to, f.how, f.travel_time, f.one_way, f.secret, f.note);
  }
}

/** Раскладывает галереи по хранилищу и заводит записи. */
async function insertGalleries(
  body: SettingExportData,
  folder: string,
  maps: { locationIdMap: Map<number, number>; beingIdMap: Map<number, number>; communityIdMap: Map<number, number> }
): Promise<void> {
  const insert = db.prepare(
    "INSERT INTO gallery_images (owner_type, owner_id, image_path, caption, position) VALUES (?, ?, ?, ?, ?)"
  );
  // Галерея устроена одинаково у всех трёх типов, а их полные типы разные —
  // сводим к тому минимуму, который здесь нужен.
  type GalleryOwner = { id: number; gallery?: GalleryData[] };
  const groups: [string, GalleryOwner[], Map<number, number>][] = [
    ["location", body.locations ?? [], maps.locationIdMap],
    ["being", body.beings ?? [], maps.beingIdMap],
    ["community", body.communities ?? [], maps.communityIdMap],
  ];
  for (const [ownerType, rows, map] of groups) {
    for (const row of rows ?? []) {
      const newId = map.get(row.id);
      if (!newId || !row.gallery?.length) continue;
      const target = ensureSubfolder(folder, "Gallery");
      for (const g of row.gallery) {
        if (!g.file_data) continue;
        const filePath = await writeBase64File(target, g.file_data.filename, g.file_data.base64);
        insert.run(ownerType, newId, filePath, g.caption || "", g.position ?? 0);
      }
    }
  }
}

async function linkRelationsAndCalendar(
  body: SettingExportData,
  maps: {
    locationIdMap: Map<number, number>;
    beingIdMap: Map<number, number>;
    communityIdMap: Map<number, number>;
    newSettingId: number;
  }
): Promise<void> {
  const { locationIdMap, beingIdMap, communityIdMap, newSettingId } = maps;
  const remap: Record<string, Map<number, number>> = {
    location: locationIdMap,
    being: beingIdMap,
    community: communityIdMap,
  };
  const insertRelation = db.prepare(
    `INSERT INTO entity_relations (from_type, from_id, to_type, to_id, tone, label, description)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  // Своей уникальности у отношений нет, а слияние зовут повторно — без сверки
  // каждое «⟳ Обновить» плодило бы вторую копию каждой связи.
  const relationExists = db.prepare(
    `SELECT 1 FROM entity_relations
      WHERE from_type = ? AND from_id = ? AND to_type = ? AND to_id = ? AND label = ?`
  );
  for (const r of body.relations ?? []) {
    const from = remap[r.from_type]?.get(r.from_id);
    const to = remap[r.to_type]?.get(r.to_id);
    if (!from || !to) continue;
    if (relationExists.get(r.from_type, from, r.to_type, to, r.label)) continue;
    insertRelation.run(r.from_type, from, r.to_type, to, r.tone, r.label, r.description);
  }

  applyImportedCycles(body, newSettingId);

  // События хроники выгружались и раньше, но вставки для них не было вовсе —
  // календарь приезжал с месяцами и днями недели, но без единого события.
  if (body.calendarEvents?.length) {
    const cols = (
      db.prepare("PRAGMA table_info(setting_calendar_events)").all() as { name: string }[]
    )
      .map((c) => c.name)
      .filter((c) => !NEVER_COPY.has(c));
    const insertEvent = db.prepare(
      `INSERT INTO setting_calendar_events (setting_id${cols.length ? ", " + cols.join(", ") : ""})
       VALUES (?${cols.map(() => ", ?").join("")})`
    );
    // По той же причине, что и отношения: слияние зовут повторно, а второго
    // «Основания Глубоководья» в хронике быть не должно.
    const eventExists = db.prepare(
      `SELECT 1 FROM setting_calendar_events
        WHERE setting_id = ? AND title = ? AND inworld_year = ? AND inworld_month = ? AND inworld_day = ?`
    );
    for (const e of body.calendarEvents) {
      const row = e as unknown as Record<string, unknown>;
      if (
        eventExists.get(
          newSettingId,
          row.title ?? "",
          row.inworld_year ?? 0,
          row.inworld_month ?? 0,
          row.inworld_day ?? 0
        )
      ) {
        continue;
      }
      const insertedEvent = insertEvent.run(
        newSettingId,
        ...cols.map((c) => {
          const v = row[c];
          return v === undefined || typeof v === "object" ? null : (v as string | number);
        })
      );
      if (e.avatar_data || e.thumbnail_data) {
        const setting = db.prepare("SELECT folder_path FROM settings WHERE id = ?").get(newSettingId) as { folder_path: string };
        const images = await writeEntityImages(ensureSubfolder(ensureSubfolder(setting.folder_path, "Events"), `event-${insertedEvent.lastInsertRowid}`), e);
        db.prepare("UPDATE setting_calendar_events SET avatar_image_path = ?, thumbnail_image_path = ? WHERE id = ?").run(images.avatarPath, images.thumbnailPath, insertedEvent.lastInsertRowid);
      }
    }
  }
}

/**
 * Циклы и группы из модуля. Сверка по имени, как у месяцев: недостающее
 * заводится, своё у получателя не трогается — он мог переделать луну под себя,
 * а «⟳ Обновить» зовут повторно.
 */
function applyImportedCycles(body: SettingExportData, settingId: number): void {
  if (!body.cycles?.length) return;
  const cycleId = new Map(
    (db.prepare("SELECT id, name FROM setting_cycles WHERE setting_id = ? AND campaign_id IS NULL").all(settingId) as { id: number; name: string }[]).map((c) => [c.name, c.id])
  );
  const insertCycle = db.prepare(
    "INSERT INTO setting_cycles (setting_id, name, period_days, anchor_year, anchor_month, anchor_day, position) VALUES (?, ?, ?, ?, ?, ?, ?)"
  );
  const insertPoint = db.prepare("INSERT INTO setting_cycle_points (cycle_id, name, day_offset, day_end, position) VALUES (?, ?, ?, ?, ?)");
  for (const c of body.cycles) {
    const period = Math.round(Number(c.period_days));
    if (!c.name || cycleId.has(c.name) || !(period >= 1)) continue;
    const id = Number(
      insertCycle.run(settingId, String(c.name), period, Number(c.anchor_year) || 1, Number(c.anchor_month) || 1, Number(c.anchor_day) || 1, Number(c.position) || 0).lastInsertRowid
    );
    cycleId.set(c.name, id);
    for (const p of c.points ?? []) {
      const offset = Math.round(Number(p.day_offset));
      // Модуль старого формата конца не знает — тогда отметка одного дня.
      const end = p.day_end == null ? null : Math.round(Number(p.day_end));
      if (p.name && offset >= 0 && offset < period) {
        insertPoint.run(id, String(p.name), offset, end !== null && end >= 0 && end < period ? end : null, Number(p.position) || 0);
      }
    }
  }
  const haveGroup = new Set(
    (db.prepare("SELECT name FROM setting_cycle_groups WHERE setting_id = ? AND campaign_id IS NULL").all(settingId) as { name: string }[]).map((g) => g.name)
  );
  const insertGroup = db.prepare("INSERT INTO setting_cycle_groups (setting_id, name, position) VALUES (?, ?, ?)");
  const insertMember = db.prepare("INSERT OR IGNORE INTO setting_cycle_group_members (group_id, cycle_id) VALUES (?, ?)");
  for (const g of body.cycleGroups ?? []) {
    if (!g.name || haveGroup.has(g.name)) continue;
    const gid = insertGroup.run(settingId, String(g.name), Number(g.position) || 0).lastInsertRowid;
    haveGroup.add(g.name);
    for (const name of g.cycles ?? []) {
      const id = cycleId.get(name);
      if (id) insertMember.run(gid, id);
    }
  }
}

/** Галерея сущности: подписи вместе с самими файлами. */
function attachGallery(rows: { id: number; gallery?: GalleryData[] }[], ownerType: string): void {
  if (!rows.length) return;
  const stmt = db.prepare(
    "SELECT image_path, caption, position FROM gallery_images WHERE owner_type = ? AND owner_id = ? ORDER BY position, id"
  );
  for (const row of rows) {
    const list = (stmt.all(ownerType, row.id) as {
      image_path: string;
      caption: string;
      position: number;
    }[])
      .map((g) => ({
        caption: g.caption,
        position: g.position,
        file_data: readFileAsBase64(g.image_path),
      }))
      .filter((g) => g.file_data);
    if (list.length) row.gallery = list as GalleryData[];
  }
}

/**
 * Выбрасывает из выгрузки все вложенные файлы, оставляя данные.
 *
 * Так работает снятая галочка «с изображениями» на импорте: файл уже скачан
 * целиком, но раскладывать сотни мегабайт по хранилищу человек не обязан.
 * Проще выкинуть вложения на входе, чем протаскивать флаг через два десятка
 * мест, каждое из которых пишет свой файл.
 */
function stripEmbeddedFiles(body: SettingExportData): void {
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== "object") return;
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (/_data$/.test(key)) obj[key] = null;
      else walk(obj[key]);
    }
  };
  walk(body);
  for (const rows of [body.locations, body.beings, body.communities]) {
    for (const row of rows ?? []) delete (row as { gallery?: unknown }).gallery;
  }
}

/**
 * То же для пути слияния: добавляются только главы, которых у сущности ещё
 * нет.
 *
 * Сверка по заголовку, как и всё остальное в слиянии сеттинга. Правило здесь
 * то же, что и для локаций с личностями: своё не трогаем, чужое новое
 * добавляем. Иначе повторное «⟳ Обновить» удваивало бы текст каждой главы.
 */
function mergeChapters(
  table: string,
  ownerColumn: string,
  ownerId: number,
  chapters: ChapterData[] | undefined
): void {
  if (!chapters?.length) return;
  const existing = new Set(
    (
      db
        .prepare(`SELECT title FROM ${table} WHERE ${ownerColumn} = ?`)
        .all(ownerId) as { title: string }[]
    ).map((r) => (r.title ?? "").trim())
  );
  const fresh = chapters.filter((ch) => !existing.has((ch.title ?? "").trim()));
  insertChapters(table, ownerColumn, ownerId, fresh);
}

/** Один столбец выборки списком чисел — связки «многие ко многим» читаются так. */
function pluck(sql: string, id: number, column: string): number[] {
  return (db.prepare(sql).all(id) as Record<string, number>[]).map((r) => r[column]);
}

/**
 * Главы сущности — её настоящее содержимое.
 *
 * Карточка несёт имя и несколько полей, а всё написанное про локацию или
 * личность лежит главами. Выгрузка их не собирала, поэтому перенесённый
 * сеттинг приезжал списком имён: 90 глав локаций и 92 главы существ одного
 * только Вотердипа оставались дома.
 */
function attachChapters(
  rows: { id: number; chapters?: ChapterData[] }[],
  table: string,
  ownerColumn: string
): void {
  if (!rows.length) return;
  const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
    (c) => c.name
  );
  // У глав существ есть поля, которых нет у остальных (section, important,
  // campaign_id): берём пересечение, чтобы один запрос обслуживал все четыре
  // таблицы глав.
  const wanted = ["title", "content", "section", "important", "visible_to_players"].filter((c) =>
    cols.includes(c)
  );
  const stmt = db.prepare(
    `SELECT ${wanted.join(", ")} FROM ${table} WHERE ${ownerColumn} = ?
      ${cols.includes("campaign_id") ? "AND campaign_id IS NULL" : ""} ORDER BY id`
  );
  for (const row of rows) {
    const list = stmt.all(row.id) as ChapterData[];
    if (list.length) row.chapters = list;
  }
}

/**
 * Отношения, оба конца которых уезжают в этот же файл.
 *
 * Односторонние отбрасываются намеренно: связь с сущностью, которой у
 * получателя нет, восстановить не по чему — в отличие от меншена, у
 * `entity_relations` нет подписи, которая осталась бы читаемой прозой.
 */
function collectExits(payload: SettingExportData, settingId: number | string): NonNullable<SettingExportData["exits"]> {
  const ids = new Set(payload.locations.map((l) => l.id));
  if (ids.size === 0) return [];
  const rows = db
    .prepare(
      `SELECT e.from_location_id AS from_id, e.to_location_id AS to_id,
              e.how, e.travel_time, e.one_way, e.secret, e.note
         FROM location_exits e
         JOIN setting_locations l ON l.id = e.from_location_id
        WHERE l.setting_id = ?
        ORDER BY e.id`
    )
    .all(settingId) as NonNullable<SettingExportData["exits"]>;
  // Выгружаются только неархивные места — выход с концом в архиве остаётся дома.
  return rows.filter((r) => ids.has(r.from_id) && ids.has(r.to_id));
}

function collectRelations(payload: SettingExportData): SettingExportData["relations"] {
  const scope = new Map<string, Set<number>>([
    ["location", new Set(payload.locations.map((l) => l.id))],
    ["being", new Set(payload.beings.map((b) => b.id))],
    ["community", new Set(payload.communities.map((c) => c.id))],
    ["artifact", new Set((payload.artifacts ?? []).map((a) => a.id))],
  ]);
  const inScope = (type: string, id: number) => scope.get(type)?.has(id) ?? false;
  const rows = db
    .prepare(
      "SELECT from_type, from_id, to_type, to_id, tone, label, description FROM entity_relations"
    )
    .all() as SettingExportData["relations"];
  return (rows ?? []).filter(
    (r) => inScope(r.from_type, r.from_id) && inScope(r.to_type, r.to_id)
  );
}

export function buildSettingExportData(
  settingId: number | string,
  include: string[]
): SettingExportData | null {
  const withImages = include.includes("images");
  const setting = db.prepare("SELECT * FROM settings WHERE id = ?").get(settingId) as
    | (SettingExportData["setting"] & { background_image_path?: string | null; thumbnail_image_path?: string | null })
    | undefined;
  if (!setting) return null;
  if (withImages) {
    setting.background_data = readFileAsBase64(setting.background_image_path);
    setting.thumbnail_data = readFileAsBase64(setting.thumbnail_image_path);
  }
  delete setting.background_image_path;
  delete setting.thumbnail_image_path;

  const locations = db
    .prepare("SELECT * FROM setting_locations WHERE setting_id = ? AND archived_at IS NULL")
    .all(settingId) as (SettingExportData["locations"][number] & {
    avatar_image_path?: string | null;
    thumbnail_image_path?: string | null;
    map_image_path?: string | null;
  })[];
  const beings = db
    .prepare("SELECT * FROM setting_beings WHERE setting_id = ? AND archived_at IS NULL")
    .all(settingId) as (SettingExportData["beings"][number] & {
    avatar_image_path?: string | null;
    thumbnail_image_path?: string | null;
  })[];
  const communities = db
    .prepare("SELECT * FROM setting_communities WHERE setting_id = ? AND archived_at IS NULL")
    .all(settingId) as (SettingExportData["communities"][number] & {
    avatar_image_path?: string | null;
    thumbnail_image_path?: string | null;
  })[];
  for (const rows of [locations, beings, communities]) {
    for (const row of rows) {
      if (withImages) {
        row.avatar_data = readFileAsBase64(row.avatar_image_path);
        row.thumbnail_data = readFileAsBase64(row.thumbnail_image_path);
      }
      delete row.avatar_image_path;
      delete row.thumbnail_image_path;
    }
  }
  // The raw map_image_path is a local absolute path — useless (and
  // possibly confusing) on another machine, same reasoning as avatar/
  // thumbnail paths above. Pins ride along with the map: they're just
  // coordinates + a reference to another entity, meaningless without the
  // map image itself, so gate both on the same "images" toggle.
  const getPins = db.prepare(
    "SELECT target_type, target_id, x, y, color, size, border_color FROM location_pins WHERE location_id = ?"
  );
  for (const loc of locations) {
    if (withImages) {
      loc.map_data = readFileAsBase64(loc.map_image_path);
      loc.pins = getPins.all(loc.id) as SettingExportData["locations"][number]["pins"];
    }
    delete loc.map_image_path;
  }

  // A being's actual combat statblock (D&D/LitM structured card) lives in
  // the separate polymorphic `statblocks` table, not on setting_beings
  // itself — statblock_short/statblock_full above are just the older
  // plain-text fields. Always included (not gated on "images"): it's text/
  // JSON data, same as statblock_short/statblock_full.
  const beingIds = beings.map((b) => b.id);
  if (beingIds.length) {
    const statblockRows = db
      .prepare(
        `SELECT owner_id, kind, format, content, note, theme, density FROM statblocks
         WHERE owner_type = 'being' AND owner_id IN (${beingIds.map(() => "?").join(",")})`
      )
      .all(...beingIds) as {
      owner_id: number;
      kind: string;
      format: string;
      content: string;
      note: string;
      theme: string | null;
      density: string | null;
    }[];
    const statblocksByBeing = new Map<number, SettingExportData["beings"][number]["statblocks"]>();
    for (const { owner_id, ...sb } of statblockRows) {
      const list = statblocksByBeing.get(owner_id) ?? [];
      list!.push(sb);
      statblocksByBeing.set(owner_id, list);
    }
    for (const b of beings) {
      const list = statblocksByBeing.get(b.id);
      if (list) b.statblocks = list;
    }
  }

  // Главы — это и есть содержимое страницы: карточка сущности несёт имя и
  // пару полей, а всё написанное про неё живёт здесь. До сих пор выгрузка их
  // не собирала вовсе, и перенесённый сеттинг приезжал списком имён.
  attachChapters(locations, "location_chapters", "location_id");
  attachChapters(beings, "being_chapters", "being_id");
  attachChapters(communities, "community_chapters", "community_id");

  // Наполнение точек (план «Зоны локаций», этап 9): лёгкие строки едут
  // внутри локации, как главы. Пустые списки не пишем — файл худее.
  {
    const getContent = db.prepare(
      "SELECT kind, text FROM location_content WHERE location_id = ? ORDER BY id"
    );
    for (const loc of locations) {
      const list = getContent.all(loc.id) as { kind: string; text: string }[];
      if (list.length) loc.content = list;
    }
  }

  // Галерея — единственная часть сеттинга, которая тащит за собой мегабайты,
  // поэтому едет под тем же флагом, что аватары и карты. Без файлов записи
  // галереи бессмысленны (подпись без картинки), так что гейт общий.
  if (withImages) {
    attachGallery(locations, "location");
    attachGallery(beings, "being");
    attachGallery(communities, "community");
  }

  // Принадлежность: где существо живёт, в каких сообществах состоит, какие
  // локации сообщество занимает. Хранится отдельными таблицами-связками, и
  // без них перенесённое население висит в пустоте.
  for (const b of beings) {
    b.inLocations = pluck("SELECT location_id FROM being_locations WHERE being_id = ?", b.id, "location_id");
    b.inCommunities = pluck(
      "SELECT community_id FROM being_communities WHERE being_id = ?",
      b.id,
      "community_id"
    );
    // Ссылка на запись компендиума ведёт в другой модуль — систему. Едет
    // глобальным ключом, а не локальным id: у получателя система своя.
    b.baseMonsterUid = b.base_monster_id != null ? uidOf("compendium_entry", b.base_monster_id) : null;
    b.compendiumUids = pluck(
      "SELECT compendium_entry_id FROM being_compendium_links WHERE being_id = ?",
      b.id,
      "compendium_entry_id"
    )
      .map((id) => uidOf("compendium_entry", id))
      .filter((u): u is string => !!u);
  }
  for (const c of communities) {
    c.inLocations = pluck(
      "SELECT location_id FROM community_locations WHERE community_id = ?",
      c.id,
      "location_id"
    );
  }

  const payload: SettingExportData = { setting, locations, beings, communities };


  if (include.includes("calendar")) {
    payload.calendarMonths = db
      .prepare("SELECT * FROM setting_calendar_months WHERE setting_id = ? ORDER BY position")
      .all(settingId) as SettingExportData["calendarMonths"];
    payload.calendarWeekdays = db
      .prepare("SELECT * FROM setting_calendar_weekdays WHERE setting_id = ? ORDER BY position")
      .all(settingId) as SettingExportData["calendarWeekdays"];
    payload.calendarEvents = db
      .prepare("SELECT * FROM setting_calendar_events WHERE setting_id = ?")
      .all(settingId) as SettingExportData["calendarEvents"];
    for (const event of payload.calendarEvents ?? []) {
      if (withImages) {
        event.avatar_data = readFileAsBase64(event.avatar_image_path);
        event.thumbnail_data = readFileAsBase64(event.thumbnail_image_path);
      }
      delete event.avatar_image_path;
      delete event.thumbnail_image_path;
    }
    // Важные даты — частный срез сеттинга (фаза 0): локации/существа/сообщества этого сеттинга.
    // Экспортируем вместе с календарём (U-P2-3). source_event_id не вывозим — на приёмнике события получат новые id и sync их пересоздаст.
    const importantRows = db.prepare(`
      SELECT d.* FROM important_dates d WHERE (d.owner_type='location' AND d.owner_id IN (SELECT id FROM setting_locations WHERE setting_id=? AND archived_at IS NULL))
      UNION ALL
      SELECT d.* FROM important_dates d WHERE (d.owner_type='being' AND d.owner_id IN (SELECT id FROM setting_beings WHERE setting_id=? AND archived_at IS NULL))
      UNION ALL
      SELECT d.* FROM important_dates d WHERE (d.owner_type='community' AND d.owner_id IN (SELECT id FROM setting_communities WHERE setting_id=? AND archived_at IS NULL))
    `).all(settingId, settingId, settingId) as SettingExportData["importantDates"];
    if (importantRows?.length) payload.importantDates = importantRows;
    // Циклы и их группы едут с календарём: без календаря циклу не от чего
    // отсчитываться. Группа ссылается на циклы по имени — номера свои у каждой базы.
    const cycles = db.prepare("SELECT * FROM setting_cycles WHERE setting_id = ? AND campaign_id IS NULL ORDER BY position, id").all(settingId) as {
      id: number; name: string; period_days: number; anchor_year: number; anchor_month: number; anchor_day: number; position: number;
    }[];
    if (cycles.length) {
      const points = db.prepare("SELECT name, day_offset, day_end, position FROM setting_cycle_points WHERE cycle_id = ? ORDER BY day_offset, position, id");
      payload.cycles = cycles.map((c) => ({
        name: c.name, period_days: c.period_days, anchor_year: c.anchor_year, anchor_month: c.anchor_month, anchor_day: c.anchor_day, position: c.position,
        points: points.all(c.id) as { name: string; day_offset: number; day_end: number | null; position: number }[],
      }));
      const groups = db.prepare("SELECT id, name, position FROM setting_cycle_groups WHERE setting_id = ? AND campaign_id IS NULL ORDER BY position, id").all(settingId) as { id: number; name: string; position: number }[];
      const members = db.prepare("SELECT c.name FROM setting_cycle_group_members m JOIN setting_cycles c ON c.id = m.cycle_id WHERE m.group_id = ? ORDER BY c.position, c.id");
      if (groups.length) payload.cycleGroups = groups.map((g) => ({ name: g.name, position: g.position, cycles: (members.all(g.id) as { name: string }[]).map((m) => m.name) }));
    }
  }
  if (include.includes("resources")) {
    payload.artifacts = db
      .prepare("SELECT * FROM artifacts WHERE setting_id = ? AND archived_at IS NULL")
      .all(settingId) as SettingExportData["artifacts"];
    const resources = db.prepare("SELECT * FROM resources WHERE setting_id = ? AND archived_at IS NULL").all(settingId) as (NonNullable<
      SettingExportData["resources"]
    >[number] & { file_path?: string | null })[];
    // Альбомы — отдельной галочкой (разбор 2026-10-02, Q1/Q8): картинка
    // несёт имя альбома, а не номер из этой базы.
    const albums = include.includes("albums")
      ? (db.prepare("SELECT id, name, position FROM albums WHERE setting_id = ? ORDER BY position, id").all(settingId) as { id: number; name: string; position: number }[])
      : [];
    const albumName = new Map(albums.map((a) => [a.id, a.name]));
    for (const r of resources) {
      if (withImages) r.file_data = readFileAsBase64(r.file_path);
      delete r.file_path;
      const row = r as typeof r & { album_id?: number | null };
      if (row.album_id != null && albumName.has(row.album_id)) r.album_name = albumName.get(row.album_id);
      delete row.album_id;
    }
    payload.resources = resources;
    if (albums.length) payload.albums = albums.map(({ name, position }) => ({ name, position }));
  }

  if (include.includes("adventures")) {
    const topArcs = db
      .prepare("SELECT id FROM story_arcs WHERE setting_id = ? AND parent_id IS NULL ORDER BY position")
      .all(settingId) as { id: number }[];
    const adventures: NonNullable<SettingExportData["adventures"]> = [];
    for (const arc of topArcs) {
      const data = buildAdventureExportData(arc.id);
      if (data) adventures.push(data as NonNullable<SettingExportData["adventures"]>[number]);
    }
    if (adventures.length > 0) payload.adventures = adventures;
  }

  // Отношения между сущностями. Собираются последними, когда состав файла уже
  // известен: берутся только те, у которых оба конца уезжают в этот же файл —
  // половина отношения на чужом устройстве это связь в никуда.
  payload.relations = collectRelations(payload);

  // Выходы между местами (решения 2026-09-11, §4) — по тому же правилу: оба
  // конца в файле. Пустой список не пишем.
  const exits = collectExits(payload, settingId);
  if (exits.length > 0) payload.exits = exits;

  // Ссылки внутри текстов переводятся в глобальную форму: локальный id в
  // файле означал бы на чужом устройстве другую сущность (services/mentions.ts).
  return rewritePayload(payload, exportMention);
}

settingsRouter.get("/:id/export", (req, res) => {
  const include = String(req.query.include || "").split(",");
  const payload = buildSettingExportData(req.params.id, include);
  if (!payload) return res.status(404).json({ error: "not found" });
  res.json(payload);
});

import { settingPartyPlaces } from "../services/partyPlace";
import { applyImportedAlbums } from "./albums";

// Флажки «Партия здесь» в Географии: где партии всех кампаний сеттинга
// (решения 2026-09-11, §3, п. 5).
settingsRouter.get("/:id/party-places", (req, res) => {
  const settingId = Number(req.params.id);
  if (!Number.isInteger(settingId)) return res.status(400).json({ error: "invalid setting id" });
  res.json(settingPartyPlaces(settingId));
});

interface FileData {
  filename: string;
  mime: string;
  base64: string;
}

export interface GalleryData {
  caption: string;
  position: number;
  file_data: FileData | null;
}

export interface ChapterData {
  title: string;
  content: string;
  section?: string | null;
  important?: number | null;
  visible_to_players?: number | null;
}

export interface SettingExportData {
  setting: {
    uid?: string;
    /** Короткое общее сокращение модуля — «wdh». Едет с файлом: без него
        получатель увидит в неработающей ссылке код, которого нигде не найдёт. */
    code?: string | null;
    name: string;
    description: string;
    calendar_era: string;
    background_data?: FileData | null;
    thumbnail_data?: FileData | null;
  };
  locations: {
    id: number;
    uid?: string;
    chapters?: ChapterData[];
    gallery?: GalleryData[];
    parent_id: number | null;
    name: string;
    kind: string;
    // Вес поведения (план «Зоны», этап 9): едет строкой, применяется через
    // copyPlainFields; у старых файлов поля нет — там всё локации.
    role?: string;
    // Backlink «сделана из точки»: в файле старый id источника, при развороте
    // пересчитывается через locationIdMap (сырой id копировать нельзя).
    origin_location_id?: number | null;
    // Наполнение «что внутри» (секреты/лут/ловушки/особенности).
    content?: { kind: string; text: string }[];
    description: string;
    avatar_data?: FileData | null;
    thumbnail_data?: FileData | null;
    map_data?: FileData | null;
    map_max_zoom?: number | null;
    map_start_zoom?: number | null;
    map_goto_zoom?: number | null;
    map_labels_always?: number;
    pins?: {
      target_type: string;
      target_id: number;
      x: number;
      y: number;
      color: string | null;
      size: number | null;
      border_color: string | null;
    }[];
  }[];
  beings: {
    id: number;
    uid?: string;
    chapters?: ChapterData[];
    gallery?: GalleryData[];
    /** Локации и сообщества, к которым личность приписана (таблицы-связки). */
    inLocations?: number[];
    inCommunities?: number[];
    /** Записи компендиума — из другого модуля, поэтому глобальными ключами. */
    base_monster_id?: number | null;
    baseMonsterUid?: string | null;
    compendiumUids?: string[];
    name: string;
    category: string;
    location_id: number | null;
    statblock_short: string;
    statblock_full: string;
    history: string;
    behavior: string;
    avatar_data?: FileData | null;
    thumbnail_data?: FileData | null;
    statblocks?: {
      kind: string;
      format: string;
      content: string;
      note: string;
      theme: string | null;
      density: string | null;
    }[];
  }[];
  communities: {
    id: number;
    uid?: string;
    chapters?: ChapterData[];
    gallery?: GalleryData[];
    inLocations?: number[];
    parent_id: number | null;
    name: string;
    description: string;
    history: string;
    current_situation: string;
    features: string;
    goals: string;
    avatar_data?: FileData | null;
    thumbnail_data?: FileData | null;
  }[];
  calendarMonths?: { position: number; name: string; days: number }[];
  calendarWeekdays?: { position: number; name: string }[];
  calendarEvents?: { avatar_data?: FileData | null; thumbnail_data?: FileData | null; avatar_image_path?: string | null; thumbnail_image_path?: string | null; title: string; description: string; recurrence: string; day: number; month: number | null; year: number | null; important: number }[];
  importantDates?: { owner_type: string; owner_id: number; title: string; description: string; date_type: string; color: string; recurrence: string; year: number | null; month: number | null; day: number; custom_rule: string }[];
  cycles?: {
    name: string; period_days: number; anchor_year: number; anchor_month: number; anchor_day: number; position: number;
    points: { name: string; day_offset: number; day_end?: number | null; position: number }[];
  }[];
  cycleGroups?: { name: string; position: number; cycles: string[] }[];
  artifacts?: {
    id: number;
    uid?: string;
    name: string;
    owner: string;
    power: string;
    history: string;
    notes: string;
  }[];
  /**
   * Отношения между сущностями сеттинга. Оба конца всегда внутри этого файла —
   * см. collectRelations.
   */
  relations?: {
    from_type: string;
    from_id: number;
    to_type: string;
    to_id: number;
    tone: string;
    label: string;
    description: string;
  }[];
  /** Выходы между местами; оба конца внутри файла — см. collectExits. */
  exits?: {
    from_id: number;
    to_id: number;
    how: string;
    travel_time: string;
    one_way: number;
    secret: number;
    note: string;
  }[];
  resources?: {
    uid?: string;
    name: string;
    type: string;
    category?: string | null;
    tags: string;
    notes: string;
    link_url: string | null;
    file_data?: FileData | null;
    album_name?: string;
  }[];
  albums?: { name: string; position: number }[];
  adventures?: {
    format: "adventure-export/1";
    adventure: Record<string, unknown>;
    chapters: Record<string, unknown>[];
    scenes: Record<string, unknown>[];
    milestones: Record<string, unknown>[];
    secrets: Record<string, unknown>[];
    arc_transitions: Record<string, unknown>[];
    canvas?: Record<string, unknown>;
  }[];
}

// Materializes an exported setting (see GET /:id/export) as a brand-new
// setting, remapping location/community parent-chain ids. Shared by the
// direct-import route and by the modules "enable" flow.
// English subfolder names for embedded resource files on import — mirrors
// resources.ts's own CATEGORY_SUBDIR (duplicated rather than imported, same
// as that constant is already duplicated elsewhere in the codebase).
const RESOURCE_CATEGORY_SUBDIR: Record<string, string> = {
  pdf: "pdf",
  image: "images",
  audio: "audio",
  other: "other",
};

async function writeEntityImages(
  folder: string,
  data: { avatar_data?: FileData | null; thumbnail_data?: FileData | null },
  // Префикс имён для точек без папки (`zone-<id>-`, план «Зоны», этап 9):
  // файлы точки живут в папке родителя и не должны пересекаться с его.
  prefix = ""
): Promise<{ avatarPath: string | null; thumbnailPath: string | null }> {
  const avatarPath = data.avatar_data
    ? await writeBase64File(folder, `${prefix}avatar-${data.avatar_data.filename}`, data.avatar_data.base64)
    : null;
  const thumbnailPath = data.thumbnail_data
    ? await writeBase64File(folder, `${prefix}thumbnail-${data.thumbnail_data.filename}`, data.thumbnail_data.base64)
    : null;
  return { avatarPath, thumbnailPath };
}

export async function importSettingExport(
  body: SettingExportData,
  options: { withImages?: boolean } = {}
): Promise<number> {
  if (!body.setting?.name) throw new Error("invalid export file");
  // Файл может нести изображения, а ставить их — не обязательно: на слабой
  // машине или ради быстрой примерки модуля картинки только мешают.
  const withImages = options.withImages !== false;
  if (!withImages) stripEmbeddedFiles(body);

  // Ссылки переводятся не до вставки, а после: пока строки не созданы, их
  // новых id ещё нет, а глобальный поиск по uid склеил бы новый сеттинг со
  // старым, если тот же модуль уже стоит (см. ImportedEntities).
  const imported = new ImportedEntities();

  // settings.name has no UNIQUE constraint, so unlike importSystemExport
  // there's no collision to resolve — keep the name exactly as exported.
  // The "imported" origin is surfaced via imported_at (badge in
  // SettingsListPage) instead of baking "(импорт)" into the name.
  const folder = settingFolder(body.setting.name);
  const info = db
    .prepare(
      "INSERT INTO settings (name, description, folder_path, calendar_era, imported_at) VALUES (?, ?, ?, ?, datetime('now'))"
    )
    .run(body.setting.name, body.setting.description || "", folder, body.setting.calendar_era || "");
  const newSettingId = info.lastInsertRowid as number;
  imported.claim("setting", newSettingId, body.setting.uid);
  if (body.setting.code) {
    db.prepare("UPDATE settings SET code = ? WHERE id = ?").run(
      cleanCode(body.setting.code),
      newSettingId
    );
  }
  copyPlainFields("settings", newSettingId, body.setting as Record<string, unknown>);

  if (body.setting.background_data || body.setting.thumbnail_data) {
    const { avatarPath: background, thumbnailPath } = await writeEntityImages(folder, {
      avatar_data: body.setting.background_data,
      thumbnail_data: body.setting.thumbnail_data,
    });
    db.prepare("UPDATE settings SET background_image_path = ?, thumbnail_image_path = ? WHERE id = ?").run(
      background,
      thumbnailPath,
      newSettingId
    );
  }

  // Locations form a tree, so their folders (and thus where an embedded
  // avatar/thumbnail lands) depend on the parent's *new* folder — insert
  // flat first (as before) to get id remapping, then walk root-to-leaf
  // assigning folder_path the same way settingLocations.ts's POST / does
  // for a hand-created location (settingGeographyRoot for roots,
  // parent.folder_path otherwise).
  const locationIdMap = new Map<number, number>();
  const insertLocation = db.prepare(
    "INSERT INTO setting_locations (setting_id, parent_id, name, kind, description) VALUES (?, NULL, ?, ?, ?)"
  );
  for (const l of body.locations ?? []) {
    const r = insertLocation.run(newSettingId, l.name, l.kind || "", l.description || "");
    locationIdMap.set(l.id, r.lastInsertRowid as number);
    imported.claim("location", r.lastInsertRowid as number, l.uid);
    // role едет через copyPlainFields (строка, не в NEVER_COPY); у старых
    // файлов поля нет — остаётся дефолт 'location'. origin_location_id в
    // NEVER_COPY (сырой id чужой базы) — пересчёт ниже, отдельным проходом.
    copyPlainFields("setting_locations", r.lastInsertRowid as number, l as Record<string, unknown>);
    insertChapters("location_chapters", "location_id", r.lastInsertRowid as number, l.chapters);
    insertLocationContent(r.lastInsertRowid as number, l.content);
  }
  const updateLocationParent = db.prepare("UPDATE setting_locations SET parent_id = ? WHERE id = ?");
  for (const l of body.locations ?? []) {
    if (l.parent_id == null) continue;
    const newId = locationIdMap.get(l.id);
    const newParentId = locationIdMap.get(l.parent_id);
    if (newId && newParentId) updateLocationParent.run(newParentId, newId);
  }
  // Backlink «сделана из точки»: сырые id файла → новые id (этап 9).
  {
    const remapOrigin = db.prepare(
      "UPDATE setting_locations SET origin_location_id = ? WHERE id = ?"
    );
    for (const l of body.locations ?? []) {
      const newId = locationIdMap.get(l.id);
      if (newId && l.origin_location_id != null) {
        remapOrigin.run(locationIdMap.get(l.origin_location_id) ?? null, newId);
      }
    }
  }

  const geoRoot = settingGeographyRoot(folder);
  const locationFolderByOldId = new Map<number, string>();
  let frontier = (body.locations ?? []).filter((l) => l.parent_id == null);
  while (frontier.length) {
    const next: SettingExportData["locations"] = [];
    for (const l of frontier) {
      const newId = locationIdMap.get(l.id);
      if (!newId) continue;
      const baseFolder = l.parent_id != null ? locationFolderByOldId.get(l.parent_id) ?? geoRoot : geoRoot;
      // Точки папок не получают (план «Зоны», этап 9): их файлы — в папке
      // родителя с префиксом zone-<newId>-, folder_path остаётся NULL.
      const isSpot = l.role === "spot";
      const locFolder = isSpot ? baseFolder : locationFolder(baseFolder, l.name);
      locationFolderByOldId.set(l.id, isSpot ? baseFolder : locFolder);
      const prefix = isSpot ? `zone-${newId}-` : "";
      const { avatarPath, thumbnailPath } = await writeEntityImages(locFolder, l, prefix);
      const mapPath = l.map_data
        ? await writeBase64File(locFolder, `${prefix}map-${l.map_data.filename}`, l.map_data.base64)
        : null;
      db.prepare(
        `UPDATE setting_locations
         SET folder_path = ?, avatar_image_path = ?, thumbnail_image_path = ?,
             map_image_path = ?, map_max_zoom = ?, map_start_zoom = ?, map_goto_zoom = ?, map_labels_always = ?
         WHERE id = ?`
      ).run(
        isSpot ? null : locFolder,
        avatarPath,
        thumbnailPath,
        mapPath,
        l.map_max_zoom ?? null,
        l.map_start_zoom ?? null,
        l.map_goto_zoom ?? null,
        l.map_labels_always ?? 0,
        newId
      );
    }
    for (const l of body.locations ?? []) {
      if (l.parent_id != null && locationFolderByOldId.has(l.parent_id) && !locationFolderByOldId.has(l.id)) {
        next.push(l);
      }
    }
    frontier = next;
  }

  const beingIdMap = new Map<number, number>();
  const insertBeing = db.prepare(
    `INSERT INTO setting_beings (setting_id, name, category, location_id, statblock_short, statblock_full, history, behavior)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertBeingStatblock = db.prepare(
    `INSERT INTO statblocks (owner_type, owner_id, kind, format, content, note, theme, density)
     VALUES ('being', ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const b of body.beings ?? []) {
    const r = insertBeing.run(
      newSettingId,
      b.name,
      b.category || "bestiary",
      b.location_id != null ? locationIdMap.get(b.location_id) ?? null : null,
      b.statblock_short || "",
      b.statblock_full || "",
      b.history || "",
      b.behavior || ""
    );
    const newBeingId = r.lastInsertRowid as number;
    beingIdMap.set(b.id, newBeingId);
    imported.claim("being", newBeingId, b.uid);
    copyPlainFields("setting_beings", newBeingId, b as Record<string, unknown>);
    insertChapters("being_chapters", "being_id", newBeingId, b.chapters);
    if (b.avatar_data || b.thumbnail_data) {
      const beingFolderPath = beingFolder(folder, b.name);
      const { avatarPath, thumbnailPath } = await writeEntityImages(beingFolderPath, b);
      db.prepare(
        "UPDATE setting_beings SET folder_path = ?, avatar_image_path = ?, thumbnail_image_path = ? WHERE id = ?"
      ).run(beingFolderPath, avatarPath, thumbnailPath, newBeingId);
    }
    for (const sb of b.statblocks ?? []) {
      const sbRow = insertBeingStatblock.run(newBeingId, sb.kind, sb.format, sb.content, sb.note || "", sb.theme, sb.density);
      // Статблок своего uid не имеет, но ссылки в его содержимом есть.
      imported.track("statblocks", sbRow.lastInsertRowid as number);
    }
  }

  const communityIdMap = new Map<number, number>();
  const insertCommunity = db.prepare(
    `INSERT INTO setting_communities (setting_id, parent_id, name, description, history, current_situation, features, goals)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`
  );
  for (const c of body.communities ?? []) {
    const r = insertCommunity.run(
      newSettingId,
      c.name,
      c.description || "",
      c.history || "",
      c.current_situation || "",
      c.features || "",
      c.goals || ""
    );
    communityIdMap.set(c.id, r.lastInsertRowid as number);
    imported.claim("community", r.lastInsertRowid as number, c.uid);
    copyPlainFields("setting_communities", r.lastInsertRowid as number, c as Record<string, unknown>);
    insertChapters("community_chapters", "community_id", r.lastInsertRowid as number, c.chapters);
    if (c.avatar_data || c.thumbnail_data) {
      const communityFolderPath = communityFolder(folder, c.name);
      const { avatarPath, thumbnailPath } = await writeEntityImages(communityFolderPath, c);
      db.prepare(
        "UPDATE setting_communities SET folder_path = ?, avatar_image_path = ?, thumbnail_image_path = ? WHERE id = ?"
      ).run(communityFolderPath, avatarPath, thumbnailPath, r.lastInsertRowid);
    }
  }
  const updateCommunityParent = db.prepare("UPDATE setting_communities SET parent_id = ? WHERE id = ?");
  for (const c of body.communities ?? []) {
    if (c.parent_id == null) continue;
    const newId = communityIdMap.get(c.id);
    const newParentId = communityIdMap.get(c.parent_id);
    if (newId && newParentId) updateCommunityParent.run(newParentId, newId);
  }

  // Pins can target arbitrary entity types (per location_pins' comment in
  // schema.sql), but only location/being/community are actually part of
  // this setting export and have an id-remap available — a pin pointing at
  // a character/session/resource from the source instance can't be
  // resolved here (that entity may not exist, or exist under a different
  // id), so it's silently dropped rather than imported broken.
  const insertPin = db.prepare(
    "INSERT INTO location_pins (location_id, target_type, target_id, x, y, color, size, border_color) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  );
  for (const l of body.locations ?? []) {
    const newLocationId = locationIdMap.get(l.id);
    if (!newLocationId || !l.pins) continue;
    for (const pin of l.pins) {
      const remappedTargetId =
        pin.target_type === "location"
          ? locationIdMap.get(pin.target_id)
          : pin.target_type === "being"
            ? beingIdMap.get(pin.target_id)
            : pin.target_type === "community"
              ? communityIdMap.get(pin.target_id)
              : undefined;
      if (!remappedTargetId) continue;
      insertPin.run(
        newLocationId,
        pin.target_type,
        remappedTargetId,
        pin.x,
        pin.y,
        pin.color,
        pin.size,
        pin.border_color
      );
    }
  }

  if (body.calendarMonths) {
    const insertMonth = db.prepare(
      "INSERT INTO setting_calendar_months (setting_id, position, name, days) VALUES (?, ?, ?, ?)"
    );
    for (const m of body.calendarMonths) insertMonth.run(newSettingId, m.position, m.name, m.days);
  }
  if (body.calendarWeekdays) {
    const insertWeekday = db.prepare(
      "INSERT INTO setting_calendar_weekdays (setting_id, position, name) VALUES (?, ?, ?)"
    );
    for (const w of body.calendarWeekdays) insertWeekday.run(newSettingId, w.position, w.name);
  }
  if (body.importantDates && body.importantDates.length) {
    const ins = db.prepare(`INSERT INTO important_dates (owner_type, owner_id, title, description, date_type, color, recurrence, year, month, day, custom_rule) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const d of body.importantDates) {
      let newOwnerId: number | undefined;
      if (d.owner_type === "location") newOwnerId = locationIdMap.get(d.owner_id);
      else if (d.owner_type === "being") newOwnerId = beingIdMap.get(d.owner_id);
      else if (d.owner_type === "community") newOwnerId = communityIdMap.get(d.owner_id);
      else continue;
      if (!newOwnerId) continue;
      ins.run(d.owner_type, newOwnerId, d.title, d.description ?? "", d.date_type ?? "", d.color ?? "", d.recurrence ?? "once", d.year ?? null, d.month ?? null, d.day, d.custom_rule ?? "");
    }
  }

  if (body.artifacts) {
    const insertArtifact = db.prepare(
      "INSERT INTO artifacts (setting_id, name, owner, power, history, notes) VALUES (?, ?, ?, ?, ?, ?)"
    );
    for (const a of body.artifacts) {
      const ar = insertArtifact.run(newSettingId, a.name, a.owner || "", a.power || "", a.history || "", a.notes || "");
      imported.claim("artifact", ar.lastInsertRowid as number, a.uid);
      copyPlainFields("artifacts", ar.lastInsertRowid as number, a as Record<string, unknown>);
    }
  }
  if (body.resources) {
    const insertResource = db.prepare(
      "INSERT INTO resources (name, type, scope, setting_id, tags, notes, link_url, category, file_path) VALUES (?, ?, 'setting', ?, ?, ?, ?, ?, ?)"
    );
    const resourcesRoot = ensureSubfolder(folder, "Resources");
    const placed: { id: number; album?: string }[] = [];
    for (const r of body.resources) {
      let filePath: string | null = null;
      if (r.file_data) {
        const subdir = r.category ? RESOURCE_CATEGORY_SUBDIR[r.category] : undefined;
        const targetFolder = subdir ? ensureSubfolder(resourcesRoot, subdir) : resourcesRoot;
        filePath = await writeBase64File(targetFolder, r.file_data.filename, r.file_data.base64);
      }
      const rr = insertResource.run(
        r.name,
        r.type || "note",
        newSettingId,
        r.tags || "",
        r.notes || "",
        r.link_url ?? null,
        r.category ?? null,
        filePath
      );
      imported.claim("resource", rr.lastInsertRowid as number, r.uid);
      copyPlainFields("resources", rr.lastInsertRowid as number, r as Record<string, unknown>);
      placed.push({ id: Number(rr.lastInsertRowid), album: r.album_name });
    }
    applyImportedAlbums(newSettingId, body.albums, placed);
  }

  const maps = { locationIdMap, beingIdMap, communityIdMap, newSettingId };
  linkImportedSetting(body, maps);
  await linkRelationsAndCalendar(body, maps);
  linkLocationExits(body, locationIdMap);
  if (withImages) await insertGalleries(body, folder, maps);

  imported.resolve();

  // Import adventures if present
  if (body.adventures && body.adventures.length > 0) {
    for (const adventure of body.adventures) {
      await importAdventureExport(newSettingId, adventure as Record<string, unknown>, { withImages });
    }
  }

  // Проходить по чужим текстам не нужно: зачёркнутые ссылки на то, что принёс
  // этот сеттинг, оживают сами — их ключ теперь резолвится.
  return newSettingId;
}

// Merges a newer export into an already-materialized setting IN PLACE — same
// philosophy as updateSystemFromExport in systems.ts: match by name (plus
// parent-name-path for the two hierarchical tables), keep ids for anything
// that still exists in the new file so links survive, insert anything new,
// and never touch/delete rows that only exist in the *old* copy (hand-added
// locations/beings/communities are left alone). Call sites are expected to
// snapshot a backup first (see POST /:id/update).
function buildNamePathKey(
  row: { id: number; parent_id: number | null; name: string },
  byId: Map<number, { parent_id: number | null; name: string }>
): string {
  const parts: string[] = [];
  const seen = new Set<number>();
  let cur: { parent_id: number | null; name: string } | undefined = row;
  let curId: number | null = row.id;
  while (cur) {
    parts.unshift(cur.name);
    if (cur.parent_id == null || seen.has(cur.parent_id)) break;
    seen.add(cur.parent_id);
    curId = cur.parent_id;
    cur = byId.get(curId);
  }
  return parts.join("/");
}

export interface SettingUpdateSummary {
  locationsAdded: number;
  locationsUpdated: number;
  locationsKeptLocal: number;
  beingsAdded: number;
  beingsUpdated: number;
  beingsKeptLocal: number;
  statblocksAdded: number;
  statblocksUpdated: number;
  communitiesAdded: number;
  communitiesUpdated: number;
  communitiesKeptLocal: number;
}

export async function updateSettingFromExport(
  targetSettingId: number,
  body: SettingExportData
): Promise<SettingUpdateSummary> {
  const targetSetting = db.prepare("SELECT folder_path FROM settings WHERE id = ?").get(targetSettingId) as {
    folder_path: string;
  };
  const geoRoot = settingGeographyRoot(targetSetting.folder_path);

  // См. updateSystemFromExport: при слиянии uid из файла побеждает локальный.
  const imported = new ImportedEntities();

  const summary: SettingUpdateSummary = {
    locationsAdded: 0,
    locationsUpdated: 0,
    locationsKeptLocal: 0,
    beingsAdded: 0,
    beingsUpdated: 0,
    beingsKeptLocal: 0,
    statblocksAdded: 0,
    statblocksUpdated: 0,
    communitiesAdded: 0,
    communitiesUpdated: 0,
    communitiesKeptLocal: 0,
  };

  // --- Locations: match by name-path through parent_id ---
  const existingLocations = db
    .prepare("SELECT id, parent_id, name, kind, description FROM setting_locations WHERE setting_id = ? AND archived_at IS NULL")
    .all(targetSettingId) as { id: number; parent_id: number | null; name: string; kind: string; description: string }[];
  const existingLocationById = new Map(existingLocations.map((l) => [l.id, l]));
  const existingLocationByKey = new Map(existingLocations.map((l) => [buildNamePathKey(l, existingLocationById), l.id]));
  const locationIdMap = new Map<number, number>();
  const insertLocation = db.prepare(
    "INSERT INTO setting_locations (setting_id, parent_id, name, kind, description) VALUES (?, ?, ?, ?, ?)"
  );
  const updateLocation = db.prepare("UPDATE setting_locations SET kind = ?, description = ? WHERE id = ?");
  const touchedLocationIds = new Set<number>();
  for (const l of body.locations ?? []) {
    const key = buildNamePathKey(l, new Map((body.locations ?? []).map((x) => [x.id, x])));
    const existingId = existingLocationByKey.get(key);
    if (existingId) {
      updateLocation.run(l.kind || "", l.description || "", existingId);
      locationIdMap.set(l.id, existingId);
      imported.claim("location", existingId, l.uid);
      // role синхронизируется здесь же через copyPlainFields (не в NEVER_COPY);
      // origin_location_id там же отфильтрован и пересчитывается проходом ниже.
      copyPlainFields("setting_locations", existingId, l as Record<string, unknown>);
      mergeChapters("location_chapters", "location_id", existingId, l.chapters);
      mergeLocationContent(existingId, l.content);
      touchedLocationIds.add(existingId);
      summary.locationsUpdated++;
    } else {
      const newParentId = l.parent_id == null ? null : locationIdMap.get(l.parent_id) ?? null;
      const info = insertLocation.run(targetSettingId, newParentId, l.name, l.kind || "", l.description || "");
      const insertedId = info.lastInsertRowid as number;
      locationIdMap.set(l.id, insertedId);
      imported.claim("location", insertedId, l.uid);
      copyPlainFields("setting_locations", insertedId, l as Record<string, unknown>);
      mergeChapters("location_chapters", "location_id", insertedId, l.chapters);
      mergeLocationContent(insertedId, l.content);
      touchedLocationIds.add(insertedId);
      summary.locationsAdded++;
      if (l.avatar_data || l.thumbnail_data || l.map_data) {
        const parentFolder =
          newParentId != null
            ? (
                db.prepare("SELECT folder_path FROM setting_locations WHERE id = ?").get(newParentId) as
                  | { folder_path: string | null }
                  | undefined
              )?.folder_path ?? geoRoot
            : geoRoot;
        // Точки — в папку родителя с префиксом, без своей папки (этап 9).
        const isSpot = l.role === "spot";
        const locFolder = isSpot ? parentFolder : locationFolder(parentFolder, l.name);
        const prefix = isSpot
          ? `zone-${insertedId}-`
          : "";
        const { avatarPath, thumbnailPath } = await writeEntityImages(locFolder, l, prefix);
        const mapPath = l.map_data
          ? await writeBase64File(locFolder, `${prefix}map-${l.map_data.filename}`, l.map_data.base64)
          : null;
        db.prepare(
          `UPDATE setting_locations
           SET folder_path = ?, avatar_image_path = ?, thumbnail_image_path = ?,
               map_image_path = ?, map_max_zoom = ?, map_start_zoom = ?, map_goto_zoom = ?, map_labels_always = ?
           WHERE id = ?`
        ).run(
          isSpot ? null : locFolder,
          avatarPath,
          thumbnailPath,
          mapPath,
          l.map_max_zoom ?? null,
          l.map_start_zoom ?? null,
          l.map_goto_zoom ?? null,
          l.map_labels_always ?? 0,
          insertedId
        );
      }
      // Pins aren't remapped on the merge/update path — matching pins would
      // need beingIdMap/communityIdMap built ahead of when they're actually
      // populated further down this function (locations are processed first
      // here), and merge-updates already lean conservative (never touching
      // what a GM might have hand-edited locally). A full re-export/import
      // (see importSettingExport) is the reliable way to bring pins over.
    }
  }
  summary.locationsKeptLocal = existingLocations.filter((l) => !touchedLocationIds.has(l.id)).length;

  // Backlink «сделана из точки» (этап 9): сырые id файла → новые id.
  {
    const remapOrigin = db.prepare(
      "UPDATE setting_locations SET origin_location_id = ? WHERE id = ?"
    );
    for (const l of body.locations ?? []) {
      const newId = locationIdMap.get(l.id);
      if (newId && l.origin_location_id != null) {
        remapOrigin.run(locationIdMap.get(l.origin_location_id) ?? null, newId);
      }
    }
  }

  // --- Communities: same name-path matching as locations ---
  const existingCommunities = db
    .prepare(
      "SELECT id, parent_id, name, description, history, current_situation, features, goals FROM setting_communities WHERE setting_id = ? AND archived_at IS NULL"
    )
    .all(targetSettingId) as {
    id: number;
    parent_id: number | null;
    name: string;
    description: string;
    history: string;
    current_situation: string;
    features: string;
    goals: string;
  }[];
  const existingCommunityById = new Map(existingCommunities.map((c) => [c.id, c]));
  const existingCommunityByKey = new Map(
    existingCommunities.map((c) => [buildNamePathKey(c, existingCommunityById), c.id])
  );
  const communityIdMap = new Map<number, number>();
  const insertCommunity = db.prepare(
    `INSERT INTO setting_communities (setting_id, parent_id, name, description, history, current_situation, features, goals)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const updateCommunity = db.prepare(
    "UPDATE setting_communities SET description = ?, history = ?, current_situation = ?, features = ?, goals = ? WHERE id = ?"
  );
  const touchedCommunityIds = new Set<number>();
  for (const c of body.communities ?? []) {
    const key = buildNamePathKey(c, new Map((body.communities ?? []).map((x) => [x.id, x])));
    const existingId = existingCommunityByKey.get(key);
    if (existingId) {
      updateCommunity.run(
        c.description || "",
        c.history || "",
        c.current_situation || "",
        c.features || "",
        c.goals || "",
        existingId
      );
      communityIdMap.set(c.id, existingId);
      imported.claim("community", existingId, c.uid);
      copyPlainFields("setting_communities", existingId, c as Record<string, unknown>);
      mergeChapters("community_chapters", "community_id", existingId, c.chapters);
      touchedCommunityIds.add(existingId);
      summary.communitiesUpdated++;
    } else {
      const newParentId = c.parent_id == null ? null : communityIdMap.get(c.parent_id) ?? null;
      const info = insertCommunity.run(
        targetSettingId,
        newParentId,
        c.name,
        c.description || "",
        c.history || "",
        c.current_situation || "",
        c.features || "",
        c.goals || ""
      );
      const insertedId = info.lastInsertRowid as number;
      communityIdMap.set(c.id, insertedId);
      imported.claim("community", insertedId, c.uid);
      copyPlainFields("setting_communities", insertedId, c as Record<string, unknown>);
      mergeChapters("community_chapters", "community_id", insertedId, c.chapters);
      touchedCommunityIds.add(insertedId);
      summary.communitiesAdded++;
      if (c.avatar_data || c.thumbnail_data) {
        const communityFolderPath = communityFolder(targetSetting.folder_path, c.name);
        const { avatarPath, thumbnailPath } = await writeEntityImages(communityFolderPath, c);
        db.prepare(
          "UPDATE setting_communities SET folder_path = ?, avatar_image_path = ?, thumbnail_image_path = ? WHERE id = ?"
        ).run(communityFolderPath, avatarPath, thumbnailPath, insertedId);
      }
    }
  }
  summary.communitiesKeptLocal = existingCommunities.filter((c) => !touchedCommunityIds.has(c.id)).length;

  // --- Beings: matched by name (no hierarchy of their own) ---
  const existingBeings = db
    .prepare(
      "SELECT id, name, category, location_id, statblock_short, statblock_full, history, behavior FROM setting_beings WHERE setting_id = ? AND archived_at IS NULL"
    )
    .all(targetSettingId) as {
    id: number;
    name: string;
    category: string;
    location_id: number | null;
    statblock_short: string;
    statblock_full: string;
    history: string;
    behavior: string;
  }[];
  const existingBeingByName = new Map(existingBeings.map((b) => [b.name, b.id]));
  const insertBeing = db.prepare(
    `INSERT INTO setting_beings (setting_id, name, category, location_id, statblock_short, statblock_full, history, behavior)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const updateBeing = db.prepare(
    "UPDATE setting_beings SET category = ?, location_id = ?, statblock_short = ?, statblock_full = ?, history = ?, behavior = ? WHERE id = ?"
  );
  const touchedBeingIds = new Set<number>();
  const beingIdMap = new Map<number, number>();
  for (const b of body.beings ?? []) {
    const newLocationId = b.location_id != null ? locationIdMap.get(b.location_id) ?? null : null;
    const existingId = existingBeingByName.get(b.name);
    if (existingId) {
      updateBeing.run(
        b.category || "bestiary",
        newLocationId,
        b.statblock_short || "",
        b.statblock_full || "",
        b.history || "",
        b.behavior || "",
        existingId
      );
      touchedBeingIds.add(existingId);
      beingIdMap.set(b.id, existingId);
      imported.claim("being", existingId, b.uid);
      copyPlainFields("setting_beings", existingId, b as Record<string, unknown>);
      mergeChapters("being_chapters", "being_id", existingId, b.chapters);
      summary.beingsUpdated++;
    } else {
      const info = insertBeing.run(
        targetSettingId,
        b.name,
        b.category || "bestiary",
        newLocationId,
        b.statblock_short || "",
        b.statblock_full || "",
        b.history || "",
        b.behavior || ""
      );
      const insertedId = info.lastInsertRowid as number;
      touchedBeingIds.add(insertedId);
      beingIdMap.set(b.id, insertedId);
      imported.claim("being", insertedId, b.uid);
      copyPlainFields("setting_beings", insertedId, b as Record<string, unknown>);
      mergeChapters("being_chapters", "being_id", insertedId, b.chapters);
      summary.beingsAdded++;
      if (b.avatar_data || b.thumbnail_data) {
        const beingFolderPath = beingFolder(targetSetting.folder_path, b.name);
        const { avatarPath, thumbnailPath } = await writeEntityImages(beingFolderPath, b);
        db.prepare(
          "UPDATE setting_beings SET folder_path = ?, avatar_image_path = ?, thumbnail_image_path = ? WHERE id = ?"
        ).run(beingFolderPath, avatarPath, thumbnailPath, insertedId);
      }
    }
  }
  summary.beingsKeptLocal = existingBeings.filter((b) => !touchedBeingIds.has(b.id)).length;

  // --- Being statblocks: match by (being, format) — same "refresh official
  // content, leave any extra hand-added format alone" philosophy as entry
  // statblocks in updateSystemFromExport. Scoped to touchedBeingIds.
  const touchedBeingIdList = [...touchedBeingIds];
  const existingBeingStatblocks = touchedBeingIdList.length
    ? (db
        .prepare(
          `SELECT id, owner_id, format FROM statblocks
           WHERE owner_type = 'being' AND owner_id IN (${touchedBeingIdList.map(() => "?").join(",")})`
        )
        .all(...touchedBeingIdList) as { id: number; owner_id: number; format: string }[])
    : [];
  const existingBeingStatblockByKey = new Map(
    existingBeingStatblocks.map((s) => [`${s.owner_id}:${s.format}`, s.id])
  );
  const insertBeingStatblock = db.prepare(
    `INSERT INTO statblocks (owner_type, owner_id, kind, format, content, note, theme, density)
     VALUES ('being', ?, ?, ?, ?, ?, ?, ?)`
  );
  const updateBeingStatblock = db.prepare(
    "UPDATE statblocks SET kind = ?, content = ?, note = ?, theme = ?, density = ? WHERE id = ?"
  );
  for (const b of body.beings ?? []) {
    const newBeingId = beingIdMap.get(b.id);
    if (!newBeingId || !b.statblocks) continue;
    for (const sb of b.statblocks) {
      const existingId = existingBeingStatblockByKey.get(`${newBeingId}:${sb.format}`);
      if (existingId) {
        updateBeingStatblock.run(sb.kind, sb.content, sb.note || "", sb.theme, sb.density, existingId);
        summary.statblocksUpdated++;
      } else {
        insertBeingStatblock.run(newBeingId, sb.kind, sb.format, sb.content, sb.note || "", sb.theme, sb.density);
        summary.statblocksAdded++;
      }
    }
  }

  // --- Calendar / artifacts / setting-scoped resources: match by name,
  // update or insert, never delete a local-only row. Small, low-conflict
  // config-like tables, so no summary counters for these — kept simple.
  if (body.calendarMonths) {
    const existing = db
      .prepare("SELECT id, name FROM setting_calendar_months WHERE setting_id = ?")
      .all(targetSettingId) as { id: number; name: string }[];
    const byName = new Map(existing.map((m) => [m.name, m.id]));
    const insert = db.prepare(
      "INSERT INTO setting_calendar_months (setting_id, position, name, days) VALUES (?, ?, ?, ?)"
    );
    const update = db.prepare("UPDATE setting_calendar_months SET position = ?, days = ? WHERE id = ?");
    for (const m of body.calendarMonths) {
      const existingId = byName.get(m.name);
      if (existingId) update.run(m.position, m.days, existingId);
      else insert.run(targetSettingId, m.position, m.name, m.days);
    }
  }
  if (body.calendarWeekdays) {
    const existing = db
      .prepare("SELECT id, name FROM setting_calendar_weekdays WHERE setting_id = ?")
      .all(targetSettingId) as { id: number; name: string }[];
    const byName = new Map(existing.map((w) => [w.name, w.id]));
    const insert = db.prepare("INSERT INTO setting_calendar_weekdays (setting_id, position, name) VALUES (?, ?, ?)");
    const update = db.prepare("UPDATE setting_calendar_weekdays SET position = ? WHERE id = ?");
    for (const w of body.calendarWeekdays) {
      const existingId = byName.get(w.name);
      if (existingId) update.run(w.position, existingId);
      else insert.run(targetSettingId, w.position, w.name);
    }
  }
  if (body.artifacts) {
    const existing = db.prepare("SELECT id, name FROM artifacts WHERE setting_id = ? AND archived_at IS NULL").all(
      targetSettingId
    ) as { id: number; name: string }[];
    const byName = new Map(existing.map((a) => [a.name, a.id]));
    const insert = db.prepare(
      "INSERT INTO artifacts (setting_id, name, owner, power, history, notes) VALUES (?, ?, ?, ?, ?, ?)"
    );
    const update = db.prepare("UPDATE artifacts SET owner = ?, power = ?, history = ?, notes = ? WHERE id = ?");
    for (const a of body.artifacts) {
      const existingId = byName.get(a.name);
      if (existingId) update.run(a.owner || "", a.power || "", a.history || "", a.notes || "", existingId);
      else insert.run(targetSettingId, a.name, a.owner || "", a.power || "", a.history || "", a.notes || "");
    }
  }
  if (body.resources) {
    const existing = db
      .prepare("SELECT id, name FROM resources WHERE setting_id = ? AND archived_at IS NULL")
      .all(targetSettingId) as { id: number; name: string }[];
    const byName = new Map(existing.map((r) => [r.name, r.id]));
    const insert = db.prepare(
      "INSERT INTO resources (name, type, scope, setting_id, tags, notes, link_url, category, file_path) VALUES (?, ?, 'setting', ?, ?, ?, ?, ?, ?)"
    );
    const update = db.prepare("UPDATE resources SET tags = ?, notes = ?, link_url = ? WHERE id = ?");
    const resourcesRoot = ensureSubfolder(targetSetting.folder_path, "Resources");
    // Раскладку получателя не трогаем (Q2): в альбом из файла ложатся только
    // новые картинки, недостающие альбомы заводятся по имени.
    const placed: { id: number; album?: string }[] = [];
    for (const r of body.resources) {
      const existingId = byName.get(r.name);
      if (existingId) {
        update.run(r.tags || "", r.notes || "", r.link_url ?? null, existingId);
      } else {
        let filePath: string | null = null;
        if (r.file_data) {
          const subdir = r.category ? RESOURCE_CATEGORY_SUBDIR[r.category] : undefined;
          const targetFolder = subdir ? ensureSubfolder(resourcesRoot, subdir) : resourcesRoot;
          filePath = await writeBase64File(targetFolder, r.file_data.filename, r.file_data.base64);
        }
        const created = insert.run(
          r.name,
          r.type || "note",
          targetSettingId,
          r.tags || "",
          r.notes || "",
          r.link_url ?? null,
          r.category ?? null,
          filePath
        );
        placed.push({ id: Number(created.lastInsertRowid), album: r.album_name });
      }
    }
    applyImportedAlbums(targetSettingId, body.albums, placed);
  }

  const mergeMaps = { locationIdMap, beingIdMap, communityIdMap, newSettingId: targetSettingId };
  linkImportedSetting(body, mergeMaps);
  await linkRelationsAndCalendar(body, mergeMaps);
  linkLocationExits(body, locationIdMap);

  imported.resolve();
  return summary;
}

// Snapshots the current state of a setting as an archived backup setting,
// shared by the file-upload update route and the GitHub-catalog update route
// (modules.ts) — both merge a newer export into an existing setting and both
// need the same "one Archive-page restore away" safety net first.
export async function createSettingBackup(targetId: number, targetName: string) {
  const backupData = buildSettingExportData(targetId, ["calendar", "resources"]);
  if (!backupData) throw new Error("not found");
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  backupData.setting = { ...backupData.setting, name: `${targetName} (резерв перед обновлением, ${stamp})` };
  const backupSettingId = await importSettingExport(backupData);
  db.prepare("UPDATE settings SET archived_at = datetime('now') WHERE id = ?").run(backupSettingId);
  return { id: backupSettingId, name: db.prepare("SELECT name FROM settings WHERE id = ?").get(backupSettingId) };
}

// Updates an already-materialized setting in place from a newer export file.
// Always snapshots the current state as an archived backup setting first
// (restorable from the Archive page) before merging — see
// updateSettingFromExport for the merge rules.
settingsRouter.post("/:id/update", async (req, res) => {
  const targetId = Number(req.params.id);
  const target = db.prepare("SELECT id, name FROM settings WHERE id = ?").get(targetId) as
    | { id: number; name: string }
    | undefined;
  if (!target) return res.status(404).json({ error: "not found" });

  let backup: { id: number; name: unknown };
  try {
    backup = await createSettingBackup(targetId, target.name);
  } catch (e) {
    return res.status(500).json({ error: "не удалось создать резервную копию: " + String(e) });
  }

  let summary: SettingUpdateSummary;
  try {
    summary = await updateSettingFromExport(targetId, req.body as SettingExportData);
  } catch (e) {
    return res.status(400).json({ error: e instanceof Error ? e.message : "invalid export file" });
  }

  res.json({
    setting: db.prepare("SELECT * FROM settings WHERE id = ?").get(targetId),
    backup,
    summary,
  });
});

settingsRouter.post("/import", async (req, res) => {
  let newSettingId: number;
  try {
    // ?images=0 — поставить сеттинг без картинок: файл уже скачан целиком, но
    // раскладывать сотни мегабайт по хранилищу человек не обязан.
    newSettingId = await importSettingExport(req.body as SettingExportData, {
      withImages: req.query.images !== "0",
    });
  } catch (e) {
    return res.status(400).json({ error: e instanceof Error ? e.message : "invalid export file" });
  }
  res.status(201).json(db.prepare("SELECT * FROM settings WHERE id = ?").get(newSettingId));
});
