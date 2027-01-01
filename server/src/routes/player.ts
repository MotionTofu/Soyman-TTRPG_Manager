import {readSessionProfile,saveSessionProfile} from "./sessionProfile";
import { effectiveOpinions } from "../services/relationLayers";
import { linkKind, linkId } from "@soyman/shared";
import { Router } from "express";
import fs from "fs";
import multer from "multer";
import { randomUUID } from "crypto";
import path from "path";
import { db } from "../db/db";
import { requireAuth, type AuthedRequest } from "../services/auth";
import { PLAYER_CHAPTER_FILTER } from "../services/playerAccess";
import {
  assertVaultPath,
  standaloneCharacterFolder,
  toFileUrl,
  vaultAbs,
  writeReplacingOldFile,
} from "../services/filesystem";
import { resizeImageBuffer } from "../services/imageResize";
import { unpaidSessionsForPlayer } from "../services/finance";
import { forPlayer } from "../services/reminderDue";
import { getFlaggedSettingContent, getPlayerSectionsFor, getSettingPlayerContent } from "../services/playerContent";
import { broadcastCharacterUpdate, broadcastToGm } from "../services/realtime";
import { ensurePlayerFolder } from "../services/folderRepair";
import { entityNames, refKey } from "../services/entityNames";
import { mergeContentPatch } from "../db/statblockContent";
import { logSheetEdit, sheetEditAuthor } from "../services/battles";
import { normalizeDndCharacter, deriveSheet, parseSceneState } from "@soyman/shared";
import { matchSystemId, parsePortableImport, portableHttpError, type PortableImportData } from "../services/portableImport";
import { setCharacterRoll, mirrorSheetRollToQueue } from "../services/initiativeSync";
import { noteSessionFor } from "../services/sheetNotes";
import { vesselView, type VesselRow } from "../services/campaignVessels";
import { prefixOf, sourceCodeOf } from "../services/mentions";
import {
  LINKABLE_TYPES,
  applyCrossLinks,
  docsOfPlayerSession,
  planCrossLinks,
  type CrossLinkChoice,
  type PlanRequest,
  type SourceRef,
} from "../import/crossLinks";

const ALLOWED_IMAGE_MIMES = /^image\/(jpeg|png|gif|webp|avif)$/;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (ALLOWED_IMAGE_MIMES.test(file.mimetype)) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  },
});

// Everything here is scoped to the authenticated account's own
// player_id — never trusts an id from the request body/query for anything
// that determines *whose* data gets read or written. Used by the player
// desktop sandbox app and the player mobile app; the GM desktop app calls
// these too, but only for the GM's own player profile (an account with
// role 'gm' AND a linked player_id — see PUT /auth/players/:playerId/role):
// without this the GM looking at their own D&D 5.5 sheet gets 403 on inbox,
// transfers and world-entries, and the sheet treats them as a stranger.
export const playerRouter = Router();
playerRouter.use(requireAuth());
playerRouter.use((req: AuthedRequest, res, next) => {
  if (!req.user?.playerId) return res.status(403).json({ error: "forbidden" });
  next();
});

interface CharacterRow {
  id: number;
  player_id: number;
  campaign_id: number | null;
  character_name: string;
  avatar_image_path: string | null;
  created_at: string;
}

// Членство в кампании — по ростеру, а не по живым персонажам (2026-09-02).
// Ростером Мастер управляет сам (кнопка «выбыл» в профиле кампании), по нему
// же считаются посещаемость и список игроков. Прежняя проверка «есть активный
// персонаж» склеивала два разных события: игрок, чей персонаж погиб, вместе с
// ним терял всю кампанию — включая дневник этого персонажа, — а игрок,
// добавленный Мастером до создания персонажа, не видел ничего.
function myCampaignIds(playerId: number): number[] {
  const rows = db
    .prepare("SELECT campaign_id FROM campaign_roster WHERE player_id = ?")
    .all(playerId) as { campaign_id: number }[];
  return rows.map((r) => r.campaign_id);
}

// Выбывший (`status = 'left'`) читает всё, включая то, что Мастер откроет
// после его ухода, но ничего не пишет. Совсем закрыть кампанию Мастер может,
// убрав игрока из ростера — это соседняя кнопка.
function canWriteInCampaign(playerId: number, campaignId: number): boolean {
  const row = db
    .prepare("SELECT status FROM campaign_roster WHERE player_id = ? AND campaign_id = ?")
    .get(playerId, campaignId) as { status: string } | undefined;
  return row?.status === "active";
}

// Подать персонажа можно только в свою живую кампанию, из которой игрок не выбыл.
function canRequestCampaign(playerId: number, campaignId: number): boolean {
  if (!canWriteInCampaign(playerId, campaignId)) return false;
  return !!db.prepare("SELECT id FROM campaigns WHERE id = ? AND archived_at IS NULL").get(campaignId);
}

// Throws-as-404 guard used by every route below that takes a :characterId —
// keeps "not mine" and "doesn't exist" indistinguishable to the caller.
function requireOwnCharacter(playerId: number, characterId: string | number): CharacterRow | null {
  const row = db
    .prepare("SELECT * FROM characters WHERE id = ? AND player_id = ? AND archived_at IS NULL")
    .get(characterId, playerId) as CharacterRow | undefined;
  return row ?? null;
}

playerRouter.get("/me", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId;
  if (!playerId) return res.status(400).json({ error: "this account isn't linked to a player" });
  const player = db.prepare("SELECT id, name FROM players WHERE id = ?").get(playerId);
  const characters = db
    .prepare(
      `SELECT c.id, c.character_name, c.campaign_id, c.avatar_image_path, camp.name as campaign_name,
              camp.archived_at IS NOT NULL as campaign_archived,
              c.requested_campaign_id, req.name as requested_campaign_name
       FROM characters c
       LEFT JOIN campaigns camp ON camp.id = c.campaign_id
       LEFT JOIN campaigns req ON req.id = c.requested_campaign_id
       WHERE c.player_id = ? AND c.archived_at IS NULL
       ORDER BY c.created_at`
    )
    .all(playerId) as {
    id: number;
    character_name: string;
    campaign_id: number | null;
    avatar_image_path: string | null;
    campaign_name: string | null;
    campaign_archived: number;
    requested_campaign_id: number | null;
    requested_campaign_name: string | null;
  }[];
  // Сводка листа для кнопок «Чарников»: вид/класс/уровень для D&D, иначе
  // кнопки показывают кампанию. Парсинг дешёвый — персонажей у игрока единицы.
  const withSheets = characters.map((c) => {
    const sheet = db
      .prepare("SELECT format, content FROM statblocks WHERE owner_type = 'character' AND owner_id = ? ORDER BY id LIMIT 1")
      .get(c.id) as { format: string; content: string } | undefined;
    const base = { ...c, avatar_image_url: c.avatar_image_path ? toFileUrl(c.avatar_image_path) : null };
    if (!sheet) return { ...base, sheet: null };
    let summary: { format: string; race: string; class: string; subclass: string; level: number } | null = null;
    if (sheet.format === "dnd_character") {
      try {
        // Через общую нормализацию и `deriveSheet`, а не своим разбором JSON:
        // суммарный уровень — производная величина, и считать его здесь
        // третьим способом значит ровно то расхождение, ради которого модуль
        // и заводили.
        const d = normalizeDndCharacter(JSON.parse(sheet.content || "{}"));
        const main = [...d.classes].sort((a, b) => (b.level || 0) - (a.level || 0))[0];
        summary = {
          format: sheet.format,
          race: d.raceName ?? "",
          class: main?.className ?? "",
          subclass: main?.subclassName ?? "",
          level: deriveSheet(d).level.value,
        };
      } catch {
        summary = null;
      }
    } else {
      summary = { format: sheet.format, race: "", class: "", subclass: "", level: 0 };
    }
    return { ...base, sheet: summary };
  });
  res.json({ user: req.user, player, characters: withSheets });
});

// Главная: 3 nearest upcoming sessions across every campaign the player is
// in, held-but-underpaid sessions, and active GM reminders (per-player or
// broadcast to one of their campaigns).
playerRouter.get("/dashboard", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const campaignIds = myCampaignIds(playerId);

  const upcomingSessions = campaignIds.length
    ? db
        .prepare(
          `SELECT s.id, s.campaign_id, c.name as campaign_name, s.date, s.title, s.start_time
           FROM sessions s JOIN campaigns c ON c.id = s.campaign_id
           WHERE s.campaign_id IN (${campaignIds.map(() => "?").join(",")})
             AND s.status = 'planned' AND s.archived_at IS NULL AND s.date >= date('now')
           ORDER BY s.date ASC, s.start_time ASC
           LIMIT 3`
        )
        .all(...campaignIds)
    : [];

  const unpaidSessions = unpaidSessionsForPlayer(playerId).filter(s=>campaignIds.includes(s.campaign_id));

  const reminderParams: (string | number)[] = [playerId];
  const campaignClause = campaignIds.length
    ? ` OR (target_type = 'campaign' AND target_id IN (${campaignIds.map(() => "?").join(",")}))`
    : "";
  if (campaignIds.length) reminderParams.push(...campaignIds);
  const reminders = db
    .prepare(
      `SELECT * FROM gm_reminders
       WHERE (target_type = 'player' AND target_id = ?)${campaignClause}
       ORDER BY created_at DESC`
    )
    .all(...reminderParams) as { due_session_id: number | null }[];

  // Unfiltered (all statuses, no date/LIMIT bound) — feeds the calendar grid
  // on Главная, unlike upcomingSessions above which is the trimmed "next 3" list.
  const sessions = campaignIds.length
    ? db
        .prepare(
          `SELECT s.id, s.campaign_id, c.name as campaign_name, s.date, s.title, s.start_time, s.status
           FROM sessions s JOIN campaigns c ON c.id = s.campaign_id
           WHERE s.campaign_id IN (${campaignIds.map(() => "?").join(",")})
             AND s.archived_at IS NULL AND s.status<>'waiting'
           ORDER BY s.date ASC, s.start_time ASC`
        )
        .all(...campaignIds)
    : [];

  res.json({ upcomingSessions, unpaidSessions, reminders: forPlayer(reminders), sessions });
});

// Systems used by any of the player's campaigns — not every system in the
// vault, only ones they actually have access to via a campaign membership.
playerRouter.get("/systems", (req: AuthedRequest, res) => {
  const campaignIds = myCampaignIds(req.user!.playerId!);
  if (!campaignIds.length) return res.json([]);
  const rows = db
    .prepare(
      `SELECT DISTINCT sys.id, sys.name
       FROM systems sys JOIN campaigns c ON c.system_id = sys.id
       WHERE c.id IN (${campaignIds.map(() => "?").join(",")}) AND sys.archived_at IS NULL
       ORDER BY sys.name`
    )
    .all(...campaignIds);
  res.json(rows);
});

// Кампании игрока из ростера (не из персонажей!): иначе игроку без чарников
// не к чему привязаться. Нужно созданию чарника — первым шагом выбирается
// кампания, вторым система.
playerRouter.get("/campaigns", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const campaignIds = myCampaignIds(playerId);
  if (campaignIds.length === 0) return res.json([]);
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.system_id, s.name as system_name
       FROM campaigns c LEFT JOIN systems s ON s.id = c.system_id
       WHERE c.id IN (${campaignIds.map(() => "?").join(",")}) AND c.archived_at IS NULL
       ORDER BY c.name COLLATE NOCASE`
    )
    .all(...campaignIds) as { id: number; name: string; system_id: number | null; system_name: string | null }[];
  res.json(rows);
});

// Standalone character — not tied to any campaign, filed under the player's
// own vault folder. system_id is optional (a character can exist with no
// mechanical system attached yet). Игрок заводит персонажа только «без
// кампании» (гриллинг «персонаж = лист» 2026-09-27, Q16): `campaign_id`
// становится заявкой в эту кампанию, а принимает её Мастер (Q11).
playerRouter.post("/characters", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const { character_name, system_id, campaign_id } = req.body as {
    character_name?: string;
    system_id?: number | null;
    campaign_id?: number | null;
  };
  if (!character_name) return res.status(400).json({ error: "character_name is required" });
  let campaignId: number | null = null;
  if (campaign_id != null) {
    if (!myCampaignIds(playerId).includes(Number(campaign_id))) {
      return res.status(404).json({ error: "not found" });
    }
    if (!canRequestCampaign(playerId, Number(campaign_id))) {
      return res.status(403).json({ error: "read only in this campaign" });
    }
    campaignId = Number(campaign_id);
  }
  const player = db.prepare("SELECT name, folder_path FROM players WHERE id = ?").get(playerId) as
    | { name: string; folder_path: string | null }
    | undefined;
  if (!player) return res.status(404).json({ error: "not found" });
  // Папку игрока могли удалить в проводнике или очистить на «Здоровье» —
  // заводим заново, а не падаем 500 у игрока посреди создания персонажа.
  const folder = standaloneCharacterFolder(ensurePlayerFolder(playerId, player.name, player.folder_path), character_name);
  const info = db
    .prepare(
      "INSERT INTO characters (player_id, requested_campaign_id, system_id, character_name, folder_path) VALUES (?, ?, ?, ?, ?)"
    )
    .run(playerId, campaignId, system_id ?? null, character_name, folder);
  // Новый персонаж — такое же событие персонажа, как и правка: у Мастера
  // открытый профиль игрока должен его увидеть, не дожидаясь перезахода.
  broadcastCharacterUpdate(Number(info.lastInsertRowid));
  res.status(201).json(db.prepare("SELECT * FROM characters WHERE id = ?").get(info.lastInsertRowid));
});

// Portable HTML import (B2.1/B2.2): one format across SoyMan_1shot,
// standalone play and main SoyMan. Only portable data travels: name,
// normalized DndCharacterData, portrait, stable characterUid. Server assigns
// its own id/timestamps/ownership; campaign is never taken from the file.
//
// Flow: no `action` -> parse + validate + owned-UID lookup. Zero matches (or
// v1, which mints a fresh UID) creates immediately; one match answers 409
// portable-character-exists; several answer 409
// portable-character-identity-conflict. Nothing is written on 409.
// `action=copy` creates with a fresh UID; `action=replace` + targetCharacterId
// revalidates everything and swaps the file state over the owned target.
const PORTABLE_STALE_MESSAGE = "Персонаж изменился после открытия окна импорта. Попробуйте импортировать файл ещё раз.";

// Owned matches only: another player's same UID is invisible here — neither
// a match, nor disclosed, nor blocking.
function findOwnedUidMatches(playerId: number, uid: string): { id: number; name: string }[] {
  return db
    .prepare(
      "SELECT id, character_name AS name FROM characters WHERE player_id = ? AND character_uid = ? AND archived_at IS NULL ORDER BY id"
    )
    .all(playerId, uid) as { id: number; name: string }[];
}

async function createPortableCharacter(playerId: number, data: PortableImportData, freshUid: boolean): Promise<number> {
  const characterUid = freshUid ? randomUUID() : data.characterUid;
  const player = db.prepare("SELECT name, folder_path FROM players WHERE id = ?").get(playerId) as
    | { name: string; folder_path: string | null }
    | undefined;
  if (!player) throw portableHttpError(404, "not found");
  const folder = standaloneCharacterFolder(ensurePlayerFolder(playerId, player.name, player.folder_path), data.name);
  let avatarPath: string | null = null;
  if (data.portrait) {
    avatarPath = path.join(folder, `avatar${data.portrait.ext}`);
    await writeReplacingOldFile(avatarPath, data.portrait.buffer, null, "avatar");
  }
  const insert = db.transaction(() => {
    const info = db
      .prepare(
        "INSERT INTO characters (player_id, campaign_id, system_id, character_name, folder_path, character_uid) VALUES (?, NULL, ?, ?, ?, ?)"
      )
      .run(playerId, matchSystemId(data.systemName), data.name, folder, characterUid);
    const id = Number(info.lastInsertRowid);
    db.prepare(
      "INSERT INTO statblocks (owner_type, owner_id, kind, format, content, note) VALUES ('character', ?, 'full', 'dnd_character', ?, '')"
    ).run(id, JSON.stringify(data.content));
    if (avatarPath) db.prepare("UPDATE characters SET avatar_image_path = ? WHERE id = ?").run(avatarPath, id);
    return id;
  });
  return insert();
}

// Replace (B2.2): the file state supersedes the owned target wholesale —
// never a field merge. Keeps server id, player, campaign, UID and system;
// swaps name, sheet content and portrait. The decision the client sends is
// never trusted: ownership, UID identity, compatibility and duplicates are
// all revalidated here, synchronously, immediately before the commit.
async function replacePortableCharacter(
  playerId: number,
  data: PortableImportData,
  targetCharacterId: unknown
): Promise<number> {
  const targetId = Number(targetCharacterId);
  if (!Number.isSafeInteger(targetId)) throw portableHttpError(400, "targetCharacterId is required");
  const matches = findOwnedUidMatches(playerId, data.characterUid);
  if (matches.length !== 1 || matches[0].id !== targetId) {
    if (matches.length > 1) {
      console.warn(`portable identity conflict: player ${playerId} has ${matches.length} characters with UID ${data.characterUid}`);
      throw { code: "portable-character-identity-conflict", matches, status: 409 };
    }
    throw portableHttpError(409, PORTABLE_STALE_MESSAGE);
  }
  const target = requireOwnCharacter(playerId, targetId);
  if (!target || (target as { character_uid?: string | null }).character_uid !== data.characterUid) {
    throw portableHttpError(409, PORTABLE_STALE_MESSAGE);
  }
  const sheets = db
    .prepare(
      "SELECT id FROM statblocks WHERE owner_type = 'character' AND owner_id = ? AND format = 'dnd_character' AND archived_at IS NULL ORDER BY id"
    )
    .all(targetId) as { id: number }[];
  if (sheets.length > 1) {
    // Can't choose a sheet silently — same honesty rule as UID duplicates.
    throw {
      code: "portable-character-identity-conflict",
      matches: [{ id: targetId, name: target.character_name }],
      status: 409,
    };
  }
  const sheetId = sheets[0]?.id ?? null;
  // Portrait staging: SQL can't make the filesystem transactional, so the new
  // bytes land in a temp file first; the DB commits the final path; only then
  // is the temp renamed over it and the old file unlinked. A failed commit
  // leaves the old avatar untouched (temp is deleted); post-commit FS trouble
  // restores the old DB path as compensation and surfaces 500 — the retry
  // then converges. portrait=null is a full snapshot: the old avatar is
  // removed (path nulled in the commit, file unlinked best-effort after).
  const oldAvatar = (target as { avatar_image_path?: string | null }).avatar_image_path ?? null;
  let stagedTmp: string | null = null;
  let finalAvatar: string | null = oldAvatar;
  if (data.portrait) {
    const folder = (target as { folder_path?: string | null }).folder_path;
    if (!folder) throw portableHttpError(422, "Не удалось восстановить игровые данные персонажа.");
    finalAvatar = path.join(folder, `avatar${data.portrait.ext}`);
    stagedTmp = `${finalAvatar}.portable-${randomUUID()}`;
    const resized = await resizeImageBuffer(data.portrait.buffer, "avatar");
    fs.writeFileSync(assertVaultPath(stagedTmp), resized);
  } else {
    finalAvatar = null;
  }
  try {
    const apply = db.transaction(() => {
      db.prepare("UPDATE characters SET character_name = ?, avatar_image_path = ? WHERE id = ?").run(
        data.name,
        finalAvatar,
        targetId
      );
      const content = JSON.stringify(data.content);
      if (sheetId) {
        db.prepare("UPDATE statblocks SET content = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(
          content,
          sheetId
        );
      } else {
        db.prepare(
          "INSERT INTO statblocks (owner_type, owner_id, kind, format, content, note) VALUES ('character', ?, 'full', 'dnd_character', ?, '')"
        ).run(targetId, content);
      }
    });
    apply();
  } catch (e) {
    if (stagedTmp) {
      try {
        fs.unlinkSync(vaultAbs(stagedTmp));
      } catch {
        /* temp already gone — nothing to clean */
      }
    }
    throw e;
  }
  if (stagedTmp && finalAvatar) {
    try {
      fs.renameSync(vaultAbs(stagedTmp), assertVaultPath(finalAvatar));
    } catch (e) {
      // Committed but the bytes didn't land: point back at the intact old
      // file (content stays new), log, and let the retry converge.
      console.error(`portable replace: avatar rename failed for character ${targetId}:`, e);
      db.prepare("UPDATE characters SET avatar_image_path = ? WHERE id = ?").run(oldAvatar, targetId);
      try {
        fs.unlinkSync(vaultAbs(stagedTmp));
      } catch {
        /* best effort */
      }
      throw portableHttpError(500, "Не удалось обновить портрет персонажа.");
    }
    if (oldAvatar && oldAvatar !== finalAvatar) {
      try {
        fs.unlinkSync(vaultAbs(oldAvatar));
      } catch (e) {
        console.error(`portable replace: old avatar left behind for character ${targetId}:`, e);
      }
    }
  }
  if (!data.portrait && oldAvatar) {
    try {
      fs.unlinkSync(vaultAbs(oldAvatar));
    } catch (e) {
      console.error(`portable replace: old avatar left behind for character ${targetId}:`, e);
    }
  }
  broadcastCharacterUpdate(targetId, "sheet");
  mirrorSheetRollToQueue(targetId);
  return targetId;
}

playerRouter.post("/characters/import/portable", async (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  try {
    const { html, action, targetCharacterId } = req.body as {
      html?: unknown;
      action?: unknown;
      targetCharacterId?: unknown;
    };
    const data = parsePortableImport(html);
    if (action === "copy") {
      const id = await createPortableCharacter(playerId, data, true);
      broadcastCharacterUpdate(id);
      return res.status(201).json(db.prepare("SELECT * FROM characters WHERE id = ?").get(id));
    }
    if (action === "replace") {
      const id = await replacePortableCharacter(playerId, data, targetCharacterId);
      return res.json(db.prepare("SELECT * FROM characters WHERE id = ?").get(id));
    }
    if (action !== undefined && action !== null) {
      return res.status(400).json({ error: "unknown action" });
    }
    const matches = findOwnedUidMatches(playerId, data.characterUid);
    if (matches.length === 0) {
      const id = await createPortableCharacter(playerId, data, false);
      broadcastCharacterUpdate(id);
      return res.status(201).json(db.prepare("SELECT * FROM characters WHERE id = ?").get(id));
    }
    if (matches.length === 1) {
      return res.status(409).json({ code: "portable-character-exists", match: matches[0] });
    }
    console.warn(`portable identity conflict: player ${playerId} has ${matches.length} characters with UID ${data.characterUid}`);
    return res.status(409).json({ code: "portable-character-identity-conflict", matches });
  } catch (e) {
    if (e && typeof e === "object" && "status" in e && "error" in e) {
      const { status, error } = e as { status: number; error: string };
      return res.status(status).json({ error });
    }
    if (e && typeof e === "object" && "code" in e && "status" in e) {
      const { status, ...body } = e as { status: number; [k: string]: unknown };
      return res.status(status).json(body);
    }
    console.error("portable import failed:", e);
    return res.status(500).json({ error: "internal server error" });
  }
});

// Scoped search: own characters, world-exploration entries in own campaigns,
// and compendium entries in systems used by own campaigns. Deliberately not
// a thin wrapper on the GM-only /api/search — that route has no visibility
// scoping at all.
playerRouter.get("/search", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const q = String(req.query.q || "").trim();
  if (!q) return res.json([]);
  // lower_u — юникодный lower из db.ts: встроенный LIKE в SQLite приводит
  // регистр только у латиницы, и «мирт» не находил бы «Мирт».
  const like = `%${q.toLowerCase()}%`;
  const campaignIds = myCampaignIds(playerId);
  const results: { type: string; id: number; title: string; subtitle?: string }[] = [];

  const characters = db
    .prepare("SELECT id, character_name FROM characters WHERE player_id = ? AND archived_at IS NULL AND lower_u(character_name) LIKE ?")
    .all(playerId, like) as { id: number; character_name: string }[];
  results.push(...characters.map((c) => ({ type: "character", id: c.id, title: c.character_name })));

  if (campaignIds.length) {
    const inClause = campaignIds.map(() => "?").join(",");
    // Дневник личный: в поиске находятся только собственные заметки, и ищется
    // не только заголовок (он необязателен), но и сам текст.
    const entries = db
      .prepare(
        `SELECT id, campaign_id, kind, name, description FROM world_exploration_entries
         WHERE campaign_id IN (${inClause}) AND player_id = ? AND archived_at IS NULL
           AND (lower_u(name) LIKE ? OR lower_u(description) LIKE ?)`
      )
      .all(...campaignIds, playerId, like, like) as {
      id: number;
      campaign_id: number;
      kind: string;
      name: string;
      description: string;
    }[];
    results.push(
      ...entries.map((e) => ({
        type: "world_exploration_entry",
        id: e.id,
        title: e.name || e.description.slice(0, 60) || "Заметка",
        subtitle: e.kind,
      }))
    );

    // Выданное «глазом»: только оно и находится из сеттинга (Q27).
    for (const [type, g] of Object.entries(GRANT_TYPES)) {
      const ids = grantedIds(playerId, type);
      if (!ids.length) continue;
      const rows = db
        .prepare(
          `SELECT id, name FROM ${g.table} WHERE id IN (${ids.map(() => "?").join(",")})
             AND archived_at IS NULL AND lower_u(name) LIKE ?`
        )
        .all(...ids, like) as { id: number; name: string }[];
      results.push(...rows.map((r) => ({ type, id: r.id, title: r.name })));
    }

    const systemIds = db
      .prepare(`SELECT DISTINCT system_id FROM campaigns WHERE id IN (${inClause}) AND system_id IS NOT NULL`)
      .all(...campaignIds) as { system_id: number }[];
    if (systemIds.length) {
      const sysClause = systemIds.map(() => "?").join(",");
      const compendiumEntries = db
        .prepare(
          `SELECT id, system_id, section_id, kind, name FROM compendium_entries
           WHERE system_id IN (${sysClause}) AND lower_u(name) LIKE ?`
        )
        .all(...systemIds.map((s) => s.system_id), like) as {
        id: number;
        system_id: number;
        section_id: number;
        kind: string;
        name: string;
      }[];
      results.push(
        ...compendiumEntries.map((e) => ({
          type: "compendium_entry",
          id: e.id,
          title: e.name,
          subtitle: e.kind,
          system_id: e.system_id,
          section_id: e.section_id,
        }))
      );
    }
  }

  res.json(results.slice(0, 50));
});

// Что из сеттинга открыто игроку: личности, локации и сообщества, выданные ему
// «глазом» в любой из его кампаний. По этому списку ищет его «@» (Q27) и
// строится токен упоминания: неоткрытого NPC подсказка не выдаёт.
const GRANT_TYPES: Record<string, { grant: string; table: string }> = {
  being: { grant: "setting_being", table: "setting_beings" },
  location: { grant: "setting_location", table: "setting_locations" },
  community: { grant: "setting_community", table: "setting_communities" },
  // Артефакты выдаются с 2026-10-02 (спека campaign-paper, Q40).
  artifact: { grant: "setting_artifact", table: "artifacts" },
};

function grantedIds(playerId: number, type: string): number[] {
  const g = GRANT_TYPES[type];
  if (!g) return [];
  const campaignIds = myCampaignIds(playerId);
  if (!campaignIds.length) return [];
  return (
    db
      .prepare(
        `SELECT DISTINCT target_id FROM player_visibility_grants
         WHERE player_id = ? AND target_type = ? AND campaign_id IN (${campaignIds.map(() => "?").join(",")})`
      )
      .all(playerId, g.grant, ...campaignIds) as { target_id: number }[]
  ).map((r) => r.target_id);
}

function visibleToPlayer(playerId: number, type: string, id: number): boolean {
  if (GRANT_TYPES[type]) return grantedIds(playerId, type).includes(id);
  if (type === "character") {
    const campaignIds = myCampaignIds(playerId);
    const row = db.prepare("SELECT player_id, campaign_id FROM characters WHERE id = ? AND archived_at IS NULL").get(id) as
      | { player_id: number; campaign_id: number | null }
      | undefined;
    return !!row && (row.player_id === playerId || (row.campaign_id != null && campaignIds.includes(row.campaign_id)));
  }
  if (type === "compendium_entry") {
    const campaignIds = myCampaignIds(playerId);
    if (!campaignIds.length) return false;
    return !!db
      .prepare(
        `SELECT 1 FROM compendium_entries WHERE id = ? AND system_id IN
           (SELECT system_id FROM campaigns WHERE id IN (${campaignIds.map(() => "?").join(",")}))`
      )
      .get(id, ...campaignIds);
  }
  return false;
}

// «Проставить упоминания» в дневнике игрока — по заметкам одной сессии
// (гриллинг 2026-09-28, Q12, Q35). Область — сеттинг и система кампании, но
// цели только открытые ему: выданное «глазом» и компендиум своей системы.
function playerCrossLinkRequests(playerId: number, campaignId: number, sessionId: number): PlanRequest[] {
  const campaign = db.prepare("SELECT setting_id, system_id FROM campaigns WHERE id = ?").get(campaignId) as
    | { setting_id: number | null; system_id: number | null }
    | undefined;
  const sources: SourceRef[] = [];
  if (campaign?.setting_id) sources.push({ kind: "setting", id: campaign.setting_id });
  if (campaign?.system_id) sources.push({ kind: "system", id: campaign.system_id });
  const granted = new Set(
    Object.keys(GRANT_TYPES).flatMap((type) => grantedIds(playerId, type).map((id) => `${type}:${id}`))
  );
  const allow = (ref: string) => ref.startsWith("compendium_entry:") || granted.has(ref);
  const docs = docsOfPlayerSession(playerId, campaignId, sessionId);
  return LINKABLE_TYPES.filter((t) => sources.some((src) => src.kind === t.owner)).map((t) => ({
    ownerKind: "player_session",
    ownerId: sessionId,
    targetType: t.key,
    sources,
    docs,
    allow,
  }));
}

function crossLinkTarget(req: AuthedRequest): { playerId: number; campaignId: number; sessionId: number } | null {
  const playerId = req.user!.playerId!;
  const campaignId = Number(req.params.id);
  const sessionId = Number(req.query.session_id);
  if (!myCampaignIds(playerId).includes(campaignId) || !Number.isInteger(sessionId)) return null;
  return { playerId, campaignId, sessionId };
}

playerRouter.get("/campaigns/:id/cross-links", (req: AuthedRequest, res) => {
  const t = crossLinkTarget(req);
  if (!t) return res.status(404).json({ error: "not found" });
  res.json(playerCrossLinkRequests(t.playerId, t.campaignId, t.sessionId).flatMap((r) => planCrossLinks(r)));
});

// Типы по очереди, как у Мастера: следующий видит разметку предыдущего.
// Тексты перечитываются перед каждым типом — после записи они другие.
playerRouter.post("/campaigns/:id/cross-links", (req: AuthedRequest, res) => {
  const t = crossLinkTarget(req);
  if (!t) return res.status(404).json({ error: "not found" });
  if (!canWriteInCampaign(t.playerId, t.campaignId)) return res.status(403).json({ error: "read only in this campaign" });
  const chosen = (req.body as { chosen?: CrossLinkChoice[] })?.chosen ?? [];
  let written = 0;
  for (const type of playerCrossLinkRequests(t.playerId, t.campaignId, t.sessionId).map((r) => r.targetType)) {
    const r = playerCrossLinkRequests(t.playerId, t.campaignId, t.sessionId).find((x) => x.targetType === type)!;
    const mine = chosen.filter((c) => c.ref.startsWith(`${type}:`) && c.ownerType === "world_entry");
    if (mine.length) written += applyCrossLinks(r, mine).written;
  }
  res.json({ written });
});

playerRouter.get("/mentions/token", (req: AuthedRequest, res) => {
  const type = String(req.query.type || "");
  const id = Number(req.query.id);
  if (!type || !Number.isFinite(id)) return res.status(400).json({ error: "нужны type и id" });
  if (!visibleToPlayer(req.user!.playerId!, type, id)) return res.status(404).json({ error: "not found" });
  res.json({ prefix: prefixOf(type, id), source: sourceCodeOf(type, id) });
});

// Библиотека персонажей игрока (гриллинг «персонаж = лист», Q11/Q12/Q16).
// Персонаж «без кампании» подаётся в кампанию заявкой — привязывает его
// Мастер (`POST /campaigns/:id/character-requests/:characterId/accept`).
// Заявка одна: новая заменяет прежнюю.
playerRouter.post("/characters/:id/campaign-request", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const character = requireOwnCharacter(playerId, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  if (character.campaign_id != null) return res.status(409).json({ error: "персонаж уже в кампании" });
  const campaignId = Number((req.body as { campaign_id?: number }).campaign_id);
  if (!Number.isInteger(campaignId) || !myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  if (!canRequestCampaign(playerId, campaignId)) return res.status(403).json({ error: "read only in this campaign" });
  db.prepare("UPDATE characters SET requested_campaign_id = ? WHERE id = ?").run(campaignId, character.id);
  broadcastCharacterUpdate(character.id);
  res.json({ ok: true });
});

playerRouter.delete("/characters/:id/campaign-request", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  db.prepare("UPDATE characters SET requested_campaign_id = NULL WHERE id = ?").run(character.id);
  broadcastCharacterUpdate(character.id);
  res.json({ ok: true });
});

// Кампанию увели в архив — персонаж остаётся в её группе, пока игрок сам не
// выведет его «без кампании» (Q12). Из живой кампании выводит только Мастер.
playerRouter.post("/characters/:id/leave-campaign", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const archived = character.campaign_id
    ? db.prepare("SELECT id FROM campaigns WHERE id = ? AND archived_at IS NOT NULL").get(character.campaign_id)
    : null;
  if (!archived) return res.status(409).json({ error: "кампания не в архиве" });
  db.prepare("UPDATE characters SET campaign_id = NULL WHERE id = ?").run(character.id);
  broadcastCharacterUpdate(character.id);
  res.json({ ok: true });
});

// Архив своего персонажа «без кампании» (Q16: архив да, удаление нет) и его
// отмена из тоста. Персонажа кампании архивирует только Мастер.
playerRouter.post("/characters/:id/archive", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  if (character.campaign_id != null) return res.status(403).json({ error: "персонажа кампании архивирует Мастер" });
  db.prepare("UPDATE characters SET archived_at = datetime('now'), requested_campaign_id = NULL WHERE id = ?").run(character.id);
  broadcastCharacterUpdate(character.id);
  res.json({ ok: true });
});

playerRouter.post("/characters/:id/unarchive", (req: AuthedRequest, res) => {
  const info = db
    .prepare("UPDATE characters SET archived_at = NULL WHERE id = ? AND player_id = ? AND campaign_id IS NULL AND archived_at IS NOT NULL")
    .run(req.params.id, req.user!.playerId!);
  if (!info.changes) return res.status(404).json({ error: "not found" });
  broadcastCharacterUpdate(Number(req.params.id));
  res.json({ ok: true });
});

// «Отношения» своего персонажа — только просмотр (2026-09-27, после шага 2
// «персонаж = лист»). Общий /entity-relations игроку закрыт: у связи на
// другом конце бывает скрытый NPC, а в описании — тайна Мастера. Поэтому
// отдаются только связи, чей другой конец игрок и так видит: персонаж той же
// кампании или сущность мира, выданная ему в этой кампании (любой ступени —
// имя видно и у «упомянутой»). Остальные не отдаются вовсе, даже счётом.
const RELATION_GRANT_TYPES: Record<string, string> = {
  being: "setting_being",
  location: "setting_location",
  community: "setting_community",
  artifact: "setting_artifact",
};

playerRouter.get("/characters/:id/relations", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const character = requireOwnCharacter(playerId, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const campaignId = character.campaign_id;
  // Старая выдача (-1) сохраняет прежнюю проверку второго конца. Новая связь
  // по умолчанию скрыта, включая текст, идентификатор и сам факт отношения.
  const rows = effectiveOpinions(campaignId, "character:" + character.id)
    .filter(r => r.visibility !== 0)
    .map(r => ({
      id: r.legacy ?? -r.layer!, from_type: linkKind(r.from), from_id: linkId(r.from),
      to_type: linkKind(r.to), to_id: linkId(r.to), label:r.label, section:r.section??null,
      tone:r.tone, mutual:r.mutual, description:r.visibility===1?"":r.description,
    }));
  const granted = new Set(
    campaignId == null
      ? []
      : (
          db
            .prepare("SELECT target_type, target_id FROM player_visibility_grants WHERE campaign_id = ? AND player_id = ?")
            .all(campaignId, playerId) as { target_type: string; target_id: number }[]
        ).map((g) => `${g.target_type}:${g.target_id}`)
  );
  const partyMember = db.prepare(
    "SELECT id FROM characters WHERE id = ? AND archived_at IS NULL AND (player_id = ? OR (campaign_id IS NOT NULL AND campaign_id = ?))"
  );
  const visible = (type: string, id: number) =>
    type === "character" ? !!partyMember.get(id, playerId, campaignId) : granted.has(`${RELATION_GRANT_TYPES[type] ?? "-"}:${id}`);

  const out = rows
    .map((r) => {
      const outgoing = r.from_type === "character" && r.from_id === character.id;
      const otherType = outgoing ? r.to_type : r.from_type;
      const otherId = outgoing ? r.to_id : r.from_id;
      return { ...r, direction: outgoing ? "out" : "in", other_type: otherType, other_id: otherId };
    })
    .filter((r) => !(r.other_type === "character" && r.other_id === character.id) && visible(r.other_type, r.other_id));
  const names = entityNames(out.map((r) => ({ kind: r.other_type, id: r.other_id })));
  res.json(
    out.map(({ from_type: _ft, from_id: _fi, to_type: _tt, to_id: _ti, ...r }) => ({
      ...r,
      other_name: names.get(refKey(r.other_type, r.other_id)) ?? null,
    }))
  );
});

playerRouter.get("/characters/:id", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const campaignName = character.campaign_id
    ? (db.prepare("SELECT name FROM campaigns WHERE id = ?").get(character.campaign_id) as { name: string } | undefined)
        ?.name ?? null
    : null;
  const chapters = db
    .prepare(`SELECT * FROM character_chapters WHERE character_id = ? AND ${PLAYER_CHAPTER_FILTER} ORDER BY created_at`)
    .all(character.id);
  const statblocks = db
    .prepare("SELECT * FROM statblocks WHERE owner_type = 'character' AND owner_id = ? ORDER BY created_at")
    .all(character.id);
  res.json({ ...character, campaign_name: campaignName, chapters, statblocks });
});

// Входящие персонажа — то, что лежит на обороте его карты (гриллинг
// 2026-09-04). Три источника в одном списке: личные послания этому
// персонажу, послания игроку и объявления всей кампании. Кампанийные видны
// с любой карты игрока, личные — только со своей.
playerRouter.get("/characters/:id/inbox", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const character = requireOwnCharacter(playerId, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const campaignIds = myCampaignIds(playerId);
  // Кампания у персонажа одна, и объявления берём только из неё: чужие
  // кампании того же игрока к этой карте отношения не имеют.
  const campaignId = campaignIds.includes(character.campaign_id as number) ? character.campaign_id : null;
  const params: (string | number)[] = [character.id, playerId];
  let clause = "(target_type = 'character' AND target_id = ?) OR (target_type = 'player' AND target_id = ?)";
  if (campaignId != null) {
    clause += " OR (target_type = 'campaign' AND target_id = ?)";
    params.push(campaignId as number);
  }
  res.json(
    forPlayer(
      db
        .prepare(`SELECT * FROM gm_reminders WHERE ${clause} ORDER BY read_at IS NOT NULL, created_at DESC`)
        .all(...params) as { due_session_id: number | null }[]
    )
  );
});

// Прочтение ставит адресат, а не Мастер. Кампанийное объявление помечает
// прочитанным первый же его прочитавший — оно общее, и заводить ради него
// таблицу «кто прочитал» значит строить половину мессенджера ради строки,
// которую и так видят все.
playerRouter.post("/reminders/:id/read", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const row = db.prepare("SELECT * FROM gm_reminders WHERE id = ?").get(req.params.id) as
    | { id: number; target_type: string; target_id: number }
    | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  const mine =
    (row.target_type === "player" && row.target_id === playerId) ||
    (row.target_type === "campaign" && myCampaignIds(playerId).includes(row.target_id)) ||
    (row.target_type === "character" && !!requireOwnCharacter(playerId, String(row.target_id)));
  if (!mine) return res.status(404).json({ error: "not found" });
  db.prepare("UPDATE gm_reminders SET read_at = datetime('now') WHERE id = ? AND read_at IS NULL").run(row.id);
  res.json(db.prepare("SELECT * FROM gm_reminders WHERE id = ?").get(row.id));
});

// Own out-of-character notes — a free-form chapter section distinct from the
// GM-authored backstory/arc ones (see character_chapters.section).
playerRouter.post("/characters/:id/notes", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const { content } = req.body as { content?: string };
  const info = db
    .prepare("INSERT INTO character_chapters (character_id, section, title, content) VALUES (?, 'player_notes', '', ?)")
    .run(character.id, content ?? "");
  broadcastCharacterUpdate(character.id);
  res.status(201).json(db.prepare("SELECT * FROM character_chapters WHERE id = ?").get(info.lastInsertRowid));
});

// Сигнал столу: «вешаю Метку охотника / Сглаз» (или перевешиваю).
// Игрок заявляет вслух и жмёт кнопку в карточке заклинания; сервер кладёт
// напоминалку кампании (мастер выбирает цель в пульте) и шлёт живое событие
// в gm-комнату, чтобы пульт подсветил панель напоминаний. Трата ячейки/пула
// и концентрация — на клиенте, сюда приезжает только факт заявления:
// двойная трата из одного нажатия исключена построением.
const MARK_SPELLS = ["Метка охотника", "Сглаз"];
playerRouter.post("/characters/:id/mark", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  if (character.campaign_id == null) return res.status(400).json({ error: "character is not in a campaign" });
  if (!canWriteInCampaign(req.user!.playerId!, character.campaign_id)) {
    return res.status(403).json({ error: "forbidden" });
  }
  const { spell, mode } = req.body as { spell?: string; mode?: string };
  if (!MARK_SPELLS.includes(spell ?? "") || (mode !== "spend" && mode !== "move")) {
    return res.status(400).json({ error: "spell must be Метка охотника|Сглаз, mode spend|move" });
  }
  const message =
    `🏹 ${character.character_name}: ${spell} — ` +
    (mode === "spend" ? "вешает (с тратой)" : "перевешивает (без траты)") +
    ". Цель не выбрана.";
  const info = db
    .prepare("INSERT INTO gm_reminders (target_type, target_id, message) VALUES ('campaign', ?, ?)")
    .run(character.campaign_id, message);
  const reminder = db.prepare("SELECT * FROM gm_reminders WHERE id = ?").get(info.lastInsertRowid);
  broadcastToGm("hunter-mark", {
    reminderId: info.lastInsertRowid,
    campaignId: character.campaign_id,
    characterId: character.id,
    characterName: character.character_name,
    spell,
    mode,
  });
  res.status(201).json(reminder);
});

playerRouter.put("/characters/:id/chapters/:chapterId", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const chapter = db
    // Зацепки Мастера игроку не видны и не правятся — как в остальных ручках глав.
    .prepare(`SELECT id FROM character_chapters WHERE id = ? AND character_id = ? AND ${PLAYER_CHAPTER_FILTER}`)
    .get(req.params.chapterId, character.id);
  if (!chapter) return res.status(404).json({ error: "not found" });
  const { title, content } = req.body as { title?: string; content?: string };
  db.prepare("UPDATE character_chapters SET title = COALESCE(?, title), content = COALESCE(?, content) WHERE id = ?").run(
    title ?? null,
    content ?? null,
    req.params.chapterId
  );
  broadcastCharacterUpdate(character.id);
  res.json(db.prepare("SELECT * FROM character_chapters WHERE id = ?").get(req.params.chapterId));
});

// "Залить чарник нового уровня" — the player edits their own statblock's
// content, same table/shape the GM app already reads (StatblockList).
// Брошенное число инициативы: игрок называет своё и стирает своё.
//
// Отдельная узкая ручка, а не доступ к `/initiative-entries`: та отдаёт
// очередь целиком — хиты врагов, состояния, отметки мёртвых, — и один запрос
// показал бы игроку весь бой. Здесь игрок шлёт только число и id своего
// персонажа, всё остальное решает сервер (`services/initiativeSync.ts`).
playerRouter.put("/initiative", (req: AuthedRequest, res) => {
  const { character_id, initiative } = req.body as {
    character_id?: number;
    initiative?: number | null;
  };
  if (typeof character_id !== "number") {
    return res.status(400).json({ error: "character_id is required" });
  }
  // `null` — сброс. Ноль сбросом не является: инициатива 0 законна, и
  // проверка на ложность съела бы её вместе с «не бросал».
  if (initiative !== null && (typeof initiative !== "number" || !Number.isFinite(initiative))) {
    return res.status(400).json({ error: "initiative должен быть числом или null" });
  }
  if (!requireOwnCharacter(req.user!.playerId!, character_id)) {
    return res.status(404).json({ error: "not found" });
  }
  res.json(setCharacterRoll(character_id, initiative));
});

playerRouter.put("/statblocks/:id", (req: AuthedRequest, res) => {
  const statblock = db.prepare("SELECT * FROM statblocks WHERE id = ?").get(req.params.id) as
    | { id: number; owner_type: string; owner_id: number }
    | undefined;
  if (!statblock || statblock.owner_type !== "character") return res.status(404).json({ error: "not found" });
  if (!requireOwnCharacter(req.user!.playerId!, statblock.owner_id)) {
    return res.status(404).json({ error: "not found" });
  }
  const { content, theme, density, contentPatch } = req.body as {
    content?: string;
    theme?: string;
    density?: string;
    contentPatch?: Record<string, unknown>;
  };
  // Тот же патч изменённых полей, что и у мастерского маршрута: именно здесь
  // столкновение и живёт — игрок правит хиты со своего телефона, пока Мастер
  // держит тот же лист открытым, и снимок целиком стирал бы чужую правку.
  if (
    contentPatch !== undefined &&
    (contentPatch === null || typeof contentPatch !== "object" || Array.isArray(contentPatch))
  ) {
    return res.status(400).json({ error: "contentPatch должен быть объектом" });
  }
  const stored = db.prepare("SELECT content FROM statblocks WHERE id = ?").get(req.params.id) as
    | { content: string }
    | undefined;
  const nextContent =
    contentPatch !== undefined
      ? mergeContentPatch(stored?.content ?? "", contentPatch)
      : (content ?? null);
  db.prepare(
    "UPDATE statblocks SET content = COALESCE(?, content), theme = COALESCE(?, theme), density = COALESCE(?, density), updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?"
  ).run(nextContent, theme ?? null, density ?? null, req.params.id);
  // Персонаж в идущем бою — правка в лог боя (Q69).
  logSheetEdit(statblock.owner_id, stored?.content ?? null, nextContent ?? stored?.content ?? null, sheetEditAuthor(req.user));
  broadcastCharacterUpdate(statblock.owner_id, "sheet");
  // Брошенная инициатива на листе — зеркалом в очередь боя Мастера. Здесь, а
  // не только в узкой ручке `/initiative`: лист игрок сохраняет и обычным
  // путём, и зеркало должно работать от любого сохранения.
  mirrorSheetRollToQueue(statblock.owner_id);
  res.json(db.prepare("SELECT * FROM statblocks WHERE id = ?").get(req.params.id));
});

// Ответ об участии доступен Мастеру. Личную заметку читает только её автор.
playerRouter.route("/campaigns/:id/meetings/:session")
  .all((req:AuthedRequest,res,next)=>{
    const campaign=Number(req.params.id), sid=Number(req.params.session), player=req.user!.playerId!;
    const row=db.prepare("SELECT status,live_mode FROM sessions WHERE id=? AND campaign_id=? AND archived_at IS NULL AND status<>'waiting'").get(sid,campaign) as {status:string;live_mode:string|null}|undefined
    if(!row||!myCampaignIds(player).includes(campaign))return res.status(404).json({error:"Встреча недоступна"})
    const account=req.user!.id
    const note=db.prepare("SELECT revision,note FROM session_personal_notes WHERE session_id=? AND user_id=?").get(sid,account) as {revision:number;note:string}|undefined
    const {document}=readSessionProfile(sid)
    const reply=document.people?.[player]?.reply??'Ожидается'
    const editable=canWriteInCampaign(player,campaign)&&row.status==='planned'&&!row.live_mode&&!db.prepare("SELECT 1 FROM pult_state WHERE session_id=? AND suspended=1").get(sid)
    res.locals.entry={reply,editable,note:note?.note??'',revision:note?.revision??0}
    next()
  })
  .get((_,res)=>res.json(res.locals.entry))
  .put((req:AuthedRequest,res)=>{
    const {revision,note,reply,expected}=req.body??{},current=res.locals.entry
    const sid=Number(req.params.session),player=req.user!.playerId!
    if(revision!==current.revision||expected!==current.reply)return res.status(409).json({error:"Данные изменились. Обновите страницу"})
    if(typeof note!=='string'||note.length>20000||(reply!==expected&&(!current.editable||!['Подтвердил','Под вопросом','Не придёт'].includes(reply))))return res.status(400).json({error:"Проверьте ответ и заметку"})
    db.transaction(()=>{
      if(reply!==expected){
        const {document}=readSessionProfile(sid)
        const member=document.people?.[player]??{hero:'',comment:''}
        saveSessionProfile(sid,{...document,people:{...document.people,[player]:{...member,reply}}})
      }
      db.prepare("INSERT INTO session_personal_notes(session_id,user_id,note,revision) VALUES(?,?,?,1) ON CONFLICT(session_id,user_id) DO UPDATE SET note=excluded.note,revision=revision+1").run(sid,req.user!.id,note)
    }).immediate()
    res.json({revision:revision+1})
  })

// Everything the GM has explicitly marked visible for one of the player's
// own campaigns — session recaps, setting lore articles, world chronicle,
// revealed secrets. Filtered server-side (not just hidden in the UI) so a
// bug in a client can't leak anything the GM hasn't opted to reveal.
playerRouter.get("/campaigns/:id/visible", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  if (!myCampaignIds(req.user!.playerId!).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  const campaign = db.prepare("SELECT id, name, setting_id, system_id FROM campaigns WHERE id = ?").get(campaignId) as
    | { id: number; name: string; setting_id: number | null; system_id: number | null }
    | undefined;
  if (!campaign) return res.status(404).json({ error: "not found" });

  // Публикация отделена от заметок, прежнего main_events и закрытого документа ведущего.
  const schedule = db.prepare(`SELECT s.id,s.date,s.start_time,s.title,s.status,p.recap,p.materials
      FROM sessions s LEFT JOIN session_publications p ON p.session_id=s.id
      WHERE s.campaign_id=? AND s.archived_at IS NULL AND s.status<>'waiting' ORDER BY s.date DESC`)
    .all(campaignId).map((value)=>{
      const {recap,materials,...row}=value as {recap:string|null;materials:string|null}
      return recap||materials && materials!=="[]" ? {...row,publication:{recap,materials:JSON.parse(materials||"[]").map(({name,text,design}:{name:string;text:string;design?:{paper:string;images:string[]}})=>({name,text,...(design?{design:{paper:design.paper,images:design.images}}:{})}))}}:row
    });

  // Раскрытые тайны: и собственные записи кампании, и тайны привязанных к
  // ней приключений — с тех пор как то и другое живёт одной моделью.
  const secrets = db
    .prepare(
      `SELECT s.id, s.title, s.content, s.kind FROM story_secrets s
       JOIN campaign_secret_state st ON st.secret_id = s.id AND st.campaign_id = @campaign
       WHERE st.revealed = 1
         -- Раскрытое на тестовом прогоне игрокам не уходит (Q44): прогон
         -- откатится, а увиденное назад не забрать.
         AND COALESCE((SELECT live_mode FROM sessions WHERE id = st.revealed_session_id), '') <> 'rehearsal'
         AND (s.campaign_id = @campaign
              OR s.arc_id IN (SELECT arc_id FROM campaign_adventures WHERE campaign_id = @campaign))
       ORDER BY st.updated_at DESC`
    )
    .all({ campaign: campaignId });

  const { locationArticles, beingArticles, chronicleEvents } = getFlaggedSettingContent(campaign.setting_id, campaignId);

  res.json({ campaign, schedule, secrets, locationArticles, beingArticles, chronicleEvents });
});

// The rest of the party — other players' characters in this campaign, name
// only (no statblocks/notes/finances — just enough for "who else is at the
// table"). Excludes the caller's own character(s).
playerRouter.get("/campaigns/:id/party", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  const party = db
    .prepare(
      `SELECT c.id, c.character_name, p.name as player_name, c.avatar_image_path
       FROM characters c JOIN players p ON p.id = c.player_id
       WHERE c.campaign_id = ? AND c.player_id != ? AND c.archived_at IS NULL
       ORDER BY c.character_name COLLATE NOCASE`
    )
    .all(campaignId, playerId) as { id: number; character_name: string; player_name: string; avatar_image_path: string | null }[];
  res.json(party.map((m) => ({ ...m, avatar_image_url: m.avatar_image_path ? toFileUrl(m.avatar_image_path) : null })));
});

function jsonObj(raw: string | null): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

/**
 * Путешествие и привал для стола игрока (пульт LitM v2, Q15): полоса шагов и
 * угроза текущей виньетки — без её последствий; у привала — номер шага.
 * Поля берутся из состояния полосы «Сцена» по месту: игроку уходит только
 * это, а не копия состояния Мастера.
 */
function litmTableTrip(sceneRaw: string, sessionId: number) {
  const o = jsonObj(sceneRaw);
  const j = o.journey as Record<string, unknown> | null | undefined;
  const c = o.camp as Record<string, unknown> | null | undefined;
  let journey = null;
  if (j && typeof j === "object" && typeof j.name === "string") {
    const rows = db
      .prepare("SELECT name, state FROM initiative_entries WHERE session_id = ? AND kind = 'litm_challenge' ORDER BY id")
      .all(sessionId) as { name: string; state: string | null }[];
    const vig = rows.map((r) => ({ name: r.name, v: jsonObj(r.state).vignette as Record<string, unknown> | undefined })).find((r) => r.v && typeof r.v === "object");
    journey = {
      name: j.name,
      kind: String(j.kind ?? ""),
      steps: typeof j.steps === "number" ? j.steps : 0,
      gap: String(j.gap ?? ""),
      passed: Array.isArray(j.passed) ? j.passed.length : 0,
      now: vig ? { name: vig.name, threat: String(vig.v!.threat ?? "") } : null,
    };
  }
  const camp = c && typeof c === "object" ? { step: typeof c.step === "number" ? c.step : 1, sojourn: !!c.sojourn } : null;
  return { journey, camp };
}

// Стол LitM для листа игрока (Д33, Q19): кто в спотлайте и сюжетные теги
// сцены идущей сессии, путешествие и шаг привала (пульт v2, Q15). Вызовы
// игрокам не уходят; прогон Мастера — тоже.
playerRouter.get("/campaigns/:id/litm-table", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  if (!myCampaignIds(req.user!.playerId!).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  const row = db
    .prepare(
      `SELECT s.id AS session_id, ie.state FROM sessions s JOIN initiative_entries ie ON ie.session_id = s.id AND ie.kind = 'litm_scene'
       WHERE s.campaign_id = ? AND s.live_mode = 'live' AND s.archived_at IS NULL ORDER BY s.id DESC LIMIT 1`
    )
    .get(campaignId) as { session_id: number; state: string } | undefined;
  if (!row) return res.json(null);
  const scene = parseSceneState(row.state);
  res.json({ spotlight: scene.spotlight.current, tags: scene.tags, statuses: scene.statuses, ...litmTableTrip(row.state, row.session_id) });
});

// Корабли кампании (спека profiles-paper-2, «Корабль кампании»): вкладка
// «Группа», только чтение — имя, чертёж с экипажем, прочность. Заметки
// Мастера не уходят, архивные корабли тоже.
playerRouter.get("/campaigns/:id/vessels", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  if (!myCampaignIds(req.user!.playerId!).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  const rows = db
    .prepare("SELECT * FROM campaign_vessels WHERE campaign_id = ? AND archived_at IS NULL ORDER BY position, id")
    .all(campaignId) as VesselRow[];
  res.json(rows.map((v) => vesselView(v, { gm: false })));
});

// GM-authored custom "Для игроков" sections/articles for one of the player's
// own campaigns, filtered to what's actually been granted to this player
// (see player_visibility_grants). A section is included if either the whole
// section is granted, or (for articles-kind sections) at least one of its
// articles is individually granted — in that case only the granted articles
// are returned, not the whole section.
playerRouter.get("/campaigns/:id/player-sections", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  // Расчёт — в services/playerContent.ts: тот же код кормит превью
  // «Глазами игрока», иначе превью врало бы при раздаче доступов.
  res.json(getPlayerSectionsFor(campaignId, playerId));
});

// Setting content reused into the campaign's "Для игроков" tab (fixed
// subsections Локации/Личности и Фракции/Бестиарий/История — see
// SettingDetailPage's own tabs for the GM-side equivalents). Same grant
// table, just scoped to setting_* target types instead of campaign_player_*.
playerRouter.get("/campaigns/:id/setting-player-content", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  if (!Number.isFinite(campaignId)) return res.status(400).json({ error: "invalid campaign id" });
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  // Расчёт — в services/playerContent.ts: тот же код кормит превью
  // «Глазами игрока», иначе превью врало бы при раздаче доступов.
  res.json(getSettingPlayerContent(campaignId, playerId));
});

// Мира игрока «по сеттингу», сведённого по всем его кампаниям, нет
// намеренно: решение 5 кабинета (2026-09-12) — один сеттинг в двух
// кампаниях это два разных Мира, у каждого своя выдача. Ручки
// GET /player/settings и /player/settings/:id с таким сведением сняты
// 2026-09-18 (F-47) вместе со страницами, которые их звали.

// Read-only rules reference — not secret content, so no per-campaign
// filtering beyond "this system belongs to one of my campaigns".
playerRouter.get("/compendium/:systemId", (req: AuthedRequest, res) => {
  const systemId = Number(req.params.systemId);
  const campaignIds = myCampaignIds(req.user!.playerId!);
  const hasAccess =
    campaignIds.length > 0 &&
    db
      .prepare(`SELECT 1 FROM campaigns WHERE id IN (${campaignIds.map(() => "?").join(",")}) AND system_id = ?`)
      .get(...campaignIds, systemId);
  if (!hasAccess) return res.status(404).json({ error: "not found" });
  const sections = db.prepare("SELECT * FROM system_sections WHERE system_id = ? ORDER BY position").all(systemId);
  const entries = db.prepare("SELECT * FROM compendium_entries WHERE system_id = ? ORDER BY position").all(systemId);
  res.json({ sections, entries });
});

// Карточка существа для записи бестиария — ею открываются жетоны спутников
// на карте персонажа (CreatureCardLoader). Мастерский /creature-card игроку
// закрыт, а отдавать его как есть нельзя: в payload лежит `secret`.
// Поэтому секрет здесь вырезан на сервере, а не только спрятан клиентом
// (playerSafe прячет его и в рендере — оборона в глубину). Скоуп: система
// записи стоит хотя бы в одной кампании игрока. Существа сеттинга (being)
// игроку не отдаём вовсе — это не его инструмент.
playerRouter.get("/creature-card/compendium_entry/:id", (req: AuthedRequest, res) => {
  const entry = db
    .prepare(
      `SELECT ce.id, ce.name, ce.description, ce.combat_roles, ce.tactics, ce.avatar_image_path,
              ce.system_id
       FROM compendium_entries ce WHERE ce.id = ?`
    )
    .get(req.params.id) as
    | {
        id: number;
        name: string;
        description: string | null;
        combat_roles: string;
        tactics: string;
        avatar_image_path: string | null;
        system_id: number;
      }
    | undefined;
  if (!entry) return res.status(404).json({ error: "not found" });
  const campaignIds = myCampaignIds(req.user!.playerId!);
  const hasAccess =
    campaignIds.length > 0 &&
    db
      .prepare(`SELECT 1 FROM campaigns WHERE id IN (${campaignIds.map(() => "?").join(",")}) AND system_id = ?`)
      .get(...campaignIds, entry.system_id);
  if (!hasAccess) return res.status(404).json({ error: "not found" });
  const parseList = (raw: unknown): string[] => {
    if (typeof raw !== "string" || !raw.trim()) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  };
  const statblock = db
    .prepare(
      `SELECT id, kind, format, content, theme, density, avatar_image_path
       FROM statblocks WHERE owner_type = 'compendium_entry' AND owner_id = ? AND format = 'dnd_creature'
       ORDER BY CASE kind WHEN 'full' THEN 0 ELSE 1 END, id`
    )
    .get(entry.id) as
    | {
        id: number;
        kind: string;
        format: string;
        content: string;
        theme: string | null;
        density: string | null;
        avatar_image_path: string | null;
      }
    | undefined;
  const { avatar_image_path: sbAvatar, ...sbRest } = statblock ?? {};
  res.json({
    type: "compendium_entry",
    id: entry.id,
    name: entry.name,
    description: entry.description ?? "",
    combat_roles: parseList(entry.combat_roles),
    tactics: parseList(entry.tactics),
    secret: "",
    avatar_image_url: entry.avatar_image_path ? toFileUrl(entry.avatar_image_path) : null,
    statblock: statblock
      ? { ...sbRest, avatar_image_url: sbAvatar ? toFileUrl(sbAvatar) : null }
      : null,
    statblock_inherited: false,
    inherited: null,
  });
});
// «Исследование мира» — личный дневник персонажа (2026-09-02, разбор в
// SideWorks/Профиль_Кампании_Игрок.md; чтение мастером — решение 2026-09-07).
// Раньше это был общий блокнот партии: любой участник кампании читал, правил
// и архивировал чужие записи. Теперь запись принадлежит персонажу, правит её
// только автор, соседям по партии чужие заметки невидимы, а Мастер видит их
// только на чтение (GET /api/campaigns/:id/player-journals) — готовит по ним
// сюжет, но не пишет в чужой дневник.
//
// character_id = NULL — законное состояние: игрок пишет до того, как завёл
// персонажа, или у него их несколько и он ещё не сказал, чей это дневник.
// Такие записи показываются автору отдельной группой с предложением выбрать.
// Старый мастерский «Исследование Мира» (routes/worldExplorationEntries.ts)
// пишет в folder_path путь на диске — папку записи под аватар. Дневник занял
// ту же колонку под имена вкладок, и такие записи показывались вкладками с
// именем «Campaigns\Эстария\WorldExploration\…» (F-54, 2026-09-18). Путь —
// не вкладка: для дневника такая запись лежит в Ленте. Сама строка не
// меняется — путь нужен старой ручке аватара.
const LEGACY_DISK_FOLDER =
  "(folder_path LIKE '%\\WorldExploration\\%' OR folder_path LIKE '%/WorldExploration/%')";
const WORLD_ENTRY_COLUMNS =
  `id, campaign_id, player_id, character_id, kind, name, description,
   CASE WHEN ${LEGACY_DISK_FOLDER} THEN NULL ELSE folder_path END AS folder_path, position, session_id, created_at`;

// Вкладки дневника — это папки записей (Кабинет игрока, 2026-09-12, шаг 4).
// Пусто/NULL — Лента, непустое — именная вкладка. Порядок везде один:
// position по возрастанию (меньше — выше), затем свежие сверху. Новые записи
// встают наверх (min - 1): старые строки живут с position 0 и сортируются
// как раньше — по дате, отдельная добивка не нужна.
function clampFolder(value: unknown): string | null {
  const s = typeof value === "string" ? value.trim().slice(0, 80) : "";
  return s ? s : null;
}

// Верх списка в папке: на единицу меньше текущего минимума.
function topPosition(campaignId: number, playerId: number, folder: string | null): number {
  const row = db
    .prepare(
      `SELECT COALESCE(MIN(position), 0) AS m FROM world_exploration_entries
       WHERE campaign_id = ? AND player_id = ? AND COALESCE(folder_path, '') = COALESCE(?, '')
         AND archived_at IS NULL`
    )
    .get(campaignId, playerId, folder) as { m: number };
  return row.m - 1;
}

// Строка вкладки для имени из записи: вкладка, куда положили запись, обязана
// быть в списке вкладок (F-51) — иначе запись ушла бы в папку, которой нет в
// полосе.
function ensureFolder(campaignId: number, playerId: number, folder: string | null): void {
  if (!folder) return;
  db.prepare("INSERT OR IGNORE INTO player_journal_folders (campaign_id, player_id, name) VALUES (?, ?, ?)").run(
    campaignId,
    playerId,
    folder
  );
}

// Имена постоянных вкладок дневника: папку так не назвать, иначе вкладка и
// папка склеятся в одну. Тот же список — у клиента (CampaignJournal.tsx).
const RESERVED_FOLDERS = new Set(["лента", "мир", "от мастера", "группа"]);

// Метка типа теперь необязательна: пустая строка — «без метки». Белый список
// нужен, чтобы в базу не попадали значения, которых нет ни на одной вкладке —
// такую запись потом не найти и не удалить из интерфейса.
const WORLD_ENTRY_KINDS = new Set(["", "being", "location", "item", "event"]);

// Длины совпадают с maxLength полей формы. Клиентская проверка — удобство, а
// не защита: запрос приходит и мимо формы.
function clampField(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

// Персонаж, на которого можно писать: мой, в этой кампании и не в архиве.
// Дневник погибшего (архивного) персонажа читается, но не пополняется — иначе
// его знание тихо продолжало бы расти после его смерти.
function writableCharacter(playerId: number, campaignId: number, characterId: unknown): number | null {
  if (characterId == null) return null;
  const row = db
    .prepare(
      "SELECT id FROM characters WHERE id = ? AND player_id = ? AND campaign_id = ? AND archived_at IS NULL"
    )
    .get(characterId, playerId, campaignId) as { id: number } | undefined;
  return row?.id ?? null;
}

// Персонажи игрока в этой кампании — для переключателя дневников. Архивные
// приходят тоже: их дневник открывается на чтение, поэтому в списке они есть,
// помеченные `archived`.
playerRouter.get("/campaigns/:id/my-characters", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  const rows = db
    .prepare(
      `SELECT id, character_name, avatar_image_path, archived_at
       FROM characters WHERE player_id = ? AND campaign_id = ?
       ORDER BY archived_at IS NOT NULL, character_name COLLATE NOCASE`
    )
    .all(playerId, campaignId) as {
    id: number;
    character_name: string;
    avatar_image_path: string | null;
    archived_at: string | null;
  }[];
  res.json(
    rows.map((r) => ({
      id: r.id,
      character_name: r.character_name,
      archived: r.archived_at != null,
      avatar_image_url: r.avatar_image_path ? toFileUrl(r.avatar_image_path) : null,
    }))
  );
});

playerRouter.get("/campaigns/:id/world-entries", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  // Порядок задаётся здесь, а не на клиенте, чтобы поиск и лента не
  // разъезжались: сначала ручной (position — меньше выше), затем свежие.
  const rows = db
    .prepare(
      `SELECT ${WORLD_ENTRY_COLUMNS} FROM world_exploration_entries
       WHERE campaign_id = ? AND player_id = ? AND archived_at IS NULL
       ORDER BY position ASC, created_at DESC, id DESC`
    )
    .all(campaignId, playerId);
  res.json(rows);
});

playerRouter.post("/campaigns/:id/world-entries", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) {
    return res.status(404).json({ error: "not found" });
  }
  if (!canWriteInCampaign(playerId, campaignId)) {
    return res.status(403).json({ error: "read only in this campaign" });
  }
  const { kind, name, description, character_id, folder_path, to_session } = req.body as {
    kind?: string;
    name?: string;
    description?: string;
    character_id?: number | null;
    folder_path?: string | null;
    // Заметка из колонки листа: сервер сам решает, к какой сессии (Q10).
    to_session?: boolean;
  };
  const cleanKind = typeof kind === "string" ? kind : "";
  if (!WORLD_ENTRY_KINDS.has(cleanKind)) return res.status(400).json({ error: "unknown kind" });
  const cleanName = clampField(name, 80);
  const cleanDescription = clampField(description, 5000);
  if (!cleanName && !cleanDescription) return res.status(400).json({ error: "empty entry" });
  const folder = clampFolder(folder_path);
  if (folder && RESERVED_FOLDERS.has(folder.toLowerCase())) return res.status(400).json({ error: `«${folder}» — постоянная вкладка дневника` });
  ensureFolder(campaignId, playerId, folder);
  const info = db
    .prepare(
      `INSERT INTO world_exploration_entries (campaign_id, player_id, character_id, kind, name, description, folder_path, position, session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaignId,
      playerId,
      writableCharacter(playerId, campaignId, character_id),
      cleanKind,
      cleanName,
      cleanDescription,
      folder,
      topPosition(campaignId, playerId, folder),
      to_session ? (noteSessionFor(campaignId)?.id ?? null) : null
    );
  res
    .status(201)
    .json(
      db
        .prepare(`SELECT ${WORLD_ENTRY_COLUMNS} FROM world_exploration_entries WHERE id = ?`)
        .get(info.lastInsertRowid)
    );
});

// Гвард дневника: своя запись, и кампания, в которой ещё можно писать.
// «Своя» здесь — по автору: даже соседу по партии чужая заметка невидима, а
// значит и неправима.
function requireMyWritableEntry(playerId: number, entryId: string | number) {
  const entry = db
    .prepare("SELECT * FROM world_exploration_entries WHERE id = ? AND player_id = ?")
    .get(entryId, playerId) as { id: number; campaign_id: number; character_id: number | null } | undefined;
  if (!entry || !canWriteInCampaign(playerId, entry.campaign_id)) return null;
  return entry;
}

// Ручной порядок записей: клиент присылает id сверху вниз, сервер
// проставляет 0..n. Все записи — свои и из одной кампании, иначе 404:
// чужой порядок не правится, а смесь кампаний расползлась бы молча.
//
// Стоит ВЫШЕ `/:id`: иначе «reorder» разбирается как id записи.
playerRouter.put("/world-entries/reorder", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const { ids } = req.body as { ids?: number[] };
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(id))) {
    return res.status(400).json({ error: "ids must be a non-empty array of integers" });
  }
  const rows = db
    .prepare(
      `SELECT id, campaign_id FROM world_exploration_entries WHERE id IN (${ids.map(() => "?").join(",")}) AND player_id = ? AND archived_at IS NULL`
    )
    .all(...ids, playerId) as { id: number; campaign_id: number }[];
  if (rows.length !== ids.length) return res.status(404).json({ error: "not found" });
  if (new Set(rows.map((r) => r.campaign_id)).size !== 1) {
    return res.status(400).json({ error: "entries must be from one campaign" });
  }
  if (!canWriteInCampaign(playerId, rows[0].campaign_id)) {
    return res.status(403).json({ error: "read only in this campaign" });
  }
  const set = db.prepare("UPDATE world_exploration_entries SET position = ? WHERE id = ?");
  const run = db.transaction(() => {
    ids.forEach((id, i) => set.run(i, id));
  });
  run();
  res.json({ ok: true });
});

playerRouter.put("/world-entries/:id", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const entry = requireMyWritableEntry(playerId, req.params.id);
  if (!entry) return res.status(404).json({ error: "not found" });
  const { name, description, kind, character_id, folder_path, position } = req.body as {
    name?: string;
    description?: string;
    kind?: string;
    character_id?: number | null;
    folder_path?: string | null;
    position?: number;
  };
  if (kind !== undefined && !WORLD_ENTRY_KINDS.has(kind)) {
    return res.status(400).json({ error: "unknown kind" });
  }
  if (position !== undefined && !Number.isFinite(position)) {
    return res.status(400).json({ error: "invalid position" });
  }
  const full = db
    .prepare(`SELECT ${WORLD_ENTRY_COLUMNS} FROM world_exploration_entries WHERE id = ?`)
    .get(entry.id) as { folder_path: string | null };
  const newFolder = folder_path === undefined ? full.folder_path : clampFolder(folder_path);
  if (newFolder && RESERVED_FOLDERS.has(newFolder.toLowerCase())) {
    return res.status(400).json({ error: `«${newFolder}» — постоянная вкладка дневника` });
  }
  const folderChanged =
    (full.folder_path ?? null) !== (newFolder ?? null);
  if (folderChanged) ensureFolder(entry.campaign_id, playerId, newFolder);
  // Переезд во вкладку без явной позиции — наверх: запись должна встречать
  // читателя, а не прятаться в конце.
  const newPosition =
    position !== undefined ? Math.trunc(position) : folderChanged ? topPosition(entry.campaign_id, playerId, newFolder) : undefined;
  db.prepare(
    `UPDATE world_exploration_entries SET
       name = COALESCE(?, name), description = COALESCE(?, description),
       kind = COALESCE(?, kind), character_id = COALESCE(?, character_id),
       folder_path = COALESCE(?, folder_path), position = COALESCE(?, position)
     WHERE id = ?`
  ).run(
    name === undefined ? null : clampField(name, 80),
    description === undefined ? null : clampField(description, 5000),
    kind === undefined ? null : kind,
    // Привязать заметку к персонажу можно, отвязать обратно в «ничьё» — нет:
    // это не действие, которого кто-то хочет, а способ потерять запись из виду.
    character_id === undefined ? null : writableCharacter(playerId, entry.campaign_id, character_id),
    folder_path === undefined ? null : newFolder,
    newPosition ?? null,
    entry.id
  );
  res.json(
    db.prepare(`SELECT ${WORLD_ENTRY_COLUMNS} FROM world_exploration_entries WHERE id = ?`).get(entry.id)
  );
});


playerRouter.delete("/world-entries/:id", (req: AuthedRequest, res) => {
  const entry = requireMyWritableEntry(req.user!.playerId!, req.params.id);
  if (!entry) return res.status(404).json({ error: "not found" });
  db.prepare("UPDATE world_exploration_entries SET archived_at = datetime('now') WHERE id = ?").run(entry.id);
  res.json({ ok: true });
});

// Возврат только что удалённой записи — под кнопкой «Отменить» в тосте
// (client/src/hooks/useUndoDelete.tsx). Отдельного экрана архива у игрока нет:
// либо вернул сразу, либо запись ушла.
playerRouter.post("/world-entries/:id/restore", (req: AuthedRequest, res) => {
  const entry = requireMyWritableEntry(req.user!.playerId!, req.params.id);
  if (!entry) return res.status(404).json({ error: "not found" });
  db.prepare("UPDATE world_exploration_entries SET archived_at = NULL WHERE id = ?").run(entry.id);
  // Вкладку, пока запись лежала в удалённых, могли убрать: вернуть её.
  const { folder_path } = db.prepare(`SELECT ${WORLD_ENTRY_COLUMNS} FROM world_exploration_entries WHERE id = ?`).get(entry.id) as {
    folder_path: string | null;
  };
  ensureFolder(entry.campaign_id, req.user!.playerId!, folder_path);
  res.json({ ok: true });
});

// --- Вкладки дневника (F-51, разбор Q60–Q64 2026-09-18) ---
//
// Список вкладок — строки player_journal_folders, по времени заведения.
// Переименование и удаление — одной транзакцией на сервере: раньше клиент
// переписывал записи по одной, и обрыв посередине оставлял половину записей
// в старой вкладке.

type FolderRow = { id: number; campaign_id: number; player_id: number; name: string };

function myFolder(playerId: number, campaignId: number, folderId: unknown): FolderRow | null {
  return (
    (db
      .prepare("SELECT id, campaign_id, player_id, name FROM player_journal_folders WHERE id = ? AND campaign_id = ? AND player_id = ?")
      .get(folderId, campaignId, playerId) as FolderRow | undefined) ?? null
  );
}

function folderNameError(name: string | null): string | null {
  if (!name) return "Пустое название вкладки";
  if (RESERVED_FOLDERS.has(name.toLowerCase())) return `«${name}» — постоянная вкладка дневника`;
  return null;
}

// Записи вкладки уходят наверх другой (или Ленты), в своём прежнем порядке.
function moveFolderEntries(campaignId: number, playerId: number, from: string, to: string | null): void {
  const rows = db
    .prepare(
      `SELECT id FROM world_exploration_entries
       WHERE campaign_id = ? AND player_id = ? AND folder_path = ? AND archived_at IS NULL
       ORDER BY position ASC, created_at DESC, id DESC`
    )
    .all(campaignId, playerId, from) as { id: number }[];
  const top = topPosition(campaignId, playerId, to);
  const set = db.prepare("UPDATE world_exploration_entries SET folder_path = ?, position = ? WHERE id = ?");
  rows.forEach((r, i) => set.run(to, top - (rows.length - 1) + i, r.id));
  // Удалённые записи идут за вкладкой: иначе возврат из «Отменить»
  // воскресил бы убранную вкладку.
  db.prepare(
    "UPDATE world_exploration_entries SET folder_path = ? WHERE campaign_id = ? AND player_id = ? AND folder_path = ? AND archived_at IS NOT NULL"
  ).run(to, campaignId, playerId, from);
}

playerRouter.get("/campaigns/:id/journal-folders", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) return res.status(404).json({ error: "not found" });
  res.json(
    db
      .prepare("SELECT id, name FROM player_journal_folders WHERE campaign_id = ? AND player_id = ? ORDER BY id")
      .all(campaignId, playerId)
  );
});

// Новая вкладка. Такая уже есть — отдаётся она же: «+» с занятым именем
// значит «открой её», а не ошибку.
playerRouter.post("/campaigns/:id/journal-folders", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  if (!myCampaignIds(playerId).includes(campaignId)) return res.status(404).json({ error: "not found" });
  if (!canWriteInCampaign(playerId, campaignId)) return res.status(403).json({ error: "read only in this campaign" });
  const name = clampFolder((req.body as { name?: unknown }).name);
  const bad = folderNameError(name);
  if (bad) return res.status(400).json({ error: bad });
  ensureFolder(campaignId, playerId, name);
  res
    .status(201)
    .json(
      db
        .prepare("SELECT id, name FROM player_journal_folders WHERE campaign_id = ? AND player_id = ? AND name = ?")
        .get(campaignId, playerId, name)
    );
});

// Переименование. Имя другой вкладки — слияние: записи переезжают, строка
// переименованной уходит.
playerRouter.put("/campaigns/:id/journal-folders/:folderId", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  const folder = myFolder(playerId, campaignId, req.params.folderId);
  if (!folder) return res.status(404).json({ error: "not found" });
  if (!canWriteInCampaign(playerId, campaignId)) return res.status(403).json({ error: "read only in this campaign" });
  const name = clampFolder((req.body as { name?: unknown }).name);
  const bad = folderNameError(name);
  if (bad || !name) return res.status(400).json({ error: bad });
  if (name === folder.name) return res.json({ id: folder.id, name, merged: false });
  const other = db
    .prepare("SELECT id FROM player_journal_folders WHERE campaign_id = ? AND player_id = ? AND name = ?")
    .get(campaignId, playerId, name) as { id: number } | undefined;
  db.transaction(() => {
    if (other) {
      moveFolderEntries(campaignId, playerId, folder.name, name);
      db.prepare("DELETE FROM player_journal_folders WHERE id = ?").run(folder.id);
    } else {
      db.prepare(
        "UPDATE world_exploration_entries SET folder_path = ? WHERE campaign_id = ? AND player_id = ? AND folder_path = ?"
      ).run(name, campaignId, playerId, folder.name);
      db.prepare("UPDATE player_journal_folders SET name = ? WHERE id = ?").run(name, folder.id);
    }
  })();
  res.json({ id: other?.id ?? folder.id, name, merged: !!other });
});

// Удаление вкладки: записи возвращаются в Ленту, ничего не удаляется (Q63).
playerRouter.delete("/campaigns/:id/journal-folders/:folderId", (req: AuthedRequest, res) => {
  const campaignId = Number(req.params.id);
  const playerId = req.user!.playerId!;
  const folder = myFolder(playerId, campaignId, req.params.folderId);
  if (!folder) return res.status(404).json({ error: "not found" });
  if (!canWriteInCampaign(playerId, campaignId)) return res.status(403).json({ error: "read only in this campaign" });
  db.transaction(() => {
    moveFolderEntries(campaignId, playerId, folder.name, null);
    db.prepare("DELETE FROM player_journal_folders WHERE id = ?").run(folder.id);
  })();
  res.json({ ok: true });
});

// --- Передачи вещей между персонажами игроков (этап 4б) ---
//
// Игрок не пишет в чужой лист напрямую (PUT /player/statblocks/:id отдаёт
// 404 на чужой статблок), поэтому посредник — сервер: оффер, проверки
// наличия в момент принятия («потратил до принятия» — оффер гаснет,
// отправитель ничего не замечает) и locked-строки в оба листа.
// Уведомления об отказе и чек о деньгах едут строкой gm_reminders персонажу:
// для них уже есть оборот, отдельного мессенджера не заводим.

interface TransferRow {
  id: number;
  sender_character_id: number;
  sender_name: string;
  recipient_character_id: number;
  recipient_name: string;
  kind: string;
  item_name: string;
  item_json: string;
  qty: number;
  coins_json: string;
  state: string;
}

interface SheetHandle {
  sheetId: number;
  data: Record<string, unknown>;
}

interface EquipmentSection {
  name: string;
  items: Record<string, unknown>[];
}

// Лист dnd_character персонажа: его нет, например, пока игрок не залил
// чарник нового уровня — передавать тогда некуда и неоткуда.
function transferSheet(characterId: number): SheetHandle | null {
  const sheet = db
    .prepare("SELECT id, content FROM statblocks WHERE owner_type = 'character' AND owner_id = ? AND format = 'dnd_character' ORDER BY id LIMIT 1")
    .get(characterId) as { id: number; content: string } | undefined;
  if (!sheet) return null;
  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(sheet.content || "{}");
    data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return null;
  }
  return { sheetId: sheet.id, data };
}

function writeTransferSheet(handle: SheetHandle, characterId: number): void {
  db.prepare("UPDATE statblocks SET content = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?").run(
    JSON.stringify(handle.data),
    handle.sheetId
  );
  broadcastCharacterUpdate(characterId);
}

function transferSections(data: Record<string, unknown>): EquipmentSection[] {
  const raw = data.equipmentSections;
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is EquipmentSection => !!s && typeof s === "object" && Array.isArray((s as EquipmentSection).items));
}

// Строка вещи по адресу из оффера. Сверяем и имя: стак могли переименовать
// или потратить после предложения — тогда оффер честно гаснет, а не едет
// не туда.
function transferItem(
  sections: EquipmentSection[],
  section: number,
  index: number,
  name: string
): { sec: EquipmentSection; item: Record<string, unknown> } | null {
  const sec = sections[section];
  const item = sec?.items[index];
  if (!sec || !item || typeof item.name !== "string" || item.name !== name) return null;
  return { sec, item };
}

// Та же строка, но по стабильному id: адрес section/index протухает при
// любом изменении списка между выбором вещи и нажатием «Передать».
// Старые клиенты id не шлют — для них остаётся адресный путь выше.
function transferItemById(
  sections: EquipmentSection[],
  id: string,
  name: string
): { sec: EquipmentSection; item: Record<string, unknown> } | null {
  for (const sec of sections) {
    const item = sec.items.find((it) => typeof it?.id === "string" && it.id === id);
    if (item) {
      if (typeof item.name !== "string" || item.name !== name) return null;
      return { sec, item };
    }
  }
  return null;
}

// qty вещи — строка; пустая и нечисловая означают одну штуку.
function transferHave(item: Record<string, unknown>): number {
  const n = parseInt(String(item.qty ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const COIN_KEYS = ["cp", "sp", "ep", "gp", "pp"] as const;
type Coins = Record<(typeof COIN_KEYS)[number], number>;

function transferCoins(data: Record<string, unknown>): Record<string, string> {
  const raw = (data.coins ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const k of COIN_KEYS) out[k] = typeof raw[k] === "string" ? raw[k] : "";
  return out;
}

function coinNumber(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n) || n < 0 || Math.floor(n) !== n) return null;
  return n;
}

function formatCoins(coins: Coins): string {
  const names: Record<string, string> = { cp: "мм", sp: "см", ep: "эм", gp: "зм", pp: "пм" };
  return COIN_KEYS.filter((k) => coins[k] > 0)
    .map((k) => `${coins[k]} ${names[k]}`)
    .join(", ");
}

function getTransfer(id: string | number): TransferRow | null {
  return (db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(id) ?? null) as TransferRow | null;
}

function setTransferState(id: number, state: string): void {
  db.prepare("UPDATE character_transfers SET state = ?, updated_at = datetime('now') WHERE id = ?").run(state, id);
}

// Получатель оффера: мой персонаж той же кампании, живой, с залитым чарником.
// Отправителя дарит только свой активный персонаж (canWriteInCampaign):
// дневник погибшего читается, но знание мертвеца уже не раздаривает вещи.
function transferPeer(playerId: number, senderId: number, recipientId: number): { ok: boolean; error?: string } {
  const sender = requireOwnCharacter(playerId, senderId);
  if (!sender) return { ok: false, error: "not found" };
  if (!canWriteInCampaign(playerId, sender.campaign_id as number)) {
    return { ok: false, error: "read only in this campaign" };
  }
  const recipient = db
    .prepare("SELECT id, character_name, campaign_id FROM characters WHERE id = ? AND archived_at IS NULL")
    .get(recipientId) as { id: number; character_name: string; campaign_id: number } | undefined;
  if (!recipient || recipient.id === senderId) return { ok: false, error: "not found" };
  if (recipient.campaign_id !== sender.campaign_id) return { ok: false, error: "not found" };
  if (!transferSheet(recipient.id)) return { ok: false, error: "у получателя нет чарника D&D" };
  return { ok: true };
}

// Активные передачи персонажа: входящие офферы/принятые и исходящие.
// История (declined/returned/claimed/expired) не отдаётся: её заменяют
// состояния строк в листах и уведомления-строки в обороте.
playerRouter.get("/characters/:id/transfers", (req: AuthedRequest, res) => {
  const character = requireOwnCharacter(req.user!.playerId!, req.params.id);
  if (!character) return res.status(404).json({ error: "not found" });
  const rows = db
    .prepare("SELECT * FROM character_transfers WHERE (sender_character_id = ? OR recipient_character_id = ?) AND state IN ('offered','accepted') ORDER BY created_at DESC, id DESC")
    .all(character.id, character.id) as TransferRow[];
  res.json({
    incoming: rows.filter((r) => r.recipient_character_id === character.id),
    outgoing: rows.filter((r) => r.sender_character_id === character.id),
  });
});

// Предложение: вещь (kind=item|replica) или деньги (kind=money — уходят
// сразу, чеком получателю). Вещь до принятия остаётся у отправителя обычной.
playerRouter.post("/characters/:id/transfers", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const senderId = Number(req.params.id);
  const { recipient_character_id, section, index, item_id, qty, kind, coins } = req.body as {
    recipient_character_id?: number;
    section?: number;
    index?: number;
    item_id?: unknown;
    qty?: number;
    kind?: string;
    coins?: Partial<Record<string, unknown>>;
  };
  const recipientId = Number(recipient_character_id);
  if (!Number.isFinite(recipientId)) return res.status(400).json({ error: "recipient_character_id is required" });
  const peer = transferPeer(playerId, senderId, recipientId);
  if (!peer.ok) return res.status(peer.error === "read only in this campaign" ? 403 : 404).json({ error: peer.error });
  const sender = requireOwnCharacter(playerId, senderId)!;
  const recipient = db.prepare("SELECT id, character_name FROM characters WHERE id = ?").get(recipientId) as {
    id: number;
    character_name: string;
  };

  if (kind === "money") {
    const amounts = {} as Coins;
    for (const k of COIN_KEYS) {
      const n = coinNumber(coins?.[k] ?? 0);
      if (n === null) return res.status(400).json({ error: `bad coins.${k}` });
      amounts[k] = n;
    }
    if (!COIN_KEYS.some((k) => amounts[k] > 0)) return res.status(400).json({ error: "empty transfer" });
    const senderSheet = transferSheet(senderId)!;
    const recipientSheet = transferSheet(recipientId)!;
    const senderCoins = transferCoins(senderSheet.data);
    for (const k of COIN_KEYS) {
      const have = parseInt(senderCoins[k] || "0", 10) || 0;
      if (have < amounts[k]) return res.status(409).json({ error: `не хватает: ${k}` });
    }
    const recipientCoins = transferCoins(recipientSheet.data);
    for (const k of COIN_KEYS) {
      senderCoins[k] = String((parseInt(senderCoins[k] || "0", 10) || 0) - amounts[k]);
      recipientCoins[k] = String((parseInt(recipientCoins[k] || "0", 10) || 0) + amounts[k]);
    }
    senderSheet.data.coins = senderCoins;
    recipientSheet.data.coins = recipientCoins;
    writeTransferSheet(senderSheet, senderId);
    writeTransferSheet(recipientSheet, recipientId);
    const info = db
      .prepare(
        `INSERT INTO character_transfers (sender_character_id, sender_name, recipient_character_id, recipient_name, kind, coins_json, qty, state)
         VALUES (?, ?, ?, ?, 'money', ?, 0, 'claimed')`
      )
      .run(senderId, sender.character_name, recipientId, recipient.character_name, JSON.stringify(amounts));
    db.prepare("INSERT INTO gm_reminders (target_type, target_id, message) VALUES ('character', ?, ?)").run(
      recipientId,
      `«${sender.character_name}» передал: ${formatCoins(amounts)}`
    );
    return res.status(201).json(db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(info.lastInsertRowid));
  }

  if (kind !== undefined && kind !== "item" && kind !== "replica") {
    return res.status(400).json({ error: "unknown kind" });
  }
  const senderSheet = transferSheet(senderId);
  if (!senderSheet) return res.status(404).json({ error: "у отправителя нет чарника D&D" });
  const sections = transferSections(senderSheet.data);
  const wantName = String((req.body as { name?: unknown }).name ?? "");
  const found =
    typeof item_id === "string" && item_id !== ""
      ? transferItemById(sections, item_id, wantName)
      : transferItem(sections, Number(section), Number(index), wantName);
  if (!found) return res.status(404).json({ error: "предмет не найден" });
  if (found.item.transferOut || found.item.transferIn) {
    return res.status(409).json({ error: "предмет уже в передаче" });
  }
  const want = qty === undefined ? transferHave(found.item) : Number(qty);
  if (!Number.isFinite(want) || Math.floor(want) !== want || want < 1 || want > transferHave(found.item)) {
    return res.status(400).json({ error: "bad qty" });
  }
  const { transferOut: _dropOut, transferIn: _dropIn, equipped: _dropEq, qty: _dropQty, ...snapshot } = found.item;
  const info = db
    .prepare(
      `INSERT INTO character_transfers (sender_character_id, sender_name, recipient_character_id, recipient_name, kind, item_name, item_json, qty)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      senderId,
      sender.character_name,
      recipientId,
      recipient.character_name,
      kind ?? "item",
      String(found.item.name),
      JSON.stringify(snapshot),
      want
    );
  res.status(201).json(db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(info.lastInsertRowid));
});

// Принятие: вещь делится (остаток свободен, доля — locked-строкой),
// получателю ложится зелёная (принято) или фиолетовая (создано) строка.
// Гонка «потратил до принятия»: вещи или хваталки нет — оффер гаснет
// в expired, отправитель ничего не замечает (решение владельца).
playerRouter.post("/transfers/:id/accept", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const row = getTransfer(req.params.id);
  if (!row || row.state !== "offered") return res.status(404).json({ error: "not found" });
  if (!requireOwnCharacter(playerId, row.recipient_character_id)) return res.status(404).json({ error: "not found" });
  const senderSheet = transferSheet(row.sender_character_id);
  const recipientSheet = transferSheet(row.recipient_character_id);
  if (!senderSheet || !recipientSheet) {
    setTransferState(row.id, "expired");
    return res.status(409).json({ error: "чарки недоступны" });
  }
  const sections = transferSections(senderSheet.data);
  const snapshot = JSON.parse(row.item_json || "{}") as Record<string, unknown>;
  // Адрес устарел, а имя живо (строку двигали по секциям): ищем по имени.
  let found: { sec: EquipmentSection; item: Record<string, unknown> } | null = null;
  for (const sec of sections) {
    const idx = sec.items.findIndex(
      (it) => typeof it?.name === "string" && it.name === row.item_name && !it.transferOut && !it.transferIn
    );
    if (idx >= 0) {
      found = { sec, item: sec.items[idx] };
      break;
    }
  }
  if (!found || transferHave(found.item) < row.qty) {
    setTransferState(row.id, "expired");
    return res.status(409).json({ error: "предмет уже недоступен" });
  }
  const have = transferHave(found.item);
  const lock = {
    id: row.id,
    toCharacterId: row.recipient_character_id,
    toName: row.recipient_name,
    qty: row.qty,
  };
  if (have === row.qty) {
    found.item.qty = String(row.qty);
    found.item.equipped = false;
    found.item.transferOut = lock;
  } else {
    found.item.qty = String(have - row.qty);
    found.sec.items.splice(sections.indexOf(found.sec) >= 0 ? found.sec.items.indexOf(found.item) + 1 : 0, 0, {
      ...snapshot,
      name: row.item_name,
      qty: String(row.qty),
      equipped: false,
      transferOut: lock,
    });
  }
  const recipientSections = transferSections(recipientSheet.data);
  const first = recipientSections[0];
  if (!first) {
    setTransferState(row.id, "expired");
    return res.status(409).json({ error: "у получателя нет секций снаряжения" });
  }
  first.items.push({
    ...snapshot,
    name: row.item_name,
    qty: String(row.qty),
    equipped: false,
    transferIn: {
      id: row.id,
      fromCharacterId: row.sender_character_id,
      fromName: row.sender_name,
      kind: row.kind,
    },
  });
  writeTransferSheet(senderSheet, row.sender_character_id);
  writeTransferSheet(recipientSheet, row.recipient_character_id);
  setTransferState(row.id, "accepted");
  res.json(db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(row.id));
});

// Отказ: отправителю уходит строка «отклонено» в оборот его карты.
playerRouter.post("/transfers/:id/decline", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const row = getTransfer(req.params.id);
  if (!row || row.state !== "offered") return res.status(404).json({ error: "not found" });
  if (!requireOwnCharacter(playerId, row.recipient_character_id)) return res.status(404).json({ error: "not found" });
  setTransferState(row.id, "declined");
  const what = row.kind === "money" ? formatCoins(JSON.parse(row.coins_json || "{}") as Coins) : `${row.item_name} ×${row.qty}`;
  db.prepare("INSERT INTO gm_reminders (target_type, target_id, message) VALUES ('character', ?, ?)").run(
    row.sender_character_id,
    `«${row.recipient_name}» отклонил передачу: ${what}`
  );
  res.json(db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(row.id));
});

// Возврат принятого: зелёная строка исчезает у получателя, серая
// разблокируется у отправителя. Частично потраченную долю не высчитываем:
// v1 считает долю целой, иначе — expired с разблокировкой отправителя.
playerRouter.post("/transfers/:id/return", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const row = getTransfer(req.params.id);
  if (!row || row.state !== "accepted") return res.status(404).json({ error: "not found" });
  if (!requireOwnCharacter(playerId, row.recipient_character_id)) return res.status(404).json({ error: "not found" });
  const recipientSheet = transferSheet(row.recipient_character_id);
  const senderSheet = transferSheet(row.sender_character_id);
  if (recipientSheet) {
    for (const sec of transferSections(recipientSheet.data)) {
      const idx = sec.items.findIndex((it) => (it.transferIn as { id?: number } | undefined)?.id === row.id);
      if (idx >= 0) sec.items.splice(idx, 1);
    }
    writeTransferSheet(recipientSheet, row.recipient_character_id);
  }
  if (senderSheet) {
    for (const sec of transferSections(senderSheet.data)) {
      const item = sec.items.find((it) => (it.transferOut as { id?: number } | undefined)?.id === row.id);
      if (item) delete item.transferOut;
    }
    writeTransferSheet(senderSheet, row.sender_character_id);
  }
  setTransferState(row.id, "returned");
  res.json(db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(row.id));
});

// Сделать своим: серая строка исчезает у отправителя, зелёная становится
// обычной вещью получателя — ни цвета, ни чипа.
playerRouter.post("/transfers/:id/claim", (req: AuthedRequest, res) => {
  const playerId = req.user!.playerId!;
  const row = getTransfer(req.params.id);
  if (!row || row.state !== "accepted") return res.status(404).json({ error: "not found" });
  if (!requireOwnCharacter(playerId, row.recipient_character_id)) return res.status(404).json({ error: "not found" });
  const recipientSheet = transferSheet(row.recipient_character_id);
  const senderSheet = transferSheet(row.sender_character_id);
  if (recipientSheet) {
    for (const sec of transferSections(recipientSheet.data)) {
      const item = sec.items.find((it) => (it.transferIn as { id?: number } | undefined)?.id === row.id);
      if (item) delete item.transferIn;
    }
    writeTransferSheet(recipientSheet, row.recipient_character_id);
  }
  if (senderSheet) {
    for (const sec of transferSections(senderSheet.data)) {
      const idx = sec.items.findIndex((it) => (it.transferOut as { id?: number } | undefined)?.id === row.id);
      if (idx >= 0) sec.items.splice(idx, 1);
    }
    writeTransferSheet(senderSheet, row.sender_character_id);
  }
  setTransferState(row.id, "claimed");
  res.json(db.prepare("SELECT * FROM character_transfers WHERE id = ?").get(row.id));
});
