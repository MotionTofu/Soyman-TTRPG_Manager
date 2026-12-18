import { Router } from "express";
import multer from "multer";
import path from "path";
import { db } from "../db/db";
import { mirrorSheetRollToQueue } from "../services/initiativeSync";
import { parseLongStoryShort } from "../services/lssImport";
import { broadcastCharacterUpdate } from "../services/realtime";
import { syncCreatureDataFromStatblock } from "../services/monsterSummary";
import { beingFolder, ensureSubfolder, toFileUrl, writeReplacingOldFile } from "../services/filesystem";
import { removeOrArchive } from "../services/vaultDedup";
import { buildPortableExport, PortableExportError } from "../services/portableExport";
import { ensureCharacterFolder } from "./characters";
import { mergeContentPatch } from "../db/statblockContent";
import { logSheetEdit, sheetEditAuthor } from "../services/battles";
import type { AuthedRequest } from "../services/auth";

export const statblocksRouter = Router();
const ALLOWED_IMAGE_MIMES = /^image\/(jpeg|png|gif|webp|avif)$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (ALLOWED_IMAGE_MIMES.test(file.mimetype)) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  },
});

function withAvatarUrl<T extends { avatar_image_path?: string | null }>(row: T) {
  return { ...row, avatar_image_url: row.avatar_image_path ? toFileUrl(row.avatar_image_path) : null };
}

// A statblock's owner (character/being/compendium_entry) already has its own
// folder for characters/beings — compendium entries don't (a system's
// bestiary can have thousands of them, so no per-entry folder was ever
// created), so those share one "Statblocks" folder under the system, keyed
// by statblock id in the filename to avoid collisions.
function resolveStatblockOwnerFolder(ownerType: string, ownerId: number): string | null {
  if (ownerType === "character") {
    return ensureCharacterFolder(ownerId);
  }
  if (ownerType === "being") {
    const being = db
      .prepare(
        `SELECT b.name, b.folder_path, s.folder_path AS setting_folder_path
         FROM setting_beings b JOIN settings s ON s.id = b.setting_id WHERE b.id = ?`
      )
      .get(ownerId) as { name: string; folder_path: string | null; setting_folder_path: string } | undefined;
    if (!being) return null;
    return being.folder_path || beingFolder(being.setting_folder_path, being.name);
  }
  if (ownerType === "compendium_entry") {
    const entry = db
      .prepare(
        `SELECT sy.folder_path AS system_folder_path
         FROM compendium_entries ce JOIN systems sy ON sy.id = ce.system_id WHERE ce.id = ?`
      )
      .get(ownerId) as { system_folder_path: string } | undefined;
    if (!entry) return null;
    return ensureSubfolder(entry.system_folder_path, "Statblocks");
  }
  return null;
}

const ALLOWED_OWNER_TYPES = new Set(["character", "being", "compendium_entry"]);

// Preview without DB write — returns parsed summary + warnings so client can show modal before confirm
statblocksRouter.post("/import/preview", (req, res) => {
  const { owner_type, owner_id, json } = req.body as {
    owner_type: string;
    owner_id: number;
    json: string;
  };
  if (!owner_type || owner_id == null || !json)
    return res.status(400).json({ error: "owner_type, owner_id и json обязательны" });
  if (!ALLOWED_OWNER_TYPES.has(owner_type))
    return res.status(400).json({ error: `Недопустимый owner_type: ${owner_type}` });
  if (owner_type !== "character")
    return res.status(400).json({ error: "Импорт Long Story Short доступен только для персонажей" });
  const numericOwnerId = Number(owner_id);
  if (!Number.isFinite(numericOwnerId) || numericOwnerId <= 0)
    return res.status(400).json({ error: "Некорректный owner_id" });
  if (typeof json !== "string" || !json.trim())
    return res.status(400).json({ error: "json должен быть непустой строкой" });
  let parsed: ReturnType<typeof parseLongStoryShort>;
  try {
    parsed = parseLongStoryShort(json);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return res.status(400).json({ error: "Не удалось разобрать файл: " + msg.split("\n")[0].slice(0, 500) });
  }
  // Summarize for preview table without leaking full characterData (too large)
  const cd = parsed.characterData as Record<string, unknown>;
  const classes = cd.classes as { className: string; subclassName: string; level: number }[] | undefined;
  const attacks = cd.attacks as { name: string }[] | undefined;
  const equipSections = cd.equipmentSections as { items: unknown[] }[] | undefined;
  const preview = {
    characterName: parsed.characterName,
    shortText: parsed.shortText,
    warnings: parsed.warnings,
    // Полный разбор для визарда подтверждений (тикет 04): клиент правит
    // локально и сохраняет обычным POST /statblocks, без черновиков в БД.
    characterData: parsed.characterData,
    rawExtras: parsed.rawExtras,
    summary: {
      raceName: cd.raceName,
      raceId: cd.raceId,
      className: classes?.[0]?.className ?? "",
      subclassName: classes?.[0]?.subclassName ?? "",
      classId: (classes?.[0] as Record<string, unknown> | undefined)?.classId ?? null,
      subclassId: (classes?.[0] as Record<string, unknown> | undefined)?.subclassId ?? null,
      level: classes?.[0]?.level ?? 1,
      armorClass: cd.armorClass,
      hitPointMax: cd.hitPointMax,
      speed: cd.speed,
      abilities: cd.abilities,
      skillCount: Object.keys((cd.skillProfs as object) ?? {}).length,
      attackCount: attacks?.length ?? 0,
      equipmentCount: equipSections?.[0]?.items?.length ?? 0,
      hasSpells: false, // LSS spells are IDs, not mappable — preview flags via warnings
    },
  };
  res.json(preview);
});

statblocksRouter.post("/import", (req, res) => {
  const { owner_type, owner_id, json } = req.body as {
    owner_type: string;
    owner_id: number;
    json: string;
  };
  if (!owner_type || owner_id == null || !json)
    return res.status(400).json({ error: "owner_type, owner_id и json обязательны" });
  if (!ALLOWED_OWNER_TYPES.has(owner_type))
    return res.status(400).json({ error: `Недопустимый owner_type: ${owner_type}` });
  const numericOwnerId = Number(owner_id);
  if (!Number.isFinite(numericOwnerId) || numericOwnerId <= 0)
    return res.status(400).json({ error: "Некорректный owner_id" });
  if (typeof json !== "string" || !json.trim())
    return res.status(400).json({ error: "json должен быть непустой строкой" });
  // LSS import is only meaningful for characters — being/compendium_entry get a plain text fallback
  if (owner_type !== "character") {
    return res.status(400).json({ error: "Импорт Long Story Short доступен только для персонажей (owner_type=character)" });
  }
  // Early owner existence check (character)
  const ownerExists = db.prepare("SELECT id FROM characters WHERE id = ?").get(numericOwnerId);
  if (!ownerExists) return res.status(404).json({ error: "Персонаж не найден" });

  let parsed: ReturnType<typeof parseLongStoryShort>;
  try {
    parsed = parseLongStoryShort(json);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Avoid leaking full stack — only first line
    const safe = msg.split("\n")[0].slice(0, 500);
    return res.status(400).json({ error: "Не удалось разобрать файл: " + safe });
  }

  const note = `Импортировано из Long Story Short${parsed.characterName ? ` (${parsed.characterName})` : ""}`;
  const insert = db.transaction((content: string) => {
    const info = db
      .prepare(
        "INSERT INTO statblocks (owner_type, owner_id, kind, format, content, note) VALUES (?, ?, ?, ?, ?, ?)"
      )
      .run(owner_type, numericOwnerId, "full", "dnd_character", content, note);
    return info.lastInsertRowid;
  });

  let newId: number | bigint;
  try {
    newId = insert(JSON.stringify(parsed.characterData));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return res.status(500).json({ error: "Не удалось сохранить статблок: " + msg.slice(0, 300) });
  }

  // Realtime — same as PUT /:id so other windows refresh
  try {
    broadcastCharacterUpdate(numericOwnerId, "sheet");
  } catch {
    /* broadcast is best-effort */
  }

  const row = db.prepare("SELECT * FROM statblocks WHERE id = ?").get(newId) as { avatar_image_path: string | null };
  res.status(201).json({
    characterName: parsed.characterName,
    warnings: parsed.warnings,
    shortText: parsed.shortText,
    statblock: withAvatarUrl(row),
  });
});

statblocksRouter.get("/", (req, res) => {
  const { owner_type, owner_id, owner_ids, archived } = req.query as {
    owner_type?: string;
    owner_id?: string;
    owner_ids?: string;
    archived?: string;
  };
  // Каталог раздела справочника (вызовы LitM) читает статблоки всех записей
  // раздела одним запросом, а не по запросу на запись. Только записи
  // справочника: листы персонажей так не отдаются.
  if (owner_ids !== undefined) {
    if (owner_type !== "compendium_entry")
      return res.status(400).json({ error: "owner_ids — только для owner_type=compendium_entry" });
    const ids = [...new Set(owner_ids.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 1000);
    if (!ids.length) return res.json([]);
    const rows = db
      .prepare(
        `SELECT * FROM statblocks
          WHERE owner_type = 'compendium_entry' AND owner_id IN (${ids.map(() => "?").join(",")}) AND archived_at IS NULL
          ORDER BY owner_id, created_at`
      )
      .all(...ids) as { avatar_image_path: string | null }[];
    return res.json(rows.map(withAvatarUrl));
  }
  if (!owner_type || !owner_id)
    return res.status(400).json({ error: "owner_type and owner_id are required" });
  // `archived=1` — корзина статблоков владельца. Удалённый статблок до сих
  // пор становился невидимым навсегда: вернуть его можно было только через
  // тост «Отменить», живший восемь секунд, а после этого он просто лежал в
  // базе, и места на диске занятого портретом никто не возвращал.
  const onlyArchived = archived === "1" || archived === "true";
  const rows = db
    .prepare(
      `SELECT * FROM statblocks
        WHERE owner_type = ? AND owner_id = ? AND archived_at IS ${onlyArchived ? "NOT NULL" : "NULL"}
        ORDER BY ${onlyArchived ? "archived_at DESC" : "created_at"}`
    )
    .all(owner_type, owner_id) as { avatar_image_path: string | null }[];
  res.json(rows.map(withAvatarUrl));
});

// Автономный HTML / резервная копия в форматах OneShot (гриллинг 2026-09-26,
// Q13/Q14). Игроку доступен автономный лист, полный каталог — только мастеру.
statblocksRouter.get("/:id/portable", async (req: AuthedRequest, res, next) => {
  const kind = req.query.kind === "backup" ? "backup" : "html";
  res.set("Cache-Control", "private, no-store");
  if (kind === "backup" && req.user?.role !== "gm") {
    return res.status(403).json({ error: "Полная копия содержит справочник мастера. Для своего листа скачайте HTML." });
  }
  try {
    res.json(await buildPortableExport(Number(req.params.id), kind, req.query.large === "1"));
  } catch (e) {
    if (e instanceof PortableExportError) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// Персонаж = лист (гриллинг 2026-09-27, Q23): имя персонажа берётся из листа,
// отдельного «Переименовать» больше нет. Папка в хранилище не переименовывается —
// автосохранение шлёт имя по буквам, а переименование папки на каждую букву
// ловит блокировки файлов. ponytail: папка остаётся со старым именем; чинить,
// если имя папки станет видно пользователю.
function syncCharacterName(ownerType: string, ownerId: number, format: string, content: string | null | undefined): void {
  if (ownerType !== "character" || !content || (format !== "dnd_character" && format !== "litm_character")) return;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return;
  }
  const raw = format === "dnd_character" ? parsed.characterName : parsed.name;
  const name = typeof raw === "string" ? raw.trim().slice(0, 80) : "";
  if (!name) return;
  const changed = db
    .prepare("UPDATE characters SET character_name = ? WHERE id = ? AND character_name <> ?")
    .run(name, ownerId, name).changes;
  if (changed) broadcastCharacterUpdate(ownerId);
}

statblocksRouter.post("/", (req, res) => {
  const { owner_type, owner_id, kind, format, content, note, creation_key } = req.body as {
    owner_type: string;
    owner_id: number;
    kind?: string;
    format?: string;
    content?: string;
    note?: string;
    creation_key?: string;
  };
  if (!owner_type || !owner_id)
    return res.status(400).json({ error: "owner_type and owner_id are required" });
  if (creation_key !== undefined && (
    owner_type !== "character" || format !== "litm_character" ||
    typeof creation_key !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(creation_key)
  )) {
    return res.status(400).json({ error: "Некорректный ключ создания листа LitM" });
  }
  let nextContent = content ?? "";
  if (creation_key !== undefined) {
    const campaign = db.prepare(
      "SELECT c.group_theme_litm FROM characters h LEFT JOIN campaigns c ON c.id = h.campaign_id WHERE h.id = ?"
    ).get(owner_id) as { group_theme_litm: string | null } | undefined;
    if (!campaign) return res.status(404).json({ error: "Персонаж не найден" });
    let sheet: Record<string, unknown>;
    try {
      sheet = JSON.parse(nextContent);
      if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) throw new Error();
    } catch {
      return res.status(400).json({ error: "Лист LitM должен быть объектом JSON" });
    }
    if (campaign.group_theme_litm) {
      try {
        sheet.fellowshipTheme = JSON.parse(campaign.group_theme_litm);
      } catch {
        // В старой кампании может быть повреждённая общая тема.
      }
    }
    nextContent = JSON.stringify(sheet);
  }
  const info = db
    .prepare(
      `INSERT INTO statblocks (owner_type, owner_id, kind, format, content, note, updated_at, creation_key)
       VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'), ?)
       ON CONFLICT (owner_type, owner_id, creation_key) DO NOTHING`
    )
    .run(owner_type, owner_id, kind ?? "full", format ?? "text", nextContent, note ?? "", creation_key ?? null);
  if (!info.changes) {
    // Ответ первого запроса мог потеряться. Повтор возвращает тот же лист,
    // в том числе если его успели отредактировать после создания.
    const existing = db.prepare("SELECT * FROM statblocks WHERE owner_type = ? AND owner_id = ? AND creation_key = ?")
      .get(owner_type, owner_id, creation_key) as { avatar_image_path: string | null };
    return res.json(withAvatarUrl(existing));
  }
  const row = db.prepare("SELECT * FROM statblocks WHERE id = ?").get(info.lastInsertRowid) as {
    owner_type: string;
    owner_id: number;
    format: string;
    avatar_image_path: string | null;
  };
  // Сохранение dnd-статблока монстра — источник истины: сводка разделов идёт
  // в ту же секунду (см. обратный ход writeDndCreatureSummary).
  if (row.owner_type === "compendium_entry" && row.format === "dnd_creature") {
    syncCreatureDataFromStatblock(db, row.owner_id);
  }
  syncCharacterName(row.owner_type, row.owner_id, row.format, nextContent);
  if (creation_key !== undefined) broadcastCharacterUpdate(row.owner_id, "sheet");
  res.status(201).json(withAvatarUrl(row));
});

// Форматы, у которых `content` — это JSON. Пустая строка допустима: так
// заводится свежий статблок до первого сохранения.
const JSON_FORMATS = new Set(["litm_character", "litm_challenge", "dnd_character", "dnd_creature", "zip_character", "zip_creature"]);

statblocksRouter.put("/:id", (req, res) => {
  const { kind, content, note, theme, density, contentPatch, baseUpdatedAt, combat } = req.body as {
    kind?: string;
    content?: string;
    note?: string;
    theme?: string;
    density?: string;
    contentPatch?: Record<string, unknown>;
    baseUpdatedAt?: string | null;
    /** Правка с пульта боя — её строку в лог пишет сам пульт (шаг 4). */
    combat?: boolean;
  };
  // Раньше UPDATE по несуществующему id молча ничего не менял, а ответом
  // уходил 200 с пустым телом — клиент считал, что сохранил. Статблок, снесённый
  // на другом устройстве, съедал правку без единого следа.
  const existing = db
    .prepare("SELECT id, format, content, updated_at FROM statblocks WHERE id = ?")
    .get(req.params.id) as
    | { id: number; format: string; content: string; updated_at: string | null }
    | undefined;
  if (!existing) return res.status(404).json({ error: "Статблок не найден — возможно, он удалён" });
  // Снимок целиком принимается только поверх той версии, которую отправитель
  // видел. Патчу проверка не нужна: он не трогает чужих полей.
  if (
    typeof content === "string" &&
    typeof baseUpdatedAt === "string" &&
    existing.updated_at &&
    existing.updated_at !== baseUpdatedAt
  ) {
    return res.status(409).json({
      error: "Статблок изменён в другом окне — откройте его заново, чтобы не потерять чужую правку",
      updated_at: existing.updated_at,
    });
  }
  if (contentPatch !== undefined) {
    if (contentPatch === null || typeof contentPatch !== "object" || Array.isArray(contentPatch)) {
      return res.status(400).json({ error: "contentPatch должен быть объектом" });
    }
    if (!JSON_FORMATS.has(existing.format)) {
      return res.status(400).json({ error: "contentPatch применим только к JSON-форматам" });
    }
  }
  // Битый JSON в content означает, что лист откроется пустым (normalize*
  // разбирает `{}` вместо данных) — то есть тихая потеря чарника. Дешевле
  // отказать здесь, чем разбирать потом.
  if (typeof content === "string" && content.trim() && JSON_FORMATS.has(existing.format)) {
    try {
      JSON.parse(content);
    } catch {
      return res.status(400).json({ error: "content не разбирается как JSON" });
    }
  }
  const nextContent =
    contentPatch !== undefined
      ? mergeContentPatch(existing.content ?? "", contentPatch)
      : (content ?? null);
  db.prepare(
    `UPDATE statblocks SET
       kind = COALESCE(?, kind), content = COALESCE(?, content), note = COALESCE(?, note),
       theme = COALESCE(?, theme), density = COALESCE(?, density),
       updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
     WHERE id = ?`
  ).run(kind ?? null, nextContent, note ?? null, theme ?? null, density ?? null, req.params.id);
  const updated = db.prepare("SELECT * FROM statblocks WHERE id = ?").get(req.params.id) as
    | {
        owner_type: string;
        owner_id: number;
        format: string;
        avatar_image_path: string | null;
      }
    | undefined;
  if (!updated) {
    res.status(404).json({ error: "Статблок не найден" });
    return;
  }
  if (updated.owner_type === "character") {
    broadcastCharacterUpdate(updated.owner_id, "sheet");
    // Персонаж в идущем бою, правка не с пульта — строка в лог боя (Q69).
    if (updated.format === "dnd_character" && !combat)
      logSheetEdit(updated.owner_id, existing.content, nextContent ?? existing.content, sheetEditAuthor((req as AuthedRequest).user));
    syncCharacterName(updated.owner_type, updated.owner_id, updated.format, nextContent);
    // Брошенная инициатива на листе — зеркалом в очередь боя Мастера.
    if (updated.format === "dnd_character") mirrorSheetRollToQueue(updated.owner_id);
  }
  // Правка dnd-статблока монстра синхронизируется со сводкой записи — новое
  // значение КО/размера видно в разделе сразу, без переимпорта.
  if (updated.owner_type === "compendium_entry" && updated.format === "dnd_creature") {
    syncCreatureDataFromStatblock(db, updated.owner_id);
  }
  res.json(withAvatarUrl(updated));
});

statblocksRouter.post("/:id/avatar", upload.single("file"), async (req, res) => {
  const statblock = db
    .prepare("SELECT id, owner_type, owner_id, avatar_image_path FROM statblocks WHERE id = ?")
    .get(req.params.id) as
    | { id: number; owner_type: string; owner_id: number; avatar_image_path: string | null }
    | undefined;
  if (!statblock) return res.status(404).json({ error: "not found" });
  if (!req.file) return res.status(400).json({ error: "file is required" });

  const folder = resolveStatblockOwnerFolder(statblock.owner_type, statblock.owner_id);
  if (!folder) return res.status(404).json({ error: "owner not found" });

  const ext = path.extname(req.file.originalname) || ".jpg";
  const target = path.join(folder, `statblock-${statblock.id}-avatar${ext}`);
  await writeReplacingOldFile(target, req.file.buffer, statblock.avatar_image_path, "avatar");

  db.prepare("UPDATE statblocks SET avatar_image_path = ? WHERE id = ?").run(target, statblock.id);
  if (statblock.owner_type === "character") broadcastCharacterUpdate(statblock.owner_id, "sheet");
  res.json(withAvatarUrl({ avatar_image_path: target }));
});

// Убрать портрет статблока — с вкладки «Изображения» профиля записи, где
// портреты статблоков стоят рядом с аватаром самой записи. Файл уходит в
// _Archive той же дорогой, что и остальные удалённые картинки хранилища.
statblocksRouter.delete("/:id/avatar", (req, res) => {
  const statblock = db
    .prepare("SELECT id, owner_type, owner_id, avatar_image_path FROM statblocks WHERE id = ?")
    .get(req.params.id) as
    | { id: number; owner_type: string; owner_id: number; avatar_image_path: string | null }
    | undefined;
  if (!statblock) return res.status(404).json({ error: "not found" });
  if (statblock.avatar_image_path) {
    removeOrArchive(
      statblock.avatar_image_path,
      "archive",
      "statblock",
      statblock.id,
      `Портрет статблока ${statblock.id}`
    );
  }
  db.prepare("UPDATE statblocks SET avatar_image_path = NULL WHERE id = ?").run(statblock.id);
  if (statblock.owner_type === "character") broadcastCharacterUpdate(statblock.owner_id, "sheet");
  res.json({ avatar_image_url: null });
});

// Мягкое удаление. Раньше строка сносилась физически, и единственной
// преградой был `confirm("удалить ЭТО?")` — импортированный из LSS чарник
// уходил навсегда с одного промаха. Теперь ставится `archived_at`, GET такой
// статблок не отдаёт, а PUT /:id/restore возвращает его целиком, вместе с
// портретом: файл-портрет поэтому здесь НЕ архивируется.
statblocksRouter.delete("/:id", (req, res) => {
  const statblock = db
    .prepare(
      "SELECT id, owner_type, owner_id, format FROM statblocks WHERE id = ? AND archived_at IS NULL"
    )
    .get(req.params.id) as
    | { id: number; owner_type: string; owner_id: number; format: string }
    | undefined;
  if (!statblock) return res.status(404).json({ error: "not found" });

  db.transaction(() => {
    db.prepare("UPDATE statblocks SET archived_at = datetime('now') WHERE id = ?").run(statblock.id);
    syncEntrySummaryAfterCreatureChange(statblock);
  })();

  if (statblock.owner_type === "character") broadcastCharacterUpdate(statblock.owner_id, "sheet");
  res.json({ ok: true });
});

// Окончательное удаление — поштучно и только из корзины владельца.
// Автоочистки по сроку нет намеренно: чарник — это часы работы, и «через
// месяц сотрётся само» означает, что однажды сотрётся то, что было нужно.
// Портрет уходит той же дорогой, что и любая удалённая картинка хранилища:
// в `_Archive`, а не мимо корзины.
statblocksRouter.delete("/:id/forever", (req, res) => {
  const statblock = db
    .prepare("SELECT id, owner_type, owner_id, avatar_image_path, archived_at FROM statblocks WHERE id = ?")
    .get(req.params.id) as
    | {
        id: number;
        owner_type: string;
        owner_id: number;
        avatar_image_path: string | null;
        archived_at: string | null;
      }
    | undefined;
  if (!statblock) return res.status(404).json({ error: "not found" });
  if (statblock.archived_at == null) {
    return res.status(400).json({ error: "можно удалить навсегда только удалённый статблок" });
  }
  if (statblock.avatar_image_path) {
    removeOrArchive(
      statblock.avatar_image_path,
      "archive",
      "statblock",
      statblock.id,
      `Портрет статблока ${statblock.id}`
    );
  }
  db.prepare("DELETE FROM statblocks WHERE id = ?").run(statblock.id);
  if (statblock.owner_type === "character") broadcastCharacterUpdate(statblock.owner_id, "sheet");
  res.json({ ok: true });
});

// Отмена удаления (тост «Отменить» в StatblockList).
statblocksRouter.put("/:id/restore", (req, res) => {
  const statblock = db
    .prepare("SELECT id, owner_type, owner_id, format FROM statblocks WHERE id = ?")
    .get(req.params.id) as
    | { id: number; owner_type: string; owner_id: number; format: string }
    | undefined;
  if (!statblock) return res.status(404).json({ error: "not found" });

  db.prepare("UPDATE statblocks SET archived_at = NULL WHERE id = ?").run(statblock.id);
  // Сводка записи бестиария снимается при удалении — на возврате её надо
  // пересобрать из вернувшегося статблока, иначе фильтры останутся пустыми.
  if (statblock.owner_type === "compendium_entry" && statblock.format === "dnd_creature") {
    syncCreatureDataFromStatblock(db, statblock.owner_id);
  }
  if (statblock.owner_type === "character") broadcastCharacterUpdate(statblock.owner_id, "sheet");
  const row = db.prepare("SELECT * FROM statblocks WHERE id = ?").get(statblock.id) as {
    avatar_image_path: string | null;
  };
  res.json(withAvatarUrl(row));
});

// Для компендиум-монстра: если убран последний живой dnd_creature, сводка
// записи (data.cr/size/creature_type) перестаёт подтверждаться источником
// истины — чистим её, чтобы фильтры бестиария не показывали мёртвые значения
// (находка 10.2). Живые dnd_character/litm статблоки не мешают: их поля живут
// в другом пространстве имён. Вызывается внутри транзакции удаления.
function syncEntrySummaryAfterCreatureChange(statblock: {
  owner_type: string;
  owner_id: number;
  format: string;
}): void {
  if (statblock.owner_type !== "compendium_entry" || statblock.format !== "dnd_creature") return;
  const remaining = db
    .prepare(
      "SELECT COUNT(*) AS c FROM statblocks WHERE owner_type = 'compendium_entry' AND owner_id = ? AND format = 'dnd_creature' AND archived_at IS NULL"
    )
    .get(statblock.owner_id) as { c: number };
  if (remaining.c > 0) return;
  const entry = db.prepare("SELECT data FROM compendium_entries WHERE id = ?").get(statblock.owner_id) as
    | { data: string }
    | undefined;
  if (!entry) return;
  try {
    const data = JSON.parse(entry.data ?? "{}") as Record<string, unknown>;
    if ("cr" in data || "size" in data || "creature_type" in data) {
      delete data.cr;
      delete data.size;
      delete data.creature_type;
      db.prepare("UPDATE compendium_entries SET data = ? WHERE id = ?").run(
        JSON.stringify(data),
        statblock.owner_id
      );
    }
  } catch {
    // Битый JSON в data не должен мешать удалению статблока.
  }
}
