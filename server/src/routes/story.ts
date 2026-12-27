import { readLines, rememberThread, updateLines, validMeeting } from "../services/campaignLines";
import { Router } from "express";
import multer from "multer";
import path from "path";
import { db } from "../db/db";
import {ensureProjectWorkbook,placeProjectWorkbooks} from "../services/projectWorkbooks";
import { kindOf } from "../db/entityKinds";
import { entityName, entityNames, refKey } from "../services/entityNames";
import {
  ensureSubfolder,
  readFileAsBase64,
  sanitizeName,
  toFileUrl,
  vaultAbs,
  vaultRel,
  writeBase64File,
  writeReplacingOldFile,
} from "../services/filesystem";
import { storeDeduped } from "../services/vaultDedup";
import { pruneRoutesForKeys } from "./canvas";
import {
  contentSceneId,
  copySceneChildren,
  detachFromLibrary,
  withLibraryContent,
} from "../story/library";
import { foreignLinksFor, repointSceneLink } from "../story/foreignLinks";
import {
  cleanupUpload,
  containFitGeometry,
  layerFileName,
  presentationUpload,
  processPresentationImage,
  readScenePresentation,
  scenePresentationFolder,
  storePresentationFile,
  validateLayerPatch,
  validatePresentationPatch,
} from "../story/presentation";
import { SCENE_SOUND_SECTION, sceneSoundSet } from "../story/stage";
import { SESSION_NUMBER_SQL } from "../services/sessionNumber";
import { cutsceneMediaSource } from "../services/cutsceneMedia";
import { DONE_SCENES_SQL, sceneStateOf } from "../services/sceneState";
import { adventureClueGraph, adventureCluesIn, campaignReveals, mapAdventures, nodeCounts, originalArcId, rootArcId, type ClueRow } from "../story/clues";
import { cluePrompt, parseLabel, parseProposals } from "../story/cluePrompt";
import {
  CAST_ROLE_BY_SECTION,
  CAST_SECTIONS,
  CONSEQUENCE_SECTION,
  linkTargetName,
  setLinkQty,
  PARTICIPATION_SECTIONS,
} from "../story/cast";
import { SCENE_FRAME_FIELDS } from "../story/sceneFrame";
import { parseSceneParticipation, serializeSceneParticipation } from "../services/beingForce";
import { CERTAINTY, parseArcPassport, parseOutcomes, serializeArcPassport, serializeOutcomes } from "../services/settingWorld";

export const storyRouter = Router();

// "Приключения" — arcs and scenes owned by a setting, plus the copy-on-write
// campaign layer described in schema.sql. Every scene-reading endpoint takes
// an optional ?campaign_id=: without it you see the setting's originals, with
// it you see the same list with that campaign's overrides swapped in.

const SCENE_FIELDS = [
  "name",
  "kind",
  "summary",
  "read_aloud",
  "whats_happening",
  "entry_condition",
  "outcomes",
  "hidden_from_players",
  "position",
  "arc_id",
  "node_type",
  "node_role",
  "node_trigger",
  "subject_type",
  "subject_id",
  ...SCENE_FRAME_FIELDS,
] as const;

/**
 * Рамка и ход сцены идут за ней в каждую копию — слой кампании, полку,
 * экспорт приключения. Отдельным UPDATE, а не столбцами в каждом INSERT:
 * списков вставки у сцены пять, и шестое поле в одном из них забылось бы.
 */
function copySceneFrame(targetId: number, source: Record<string, unknown>): void {
  const sets = SCENE_FRAME_FIELDS.filter((f) => typeof source[f] === "string" && source[f]);
  if (sets.length === 0) return;
  db.prepare(`UPDATE story_scenes SET ${sets.map((f) => `${f} = ?`).join(", ")} WHERE id = ?`).run(
    ...sets.map((f) => source[f] as string),
    targetId
  );
}

// Допустимые значения осей узла. Проверяются на входе: неизвестная роль
// молча выпала бы из правила трёх, и холст врал бы про связность.
const NODE_TYPES = new Set(["place", "person", "organization", "event", "activity"]);
const NODE_ROLES = new Set(["normal", "start", "dead_end", "finale", "proactive"]);

function invalidNodeField(body: Record<string, unknown>): string | null {
  if (body.node_type !== undefined && body.node_type !== null && !NODE_TYPES.has(String(body.node_type)))
    return "node_type";
  if (body.node_role !== undefined && !NODE_ROLES.has(String(body.node_role))) return "node_role";
  // «О ком» — пара: тип без id (или наоборот) показал бы пустую ссылку.
  if ((body.subject_type === undefined) !== (body.subject_id === undefined)) return "subject";
  if ((body.subject_type == null) !== (body.subject_id == null)) return "subject";
  if (body.subject_type != null && entityName(String(body.subject_type), Number(body.subject_id)) == null) return "subject";
  return null;
}

interface SceneRow {
  id: number;
  setting_id: number | null;
  arc_id: number | null;
  campaign_id: number | null;
  source_scene_id: number | null;
  /** Заполнено у вставки заготовки: строка читает её содержимое. */
  library_scene_id: number | null;
  /** Сцена лежит на полке заготовок. */
  in_library: number;
  name: string;
  position: number;
}

// Overrides a campaign has made, keyed by the original scene they replace.
function overrideMap(campaignId: number, settingId: number): Map<number, SceneRow> {
  const rows = db
    .prepare(
      `SELECT * FROM story_scenes
       WHERE campaign_id = ? AND setting_id = ? AND source_scene_id IS NOT NULL
         AND archived_at IS NULL`
    )
    .all(campaignId, settingId) as SceneRow[];
  return new Map(rows.map((r) => [r.source_scene_id as number, r]));
}

// The scene row an edit made inside `campaignId` should actually write to:
// the campaign's existing override, a freshly cloned one, or the row itself
// when it already belongs to that campaign (or when there's no campaign at
// all and we're editing the setting's original).
//
// Здесь же вставка отвязывается от заготовки. Это единственная точка входа
// всех правок сцены — текстов, проверок, наград, переходов, — и правило
// «тронул значит отвязал» держится ровно потому, что живёт в одном месте, а
// не повторяется в каждом эндпоинте.
function resolveWritableScene(sceneId: number, campaignId: number | null): SceneRow | null {
  const scene = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(sceneId) as
    | SceneRow
    | undefined;
  if (!scene) return null;
  if (campaignId == null || scene.campaign_id === campaignId) {
    if (scene.library_scene_id != null) {
      detachFromLibrary(scene.id);
      return db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(scene.id) as SceneRow;
    }
    return scene;
  }

  const existing = db
    .prepare(
      "SELECT * FROM story_scenes WHERE campaign_id = ? AND source_scene_id = ? AND archived_at IS NULL"
    )
    .get(campaignId, sceneId) as SceneRow | undefined;
  if (existing) return existing;

  return cloneSceneForCampaign(sceneId, campaignId);
}

// First edit of a setting scene inside a campaign: deep-copy the row and
// everything hanging off it, so the campaign's version is fully independent
// and the original stays untouched.
//
// Место в дереве берётся у самой сцены, а содержимое — оттуда, где оно
// лежит: у нетронутой вставки заготовки своих текстов нет, и копия «как
// есть» приехала бы в кампанию пустой. Ссылку на заготовку копия не
// наследует: правка в кампании — это и есть то самое «тронул», после
// которого сцена живёт своей жизнью.
function cloneSceneForCampaign(sceneId: number, campaignId: number): SceneRow {
  const clone = db.transaction(() => {
    const source = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(sceneId) as Record<
      string,
      unknown
    >;
    const contentId = (source.library_scene_id as number | null) ?? sceneId;
    const content =
      contentId === sceneId
        ? source
        : ((db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(contentId) ??
            source) as Record<string, unknown>);

    const info = db
      .prepare(
        `INSERT INTO story_scenes
           (setting_id, arc_id, campaign_id, source_scene_id, name, kind, summary, read_aloud,
            whats_happening, entry_condition, outcomes, hidden_from_players, position,
            presentation_background_path, presentation_transition, presentation_transition_ms,
            presentation_title, presentation_title_secs, presentation_fade_ms,
            node_type, node_role, node_trigger, subject_type, subject_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        source.setting_id,
        source.arc_id,
        campaignId,
        sceneId,
        content.name,
        content.kind,
        content.summary,
        content.read_aloud,
        content.whats_happening,
        content.entry_condition,
        content.outcomes,
        content.hidden_from_players,
        source.position,
        content.presentation_background_path,
        content.presentation_transition,
        content.presentation_transition_ms,
        content.presentation_title,
        content.presentation_title_secs,
        content.presentation_fade_ms,
        content.node_type,
        content.node_role,
        content.node_trigger,
        content.subject_type,
        content.subject_id
      );
    const newId = Number(info.lastInsertRowid);
    copySceneFrame(newId, content);
    copySceneChildren(contentId, newId);
    return db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(newId) as SceneRow;
  });
  return clone();
}

// Исходы одной проверки вместе с именем сцены, в которую ведёт связь: без
// имени панель показала бы «ведёт в #37».
function outcomesFor(checkId: number) {
  return db
    .prepare(
      `SELECT o.*, s.name AS target_name
       FROM story_check_outcomes o
       LEFT JOIN story_scenes s ON o.target_type = 'scene' AND s.id = o.target_id
       WHERE o.check_id = ? ORDER BY o.position, o.id`
    )
    .all(checkId);
}

function sceneExtras(sceneId: number) {
  const checks = db
    .prepare("SELECT * FROM story_scene_checks WHERE scene_id = ? ORDER BY position, id")
    .all(sceneId) as { id: number }[];
  return {
    checks: checks.map((c) => ({ ...c, outcomes: outcomesFor(c.id) })),
    rewards: db
      .prepare(
        `SELECT r.*, a.name as artifact_name FROM story_scene_rewards r
         LEFT JOIN artifacts a ON a.id = r.artifact_id
         WHERE r.scene_id = ? ORDER BY r.position, r.id`
      )
      .all(sceneId),
    transitions: db
      .prepare(
        `SELECT t.*, s.name as to_scene_name FROM story_scene_transitions t
         JOIN story_scenes s ON s.id = t.to_scene_id
         WHERE t.from_scene_id = ? ORDER BY t.position, t.id`
      )
      .all(sceneId),
  };
}

// ---------------------------------------------------------------- arcs

// Поля приключения, которые кампания может переписать под себя. Всё
// остальное (место в дереве, порядок, признак стандартного) принадлежит
// сеттингу и одинаково во всех кампаниях.
const ARC_OVERRIDE_FIELDS = [
  "name",
  "description",
  "hook",
  "recommended_level",
  "player_count",
  "duration",
  "source",
  "tags",
  "node_role",
  "node_trigger",
  // Паспорт и «Чем кончилось» (гриллинг профилей 2026-10-02, Q14–Q15):
  // JSON по закрытому набору ключей, приводится на входе в PUT.
  "passport",
  "outcomes",
] as const;

// Роль приключения на карте кампании; тупика на этом уровне нет (Q36).
const ARC_ROLES = new Set(["normal", "start", "finale", "proactive"]);

interface ArcRow {
  id: number;
  setting_id: number;
  parent_id: number | null;
  campaign_id: number | null;
  source_arc_id: number | null;
  name: string;
  thumbnail_image_path: string | null;
  is_default: number;
  position: number;
}

// Правки приключений, сделанные внутри кампании, ключ — оригинал из
// сеттинга. Копия несёт только собственные тексты: главы, сцены, вехи и
// тайны всегда висят на оригинальной строке, поэтому наружу отдаётся id
// оригинала с подменёнными текстами, а не id копии. Иначе пришлось бы
// переклеивать половину базы при первой же правке названия.
function arcOverrideMap(campaignId: number, settingId: number): Map<number, Record<string, unknown>> {
  const rows = db
    .prepare(
      `SELECT * FROM story_arcs
       WHERE campaign_id = ? AND setting_id = ? AND source_arc_id IS NOT NULL
         AND archived_at IS NULL`
    )
    .all(campaignId, settingId) as Record<string, unknown>[];
  return new Map(rows.map((r) => [r.source_arc_id as number, r]));
}

function applyArcOverride(
  arc: Record<string, unknown>,
  override: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!override) return { ...arc, is_override: false, override_id: null };
  const patch: Record<string, unknown> = {};
  for (const f of ARC_OVERRIDE_FIELDS) patch[f] = override[f];
  // Обложка — не поле правки (путь пишет только загрузка), но копия кампании
  // может носить свою.
  patch.thumbnail_image_path = override.thumbnail_image_path;
  return { ...arc, ...patch, is_override: true, override_id: override.id as number };
}

// Строка приключения, в которую должна уйти правка, сделанная внутри
// кампании: уже существующая копия, свежая копия или сам оригинал, когда
// правят из сеттинга. Дети не копируются — глава получает свою копию только
// тогда, когда правят саму главу.
function resolveWritableArc(arcId: number, campaignId: number | null): ArcRow | null {
  const arc = db.prepare("SELECT * FROM story_arcs WHERE id = ?").get(arcId) as ArcRow | undefined;
  if (!arc) return null;
  if (campaignId == null || arc.campaign_id === campaignId) return arc;

  const existing = db
    .prepare(
      "SELECT * FROM story_arcs WHERE campaign_id = ? AND source_arc_id = ? AND archived_at IS NULL"
    )
    .get(campaignId, arcId) as ArcRow | undefined;
  if (existing) return existing;

  const info = db
    .prepare(
      `INSERT INTO story_arcs
         (setting_id, parent_id, campaign_id, source_arc_id, name, kind, description, hook,
          recommended_level, player_count, duration, source, tags, thumbnail_image_path,
          is_default, position, node_role, node_trigger, passport, outcomes)
       SELECT setting_id, parent_id, ?, id, name, kind, description, hook,
              recommended_level, player_count, duration, source, tags, thumbnail_image_path,
              0, position, node_role, node_trigger, passport, outcomes
       FROM story_arcs WHERE id = ?`
    )
    .run(campaignId, arcId);
  return db.prepare("SELECT * FROM story_arcs WHERE id = ?").get(Number(info.lastInsertRowid)) as ArcRow;
}

const ARC_FIELDS = [
  "name",
  "kind",
  "description",
  "hook",
  "recommended_level",
  "player_count",
  "duration",
  "source",
  "tags",
  "position",
  "parent_id",
  "node_role",
  "node_trigger",
  "passport",
  "outcomes",
] as const;

// Every setting owns exactly one "Сцены вне приключений" adventure so a scene
// always has a home; created on demand, and any scene left without an arc by
// an older version gets swept into it.
function ensureDefaultArc(settingId: number): number {
  const existing = db
    .prepare("SELECT id FROM story_arcs WHERE setting_id = ? AND is_default = 1")
    .get(settingId) as { id: number } | undefined;
  const id =
    existing?.id ??
    Number(
      db
        .prepare(
          `INSERT INTO story_arcs (setting_id, name, kind, is_default, position)
           VALUES (?, 'Сцены вне приключений', 'adventure', 1, -1)`
        )
        .run(settingId).lastInsertRowid
    );
  // Подметание бесхозных сцен — запись, а её нельзя делать на каждое чтение:
  // раздел кампании читает список приключений при каждом обновлении, и лишний
  // UPDATE каждый раз берёт блокировку записи в WAL (на медленном диске это
  // ощущается как подвисание интерфейса). Сначала дешёвая проверка, есть ли
  // вообще что подметать.
  const orphan = db
    .prepare("SELECT 1 FROM story_scenes WHERE setting_id = ? AND arc_id IS NULL LIMIT 1")
    .get(settingId);
  if (orphan) {
    db.prepare("UPDATE story_scenes SET arc_id = ? WHERE setting_id = ? AND arc_id IS NULL").run(
      id,
      settingId
    );
  }
  return id;
}

// Сцены книжного приключения висят не на нём самом, а на его главах: в списке
// приключений такое читалось как «0 сцен» у всего, что приехало импортом.
// Поэтому счёт идёт по дуге и её главам сразу. Для самой главы формула
// вырождается в её собственные сцены — детей у главы не бывает.
function sceneCountSql(alias: string) {
  return `(SELECT COUNT(*) FROM story_scenes s
             JOIN story_arcs sc ON sc.id = s.arc_id
            WHERE (sc.id = ${alias}.id OR sc.parent_id = ${alias}.id)
              AND sc.archived_at IS NULL AND sc.campaign_id IS NULL
              AND s.campaign_id IS NULL AND s.archived_at IS NULL)`;
}

/** Глав у приключения: у книжного их пять-шесть, у самодельного обычно ноль. */
function chapterCountSql(alias: string) {
  return `(SELECT COUNT(*) FROM story_arcs c
            WHERE c.parent_id = ${alias}.id AND c.archived_at IS NULL
              AND c.campaign_id IS NULL)`;
}

storyRouter.get("/arcs", (req, res) => {
  const { setting_id } = req.query as { setting_id?: string };
  if (!setting_id) return res.status(400).json({ error: "setting_id is required" });
  ensureDefaultArc(Number(setting_id));
  const arcs = db
    .prepare(
      `SELECT a.*, ${sceneCountSql("a")} as scene_count,
              ${chapterCountSql("a")} as chapter_count
       FROM story_arcs a
       WHERE a.setting_id = ? AND a.archived_at IS NULL AND a.campaign_id IS NULL
       ORDER BY a.position, a.id`
    )
    .all(setting_id);
  res.json(arcs);
});

// Full adventure profile: its chapters, the scenes under each, milestones,
// secrets, rewards (own + rolled up from scenes) and the cast rolled up from
// every scene's links. ?campaign_id= swaps in that campaign's scene overrides
// and adds its milestone/secret/scene progress.
storyRouter.get("/arcs/:id", (req, res) => {
  const arc = db.prepare("SELECT * FROM story_arcs WHERE id = ?").get(req.params.id) as
    | { id: number; setting_id: number }
    | undefined;
  if (!arc) return res.status(404).json({ error: "not found" });
  const campaignId = req.query.campaign_id ? Number(req.query.campaign_id) : null;

  const chapters = db
    .prepare(
      `SELECT a.*, ${sceneCountSql("a")} as scene_count FROM story_arcs a
       WHERE a.parent_id = ? AND a.archived_at IS NULL AND a.campaign_id IS NULL
       ORDER BY a.position, a.id`
    )
    .all(arc.id) as { id: number }[];
  const arcIds = [arc.id, ...chapters.map((c) => c.id)];
  const placeholders = arcIds.map(() => "?").join(",");

  const originals = db
    .prepare(
      `SELECT * FROM story_scenes
       WHERE arc_id IN (${placeholders}) AND campaign_id IS NULL AND archived_at IS NULL
       ORDER BY position, id`
    )
    .all(...arcIds) as SceneRow[];

  let scenes: Record<string, unknown>[] = originals.map((s) => ({
    ...s,
    is_override: false,
    campaign_only: false,
    state: null,
  }));
  if (campaignId != null) {
    const overrides = overrideMap(campaignId, arc.setting_id);
    const own = db
      .prepare(
        `SELECT * FROM story_scenes
         WHERE campaign_id = ? AND arc_id IN (${placeholders})
           AND source_scene_id IS NULL AND archived_at IS NULL
         ORDER BY position, id`
      )
      .all(campaignId, ...arcIds) as SceneRow[];
    scenes = [...originals.map((s) => overrides.get(s.id) ?? s), ...own]
      .map((s) => ({
        ...s,
        is_override: s.campaign_id === campaignId && s.source_scene_id != null,
        campaign_only: s.campaign_id === campaignId && s.source_scene_id == null,
        state: sceneStateOf(campaignId, s.id),
      }))
      .sort((a, b) => a.position - b.position || a.id - b.id);
  }

  // Собственные вехи и тайны кампании, доложенные в это приключение, идут
  // в общем списке с его родными: для мастера это один список целей.
  const milestones = db
    .prepare(
      `SELECT m.*, s.name as scene_name FROM story_milestones m
       LEFT JOIN story_scenes s ON s.id = m.scene_id
       WHERE m.arc_id = @arc AND (m.campaign_id IS NULL OR m.campaign_id = @campaign)
       ORDER BY m.position, m.id`
    )
    .all({ arc: arc.id, campaign: campaignId }) as { id: number }[];
  const secrets = db
    .prepare(
      `SELECT * FROM story_secrets
       WHERE arc_id = @arc AND (campaign_id IS NULL OR campaign_id = @campaign)
       ORDER BY position, id`
    )
    .all({ arc: arc.id, campaign: campaignId }) as { id: number }[];
  if (campaignId != null) {
    const ms = db.prepare(
      "SELECT achieved, note FROM campaign_milestone_state WHERE campaign_id = ? AND milestone_id = ?"
    );
    const ss = db.prepare(
      "SELECT revealed, note FROM campaign_secret_state WHERE campaign_id = ? AND secret_id = ?"
    );
    milestones.forEach((m) => Object.assign(m, { state: ms.get(campaignId, m.id) ?? null }));
    secrets.forEach((s) => Object.assign(s, { state: ss.get(campaignId, s.id) ?? null }));
  }

  // Rewards: the adventure's own plus every scene's, tagged with where they
  // come from so the profile can show one list.
  const sceneIds = (scenes as { id: number }[]).map((s) => s.id);
  const rewards = [
    ...(db
      .prepare(
        `SELECT r.*, a.name as artifact_name, NULL as scene_name
         FROM story_scene_rewards r LEFT JOIN artifacts a ON a.id = r.artifact_id
         WHERE r.arc_id = ? ORDER BY r.position, r.id`
      )
      .all(arc.id) as unknown[]),
    ...(sceneIds.length
      ? (db
          .prepare(
            `SELECT r.*, a.name as artifact_name, sc.name as scene_name
             FROM story_scene_rewards r
             LEFT JOIN artifacts a ON a.id = r.artifact_id
             JOIN story_scenes sc ON sc.id = r.scene_id
             WHERE r.scene_id IN (${sceneIds.map(() => "?").join(",")})
             ORDER BY r.position, r.id`
          )
          .all(...sceneIds) as unknown[])
      : []),
  ];

  const overrides = campaignId != null ? arcOverrideMap(campaignId, arc.setting_id) : null;
  const cast = collectCast(arc.id, sceneIds);
  // Ключевые и влиятельные НПЦ состава — для превью приключения в списке.
  // Имена уже посчитаны в cast, здесь только фильтр по категории.
  const beingIds = cast.filter((c) => c.type === "being").map((c) => c.id);
  const key_npcs =
    beingIds.length > 0
      ? (db
          .prepare(
            `SELECT id, name, category FROM setting_beings
             WHERE setting_id = ? AND archived_at IS NULL
               AND category IN ('key_figure', 'influential')
               AND id IN (${beingIds.map(() => "?").join(",")})
             ORDER BY name`
          )
          .all(arc.setting_id, ...beingIds) as unknown[])
      : [];
  const shown = applyArcOverride(arc as unknown as Record<string, unknown>, overrides?.get(arc.id));
  const thumbPath = shown.thumbnail_image_path as string | null;
  res.json({
    ...shown,
    thumbnail_image_url: thumbPath ? toFileUrl(thumbPath) : null,
    passport: parseArcPassport(shown.passport),
    outcomes: parseOutcomes(shown.outcomes),
    chapters: chapters.map((c) =>
      applyArcOverride(c as unknown as Record<string, unknown>, overrides?.get(c.id))
    ),
    scenes,
    milestones,
    secrets,
    rewards,
    cast,
    key_npcs,
  });
});

// "Действующие лица": every entity linked from any scene of this adventure,
// deduplicated, with the scenes it appears in — plus links attached to the
// adventure itself (from_type='adventure').
function collectCast(arcId: number, sceneIds: number[]) {
  const rows: { to_type: string; to_id: number; section: string | null; scene_name: string | null }[] =
    [];
  rows.push(
    ...(db
      .prepare(
        "SELECT to_type, to_id, section, NULL as scene_name FROM generic_links WHERE from_type = 'adventure' AND from_id = ?"
      )
      .all(arcId) as typeof rows)
  );
  if (sceneIds.length) {
    rows.push(
      ...(db
        .prepare(
          `SELECT l.to_type, l.to_id, l.section, s.name as scene_name
           FROM generic_links l JOIN story_scenes s ON s.id = l.from_id
           WHERE l.from_type = 'scene' AND l.from_id IN (${sceneIds.map(() => "?").join(",")})`
        )
        .all(...sceneIds) as typeof rows)
    );
  }
  const byKey = new Map<
    string,
    { type: string; id: number; name: string; sections: string[]; scenes: string[] }
  >();
  // Имена — одним запросом на вид, а не запросом на строку: сводка состава
  // открывается за столом, и раньше каждая строка ходила в базу отдельно.
  const castRows = rows.filter((r) => kindOf(r.to_type)?.sceneCastKind);
  const nameMap = entityNames(castRows.map((r) => ({ kind: r.to_type, id: r.to_id })));
  for (const r of castRows) {
    const key = `${r.to_type}:${r.to_id}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        type: r.to_type,
        id: r.to_id,
        name: nameMap.get(refKey(r.to_type, r.to_id)) ?? `#${r.to_id}`,
        sections: [],
        scenes: [],
      };
      byKey.set(key, entry);
    }
    if (r.section && !entry.sections.includes(r.section)) entry.sections.push(r.section);
    if (r.scene_name && !entry.scenes.includes(r.scene_name)) entry.scenes.push(r.scene_name);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

storyRouter.post("/arcs", (req, res) => {
  const { setting_id, parent_id, name, description, campaign_id, attach_campaign_id } = req.body as {
    setting_id: number;
    parent_id?: number | null;
    name: string;
    description?: string;
    campaign_id?: number | null;
    attach_campaign_id?: number | null;
  };
  if (!setting_id || !name?.trim()) {
    return res.status(400).json({ error: "setting_id and name are required" });
  }
  // Создание из «Сюжета»: общий оригинал сеттинга и его привязка сохраняются
  // вместе. campaign_id по-прежнему означает собственное приключение кампании.
  if (attach_campaign_id != null) {
    if (!Number.isSafeInteger(attach_campaign_id) || attach_campaign_id <= 0 || campaign_id != null || parent_id != null) {
      return res.status(400).json({ error: "В кампанию можно добавить только новое приключение сеттинга" });
    }
    const campaign = db.prepare("SELECT setting_id FROM campaigns WHERE id = ? AND archived_at IS NULL")
      .get(attach_campaign_id) as { setting_id: number | null } | undefined;
    if (!campaign) return res.status(400).json({ error: "Кампания не найдена" });
    if (campaign.setting_id !== setting_id) {
      return res.status(400).json({ error: "Сеттинг приключения должен совпадать с сеттингом кампании" });
    }
  }
  // campaign_id создаёт приключение только для кампании: в заготовку
  // сеттинга оно не попадает (решение D0 §16). Без `source_arc_id` — это не версия
  // чужого текста, а своя вещь; ровно по этой паре его и находит карта
  // кампании (`GET /canvas/board?campaign_id=`).
  //
  // Поле принималось не всегда: кнопка «+ Приключение кампании» появилась в
  // блоке D4, а этот обработчик `campaign_id` молча выбрасывал — приключение
  // уходило в сеттинг и попадало во все его кампании разом. Найдено проверкой
  // блока D5.
  let campaignId: number | null = null;
  if (campaign_id != null) {
    const owner = db
      .prepare("SELECT id FROM campaigns WHERE id = ? AND archived_at IS NULL")
      .get(Number(campaign_id));
    if (!owner) return res.status(400).json({ error: "unknown campaign" });
    campaignId = Number(campaign_id);
  }
  const position =
    (db
      .prepare(
        "SELECT MAX(position) as m FROM story_arcs WHERE setting_id = ? AND IFNULL(parent_id, 0) = IFNULL(?, 0)"
      )
      .get(setting_id, parent_id ?? null) as { m: number | null }).m ?? -1;
  const info = db.transaction(() => {
    const created = db.prepare(
      `INSERT INTO story_arcs (setting_id, parent_id, name, description, position, campaign_id,
                               hook, recommended_level, player_count, duration, source, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(setting_id, parent_id ?? null, name.trim(), description ?? "", position + 1, campaignId,
      req.body.hook ?? "", req.body.recommended_level ?? "", req.body.player_count ?? "",
      req.body.duration ?? "", req.body.source ?? "", req.body.tags ?? "");
    const arcId = Number(created.lastInsertRowid);
    if (attach_campaign_id != null) attachCampaignAdventure(attach_campaign_id, arcId);
    const author = (req as import("../services/auth").AuthedRequest).user;
    if (author?.role === "gm") ensureProjectWorkbook(db, author.id, "adventure", arcId);
    return created;
  })();
  res.status(201).json(db.prepare("SELECT * FROM story_arcs WHERE id = ?").get(info.lastInsertRowid));
});

// Registered before PUT /arcs/:id, or Express matches "reorder" as :id (the
// same trap resources.ts documents).
storyRouter.put("/arcs/reorder", (req, res) => {
  const { order } = req.body as { order: number[] };
  const setPos = db.prepare("UPDATE story_arcs SET position = ? WHERE id = ?");
  db.transaction((ids: number[]) => ids.forEach((id, i) => setPos.run(i, id)))(order ?? []);
  res.json({ ok: true });
});

storyRouter.put("/scenes/reorder", (req, res) => {
  const { order } = req.body as { order: number[] };
  const setPos = db.prepare("UPDATE story_scenes SET position = ? WHERE id = ?");
  db.transaction((ids: number[]) => ids.forEach((id, i) => setPos.run(i, id)))(order ?? []);
  res.json({ ok: true });
});

// Перекрёстные ссылки — в общем /api/cross-links, см. routes/crossLinks.ts.

storyRouter.put("/arcs/:id", (req, res) => {
  const arc = db.prepare("SELECT is_default FROM story_arcs WHERE id = ?").get(req.params.id) as
    | { is_default: number }
    | undefined;
  if (!arc) return res.status(404).json({ error: "not found" });
  // The auto-created bucket keeps its name so it stays recognizable.
  if (arc.is_default === 1 && req.body.name !== undefined) {
    return res.status(400).json({ error: "Стандартное приключение нельзя переименовать" });
  }
  if (req.body.node_role !== undefined && !ARC_ROLES.has(String(req.body.node_role))) {
    return res.status(400).json({ error: "invalid node_role" });
  }
  // Правка изнутри кампании уходит в её собственную копию приключения, а не
  // в оригинал сеттинга, который читают все остальные кампании.
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableArc(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const allowed: readonly string[] = campaignId != null ? ARC_OVERRIDE_FIELDS : ARC_FIELDS;
  if (req.body.passport !== undefined) req.body.passport = serializeArcPassport(req.body.passport);
  if (req.body.outcomes !== undefined) req.body.outcomes = serializeOutcomes(req.body.outcomes);

  const sets: string[] = [];
  const values: unknown[] = [];
  for (const field of allowed) {
    if (req.body[field] === undefined) continue;
    sets.push(`${field} = ?`);
    values.push(req.body[field]);
  }
  if (sets.length > 0) {
    // `updated_at` — ради одного: сказать Мастеру, что оригинал в сеттинге
    // изменился ПОСЛЕ того, как кампания сняла с него свою копию (блок D4).
    // Сравнивается с `created_at` копии.
    db.prepare(`UPDATE story_arcs SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ?`).run(
      ...values,
      target.id
    );
  }
  const saved = db.prepare("SELECT * FROM story_arcs WHERE id = ?").get(target.id) as Record<string, unknown>;
  if(campaignId==null&&!saved.is_default)placeProjectWorkbooks(db,"adventure",target.id);
  if (campaignId == null) return res.json(saved);
  const original = db.prepare("SELECT * FROM story_arcs WHERE id = ?").get(req.params.id) as Record<string, unknown>;
  res.json(applyArcOverride(original, saved));
});

const COVER_EXTS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif"]);
const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    if (/^image\/(jpeg|png|gif|webp|avif)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  },
});

// Обложка приключения (гриллинг профилей 2026-10-02, доска 37). Из кампании
// уходит в её копию приключения отдельным файлом: оригинал сеттинга и другие
// кампании своей обложки не теряют.
storyRouter.post("/arcs/:id/thumbnail", coverUpload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "file is required" });
  const ext = (path.extname(req.file.originalname) || ".jpg").toLowerCase();
  if (!COVER_EXTS.has(ext)) return res.status(400).json({ error: "Unsupported image extension" });
  const campaignId = req.body.campaign_id ? Number(req.body.campaign_id) : null;
  const target = resolveWritableArc(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const original = db.prepare("SELECT name FROM story_arcs WHERE id = ?").get(target.source_arc_id ?? target.id) as {
    name: string;
  };
  const folder = adventureImageFolder(target.setting_id, original.name);
  if (!folder) return res.status(400).json({ error: "У сеттинга нет папки" });
  const file = path.join(folder, target.campaign_id ? `cover-campaign-${target.campaign_id}${ext}` : `cover${ext}`);
  // Копия кампании до первой своей обложки носит путь оригинала — его не трогаем.
  const old = target.thumbnail_image_path;
  const shared =
    old != null &&
    !!db.prepare("SELECT 1 FROM story_arcs WHERE thumbnail_image_path = ? AND id != ?").get(old, target.id);
  await writeReplacingOldFile(file, req.file.buffer, shared ? null : old, "thumbnail");
  const stored = vaultRel(file);
  db.prepare("UPDATE story_arcs SET thumbnail_image_path = ?, updated_at = datetime('now') WHERE id = ?").run(
    stored,
    target.id
  );
  res.json({ thumbnail_image_path: stored, thumbnail_image_url: toFileUrl(stored) });
});

// Отказ от собственной версии приключения: копия кампании удаляется, и
// сквозь неё снова виден оригинал сеттинга. Главы и сцены со своими копиями
// живут отдельно и этой кнопкой не затрагиваются.
storyRouter.post("/arcs/:id/revert", (req, res) => {
  const campaignId = Number(req.body.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  db.prepare("DELETE FROM story_arcs WHERE campaign_id = ? AND source_arc_id = ?").run(
    campaignId,
    req.params.id
  );
  res.json({ ok: true });
});

storyRouter.delete("/arcs/:id", (req, res) => {
  const arc = db.prepare("SELECT is_default FROM story_arcs WHERE id = ?").get(req.params.id) as
    | { is_default: number }
    | undefined;
  if (arc?.is_default === 1) {
    return res.status(400).json({ error: "Стандартное приключение нельзя архивировать" });
  }
  db.prepare("UPDATE story_arcs SET archived_at = datetime('now') WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// Возврат из архива. Главы и сцены своей отметки не получали: списки берут их
// через `parent_id`/`arc_id` уже архивированного приключения, поэтому уходит и
// возвращается всё вместе, одной строкой.
//
// Раньше вернуть заархивированное приключение было нечем вовсе: страница
// Архива приключений не показывает, а `DELETE` ставит дату второй раз. Так что
// «Архивировать» из списка было односторонней дверью — а промахнуться по
// строке списка легче, чем по кнопке в шапке профиля.
storyRouter.put("/arcs/:id/restore", (req, res) => {
  db.prepare("UPDATE story_arcs SET archived_at = NULL WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// Избранное приключения — ось сортировки списка сеттинга (избранное первым,
// дальше по алфавиту). Живёт на оригинале сеттинга: копии кампаний сюда не
// допускаются, это не тексты.
storyRouter.put("/arcs/:id/favorite", (req, res) => {
  const favorite = req.body?.favorite ? 1 : 0;
  db.prepare("UPDATE story_arcs SET is_favorite = ? WHERE id = ? AND campaign_id IS NULL").run(
    favorite,
    req.params.id
  );
  res.json({ ok: true, is_favorite: favorite });
});

// Кампании, в которые привязано приключение — для превью в списке сеттинга
// и строки «Используется в кампаниях» в профиле.
storyRouter.get("/arcs/:id/campaigns", (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.id, c.name FROM campaigns c
       JOIN campaign_adventures ca ON ca.campaign_id = c.id
       WHERE ca.arc_id = ? AND c.archived_at IS NULL
       ORDER BY c.name`
    )
    .all(req.params.id);
  res.json(rows);
});

// ------------------------------------------- приключения кампании (привязка)

// Кампания видит не все приключения своего сеттинга, а только привязанные —
// иначе сеттинг с тремя импортированными книгами превращает её разделы в
// свалку из чужих глав. «Сцены вне приключений» привязки не требуют: они
// есть у кампании всегда и отвязать их нельзя, иначе собственные сцены
// кампании пропадут с экрана, оставшись в базе.
const HAS_CAMPAIGN_EDITS_SQL = `
  SELECT (
    EXISTS (SELECT 1 FROM story_arcs o
             WHERE o.campaign_id = @campaign
               AND o.source_arc_id IN (SELECT id FROM story_arcs WHERE id = @arc OR parent_id = @arc))
    OR EXISTS (SELECT 1 FROM story_scenes s
                WHERE s.campaign_id = @campaign
                  AND s.arc_id IN (SELECT id FROM story_arcs WHERE id = @arc OR parent_id = @arc))
    OR EXISTS (SELECT 1 FROM campaign_scene_state st JOIN story_scenes s ON s.id = st.scene_id
                WHERE st.campaign_id = @campaign
                  AND s.arc_id IN (SELECT id FROM story_arcs WHERE id = @arc OR parent_id = @arc))
    OR EXISTS (SELECT 1 FROM story_milestones m
                WHERE m.campaign_id = @campaign AND m.arc_id = @arc)
    OR EXISTS (SELECT 1 FROM story_secrets x
                WHERE x.campaign_id = @campaign AND x.arc_id = @arc)
    OR EXISTS (SELECT 1 FROM campaign_milestone_state ms JOIN story_milestones m2 ON m2.id = ms.milestone_id
                WHERE ms.campaign_id = @campaign AND m2.arc_id = @arc)
    OR EXISTS (SELECT 1 FROM campaign_secret_state ss JOIN story_secrets s2 ON s2.id = ss.secret_id
                WHERE ss.campaign_id = @campaign AND s2.arc_id = @arc)
  ) as has_edits`;

function campaignSettingId(campaignId: number): number | null {
  const row = db.prepare("SELECT setting_id FROM campaigns WHERE id = ?").get(campaignId) as
    | { setting_id: number | null }
    | undefined;
  return row?.setting_id ?? null;
}

// Приключения кампании в порядке привязки, с подменёнными текстами и
// «Сценами вне приключений» последним блоком.
function campaignAdventures(
  campaignId: number
): (Record<string, unknown> & { has_campaign_edits: boolean })[] {
  const settingId = campaignSettingId(campaignId);
  if (settingId == null) return [];
  ensureDefaultArc(settingId);
  const rows = db
    .prepare(
      `SELECT a.*, ca.position as link_position, ${sceneCountSql("a")} as scene_count,
              ${chapterCountSql("a")} as chapter_count
       FROM campaign_adventures ca
       JOIN story_arcs a ON a.id = ca.arc_id
       WHERE ca.campaign_id = ? AND a.archived_at IS NULL AND a.campaign_id IS NULL
       ORDER BY ca.position, a.id`
    )
    .all(campaignId) as Record<string, unknown>[];
  const bucket = db
    .prepare(
      `SELECT a.*, 1000000 as link_position, ${sceneCountSql("a")} as scene_count,
              ${chapterCountSql("a")} as chapter_count
       FROM story_arcs a
       WHERE a.setting_id = ? AND a.is_default = 1 AND a.archived_at IS NULL`
    )
    .all(settingId) as Record<string, unknown>[];
  const overrides = arcOverrideMap(campaignId, settingId);
  const hasEdits = db.prepare(HAS_CAMPAIGN_EDITS_SQL);
  return [...rows, ...bucket].map((a) => ({
    ...applyArcOverride(a, overrides.get(a.id as number)),
    has_campaign_edits:
      !!(hasEdits.get({ campaign: campaignId, arc: a.id }) as { has_edits: number }).has_edits,
  }));
}

storyRouter.get("/campaign-adventures", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  res.json(campaignAdventures(campaignId));
});

// Что ещё можно добавить в кампанию: приключения её сеттинга, которых в ней
// пока нет.
storyRouter.get("/campaign-adventures/available", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  const settingId = campaignSettingId(campaignId);
  if (settingId == null) return res.json([]);
  res.json(
    db
      .prepare(
        `SELECT a.id, a.name, a.recommended_level, ${sceneCountSql("a")} as scene_count,
                ${chapterCountSql("a")} as chapter_count
         FROM story_arcs a
         WHERE a.setting_id = ? AND a.archived_at IS NULL AND a.campaign_id IS NULL
           AND a.parent_id IS NULL AND a.is_default = 0
           AND a.id NOT IN (SELECT arc_id FROM campaign_adventures WHERE campaign_id = ?)
         ORDER BY a.position, a.id`
      )
      .all(settingId, campaignId)
  );
});

storyRouter.post("/campaign-adventures", (req, res) => {
  const { campaign_id, arc_id } = req.body as { campaign_id?: number; arc_id?: number };
  if (!campaign_id || !arc_id) {
    return res.status(400).json({ error: "campaign_id and arc_id are required" });
  }
  attachCampaignAdventure(campaign_id, arc_id);
  res.status(201).json({ ok: true });
});

function attachCampaignAdventure(campaignId: number, arcId: number): void {
  const position =
    (db
      .prepare("SELECT IFNULL(MAX(position), -1) as m FROM campaign_adventures WHERE campaign_id = ?")
      .get(campaignId) as { m: number }).m + 1;
  db.prepare(
    "INSERT OR IGNORE INTO campaign_adventures (campaign_id, arc_id, position) VALUES (?, ?, ?)"
  ).run(campaignId, arcId, position);
}

storyRouter.put("/campaign-adventures/reorder", (req, res) => {
  const { campaign_id, order } = req.body as { campaign_id?: number; order?: number[] };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  const setPos = db.prepare(
    "UPDATE campaign_adventures SET position = ? WHERE campaign_id = ? AND arc_id = ?"
  );
  db.transaction((ids: number[]) => ids.forEach((id, i) => setPos.run(i, campaign_id, id)))(order ?? []);
  res.json({ ok: true });
});

// Отвязка убирает только связь. Собственные копии приключения, глав и сцен,
// а также прогресс кампании остаются в базе и вернутся, если приключение
// привязать заново.
storyRouter.delete("/campaign-adventures", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  const arcId = Number(req.query.arc_id);
  if (!campaignId || !arcId) {
    return res.status(400).json({ error: "campaign_id and arc_id are required" });
  }
  db.prepare("DELETE FROM campaign_adventures WHERE campaign_id = ? AND arc_id = ?").run(
    campaignId,
    arcId
  );
  res.json({ ok: true });
});

// ------------------------------------------------- разделы профиля кампании

// Сцены привязанных приключений: оригиналы сеттинга с подменёнными копиями
// кампании, её собственные сцены и её же прогресс. Ключ — arc_id оригинала:
// копия сцены наследует его, поэтому группировка не разъезжается.
function campaignScenesByArc(arcIds: number[], settingId: number, campaignId: number) {
  const byArc = new Map<number, Record<string, unknown>[]>();
  if (arcIds.length === 0) return byArc;
  const placeholders = arcIds.map(() => "?").join(",");
  const originals = db
    .prepare(
      `SELECT * FROM story_scenes
       WHERE arc_id IN (${placeholders}) AND campaign_id IS NULL AND archived_at IS NULL
       ORDER BY position, id`
    )
    .all(...arcIds) as SceneRow[];
  const overrides = overrideMap(campaignId, settingId);
  const own = db
    .prepare(
      `SELECT * FROM story_scenes
       WHERE campaign_id = ? AND arc_id IN (${placeholders})
         AND source_scene_id IS NULL AND archived_at IS NULL
       ORDER BY position, id`
    )
    .all(campaignId, ...arcIds) as SceneRow[];
  const all = [...originals.map((s) => overrides.get(s.id) ?? s), ...own]
    .map((s) => ({
      ...s,
      is_override: s.campaign_id === campaignId && s.source_scene_id != null,
      campaign_only: s.campaign_id === campaignId && s.source_scene_id == null,
      state: sceneStateOf(campaignId, s.id),
    }))
    .sort((a, b) => a.position - b.position || a.id - b.id);
  for (const scene of all) {
    const key = scene.arc_id as number;
    if (!byArc.has(key)) byArc.set(key, []);
    byArc.get(key)!.push(scene as unknown as Record<string, unknown>);
  }
  return byArc;
}

// Раздел «Главы и сцены»: приключение → главы → сцены одним запросом, чтобы
// свёрнутое дерево раскрывалось без похода на сервер за каждым уровнем.
storyRouter.get("/campaign-tree", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  const settingId = campaignSettingId(campaignId);
  if (settingId == null) return res.json([]);
  const adventures = campaignAdventures(campaignId);
  const overrides = arcOverrideMap(campaignId, settingId);

  const chaptersOf = db.prepare(
    `SELECT * FROM story_arcs
     WHERE parent_id = ? AND archived_at IS NULL AND campaign_id IS NULL
     ORDER BY position, id`
  );
  const sessionsOf = sceneSessions(campaignId);
  const makeupOf = sceneMakeup(settingId);
  // Запуск и план пишутся на ту строку, что была на экране, — копию или
  // оригинал, смотря когда её сделали; поэтому сцена собирает оба.
  const withSessions = (list: Record<string, unknown>[] | undefined) =>
    (list ?? []).map((s) => {
      const own = sessionsOf.get(s.id as number) ?? [];
      const src = s.source_scene_id != null ? sessionsOf.get(s.source_scene_id as number) ?? [] : [];
      const merged = new Map([...src, ...own].map((x) => [`${x.id}:${x.played}`, x]));
      const sessions = [...merged.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
      // Нетронутая вставка заготовки своего имени не хранит — как на холсте.
      // Состав: свои связи сцены, а у копии или вставки без своих — исходной.
      const makeup =
        makeupOf.get(s.id as number) ??
        makeupOf.get(s.source_scene_id as number) ??
        makeupOf.get(s.library_scene_id as number) ??
        emptyMakeup();
      return { ...withLibraryContent(s as unknown as SceneRow), sessions, makeup };
    });
  const tree = adventures.map((adv) => {
    const advId = adv.id as number;
    const chapters = chaptersOf.all(advId) as Record<string, unknown>[];
    const arcIds = [advId, ...chapters.map((c) => c.id as number)];
    const scenes = campaignScenesByArc(arcIds, settingId, campaignId);
    return {
      ...adv,
      scenes: withSessions(scenes.get(advId)),
      chapters: chapters.map((c) => ({
        ...applyArcOverride(c, overrides.get(c.id as number)),
        scenes: withSessions(scenes.get(c.id as number)),
      })),
    };
  });
  res.json(tree);
});

// Сессии сцены для «Сюжета» (гриллинг вкладки 2026-10-23, Q5/Q17): где её
// запускали (played) и в какую ещё не сыгранную сессию она положена.
// Отдельного статуса «запланирована» нет — он выводится отсюда.
function sceneSessions(campaignId: number) {
  const rows = db
    .prepare(
      `SELECT x.scene_id, s.id, s.date, s.status, ${SESSION_NUMBER_SQL} AS number, 1 AS played
         FROM session_scenes x JOIN sessions s ON s.id = x.session_id
        WHERE s.campaign_id = @c AND s.archived_at IS NULL
       UNION
       SELECT p.scene_id, s.id, s.date, s.status, ${SESSION_NUMBER_SQL} AS number, 0 AS played
         FROM session_planned_scenes p JOIN sessions s ON s.id = p.session_id
        WHERE s.campaign_id = @c AND s.archived_at IS NULL AND s.status = 'planned'
          AND NOT EXISTS (SELECT 1 FROM session_scenes j WHERE j.session_id = p.session_id AND j.scene_id = p.scene_id)`
    )
    .all({ c: campaignId }) as { scene_id: number; id: number; date: string; status: string; number: number; played: number }[];
  const by = new Map<number, { id: number; date: string; number: number; played: boolean }[]>();
  for (const r of rows) {
    if (!by.has(r.scene_id)) by.set(r.scene_id, []);
    by.get(r.scene_id)!.push({ id: r.id, date: r.date, number: r.number, played: r.played === 1 });
  }
  return by;
}

// Состав сцены для «Сюжета» (гриллинг 2026-10-23): кто, где, что мешает и что
// найти — по блокам страницы сцены. Ключи сущностей, а не числа: шапка
// приключения считает каждую сущность один раз.
type SceneMakeup = { characters: string[]; locations: string[]; obstacles: string[]; loot: string[] };
const emptyMakeup = (): SceneMakeup => ({ characters: [], locations: [], obstacles: [], loot: [] });
const MAKEUP_SECTIONS: Record<string, keyof SceneMakeup> = {
  scene_plot_characters: "characters",
  scene_location: "locations",
  scene_obstacles: "obstacles",
  scene_loot: "loot",
};

function sceneMakeup(settingId: number) {
  const by = new Map<number, SceneMakeup>();
  const of = (id: number) => by.get(id) ?? by.set(id, emptyMakeup()).get(id)!;
  const scenes = "SELECT id FROM story_scenes WHERE setting_id = @s";
  const links = db
    .prepare(
      `SELECT from_id, section, to_type || ':' || to_id AS k FROM generic_links
        WHERE from_type = 'scene' AND section IN (${Object.keys(MAKEUP_SECTIONS).map((x) => `'${x}'`).join(",")})
          AND from_id IN (${scenes})`
    )
    .all({ s: settingId }) as { from_id: number; section: string; k: string }[];
  for (const l of links) of(l.from_id)[MAKEUP_SECTIONS[l.section]].push(l.k);
  const rewards = db
    .prepare(`SELECT scene_id, id, artifact_id FROM story_scene_rewards WHERE scene_id IN (${scenes})`)
    .all({ s: settingId }) as { scene_id: number; id: number; artifact_id: number | null }[];
  for (const r of rewards) {
    // Награда-артефакт и тот же артефакт в «Потенциальном луте» — одно сокровище.
    const k = r.artifact_id != null ? `artifact:${r.artifact_id}` : `reward:${r.id}`;
    const loot = of(r.scene_id).loot;
    if (!loot.includes(k)) loot.push(k);
  }
  return by;
}

// Разделы «Вехи» и «Тайны и зацепки»: те же приключения, но с их вехами и
// тайнами, плюс собственные записи кампании, не привязанные ни к одному
// приключению.
function campaignGrouped(campaignId: number, kind: "milestones" | "secrets") {
  const adventures = campaignAdventures(campaignId);

  const rowsFor =
    kind === "milestones"
      ? db.prepare(
          `SELECT m.*, s.name as scene_name FROM story_milestones m
           LEFT JOIN story_scenes s ON s.id = m.scene_id
           WHERE m.arc_id = @arc AND (m.campaign_id IS NULL OR m.campaign_id = @campaign)
           ORDER BY m.position, m.id`
        )
      : db.prepare(
          `SELECT * FROM story_secrets
           WHERE arc_id = @arc AND (campaign_id IS NULL OR campaign_id = @campaign)
           ORDER BY position, id`
        );
  const stateFor =
    kind === "milestones"
      ? db.prepare(
          "SELECT achieved, note, marked_session_id FROM campaign_milestone_state WHERE campaign_id = ? AND milestone_id = ?"
        )
      : db.prepare(
          "SELECT revealed, note, pinned, revealed_session_id FROM campaign_secret_state WHERE campaign_id = ? AND secret_id = ?"
        );
  const withState = (rows: { id: number }[]) =>
    rows.map((r) => ({ ...r, state: stateFor.get(campaignId, r.id) ?? null }));

  const groups = adventures.map((adv) => ({
    arc: { id: adv.id as number, name: adv.name as string, is_default: adv.is_default as number },
    items: withState(rowsFor.all({ arc: adv.id as number, campaign: campaignId }) as { id: number }[]),
  }));

  const ownRows =
    kind === "milestones"
      ? (db
          .prepare(
            `SELECT m.*, s.name as scene_name FROM story_milestones m
             LEFT JOIN story_scenes s ON s.id = m.scene_id
             WHERE m.campaign_id = ? AND m.arc_id IS NULL ORDER BY m.position, m.id`
          )
          .all(campaignId) as { id: number }[])
      : (db
          .prepare(
            "SELECT * FROM story_secrets WHERE campaign_id = ? AND arc_id IS NULL ORDER BY position, id"
          )
          .all(campaignId) as { id: number }[]);
  return { groups, own: withState(ownRows) };
}

storyRouter.get("/campaign-milestones", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  res.json(campaignGrouped(campaignId, "milestones"));
});

storyRouter.get("/campaign-secrets", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  res.json(campaignGrouped(campaignId, "secrets"));
});

// ------------------------------------------------------ milestones / secrets

storyRouter.post("/arcs/:id/milestones", (req, res) => {
  const { title, description, scene_id } = req.body as {
    title?: string;
    description?: string;
    scene_id?: number | null;
  };
  if (!title?.trim()) return res.status(400).json({ error: "title is required" });
  const position =
    (db.prepare("SELECT MAX(position) as m FROM story_milestones WHERE arc_id = ?").get(req.params.id) as {
      m: number | null;
    }).m ?? -1;
  db.prepare(
    "INSERT INTO story_milestones (arc_id, scene_id, title, description, position) VALUES (?, ?, ?, ?, ?)"
  ).run(req.params.id, scene_id ?? null, title.trim(), description ?? "", position + 1);
  res.status(201).json({ ok: true });
});

// Собственная веха кампании: свободная (arc_id пустой) или доложенная в
// приключение сеттинга, не трогая его оригинал.
storyRouter.post("/milestones", (req, res) => {
  const { campaign_id, arc_id, title, description, scene_id } = req.body as {
    campaign_id?: number;
    arc_id?: number | null;
    title?: string;
    description?: string;
    scene_id?: number | null;
  };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  if (!title?.trim()) return res.status(400).json({ error: "title is required" });
  const position =
    (db
      .prepare(
        "SELECT MAX(position) as m FROM story_milestones WHERE IFNULL(arc_id, 0) = IFNULL(?, 0)"
      )
      .get(arc_id ?? null) as { m: number | null }).m ?? -1;
  const info = db
    .prepare(
      `INSERT INTO story_milestones (arc_id, campaign_id, scene_id, title, description, position)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(arc_id ?? null, campaign_id, scene_id ?? null, title.trim(), description ?? "", position + 1);
  res.status(201).json(db.prepare("SELECT * FROM story_milestones WHERE id = ?").get(info.lastInsertRowid));
});

// То же для тайн и зацепок: собственная запись кампании живёт в одной модели
// с тайнами приключений — с видом (тайна/улика/нить) и общим «раскрыта».
storyRouter.post("/secrets", (req, res) => {
  const { campaign_id, arc_id, title, content, kind } = req.body as {
    campaign_id?: number;
    arc_id?: number | null;
    title?: string;
    content?: string;
    kind?: string;
  };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  if (!title?.trim()) return res.status(400).json({ error: "title is required" });
  const position =
    (db
      .prepare("SELECT MAX(position) as m FROM story_secrets WHERE IFNULL(arc_id, 0) = IFNULL(?, 0)")
      .get(arc_id ?? null) as { m: number | null }).m ?? -1;
  const info = db
    .prepare(
      "INSERT INTO story_secrets (arc_id, campaign_id, kind, title, content, position) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(arc_id ?? null, campaign_id, kind ?? "secret", title.trim(), content ?? "", position + 1);
  res.status(201).json(db.prepare("SELECT * FROM story_secrets WHERE id = ?").get(info.lastInsertRowid));
});

storyRouter.put("/milestones/reorder", (req, res) => {
  const { order } = req.body as { order: number[] };
  const setPos = db.prepare("UPDATE story_milestones SET position = ? WHERE id = ?");
  db.transaction((ids: number[]) => ids.forEach((id, i) => setPos.run(i, id)))(order ?? []);
  res.json({ ok: true });
});

storyRouter.put("/milestones/:milestoneId", (req, res) => {
  const { title, description, scene_id } = req.body as Record<string, unknown>;
  db.prepare(
    `UPDATE story_milestones SET
       title = COALESCE(?, title), description = COALESCE(?, description),
       scene_id = CASE WHEN ? THEN ? ELSE scene_id END
     WHERE id = ?`
  ).run(
    (title as string) ?? null,
    (description as string) ?? null,
    scene_id !== undefined ? 1 : 0,
    (scene_id as number) ?? null,
    req.params.milestoneId
  );
  res.json(db.prepare("SELECT * FROM story_milestones WHERE id = ?").get(req.params.milestoneId));
});

storyRouter.delete("/milestones/:milestoneId", (req, res) => {
  db.prepare("DELETE FROM story_milestones WHERE id = ?").run(req.params.milestoneId);
  res.json({ ok: true });
});

storyRouter.put("/milestones/:milestoneId/state", (req, res) => {
  const { campaign_id, achieved, note } = req.body as {
    campaign_id: number;
    achieved?: boolean;
    note?: string;
  };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  const sid = achieved ? req.body.session_id ?? null : null;
  if (!validMeeting(campaign_id, sid)) return res.status(400).json({ error: "Выберите сессию этой кампании" });
  db.prepare(
    `INSERT INTO campaign_milestone_state (campaign_id, milestone_id, achieved, note, marked_session_id, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(campaign_id, milestone_id) DO UPDATE SET
       achieved = excluded.achieved, note = coalesce(?, campaign_milestone_state.note),
       marked_session_id = CASE WHEN excluded.achieved=0 THEN NULL
         ELSE coalesce(excluded.marked_session_id,campaign_milestone_state.marked_session_id) END,
       updated_at = datetime('now')`
  ).run(campaign_id, req.params.milestoneId, achieved ? 1 : 0, note ?? "", sid, note ?? null);
  res.json({ ok: true });
});

storyRouter.post("/arcs/:id/secrets", (req, res) => {
  const { title, content, kind } = req.body as { title?: string; content?: string; kind?: string };
  if (!title?.trim()) return res.status(400).json({ error: "title is required" });
  const position =
    (db.prepare("SELECT MAX(position) as m FROM story_secrets WHERE arc_id = ?").get(req.params.id) as {
      m: number | null;
    }).m ?? -1;
  db.prepare(
    "INSERT INTO story_secrets (arc_id, kind, title, content, position) VALUES (?, ?, ?, ?, ?)"
  ).run(req.params.id, kind ?? "secret", title.trim(), content ?? "", position + 1);
  res.status(201).json({ ok: true });
});

storyRouter.put("/secrets/:secretId", (req, res) => {
  const { title, content, kind, certainty } = req.body as Record<string, string | undefined>;
  // Достоверность (словарь §1): известно · слух · спорно; пустая — снять.
  if (certainty !== undefined && certainty !== "" && !(CERTAINTY as readonly string[]).includes(certainty))
    return res.status(400).json({ error: "invalid certainty" });
  db.prepare(
    `UPDATE story_secrets SET title = COALESCE(?, title), content = COALESCE(?, content),
       kind = COALESCE(?, kind), certainty = COALESCE(?, certainty) WHERE id = ?`
  ).run(title ?? null, content ?? null, kind ?? null, certainty ?? null, req.params.secretId);
  res.json(db.prepare("SELECT * FROM story_secrets WHERE id = ?").get(req.params.secretId));
});

storyRouter.delete("/secrets/:secretId", (req, res) => {
  db.prepare("DELETE FROM story_secrets WHERE id = ?").run(req.params.secretId);
  res.json({ ok: true });
});

storyRouter.put("/secrets/:secretId/state", (req, res) => {
  const { campaign_id, revealed, note, session_id, pinned } = req.body as {
    campaign_id: number;
    revealed?: boolean;
    note?: string;
    session_id?: number | null;
    pinned?: boolean | number;
  };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  // pinned — отдельная ось, может меняться независимо от revealed
  if (pinned !== undefined) {
    const val = pinned ? 1 : 0;
    db.prepare(
      `INSERT INTO campaign_secret_state (campaign_id, secret_id, pinned, revealed, note, updated_at)
       VALUES (?, ?, ?, 0, '', datetime('now'))
       ON CONFLICT(campaign_id, secret_id) DO UPDATE SET pinned = excluded.pinned, updated_at = datetime('now')`
    ).run(campaign_id, req.params.secretId, val);
    return res.json({ ok: true });
  }
  // Сессия запоминается только при раскрытии и только если её прислали:
  // тайну отмечают и с пульта, и из профиля сессии, и из профиля кампании —
  // в последнем случае вечера у неё нет. Снятие отметки чистит и сессию,
  // иначе «раскрылось в этот вечер» показало бы то, что потом отменили.
  const sid = revealed && session_id ? Number(session_id) : null;
  if (!validMeeting(campaign_id, sid)) return res.status(400).json({ error: "Выберите сессию этой кампании" });
  db.transaction(() => {
    rememberThread(campaign_id, Number(req.params.secretId));
    db.prepare(
      `INSERT INTO campaign_secret_state (campaign_id, secret_id, revealed, note, revealed_session_id, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(campaign_id, secret_id) DO UPDATE SET
       revealed = excluded.revealed,
       note = coalesce(?, campaign_secret_state.note),
       -- Пришла сессия — записываем; не пришла, но тайна остаётся раскрытой —
       -- оставляем прежнюю: правка заметки не должна стирать, где это было.
       revealed_session_id = CASE
         WHEN excluded.revealed = 0 THEN NULL
         WHEN excluded.revealed_session_id IS NOT NULL THEN excluded.revealed_session_id
         ELSE campaign_secret_state.revealed_session_id
       END,
       updated_at = datetime('now')`
    ).run(campaign_id, req.params.secretId, revealed ? 1 : 0, note ?? "", sid, note ?? null);
  })();
  res.json({ ok: true });
});

// Reward granted for the adventure as a whole rather than found in a scene.
storyRouter.post("/arcs/:id/rewards", (req, res) => {
  const position =
    (db.prepare("SELECT MAX(position) as m FROM story_scene_rewards WHERE arc_id = ?").get(req.params.id) as {
      m: number | null;
    }).m ?? -1;
  db.prepare(
    "INSERT INTO story_scene_rewards (arc_id, what, where_found, notes, artifact_id, position) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(
    req.params.id,
    req.body.what ?? "",
    req.body.where_found ?? "",
    req.body.notes ?? "",
    req.body.artifact_id ?? null,
    position + 1
  );
  res.status(201).json({ ok: true });
});

// -------------------------------------------------------------- scenes

storyRouter.get("/scenes", (req, res) => {
  const { setting_id, arc_id, campaign_id } = req.query as {
    setting_id?: string;
    arc_id?: string;
    campaign_id?: string;
  };
  if (!setting_id) return res.status(400).json({ error: "setting_id is required" });
  const campaignId = campaign_id ? Number(campaign_id) : null;

  const clauses = ["s.setting_id = @setting_id", "s.archived_at IS NULL", "s.campaign_id IS NULL"];
  const params: Record<string, string | number> = { setting_id: Number(setting_id) };
  if (arc_id) {
    clauses.push("s.arc_id = @arc_id");
    params.arc_id = Number(arc_id);
  }
  const originals = db
    .prepare(`SELECT s.* FROM story_scenes s WHERE ${clauses.join(" AND ")} ORDER BY s.position, s.id`)
    .all(params) as SceneRow[];

  if (campaignId == null) {
    return res.json(
      originals.map((s) => ({
        ...withLibraryContent(s),
        is_override: false,
        state: null,
      }))
    );
  }

  const overrides = overrideMap(campaignId, Number(setting_id));
  const own = db
    .prepare(
      `SELECT * FROM story_scenes
       WHERE campaign_id = ? AND setting_id = ? AND source_scene_id IS NULL AND archived_at IS NULL
       ${arc_id ? "AND arc_id = ?" : ""}
       ORDER BY position, id`
    )
    .all(...(arc_id ? [campaignId, Number(setting_id), Number(arc_id)] : [campaignId, Number(setting_id)])) as SceneRow[];

  const resolved = [...originals.map((s) => overrides.get(s.id) ?? s), ...own].map((s) => ({
    ...withLibraryContent(s),
    is_override: s.campaign_id === campaignId && s.source_scene_id != null,
    campaign_only: s.campaign_id === campaignId && s.source_scene_id == null,
    // Progress is always keyed by the scene the campaign actually shows, so
    // an override and its original never both carry a status.
    state: sceneStateOf(campaignId, s.id),
  }));
  resolved.sort((a, b) => a.position - b.position || a.id - b.id);
  res.json(resolved);
});

function subjectTitle(scene: Record<string, unknown>): string | null {
  return scene.subject_type != null && scene.subject_id != null
    ? entityName(String(scene.subject_type), Number(scene.subject_id))
    : null;
}

storyRouter.get("/scenes/:id", (req, res) => {
  const scene = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(req.params.id) as
    | SceneRow
    | undefined;
  if (!scene) return res.status(404).json({ error: "not found" });
  const campaignId = req.query.campaign_id ? Number(req.query.campaign_id) : null;
  // Asking for a setting original from inside a campaign that already
  // overrode it should show the override, not the original.
  let shown = scene;
  // setting_id может быть пустым у заготовки, чей сеттинг удалили: своих
  // переопределений у такой строки нет и искать их не по чему.
  if (campaignId != null && scene.campaign_id == null && scene.setting_id != null) {
    shown = (overrideMap(campaignId, scene.setting_id).get(scene.id) ?? scene) as SceneRow;
  }
  const content = withLibraryContent(shown);
  res.json({
    ...content,
    is_override: shown.campaign_id != null && shown.source_scene_id != null,
    // «О ком» (Q26): имя — чтобы карточка узла не искала его сама.
    subject_title: subjectTitle(content as unknown as Record<string, unknown>),
    campaign_only: shown.campaign_id != null && shown.source_scene_id == null,
    state:
      campaignId != null
        ? sceneStateOf(campaignId, shown.id)
        : null,
    // Проверки, награды и переходы у нетронутой вставки тоже читаются с
    // заготовки: своих у неё нет до первой правки.
    ...sceneExtras(contentSceneId(shown.id)),
  });
});

storyRouter.post("/scenes", (req, res) => {
  const body = req.body as Record<string, unknown> & {
    setting_id: number;
    arc_id?: number | null;
    campaign_id?: number | null;
    name: string;
  };
  if (!body.setting_id || !String(body.name ?? "").trim()) {
    return res.status(400).json({ error: "setting_id and name are required" });
  }
  const position =
    (db
      .prepare("SELECT MAX(position) as m FROM story_scenes WHERE IFNULL(arc_id, 0) = IFNULL(?, 0)")
      .get(body.arc_id ?? null) as { m: number | null }).m ?? -1;
  const info = db
    .prepare(
      `INSERT INTO story_scenes (setting_id, arc_id, campaign_id, name, kind, summary, position)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      body.setting_id,
      body.arc_id ?? null,
      body.campaign_id ?? null,
      String(body.name).trim(),
      (body.kind as string) ?? "scene",
      (body.summary as string) ?? "",
      position + 1
    );
  res.status(201).json(db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(info.lastInsertRowid));
});

storyRouter.put("/scenes/:id", (req, res) => {
  const bad = invalidNodeField(req.body as Record<string, unknown>);
  if (bad) return res.status(400).json({ error: `invalid ${bad}` });
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });

  /**
   * Смена главы переносит МЕСТО сцены на холст новой главы (блок G6.2).
   *
   * До этого блока сцены приключения и всех его глав лежали на одной доске, и
   * смена главы места не касалась. Теперь у каждой главы холст свой, и строка
   * `canvas_nodes`, оставшаяся на прежней доске, стала бы двумя бедами разом:
   * на старом холсте — местом сцены, которой там нет, на новом — сценой без
   * места, которую сервер положит в первый свободный слот поверх чужой.
   *
   * Переносится вместе с проверками сцены: проверка — ребёнок своей сцены, и
   * порознь они попадут на разные холсты. Координаты не пересчитываются: у
   * досок общее начало отсчёта, и сцена встаёт там же, где стояла.
   */
  const arcBefore = (db.prepare("SELECT arc_id FROM story_scenes WHERE id = ?").get(target.id) as
    | { arc_id: number | null }
    | undefined)?.arc_id ?? null;
  const arcAfter = req.body.arc_id === undefined ? arcBefore : req.body.arc_id == null ? null : Number(req.body.arc_id);

  const sets: string[] = [];
  const values: unknown[] = [];
  for (const field of SCENE_FIELDS) {
    if (req.body[field] === undefined) continue;
    sets.push(`${field} = ?`);
    values.push(field === "hidden_from_players" ? (req.body[field] ? 1 : 0) : req.body[field]);
  }
  if (sets.length > 0) {
    db.prepare(`UPDATE story_scenes SET ${sets.join(", ")} WHERE id = ?`).run(...values, target.id);
  }

  if (arcAfter !== arcBefore && arcAfter != null) {
    const toBoard = db
      .prepare("SELECT id FROM canvas_boards WHERE scope_type = 'arc' AND scope_id = ?")
      .get(arcAfter) as { id: number } | undefined;
    // Доски у новой главы может ещё не быть: она заводится первым открытием
    // холста. Тогда переносить некуда — старую строку просто убираем, и при
    // первом открытии сцена ляжет автораскладкой. Оставить её нельзя: это
    // место сцены, которой на той доске больше нет.
    const checkIds = (
      db.prepare("SELECT id FROM story_scene_checks WHERE scene_id = ?").all(target.id) as { id: number }[]
    ).map((c) => c.id);
    const moveRows = db.transaction(() => {
      // Удаляется УСТАРЕВШАЯ строка на доске-получателе, а не исходная:
      // уникальный индекс (board_id, node_type, node_id) не пустит вторую, а
      // двигать надо ту, что лежит на прежней доске. Порядок наоборот стирал
      // как раз переносимое, и место сцены пропадало совсем.
      const drop = db.prepare(
        "DELETE FROM canvas_nodes WHERE board_id = ? AND node_type = ? AND node_id = ?"
      );
      const move = db.prepare(
        "UPDATE canvas_nodes SET board_id = @board, parent_key = NULL WHERE node_type = @type AND node_id = @id"
      );
      if (toBoard) {
        // Родство сбрасывается: `parent_key` называет рамку ПРЕЖНЕЙ доски, и
        // на новой этот ключ означал бы чужую рамку или ничью.
        drop.run(toBoard.id, "scene", target.id);
        move.run({ board: toBoard.id, type: "scene", id: target.id });
        for (const cid of checkIds) {
          drop.run(toBoard.id, "check", cid);
          move.run({ board: toBoard.id, type: "check", id: cid });
        }
      } else {
        db.prepare("DELETE FROM canvas_nodes WHERE node_type = 'scene' AND node_id = ?").run(target.id);
        for (const cid of checkIds)
          db.prepare("DELETE FROM canvas_nodes WHERE node_type = 'check' AND node_id = ?").run(cid);
      }
});

    moveRows();
  }

  res.json(db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(target.id));
});

// ─── Adventure Export Data Builder ───────────────────────────────────────
// Shared between the standalone adventure export endpoint and the setting
// export (which bundles all adventures for a setting).

// Ключи внутри `adventure-export/1` строятся из имён: «сцена X лежит в главе
// Y» записывается ключом, а не локальным id, — иначе на чужом устройстве это
// была бы ссылка на чужую сцену.
//
// Отсюда два требования, которых прежняя версия не выполняла.
//
// Кириллица. `[^a-z0-9]` вычищал русские буквы целиком, и КАЖДАЯ глава книги
// получала ключ `chp.unnamed`. При загрузке все сцены сваливались в ту главу,
// что записалась в карту последней, а переходы и вехи указывали на случайную
// сцену. Для русского приключения — то есть для любого здешнего — формат не
// работал вовсе. `\p{L}` берёт буквы любого алфавита.
//
// Одинаковые имена. Две «Встречи в таверне» дают один ключ; вторая затирала
// первую в карте. Счётчик добавляет `_2`, `_3` — и выгрузка, и загрузка идут
// по спискам в одном порядке, поэтому нумерация совпадает.
function exportSlug(name: unknown): string {
  return (
    String(name ?? "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 60) || "unnamed"
  );
}

function makeKeyer(prefix: string): (name: unknown) => string {
  const used = new Map<string, number>();
  return (name: unknown) => {
    const base = `${prefix}.${exportSlug(name)}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  };
}

export function buildAdventureExportData(arcId: number | string): Record<string, unknown> | null {
  const arc = db.prepare("SELECT * FROM story_arcs WHERE id = ? AND parent_id IS NULL").get(arcId) as Record<string, unknown> | undefined;
  if (!arc) return null;

  const thumbData = readFileAsBase64(arc.thumbnail_image_path as string | null);

  const chapters = db
    .prepare("SELECT * FROM story_arcs WHERE parent_id = ? ORDER BY position")
    .all(arcId) as Record<string, unknown>[];

  const chapterIds = chapters.map((c) => c.id);
  const allArcIds = [Number(arcId), ...chapterIds.map(Number)];
  const placeholders = allArcIds.map(() => "?").join(",");

  const scenes = db
    .prepare(`SELECT * FROM story_scenes WHERE arc_id IN (${placeholders}) AND archived_at IS NULL ORDER BY position`)
    .all(...allArcIds) as Record<string, unknown>[];
  const sceneIds = scenes.map((s) => s.id);
  const scPh = sceneIds.map(() => "?").join(",");

  const checks = sceneIds.length > 0
    ? db.prepare(`SELECT * FROM story_scene_checks WHERE scene_id IN (${scPh}) ORDER BY position`).all(...sceneIds) as Record<string, unknown>[]
    : [];
  const checkIds = checks.map((c) => c.id);
  const ckPh = checkIds.map(() => "?").join(",");

  const outcomes = checkIds.length > 0
    ? db.prepare(`SELECT * FROM story_check_outcomes WHERE check_id IN (${ckPh}) ORDER BY position`).all(...checkIds) as Record<string, unknown>[]
    : [];

  const rewards = db
    .prepare(`SELECT * FROM story_scene_rewards WHERE arc_id IN (${placeholders}) OR scene_id IN (${scPh}) ORDER BY position`)
    .all(...allArcIds, ...sceneIds) as Record<string, unknown>[];

  const transitions = sceneIds.length > 0
    ? db.prepare(`SELECT * FROM story_scene_transitions WHERE from_scene_id IN (${scPh}) ORDER BY position`).all(...sceneIds) as Record<string, unknown>[]
    : [];

  const milestones = db
    .prepare(`SELECT * FROM story_milestones WHERE arc_id IN (${placeholders}) ORDER BY position`)
    .all(...allArcIds) as Record<string, unknown>[];

  const secrets = db
    .prepare(`SELECT * FROM story_secrets WHERE arc_id IN (${placeholders}) ORDER BY position`)
    .all(...allArcIds) as Record<string, unknown>[];

  // Улики узлового дизайна: в сценах и в лотке приключения.
  const clues = db
    .prepare(`SELECT * FROM story_clues WHERE arc_id IN (${placeholders}) OR scene_id IN (${scPh || "NULL"}) ORDER BY position, id`)
    .all(...allArcIds, ...sceneIds)
    .filter((c) => !(c as ClueRow).proposed) as ClueRow[];

  const arcTransitions = db
    .prepare(`SELECT * FROM story_arc_transitions WHERE from_arc_id IN (${placeholders}) OR to_arc_id IN (${placeholders}) ORDER BY position`)
    .all(...allArcIds, ...allArcIds) as Record<string, unknown>[];

  // Cast links
  const castLinks = sceneIds.length > 0
    ? db.prepare(`SELECT * FROM generic_links WHERE from_type = 'scene' AND from_id IN (${scPh})`).all(...sceneIds) as Record<string, unknown>[]
    : [];
  const linkIds = castLinks.map((l) => l.id);
  const linkCast = linkIds.length > 0
    ? db.prepare(`SELECT * FROM link_cast WHERE link_id IN (${linkIds.map(() => "?").join(",")})`).all(...linkIds) as Record<string, unknown>[]
    : [];

  // Canvas layout
  const board = db
    .prepare("SELECT id FROM canvas_boards WHERE scope_type = 'arc' AND scope_id = ?")
    .get(arcId) as { id: number } | undefined;
  const canvasNodes = board ? db.prepare("SELECT * FROM canvas_nodes WHERE board_id = ?").all(board.id) as Record<string, unknown>[] : [];
  const canvasStickers = board ? db.prepare("SELECT * FROM canvas_stickers WHERE board_id = ?").all(board.id) as Record<string, unknown>[] : [];
  const canvasImages = board ? db.prepare("SELECT * FROM canvas_images WHERE board_id = ?").all(board.id) as (Record<string, unknown> & { file_path?: string | null })[] : [];
  const canvasFrames = board ? db.prepare("SELECT * FROM canvas_frames WHERE board_id = ?").all(board.id) as Record<string, unknown>[] : [];
  const canvasPins = board ? db.prepare("SELECT * FROM canvas_pins WHERE board_id = ?").all(board.id) as Record<string, unknown>[] : [];
  const canvasBundles = board ? db.prepare("SELECT * FROM canvas_bundles WHERE id IN (SELECT node_id FROM canvas_nodes WHERE board_id = ? AND node_type = 'bundle')").all(board.id) as Record<string, unknown>[] : [];
  const canvasRoutes = board ? db.prepare("SELECT * FROM canvas_routes WHERE board_id = ?").all(board.id) as Record<string, unknown>[] : [];
  const routeIds = canvasRoutes.map((r) => r.id);
  const canvasRouteOutputs = routeIds.length > 0
    ? db.prepare(`SELECT * FROM canvas_route_outputs WHERE route_id IN (${routeIds.map(() => "?").join(",")})`).all(...routeIds) as Record<string, unknown>[]
    : [];
  const canvasThreads = board ? db.prepare("SELECT * FROM canvas_threads WHERE board_id = ?").all(board.id) as Record<string, unknown>[] : [];

  // Slugify + key maps
  const arcKeyMap = new Map<number, string>();
  arcKeyMap.set(Number(arcId), `adv.${exportSlug(arc.name)}`);
  const chapterKey = makeKeyer("chp");
  for (const ch of chapters) arcKeyMap.set(ch.id as number, chapterKey(ch.name));
  const sceneKeyMap = new Map<number, string>();
  const sceneKey = makeKeyer("scn");
  for (const s of scenes) sceneKeyMap.set(s.id as number, sceneKey(s.name));

  // Index maps
  const checksByScene = new Map<number, Record<string, unknown>[]>();
  for (const c of checks) { const sid = c.scene_id as number; if (!checksByScene.has(sid)) checksByScene.set(sid, []); checksByScene.get(sid)!.push(c); }
  const outcomesByCheck = new Map<number, Record<string, unknown>[]>();
  for (const o of outcomes) { const cid = o.check_id as number; if (!outcomesByCheck.has(cid)) outcomesByCheck.set(cid, []); outcomesByCheck.get(cid)!.push(o); }
  const rewardsByScene = new Map<number, Record<string, unknown>[]>();
  for (const r of rewards) { const sid = r.scene_id as number; if (sid) { if (!rewardsByScene.has(sid)) rewardsByScene.set(sid, []); rewardsByScene.get(sid)!.push(r); } }
  const rewardsByArc = new Map<number, Record<string, unknown>[]>();
  for (const r of rewards) { const aid = r.arc_id as number; if (aid) { if (!rewardsByArc.has(aid)) rewardsByArc.set(aid, []); rewardsByArc.get(aid)!.push(r); } }
  const transitionsByScene = new Map<number, Record<string, unknown>[]>();
  for (const t of transitions) { const fid = t.from_scene_id as number; if (!transitionsByScene.has(fid)) transitionsByScene.set(fid, []); transitionsByScene.get(fid)!.push(t); }
  const castByScene = new Map<number, Record<string, unknown>[]>();
  for (const l of castLinks) { const sid = l.from_id as number; if (!castByScene.has(sid)) castByScene.set(sid, []); castByScene.get(sid)!.push(l); }

  // Canvas sticker/image/frame/pin/bundle/route ID maps (for export keys)
  const stickerIdMap = new Map<number, string>(); for (const s of canvasStickers) stickerIdMap.set(s.id as number, `sticker_${s.id}`);
  const imageIdMap = new Map<number, string>(); for (const img of canvasImages) imageIdMap.set(img.id as number, `image_${img.id}`);
  const frameIdMap = new Map<number, string>(); for (const f of canvasFrames) frameIdMap.set(f.id as number, `frame_${f.id}`);
  const pinIdMap = new Map<number, string>(); for (const p of canvasPins) pinIdMap.set(p.id as number, `pin_${p.id}`);
  const bundleIdMap = new Map<number, string>(); for (const b of canvasBundles) bundleIdMap.set(b.id as number, `bundle_${b.id}`);
  const routeIdMap = new Map<number, string>(); for (const r of canvasRoutes) routeIdMap.set(r.id as number, `route_${r.id}`);

  const scenesData = scenes.map((s, idx) => {
    const sid = s.id as number;
    const sceneChecks = (checksByScene.get(sid) ?? []).map((c) => ({
      what: c.what, difficulty: c.difficulty, position: c.position,
      outcomes: (outcomesByCheck.get(c.id as number) ?? []).map((o) => ({ label: o.label, consequence: o.consequence, position: o.position })),
    }));
    const sceneRewards = [
      ...(rewardsByScene.get(sid) ?? []),
      ...(Number(s.arc_id) === Number(arcId) ? (rewardsByArc.get(Number(arcId)) ?? []) : []),
    ].map((r) => ({ what: r.what, where_found: r.where_found, notes: r.notes, position: r.position }));
    const sceneTransitions = (transitionsByScene.get(sid) ?? []).map((t) => ({
      to: sceneKeyMap.get(t.to_scene_id as number) ?? null, label: t.label, position: t.position,
    }));
    // Цель улики — ключ сцены или тайны этого же файла; чужая цель теряется.
    // Другое приключение (шаг 8) — по имени: в другой базе id ничего не значат.
    const sceneClues = clues
      .filter((c) => c.scene_id === sid)
      .map((c) => ({
        text: c.text,
        how: c.how,
        to:
          c.target_type === "scene"
            ? (sceneKeyMap.get(c.target_id as number) ?? null)
            : c.target_type === "secret" && secrets.some((t) => t.id === c.target_id)
              ? `secret_${c.target_id}`
              : null,
        to_adventure:
          c.target_type === "adventure"
            ? ((db.prepare("SELECT name FROM story_arcs WHERE id = ?").get(c.target_id) as { name: string } | undefined)?.name ??
              undefined)
            : undefined,
      }));
    const sceneCast = (castByScene.get(sid) ?? []).map((l) => {
      const ce = linkCast.find((c) => c.link_id === l.id);
      return { target_type: l.to_type, target_id: l.to_id, section: l.section, role: ce?.role ?? "", qty: ce?.qty ?? null, notes: l.notes };
    });
    return {
      name: s.name, kind: s.kind,
      chapter: Number(s.arc_id) !== Number(arcId) ? arcKeyMap.get(s.arc_id as number) ?? undefined : undefined,
      summary: s.summary, read_aloud: s.read_aloud, whats_happening: s.whats_happening,
      entry_condition: s.entry_condition, outcomes: s.outcomes,
      ...Object.fromEntries(SCENE_FRAME_FIELDS.filter((f) => s[f]).map((f) => [f, s[f]])),
      hidden_from_players: s.hidden_from_players, position: s.position ?? idx,
      node_type: s.node_type, node_role: s.node_role, node_trigger: s.node_trigger,
      subject_type: s.subject_type, subject_id: s.subject_id,
      clues: sceneClues.length > 0 ? sceneClues : undefined,
      checks: sceneChecks.length > 0 ? sceneChecks : undefined,
      rewards: sceneRewards.length > 0 ? sceneRewards : undefined,
      transitions: sceneTransitions.length > 0 ? sceneTransitions : undefined,
      cast: sceneCast.length > 0 ? sceneCast : undefined,
    };
  });

  return {
    format: "adventure-export/1",
    adventure: {
      name: arc.name, description: arc.description, hook: arc.hook,
      recommended_level: arc.recommended_level, player_count: arc.player_count,
      duration: arc.duration, source: arc.source, tags: arc.tags,
      node_role: arc.node_role, node_trigger: arc.node_trigger,
      passport: parseArcPassport(arc.passport),
      thumbnail_image_path: thumbData,
    },
    chapters: chapters.map((ch) => ({ name: ch.name, description: ch.description, position: ch.position })),
    scenes: scenesData,
    milestones: milestones.map((m) => ({
      arc: m.arc_id ? arcKeyMap.get(m.arc_id as number) ?? null : null,
      scene: m.scene_id ? sceneKeyMap.get(m.scene_id as number) ?? null : null,
      title: m.title, description: m.description, position: m.position,
    })),
    secrets: secrets.map((s) => ({
      // key — для целей улик и для тайн, положенных на холст (canvas.nodes).
      key: `secret_${s.id}`,
      arc: s.arc_id ? arcKeyMap.get(s.arc_id as number) ?? null : null,
      kind: s.kind, title: s.title, content: s.content, position: s.position,
    })),
    clue_tray: clues
      .filter((c) => c.scene_id == null)
      .map((c) => ({ arc: c.arc_id ? (arcKeyMap.get(c.arc_id) ?? null) : null, text: c.text, how: c.how })),
    arc_transitions: arcTransitions.map((t) => ({
      from: arcKeyMap.get(t.from_arc_id as number) ?? null,
      to: arcKeyMap.get(t.to_arc_id as number) ?? null,
      label: t.label, position: t.position,
    })),
    canvas: {
      nodes: canvasNodes.map((n) => ({ node_type: n.node_type, node_id: n.node_id, x: n.x, y: n.y, z_index: n.z_index, parent_key: n.parent_key })),
      stickers: canvasStickers.map((s) => ({ key: stickerIdMap.get(s.id as number), text: s.text, name: s.name, note: s.note, color: s.color })),
      images: canvasImages.map((img) => ({ key: imageIdMap.get(img.id as number), file_data: readFileAsBase64(img.file_path as string | null), w: img.w, h: img.h })),
      frames: canvasFrames.map((f) => ({ key: frameIdMap.get(f.id as number), name: f.name, color: f.color, x: f.x, y: f.y, w: f.w, h: f.h, collapsed: f.collapsed })),
      pins: canvasPins.map((p) => ({ key: pinIdMap.get(p.id as number), name: p.name, x: p.x, y: p.y, size: p.size, color: p.color, shape: p.shape, z_index: p.z_index })),
      bundles: canvasBundles.map((b) => ({ key: bundleIdMap.get(b.id as number), name: b.name, content_type: b.content_type })),
      routes: canvasRoutes.map((r) => ({
        key: routeIdMap.get(r.id as number), from_key: r.from_key, kind: r.kind, role: r.role,
        outputs: canvasRouteOutputs.filter((o) => o.route_id === r.id).map((o) => ({ to_key: o.to_key, role: o.role })),
      })),
      threads: canvasThreads.map((t) => ({ from_pin: pinIdMap.get(t.from_pin_id as number), to_pin: pinIdMap.get(t.to_pin_id as number), width: t.width, color: t.color, label: t.label ?? "" })),
    },
  };
}

// ─── Adventure Import ─────────────────────────────────────────────────────
// Accepts an adventure-export/1 JSON and creates the adventure with all
// related data in the target setting.

interface ImportedFile {
  filename: string;
  mime: string;
  base64: string;
}

// Куда лечь картинкам приключения. У `story_arcs` своей папки нет — заводим
// её под сеттингом рядом с остальными: `Settings/<сеттинг>/Adventures/<имя>`.
function adventureImageFolder(settingId: number, arcName: string): string | null {
  const setting = db.prepare("SELECT folder_path FROM settings WHERE id = ?").get(settingId) as
    | { folder_path: string | null }
    | undefined;
  if (!setting?.folder_path) return null;
  return ensureSubfolder(setting.folder_path, `Adventures/${sanitizeName(arcName || "Приключение")}`);
}

function asFile(value: unknown): ImportedFile | null {
  if (!value || typeof value !== "object") return null;
  const f = value as Partial<ImportedFile>;
  return typeof f.base64 === "string" && typeof f.filename === "string"
    ? { filename: f.filename, mime: f.mime ?? "", base64: f.base64 }
    : null;
}

/**
 * Раскладывает картинки файла по хранилищу ДО транзакции.
 *
 * Запись на диск асинхронная, а вставка строк идёт одной синхронной
 * транзакцией `better-sqlite3` — внутрь неё `await` не поставить. Поэтому
 * сначала файлы, потом строки: транзакция получает уже готовые пути.
 * Если она откатится, на диске останутся лишние картинки — их подберёт
 * `sweepOrphans`, это дешевле недописанной базы.
 */
async function writeAdventureImages(
  settingId: number,
  data: Record<string, unknown>
): Promise<{ thumbnail: string | null; canvasImages: Map<string, string> }> {
  const adv = (data.adventure ?? {}) as Record<string, unknown>;
  const canvas = data.canvas as Record<string, unknown> | undefined;
  const images = (canvas?.images ?? []) as Record<string, unknown>[];
  const thumbData = asFile(adv.thumbnail_image_path);
  const withCanvas = images.filter((i) => asFile(i.file_data));
  const canvasImages = new Map<string, string>();
  if (!thumbData && withCanvas.length === 0) return { thumbnail: null, canvasImages };

  const folder = adventureImageFolder(settingId, String(adv.name ?? ""));
  if (!folder) return { thumbnail: null, canvasImages };

  const thumbnail = thumbData
    ? await writeBase64File(folder, `thumbnail-${thumbData.filename}`, thumbData.base64)
    : null;
  if (withCanvas.length > 0) {
    const canvasFolder = ensureSubfolder(folder, "Canvas");
    for (const img of withCanvas) {
      const f = asFile(img.file_data)!;
      const key = String(img.key ?? "");
      if (!key) continue;
      canvasImages.set(key, await writeBase64File(canvasFolder, f.filename, f.base64));
    }
  }
  return { thumbnail, canvasImages };
}

export async function importAdventureExport(
  settingId: number,
  data: Record<string, unknown>,
  opts: { withImages?: boolean } = {}
): Promise<number | null> {
  if (data.format !== "adventure-export/1") return null;

  // «Без картинок» — сознательный выбор Мастера на загрузке: файл книги может
  // весить сотни мегабайт, а разложить их по хранилищу он не обязан.
  const { thumbnail, canvasImages } =
    opts.withImages === false
      ? { thumbnail: null, canvasImages: new Map<string, string>() }
      : await writeAdventureImages(settingId, data);

  const adv = data.adventure as Record<string, unknown>;
  const chapters = (data.chapters ?? []) as Record<string, unknown>[];
  const scenes = (data.scenes ?? []) as Record<string, unknown>[];
  const milestones = (data.milestones ?? []) as Record<string, unknown>[];
  const secrets = (data.secrets ?? []) as Record<string, unknown>[];
  const arcTransitions = (data.arc_transitions ?? []) as Record<string, unknown>[];

  // Ключи считаются ОДИН раз и в том же порядке, что при выгрузке: счётчик
  // одинаковых имён иначе выдаст другие номера на втором проходе.
  const chapterKey = makeKeyer("chp");
  const chapterKeys = chapters.map((ch) => chapterKey(ch.name));
  const sceneKey = makeKeyer("scn");
  const sceneKeys = scenes.map((sc) => sceneKey(sc.name));

  const insertArc = db.prepare(
    `INSERT INTO story_arcs (setting_id, parent_id, name, kind, description, hook, recommended_level, player_count, duration, source, tags, thumbnail_image_path, position)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertScene = db.prepare(
    `INSERT INTO story_scenes (setting_id, arc_id, name, kind, summary, read_aloud, whats_happening, entry_condition, outcomes, hidden_from_players, position,
       node_type, node_role, node_trigger, subject_type, subject_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertClue = db.prepare(
    `INSERT INTO story_clues (arc_id, scene_id, text, how, target_type, target_id, position) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const insertCheck = db.prepare(
    `INSERT INTO story_scene_checks (scene_id, what, difficulty, position) VALUES (?, ?, ?, ?)`
  );
  const insertOutcome = db.prepare(
    `INSERT INTO story_check_outcomes (check_id, label, consequence, position) VALUES (?, ?, ?, ?)`
  );
  const insertReward = db.prepare(
    `INSERT INTO story_scene_rewards (scene_id, arc_id, what, where_found, notes, position) VALUES (?, ?, ?, ?, ?, ?)`
  );
  const insertTransition = db.prepare(
    `INSERT INTO story_scene_transitions (from_scene_id, to_scene_id, label, position) VALUES (?, ?, ?, ?)`
  );
  const insertMilestone = db.prepare(
    `INSERT INTO story_milestones (arc_id, scene_id, title, description, position) VALUES (?, ?, ?, ?, ?)`
  );
  const insertSecret = db.prepare(
    `INSERT INTO story_secrets (arc_id, kind, title, content, position) VALUES (?, ?, ?, ?, ?)`
  );
  const insertArcTransition = db.prepare(
    `INSERT INTO story_arc_transitions (from_arc_id, to_arc_id, label, position) VALUES (?, ?, ?, ?)`
  );

  const result = db.transaction(() => {
    // 1. Create adventure
    const arcResult = insertArc.run(
      settingId, null, adv.name, "adventure",
      adv.description ?? "", adv.hook ?? "", adv.recommended_level ?? "",
      adv.player_count ?? "", adv.duration ?? "", adv.source ?? "",
      adv.tags ?? "", thumbnail, 0
    );
    const newArcId = Number(arcResult.lastInsertRowid);
    if (adv.passport !== undefined) {
      db.prepare("UPDATE story_arcs SET passport = ? WHERE id = ?").run(serializeArcPassport(adv.passport), newArcId);
    }
    // Роль узла карты кампании (шаг 8); незнакомая — обычная.
    if (adv.node_role && ARC_ROLES.has(String(adv.node_role))) {
      db.prepare("UPDATE story_arcs SET node_role = ?, node_trigger = ? WHERE id = ?").run(
        String(adv.node_role),
        String(adv.node_trigger ?? ""),
        newArcId
      );
    }

    // 2. Create chapters
    const chapterIdMap = new Map<string, number>();
    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const r = insertArc.run(
        settingId, newArcId, ch.name, "chapter",
        ch.description ?? "", "", "", "", "", "", "",
        null, i
      );
      chapterIdMap.set(chapterKeys[i], Number(r.lastInsertRowid));
    }

    // 3. Create scenes
    const sceneIdMap = new Map<string, number>();
    for (let i = 0; i < scenes.length; i++) {
      const s = scenes[i];
      const chapterKey = s.chapter as string | undefined;
      const arcId = chapterKey && chapterIdMap.has(chapterKey) ? chapterIdMap.get(chapterKey) : newArcId;
      // Поля узла — как на холсте: неизвестное значение не пишется вовсе.
      // «О ком» — сырой id этой же базы; в чужой базе такой сущности может не
      // быть, тогда ссылка отбрасывается.
      const nodeFields = { node_type: s.node_type ?? null, node_role: s.node_role ?? undefined };
      const nodeOk = invalidNodeField(nodeFields) == null;
      const subjectOk =
        s.subject_type != null && s.subject_id != null && entityName(String(s.subject_type), Number(s.subject_id)) != null;
      const r = insertScene.run(
        settingId, arcId, s.name, s.kind ?? "scene",
        s.summary ?? "", s.read_aloud ?? "", s.whats_happening ?? "",
        s.entry_condition ?? "", s.outcomes ?? "",
        s.hidden_from_players ?? 1, s.position ?? i,
        nodeOk ? nodeFields.node_type : null,
        nodeOk && s.node_role ? s.node_role : s.kind === "ending" ? "finale" : "normal",
        String(s.node_trigger ?? ""),
        subjectOk ? s.subject_type : null,
        subjectOk ? s.subject_id : null
      );
      copySceneFrame(Number(r.lastInsertRowid), s);
      sceneIdMap.set(sceneKeys[i], Number(r.lastInsertRowid));
    }

    // 4. Create checks and outcomes
    for (let si = 0; si < scenes.length; si++) {
      const s = scenes[si];
      const sceneId = sceneIdMap.get(sceneKeys[si]);
      if (!sceneId) continue;
      const checks = (s.checks ?? []) as Record<string, unknown>[];
      for (let ci = 0; ci < checks.length; ci++) {
        const c = checks[ci];
        const cr = insertCheck.run(sceneId, c.what ?? "", c.difficulty ?? "", ci);
        const checkId = Number(cr.lastInsertRowid);
        const outcomes = (c.outcomes ?? []) as Record<string, unknown>[];
        for (let oi = 0; oi < outcomes.length; oi++) {
          const o = outcomes[oi];
          insertOutcome.run(checkId, o.label ?? "", o.consequence ?? "", oi);
        }
      }
    }

    // 5. Create rewards
    for (let si = 0; si < scenes.length; si++) {
      const s = scenes[si];
      const sceneId = sceneIdMap.get(sceneKeys[si]);
      const rewards = (s.rewards ?? []) as Record<string, unknown>[];
      for (let ri = 0; ri < rewards.length; ri++) {
        const r = rewards[ri];
        insertReward.run(sceneId ?? null, null, r.what ?? "", r.where_found ?? "", r.notes ?? "", r.position ?? ri);
      }
    }

    // 6. Create scene transitions
    for (let si = 0; si < scenes.length; si++) {
      const s = scenes[si];
      const fromId = sceneIdMap.get(sceneKeys[si]);
      if (!fromId) continue;
      const transitions = (s.transitions ?? []) as Record<string, unknown>[];
      for (let ti = 0; ti < transitions.length; ti++) {
        const t = transitions[ti];
        const toId = sceneIdMap.get(t.to as string);
        if (toId) insertTransition.run(fromId, toId, t.label ?? "", ti);
      }
    }

    // 7. Create milestones
    for (let i = 0; i < milestones.length; i++) {
      const m = milestones[i];
      const arcKey = m.arc as string | undefined;
      const arcId = arcKey ? (chapterIdMap.get(arcKey) ?? newArcId) : newArcId;
      const sceneKey = m.scene as string | undefined;
      const sceneId = sceneKey ? sceneIdMap.get(sceneKey) ?? null : null;
      insertMilestone.run(arcId, sceneId, m.title ?? "", m.description ?? "", m.position ?? i);
    }

    // 8. Create secrets
    const secretIdMap = new Map<string, number>();
    for (let i = 0; i < secrets.length; i++) {
      const s = secrets[i];
      const arcKey = s.arc as string | undefined;
      const arcId = arcKey ? (chapterIdMap.get(arcKey) ?? newArcId) : newArcId;
      const r = insertSecret.run(arcId, s.kind ?? "secret", s.title ?? "", s.content ?? "", s.position ?? i);
      if (s.key) secretIdMap.set(String(s.key), Number(r.lastInsertRowid));
    }

    // 8а. Улики — после тайн: цель бывает и тайной.
    for (let si = 0; si < scenes.length; si++) {
      const sceneId = sceneIdMap.get(sceneKeys[si]);
      if (!sceneId) continue;
      const arcId = (db.prepare("SELECT arc_id FROM story_scenes WHERE id = ?").get(sceneId) as { arc_id: number }).arc_id;
      const sceneClues = (scenes[si].clues ?? []) as Record<string, unknown>[];
      sceneClues.forEach((c, ci) => {
        const to = String(c.to ?? "");
        const toScene = sceneIdMap.get(to);
        const toSecret = secretIdMap.get(to);
        // Улика в другое приключение — по имени среди приключений сеттинга.
        const toAdventure = c.to_adventure
          ? (db
              .prepare(
                `SELECT id FROM story_arcs WHERE setting_id = ? AND name = ? AND kind = 'adventure' AND parent_id IS NULL
                   AND campaign_id IS NULL AND archived_at IS NULL AND id != ? ORDER BY id LIMIT 1`
              )
              .get(settingId, String(c.to_adventure), newArcId) as { id: number } | undefined)?.id
          : undefined;
        const [type, id] =
          toScene && toScene !== sceneId
            ? ["scene", toScene]
            : toSecret
              ? ["secret", toSecret]
              : toAdventure
                ? ["adventure", toAdventure]
                : [null, null];
        insertClue.run(arcId, sceneId, String(c.text ?? ""), String(c.how ?? ""), type, id, ci);
      });
    }
    for (const c of (data.clue_tray ?? []) as Record<string, unknown>[]) {
      const arcId = c.arc ? (chapterIdMap.get(String(c.arc)) ?? newArcId) : newArcId;
      insertClue.run(arcId, null, String(c.text ?? ""), String(c.how ?? ""), null, null, 0);
    }

    // 9. Create arc transitions
    for (let i = 0; i < arcTransitions.length; i++) {
      const t = arcTransitions[i];
      const fromId = chapterIdMap.get(t.from as string) ?? newArcId;
      const toId = chapterIdMap.get(t.to as string) ?? newArcId;
      insertArcTransition.run(fromId, toId, t.label ?? "", t.position ?? i);
    }

    // 10. Restore canvas layout
    const canvas = data.canvas as Record<string, unknown> | undefined;
    if (canvas) {
      let boardRow = db.prepare("SELECT id FROM canvas_boards WHERE scope_type = 'arc' AND scope_id = ?").get(newArcId) as { id: number } | undefined;
      if (!boardRow) {
        db.prepare("INSERT INTO canvas_boards (scope_type, scope_id) VALUES ('arc', ?)").run(newArcId);
        boardRow = db.prepare("SELECT id FROM canvas_boards WHERE scope_type = 'arc' AND scope_id = ?").get(newArcId) as { id: number };
      }
      const boardId = boardRow.id;

      const nodeIdMap = new Map<string, number>();
      // Тайны на холсте (Q20) ищутся тем же ключом `secret_<старый id>`.
      for (const [key, id] of secretIdMap) nodeIdMap.set(key, id);

      // Stickers
      const exportStickers = (canvas.stickers ?? []) as Record<string, unknown>[];
      for (const s of exportStickers) {
        const r = db.prepare("INSERT INTO canvas_stickers (board_id, text, name, note, color) VALUES (?, ?, ?, ?, ?)")
          .run(boardId, s.text ?? "", s.name ?? "", s.note ?? "", s.color ?? "paper");
        nodeIdMap.set(s.key as string, Number(r.lastInsertRowid));
      }

      // Frames
      const exportFrames = (canvas.frames ?? []) as Record<string, unknown>[];
      for (const f of exportFrames) {
        const r = db.prepare("INSERT INTO canvas_frames (board_id, name, color, x, y, w, h, collapsed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(boardId, f.name ?? "Группа", f.color ?? "#2C3E50", f.x ?? 0, f.y ?? 0, f.w ?? 320, f.h ?? 240, f.collapsed ?? 0);
        nodeIdMap.set(f.key as string, Number(r.lastInsertRowid));
      }

      // Pins
      const exportPins = (canvas.pins ?? []) as Record<string, unknown>[];
      for (const p of exportPins) {
        const r = db.prepare("INSERT INTO canvas_pins (board_id, name, x, y, size, color, shape, z_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .run(boardId, p.name ?? "Пин", p.x ?? 0, p.y ?? 0, p.size ?? "M", p.color ?? "#2C3E50", p.shape ?? "circle", p.z_index ?? 1000);
        nodeIdMap.set(p.key as string, Number(r.lastInsertRowid));
      }

      // Изображения. Файлы уже лежат на диске (writeAdventureImages выше);
      // при загрузке без картинок карта пуста и блок ничего не делает.
      const exportImages = (canvas.images ?? []) as Record<string, unknown>[];
      for (const img of exportImages) {
        const filePath = canvasImages.get(String(img.key ?? ""));
        if (!filePath) continue;
        const r = db
          .prepare("INSERT INTO canvas_images (board_id, file_path, w, h) VALUES (?, ?, ?, ?)")
          .run(boardId, filePath, img.w ?? 320, img.h ?? 240);
        nodeIdMap.set(img.key as string, Number(r.lastInsertRowid));
      }

      // Bundles
      const exportBundles = (canvas.bundles ?? []) as Record<string, unknown>[];
      for (const b of exportBundles) {
        const r = db.prepare("INSERT INTO canvas_bundles (name, content_type) VALUES (?, ?)")
          .run(b.name ?? "", b.content_type ?? null);
        nodeIdMap.set(b.key as string, Number(r.lastInsertRowid));
      }

      // Routes
      const exportRoutes = (canvas.routes ?? []) as Record<string, unknown>[];
      for (const r of exportRoutes) {
        const fromKey = r.from_key as string;
        const routeResult = db.prepare("INSERT INTO canvas_routes (board_id, from_key, kind, role) VALUES (?, ?, ?, ?)")
          .run(boardId, fromKey, r.kind ?? "transition", r.role ?? "");
        const newRouteId = Number(routeResult.lastInsertRowid);
        nodeIdMap.set(r.key as string, newRouteId);
        const outputs = (r.outputs ?? []) as Record<string, unknown>[];
        for (const o of outputs) {
          db.prepare("INSERT INTO canvas_route_outputs (route_id, to_key, role) VALUES (?, ?, ?)")
            .run(newRouteId, o.to_key as string, o.role ?? "");
        }
      }

      // Nodes
      const exportNodes = (canvas.nodes ?? []) as Record<string, unknown>[];
      for (const n of exportNodes) {
        const nodeType = n.node_type as string;
        const oldNodeId = n.node_id as number;
        const exportKey = `${nodeType}_${oldNodeId}`;
        const newNodeId = nodeIdMap.get(exportKey);
        if (newNodeId != null) {
          db.prepare("INSERT INTO canvas_nodes (board_id, node_type, node_id, x, y, z_index, parent_key) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(boardId, nodeType, newNodeId, n.x ?? 0, n.y ?? 0, n.z_index ?? 0, n.parent_key ?? null);
        }
      }

      // Threads
      const exportThreads = (canvas.threads ?? []) as Record<string, unknown>[];
      for (const t of exportThreads) {
        const fromPinId = nodeIdMap.get(t.from_pin as string);
        const toPinId = nodeIdMap.get(t.to_pin as string);
        if (fromPinId && toPinId) {
          db.prepare("INSERT INTO canvas_threads (board_id, from_pin_id, to_pin_id, width, color, label) VALUES (?, ?, ?, ?, ?, ?)")
            .run(boardId, fromPinId, toPinId, t.width ?? 2, t.color ?? "#2C3E50", typeof t.label === "string" ? t.label : "");
        }
      }
    }

    return newArcId;
  })();

  return result;
}

// --- Слияние приключения из файла в уже существующее ----------------------
//
// Обещание в диалоге — «Тексты из файла перезапишут ваши», и делается ровно
// это: у совпавших по имени глав и сцен переписываются текстовые поля, чего в
// приключении нет — создаётся. Ничего локального не удаляется.
//
// Совпадение ищется по имени, а не по uid: в `adventure-export/1` uid-ов нет,
// ключи собираются из имён (`slugify`). Для сцен имя сверяется внутри своей
// главы — две «Встречи в таверне» в разных главах это разные сцены.
//
// Переходы, вехи, тайны и схема при слиянии не трогаются: они связывают
// сущности между собой, и накладывать их поверх чужого дерева значит рвать
// местные связи ради чужих. Приходят они только с новым приключением
// («Создать новое» и «Заменить»).
const MERGE_ARC_FIELDS = ["description", "hook", "recommended_level", "player_count", "duration", "source", "tags"] as const;
const MERGE_SCENE_FIELDS = ["summary", "read_aloud", "whats_happening", "entry_condition", "outcomes", ...SCENE_FRAME_FIELDS] as const;

export interface MergeSummary {
  added_chapters: number;
  added_scenes: number;
  updated_scenes: number;
  kept_local_scenes: number;
}

function mergeAdventureExport(
  settingId: number,
  targetArcId: number,
  data: Record<string, unknown>
): MergeSummary {
  const adv = (data.adventure ?? {}) as Record<string, unknown>;
  const chapters = (data.chapters ?? []) as Record<string, unknown>[];
  const scenes = (data.scenes ?? []) as Record<string, unknown>[];
  const summary: MergeSummary = { added_chapters: 0, added_scenes: 0, updated_scenes: 0, kept_local_scenes: 0 };

  const run = db.transaction(() => {
    const arcSets = MERGE_ARC_FIELDS.filter((f) => adv[f] != null);
    if (arcSets.length > 0) {
      db.prepare(`UPDATE story_arcs SET ${arcSets.map((f) => `${f} = ?`).join(", ")} WHERE id = ?`)
        .run(...arcSets.map((f) => adv[f]), targetArcId);
    }

    const localChapters = db
      .prepare("SELECT id, name FROM story_arcs WHERE parent_id = ? AND archived_at IS NULL AND campaign_id IS NULL")
      .all(targetArcId) as { id: number; name: string }[];
    // Сопоставление идёт по ИМЕНИ, а не по ключу файла: ключ несёт ещё и
    // номер повтора, зависящий от порядка в файле, а местная глава про этот
    // порядок ничего не знает.
    const chapterByName = new Map<string, number>();
    for (const c of localChapters) chapterByName.set(exportSlug(c.name), c.id);
    // Ключ файла (`chp.…`) — id главы здесь: сцены в файле называют главу
    // именно ключом.
    const chapterByKey = new Map<string, number>();
    const chapterKey = makeKeyer("chp");

    let nextChapterPos = localChapters.length;
    for (const ch of chapters) {
      const key = chapterKey(ch.name);
      const existing = chapterByName.get(exportSlug(ch.name));
      if (existing != null) {
        chapterByKey.set(key, existing);
        if (ch.description != null) {
          db.prepare("UPDATE story_arcs SET description = ? WHERE id = ?").run(ch.description, existing);
        }
        continue;
      }
      const r = db
        .prepare(
          `INSERT INTO story_arcs (setting_id, parent_id, name, kind, description, position)
           VALUES (?, ?, ?, 'chapter', ?, ?)`
        )
        .run(settingId, targetArcId, ch.name, ch.description ?? "", nextChapterPos++);
      chapterByKey.set(key, Number(r.lastInsertRowid));
      chapterByName.set(exportSlug(ch.name), Number(r.lastInsertRowid));
      summary.added_chapters++;
    }

    const arcIds = [targetArcId, ...new Set(chapterByName.values())];
    const placeholders = arcIds.map(() => "?").join(",");
    const localScenes = db
      .prepare(
        `SELECT id, arc_id, name FROM story_scenes
          WHERE arc_id IN (${placeholders}) AND archived_at IS NULL AND campaign_id IS NULL`
      )
      .all(...arcIds) as { id: number; arc_id: number; name: string }[];
    const sceneByKey = new Map<string, number>();
    for (const sc of localScenes) sceneByKey.set(`${sc.arc_id}|${exportSlug(sc.name)}`, sc.id);

    const touched = new Set<number>();
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const chapterKey = sc.chapter as string | undefined;
      const arcId = (chapterKey && chapterByKey.get(chapterKey)) || targetArcId;
      const key = `${arcId}|${exportSlug(sc.name)}`;
      const existing = sceneByKey.get(key);
      if (existing != null) {
        const sets = MERGE_SCENE_FIELDS.filter((f) => sc[f] != null);
        if (sets.length > 0) {
          db.prepare(`UPDATE story_scenes SET ${sets.map((f) => `${f} = ?`).join(", ")} WHERE id = ?`)
            .run(...sets.map((f) => sc[f]), existing);
        }
        touched.add(existing);
        summary.updated_scenes++;
        continue;
      }
      const r = db
        .prepare(
          `INSERT INTO story_scenes (setting_id, arc_id, name, kind, summary, read_aloud, whats_happening, entry_condition, outcomes, hidden_from_players, position)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          settingId, arcId, sc.name, sc.kind ?? "scene",
          sc.summary ?? "", sc.read_aloud ?? "", sc.whats_happening ?? "",
          sc.entry_condition ?? "", sc.outcomes ?? "",
          sc.hidden_from_players ?? 1, sc.position ?? i
        );
      const newSceneId = Number(r.lastInsertRowid);
      copySceneFrame(newSceneId, sc);
      sceneByKey.set(key, newSceneId);
      touched.add(newSceneId);
      summary.added_scenes++;

      // У новой сцены проверки и награды приходят целиком: местных связей,
      // которые они могли бы порвать, у неё ещё нет.
      const checks = (sc.checks ?? []) as Record<string, unknown>[];
      for (let ci = 0; ci < checks.length; ci++) {
        const c = checks[ci];
        const cr = db
          .prepare("INSERT INTO story_scene_checks (scene_id, what, difficulty, position) VALUES (?, ?, ?, ?)")
          .run(newSceneId, c.what ?? "", c.difficulty ?? "", ci);
        const outcomes = (c.outcomes ?? []) as Record<string, unknown>[];
        for (let oi = 0; oi < outcomes.length; oi++) {
          db.prepare("INSERT INTO story_check_outcomes (check_id, label, consequence, position) VALUES (?, ?, ?, ?)")
            .run(Number(cr.lastInsertRowid), outcomes[oi].label ?? "", outcomes[oi].consequence ?? "", oi);
        }
      }
      const rewards = (sc.rewards ?? []) as Record<string, unknown>[];
      for (let ri = 0; ri < rewards.length; ri++) {
        const rw = rewards[ri];
        db.prepare("INSERT INTO story_scene_rewards (scene_id, arc_id, what, where_found, notes, position) VALUES (?, ?, ?, ?, ?, ?)")
          .run(newSceneId, null, rw.what ?? "", rw.where_found ?? "", rw.notes ?? "", rw.position ?? ri);
      }
    }

    summary.kept_local_scenes = localScenes.filter((sc) => !touched.has(sc.id)).length;
  });
  run();
  return summary;
}

// --- Выгрузка и загрузка приключения --------------------------------------

storyRouter.get("/arcs/:id/export", (req, res) => {
  const data = buildAdventureExportData(req.params.id);
  if (!data) return res.status(404).json({ error: "not found" });
  res.json(data);
});

/**
 * Загрузка приключения из файла.
 *
 * Совпадение имени — не ошибка и не повод молча слить: клиент присылает файл
 * без `mode`, получает 409 с именем и id найденного приключения и спрашивает
 * Мастера. Три ответа названы последствием, а не механикой:
 *
 * - `new` — ляжет рядом, ничего не тронет;
 * - `replace` — старое уйдёт в архив, оттуда его можно вернуть;
 * - `merge` — тексты из файла перезапишут ваши, но перед этим в архив уедет
 *   копия сегодняшнего состояния.
 *
 * Копия перед слиянием делается тем же кодом, что выгрузка и загрузка: снять
 * `buildAdventureExportData` с текущего приключения, поставить его рядом и
 * сразу заархивировать. Отдельного «дублировать приключение» ради этого
 * заводить не пришлось.
 */
storyRouter.post("/import", async (req, res) => {
  const settingId = Number(req.query.setting_id);
  const mode = req.query.mode as "new" | "replace" | "merge" | undefined;
  const withImages = req.query.images !== "0";
  const data = req.body as Record<string, unknown>;
  if (!Number.isInteger(settingId) || settingId <= 0) {
    return res.status(400).json({ error: "setting_id is required" });
  }
  if (data?.format !== "adventure-export/1") {
    return res.status(400).json({ error: "Это не файл приключения" });
  }
  const setting = db.prepare("SELECT id FROM settings WHERE id = ? AND archived_at IS NULL").get(settingId);
  if (!setting) return res.status(404).json({ error: "setting not found" });

  const name = String((data.adventure as Record<string, unknown> | undefined)?.name ?? "").trim();
  const clash = db
    .prepare(
      `SELECT id, name FROM story_arcs
        WHERE setting_id = ? AND parent_id IS NULL AND campaign_id IS NULL
          AND archived_at IS NULL AND name = ?`
    )
    .get(settingId, name) as { id: number; name: string } | undefined;
  if (clash && !mode) return res.status(409).json({ conflict: true, arc_id: clash.id, name: clash.name });

  try {
    if (clash && mode === "merge") {
      const backup = buildAdventureExportData(clash.id);
      if (backup) {
        const backupAdv = backup.adventure as Record<string, unknown>;
        backupAdv.name = `${clash.name} — копия до слияния`;
        const backupId = await importAdventureExport(settingId, backup, { withImages: false });
        if (backupId) {
          db.prepare("UPDATE story_arcs SET archived_at = datetime('now') WHERE id = ?").run(backupId);
        }
      }
      const summary = mergeAdventureExport(settingId, clash.id, data);
      return res.json({ mode: "merge", arc_id: clash.id, ...summary });
    }
    if (clash && mode === "replace") {
      db.prepare("UPDATE story_arcs SET archived_at = datetime('now') WHERE id = ?").run(clash.id);
    }
    const arcId = await importAdventureExport(settingId, data, { withImages });
    if (!arcId) return res.status(400).json({ error: "Это не файл приключения" });
    return res
      .status(201)
      .json({
        mode: clash && mode === "replace" ? "replace" : "new",
        arc_id: arcId,
        // Названо тем, что случилось: при «Создать новое» ничего не заменено,
        // даже если совпадение по имени было.
        replaced_arc_id: clash && mode === "replace" ? clash.id : null,
      });
  } catch (e) {
    return res.status(400).json({ error: e instanceof Error ? e.message : "Не удалось загрузить приключение" });
  }
});

storyRouter.delete("/scenes/:id", (req, res) => {
  // Уходящая с полки заготовка сначала материализует свои вставки: каждая
  // ещё не тронутая получает содержимое внутрь и становится обычной сценой.
  // Иначе из чужих приключений молча пропадает по сцене — а Мастер всего
  // лишь прибирал полку.
  const insertions = db
    .prepare("SELECT id FROM story_scenes WHERE library_scene_id = ? AND archived_at IS NULL")
    .all(req.params.id) as { id: number }[];
  insertions.forEach((i) => detachFromLibrary(i.id));
  db.prepare("UPDATE story_scenes SET archived_at = datetime('now') WHERE id = ?").run(req.params.id);
  res.json({ ok: true, materialized: insertions.length });
});

// Возврат сцены из архива — пара к `DELETE` выше, для отмены удаления.
// Отменяется именно архивация: вставки, которые при удалении заготовки успели
// материализоваться, так и остаются самостоятельными сценами. Обратной
// операции у `detachFromLibrary` нет, и придумывать её ради отмены значило бы
// молча переписать чужие приключения второй раз.
storyRouter.put("/scenes/:id/restore", (req, res) => {
  db.prepare("UPDATE story_scenes SET archived_at = NULL WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

// Drop a campaign's override so the setting's original shows through again.
storyRouter.post("/scenes/:id/revert", (req, res) => {
  const campaignId = Number(req.body.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  const scene = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(req.params.id) as
    | SceneRow
    | undefined;
  if (!scene) return res.status(404).json({ error: "not found" });
  const overrideId =
    scene.source_scene_id != null && scene.campaign_id === campaignId
      ? scene.id
      : (
          db
            .prepare("SELECT id FROM story_scenes WHERE campaign_id = ? AND source_scene_id = ?")
            .get(campaignId, scene.id) as { id: number } | undefined
        )?.id;
  if (overrideId) {
    db.prepare("DELETE FROM generic_links WHERE from_type = 'scene' AND from_id = ?").run(overrideId);
    db.prepare("DELETE FROM story_scenes WHERE id = ?").run(overrideId);
  }
  res.json({ ok: true });
});

storyRouter.put("/scenes/:id/state", (req, res) => {
  const { campaign_id, status, note } = req.body as {
    campaign_id: number;
    status?: string;
    note?: string;
  };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  db.prepare(
    `INSERT INTO campaign_scene_state (campaign_id, scene_id, status, note, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(campaign_id, scene_id) DO UPDATE SET
       status = COALESCE(excluded.status, status),
       note = COALESCE(excluded.note, note),
       updated_at = datetime('now')`
  ).run(campaign_id, req.params.id, status ?? "pending", note ?? "");
  res.json(
    db
      .prepare("SELECT status, note FROM campaign_scene_state WHERE campaign_id = ? AND scene_id = ?")
      .get(campaign_id, req.params.id)
  );
});

// --------------------------------------------------- состав сцены (холст)

/**
 * Воткнуть сущность в сцену. Проходит через resolveWritableScene, поэтому
 * работает и copy-on-write кампании, и отвязка вставки от заготовки:
 * протянутая стрелка — такая же правка сцены, как правка текста.
 */
storyRouter.post("/scenes/:id/cast", (req, res) => {
  const { to_type, to_id, role, qty } = req.body as {
    to_type?: string;
    to_id?: number;
    role?: string;
    qty?: string;
  };
  // «Последствия» — не состав, но втыкается тем же эндпоинтом: для сервера
  // это такая же связь сцены, отличается только разъёмом и направлением
  // смысла.
  const section = role === "consequences" ? CONSEQUENCE_SECTION : CAST_SECTIONS[role ?? ""];
  if (!to_type || !to_id || !section) {
    return res.status(400).json({ error: "to_type, to_id and a known role are required" });
  }
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });

  // Сначала ищем, потом вставляем. Раньше было наоборот — `INSERT OR IGNORE`,
  // а при changes = 0 достать существующую строку, — и это разваливалось на
  // ровном месте: `OR IGNORE` молчит про любое нарушение ограничения, а не
  // только про UNIQUE, и когда поиск не находил строку, маршрут падал с
  // «Cannot read properties of undefined». Ошибка вместо связи прямо во время
  // разметки приключения — слишком дорого за экономию одного запроса.
  const existing = db
    .prepare(
      `SELECT id FROM generic_links
       WHERE from_type = 'scene' AND from_id = ? AND to_type = ? AND to_id = ? AND section = ?`
    )
    .get(target.id, to_type, Number(to_id), section) as { id: number } | undefined;

  const linkId =
    existing?.id ??
    Number(
      db
        .prepare(
          `INSERT INTO generic_links (from_type, from_id, to_type, to_id, section)
           VALUES ('scene', ?, ?, ?, ?)`
        )
        .run(target.id, to_type, Number(to_id), section).lastInsertRowid
    );

  if (qty != null && String(qty).trim()) setLinkQty(linkId, String(qty));
  res.status(201).json({ link_id: linkId, scene_id: target.id });
});

/**
 * Состав сцены: кто в ней участвует, где она происходит и что в ней лежит —
 * с именами и количествами.
 *
 * Отдельным запросом, а не полем sceneExtras: страница сцены собирает то же
 * самое своими drop-зонами через /links, и подмешивать состав в общий ответ
 * значило бы завести второй источник того же списка.
 */
storyRouter.get("/scenes/:id/cast", (req, res) => {
  // У нетронутой вставки состав тоже читается с заготовки: своего у неё нет.
  const sceneId = contentSceneId(Number(req.params.id));
  const rows = db
    .prepare(
      `SELECT l.id AS link_id, l.section, l.to_type, l.to_id, IFNULL(c.qty, '') AS qty
       FROM generic_links l LEFT JOIN link_cast c ON c.link_id = l.id
       WHERE l.from_type = 'scene' AND l.from_id = ?
         AND l.section IN (${Object.values(CAST_SECTIONS).map(() => "?").join(",")})
       ORDER BY l.section, l.id`
    )
    .all(sceneId, ...Object.values(CAST_SECTIONS)) as {
    link_id: number;
    section: string;
    to_type: string;
    to_id: number;
    qty: string;
  }[];
  res.json(
    rows.map((r) => ({
      ...r,
      role: CAST_ROLE_BY_SECTION[r.section],
      name: linkTargetName(r.to_type, r.to_id),
    }))
  );
});

/**
 * Количество на связи: «4», «1к6», «2к4+1».
 *
 * Пустая строка убирает спутника, а не хранит пустоту: «один» — умолчание, и
 * подписывать им каждую стрелку значит зашумить схему ради нуля информации.
 */
storyRouter.put("/cast/:linkId", (req, res) => {
  const qty = String((req.body as { qty?: string }).qty ?? "");
  setLinkQty(Number(req.params.linkId), qty);
  res.json({ ok: true });
});

/**
 * Участие на связи состава: роль в сцене и тактика (гриллинг 2026-10-02,
 * Q18). Только у «Сюжетных персонажей» и «Препятствий» — у лута и локаций
 * роли нет. Пустое участие убирает спутника.
 */
storyRouter.put("/cast/:linkId/participation", (req, res) => {
  const linkId = Number(req.params.linkId);
  const link = db.prepare("SELECT from_type, section FROM generic_links WHERE id = ?").get(linkId) as
    | { from_type: string; section: string | null }
    | undefined;
  if (!link) return res.status(404).json({ error: "Связь не найдена" });
  if (link.from_type !== "scene" || !link.section || !PARTICIPATION_SECTIONS.has(link.section))
    return res.status(400).json({ error: "Роль и тактика — только у сюжетных персонажей и препятствий сцены" });
  const data = serializeSceneParticipation((req.body ?? {}).data);
  if (data === "{}") db.prepare("DELETE FROM link_participation WHERE link_id = ?").run(linkId);
  else
    db.prepare(
      `INSERT INTO link_participation (link_id, data) VALUES (?, ?)
       ON CONFLICT(link_id) DO UPDATE SET data = excluded.data`
    ).run(linkId, data);
  res.json({ ok: true, data: parseSceneParticipation(data) });
});

storyRouter.delete("/cast/:linkId", (req, res) => {
  const lid = Number(req.params.linkId);
  const l = db
    .prepare("SELECT from_type, from_id, to_type, to_id FROM generic_links WHERE id=?")
    .get(lid) as { from_type: string; from_id: number; to_type: string; to_id: number } | undefined;
  db.prepare("DELETE FROM generic_links WHERE id = ?").run(lid);
  // Каст/состав рвётся и здесь: рераут по такому ребру больше не несёт смысла.
  if (l) pruneRoutesForKeys([`${l.from_type}:${l.from_id}`, `${l.to_type}:${l.to_id}`]);
  res.json({ ok: true });
});

// ------------------------------------------------------- полка заготовок

/**
 * Полка. Глобальная и над сеттингами: заготовка, написанная в одном мире,
 * предлагается и в другом — переносимость определяется содержимым, а не
 * галочкой, и решает это Мастер, а не фильтр.
 *
 * setting_id в запросе — не фильтр, а «откуда смотрят»: свои заготовки
 * поднимаются наверх, чужие помечаются именем сеттинга.
 */
storyRouter.get("/library", (req, res) => {
  const settingId = req.query.setting_id ? Number(req.query.setting_id) : null;
  const rows = db
    .prepare(
      `SELECT s.id, s.name, s.kind, s.node_type, s.node_role, s.summary, s.setting_id, s.arc_id,
              t.name AS setting_name, a.name AS arc_name,
              (SELECT COUNT(*) FROM story_scenes i
                WHERE i.library_scene_id = s.id AND i.archived_at IS NULL) AS insertions
       FROM story_scenes s
       LEFT JOIN settings t ON t.id = s.setting_id
       LEFT JOIN story_arcs a ON a.id = s.arc_id AND a.is_default = 0
       WHERE s.in_library = 1 AND s.archived_at IS NULL AND s.campaign_id IS NULL
       ORDER BY s.name COLLATE NOCASE`
    )
    .all() as Record<string, unknown>[];
  const shelf = rows.map((r) => ({ ...r, foreign: settingId != null && r.setting_id !== settingId }));
  shelf.sort((a, b) => Number(a.foreign) - Number(b.foreign));
  res.json(shelf);
});

/**
 * Положить сцену на полку / снять с полки.
 *
 * Сцена кампании кладётся НЕЗАВИСИМОЙ КОПИЕЙ, а не собой: строка кампании
 * умирает вместе с кампанией, а полка переживает всё остальное. Ссылаться на
 * смертное значит строить цепочку, у которой середина исчезнет.
 */
storyRouter.post("/scenes/:id/library", (req, res) => {
  const scene = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(req.params.id) as
    | SceneRow
    | undefined;
  if (!scene) return res.status(404).json({ error: "not found" });

  if (scene.campaign_id == null) {
    db.prepare("UPDATE story_scenes SET in_library = 1 WHERE id = ?").run(scene.id);
    return res.json(db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(scene.id));
  }

  const copy = db.transaction(() => {
    const contentId = scene.library_scene_id ?? scene.id;
    const content = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(contentId) as Record<
      string,
      unknown
    >;
    // Копия ложится на полку бездомной: приключение и кампания, где сцену
    // писали, к заготовке отношения не имеют.
    const info = db
      .prepare(
        `INSERT INTO story_scenes
           (setting_id, in_library, name, kind, summary, read_aloud, whats_happening,
            entry_condition, outcomes, hidden_from_players, position,
            presentation_background_path, presentation_transition, presentation_transition_ms,
            presentation_title, presentation_title_secs, presentation_fade_ms,
            node_type, node_role, node_trigger, subject_type, subject_id)
         VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        scene.setting_id,
        content.name,
        content.kind,
        content.summary,
        content.read_aloud,
        content.whats_happening,
        content.entry_condition,
        content.outcomes,
        content.hidden_from_players,
        content.presentation_background_path,
        content.presentation_transition,
        content.presentation_transition_ms,
        content.presentation_title,
        content.presentation_title_secs,
        content.presentation_fade_ms,
        content.node_type,
        content.node_role,
        content.node_trigger,
        content.subject_type,
        content.subject_id
      );
    const newId = Number(info.lastInsertRowid);
    copySceneFrame(newId, content);
    copySceneChildren(contentId, newId);
    return db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(newId);
  });
  res.status(201).json(copy());
});

storyRouter.delete("/scenes/:id/library", (req, res) => {
  // Только снимаем с полки. Уже сделанные вставки продолжают читать эту
  // сцену: снять с полки — значит «больше не предлагать», а не «отобрать у
  // тех, кто взял».
  db.prepare("UPDATE story_scenes SET in_library = 0 WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

/**
 * Вставить заготовку в приключение. Появляется строка-ссылка: своё место и
 * порядок, но тексты читаются с заготовки, пока вставку не тронули.
 */
storyRouter.post("/library/:id/insert", (req, res) => {
  const blank = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(req.params.id) as
    | SceneRow
    | undefined;
  if (!blank) return res.status(404).json({ error: "not found" });
  const { arc_id, campaign_id } = req.body as { arc_id?: number; campaign_id?: number | null };
  if (!arc_id) return res.status(400).json({ error: "arc_id is required" });
  const arc = db.prepare("SELECT id, setting_id FROM story_arcs WHERE id = ?").get(arc_id) as
    | { id: number; setting_id: number }
    | undefined;
  if (!arc) return res.status(404).json({ error: "arc not found" });

  const position =
    ((db
      .prepare("SELECT MAX(position) as m FROM story_scenes WHERE arc_id = ?")
      .get(arc_id) as { m: number | null }).m ?? -1) + 1;
  // Сеттинг у вставки — тот, куда вставили, а не тот, где написана
  // заготовка: сцена стоит в этом приключении и принадлежит ему.
  const info = db
    .prepare(
      `INSERT INTO story_scenes (setting_id, arc_id, campaign_id, library_scene_id, name, position)
       VALUES (?, ?, ?, ?, '', ?)`
    )
    .run(arc.setting_id, arc_id, campaign_id ?? null, blank.id, position);
  const created = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(info.lastInsertRowid);
  res.status(201).json(withLibraryContent(created as SceneRow));
});

/**
 * Чужие ссылки сцены: на кого она показывает за пределы своего сеттинга и
 * что в этом сеттинге можно предложить взамен.
 */
storyRouter.get("/scenes/:id/foreign-links", (req, res) => {
  res.json(foreignLinksFor(Number(req.params.id)));
});

/**
 * Перевести чужую ссылку на местную запись.
 *
 * Разбор — это правка сцены, поэтому вставка сначала отвязывается от
 * заготовки: чинить ссылки «на месте» значило бы переписать заготовку и
 * поменять её во всех остальных приключениях, где она стоит. Мастер правит
 * свою сцену, а не общую полку.
 */
storyRouter.post("/scenes/:id/foreign-links/repoint", (req, res) => {
  const { to_type, from_id, to_id } = req.body as {
    to_type?: string;
    from_id?: number;
    to_id?: number;
  };
  if (!to_type || !from_id || !to_id) {
    return res.status(400).json({ error: "to_type, from_id and to_id are required" });
  }
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const moved = repointSceneLink(target.id, to_type, Number(from_id), Number(to_id));
  res.json({ ...moved, scene_id: target.id });
});

/**
 * Отвязать вставку руками. Отдельно от автоматики намеренно: «эта засада
 * дальше пойдёт своим путём» решают ДО правки, а не в момент.
 */
storyRouter.post("/scenes/:id/detach", (req, res) => {
  const scene = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(req.params.id) as
    | SceneRow
    | undefined;
  if (!scene) return res.status(404).json({ error: "not found" });
  detachFromLibrary(scene.id);
  res.json(db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(scene.id));
});

// ------------------------------------------------- checks / rewards / edges

storyRouter.post("/scenes/:id/checks", (req, res) => {
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const position =
    (db.prepare("SELECT MAX(position) as m FROM story_scene_checks WHERE scene_id = ?").get(target.id) as {
      m: number | null;
    }).m ?? -1;
  // on_success/on_failure не заполняются: последствия живут в исходах, а
  // колонки ждут ближайшей пересборки таблицы. Писать в них «на всякий
  // случай» значит завести второе место для того же текста и следующей же
  // правкой исхода их рассинхронить.
  db.prepare(
    "INSERT INTO story_scene_checks (scene_id, what, difficulty, position) VALUES (?, ?, ?, ?)"
  ).run(target.id, req.body.what ?? "", req.body.difficulty ?? "", position + 1);
  // Новая проверка сразу получает два исхода: нода без разъёмов ничего не
  // ветвит, а «добавьте исход» — работа, которую Мастер делал бы каждый раз.
  // Тексты берутся из on_success/on_failure тела запроса — так их называет
  // форма на странице сцены, и переучивать её ради имён колонок незачем.
  const checkId = db.prepare("SELECT last_insert_rowid() as id").get() as { id: number };
  const addOutcome = db.prepare(
    "INSERT INTO story_check_outcomes (check_id, label, consequence, position) VALUES (?, ?, ?, ?)"
  );
  addOutcome.run(checkId.id, "Успех", req.body.on_success ?? "", 0);
  addOutcome.run(checkId.id, "Провал", req.body.on_failure ?? "", 1);
  res.status(201).json(sceneExtras(target.id).checks);
});

storyRouter.put("/checks/:checkId", (req, res) => {
  // Последствия сюда не принимаются: у них своя таблица и свои эндпоинты
  // (/checks/:id/outcomes, /outcomes/:id). Оставить приём on_success значило
  // бы держать путь записи в колонку, которую никто не читает.
  const { what, difficulty, scene_id } = req.body as Record<string, string | number | undefined>;
  db.prepare(
    `UPDATE story_scene_checks SET
       what = COALESCE(?, what), difficulty = COALESCE(?, difficulty), scene_id = COALESCE(?, scene_id)
     WHERE id = ?`
  ).run(what ?? null, difficulty ?? null, scene_id != null ? Number(scene_id) : null, req.params.checkId);
  res.json(db.prepare("SELECT * FROM story_scene_checks WHERE id = ?").get(req.params.checkId));
});

storyRouter.delete("/checks/:checkId", (req, res) => {
  db.prepare("DELETE FROM story_scene_checks WHERE id = ?").run(req.params.checkId);
  res.json({ ok: true });
});

storyRouter.get("/checks/:checkId", (req, res) => {
  const row = db.prepare("SELECT * FROM story_scene_checks WHERE id = ?").get(req.params.checkId);
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(row);
});

storyRouter.get("/checks/:checkId/outcomes", (req, res) => {
  const exists = db.prepare("SELECT id FROM story_scene_checks WHERE id = ?").get(req.params.checkId);
  if (!exists) return res.status(404).json({ error: "not found" });
  res.json(outcomesFor(Number(req.params.checkId)));
});

// ------------------------------------------------- исходы проверки
//
// Свободный список: у D&D их два, у Legends in the Mist три, у Daggerheart
// четыре. Подпись — имя разъёма, `consequence` — что происходит словами,
// target_* — необязательная связь «а дальше вот сюда». См. schema.sql.

storyRouter.post("/checks/:checkId/outcomes", (req, res) => {
  const checkId = Number(req.params.checkId);
  const exists = db.prepare("SELECT id FROM story_scene_checks WHERE id = ?").get(checkId);
  if (!exists) return res.status(404).json({ error: "not found" });
  const position =
    (db.prepare("SELECT MAX(position) as m FROM story_check_outcomes WHERE check_id = ?").get(checkId) as {
      m: number | null;
    }).m ?? -1;
  db.prepare(
    `INSERT INTO story_check_outcomes (check_id, label, consequence, target_type, target_id, position)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    checkId,
    req.body.label ?? "",
    req.body.consequence ?? "",
    req.body.target_type ?? null,
    req.body.target_id ?? null,
    position + 1
  );
  res.status(201).json(outcomesFor(checkId));
});

storyRouter.put("/outcomes/:outcomeId", (req, res) => {
  const { label, consequence } = req.body as Record<string, string | undefined>;
  // target_* правится иначе, чем тексты: связь снимают, присваивая null, а
  // COALESCE такое отличить не может — «не передали» и «очистить» выглядят
  // одинаково. Поэтому явная проверка на присутствие ключа в теле.
  const hasTarget = Object.prototype.hasOwnProperty.call(req.body, "target_type");
  db.prepare(
    `UPDATE story_check_outcomes SET
       label = COALESCE(?, label),
       consequence = COALESCE(?, consequence),
       target_type = CASE WHEN ? THEN ? ELSE target_type END,
       target_id = CASE WHEN ? THEN ? ELSE target_id END
     WHERE id = ?`
  ).run(
    label ?? null,
    consequence ?? null,
    hasTarget ? 1 : 0,
    req.body.target_type ?? null,
    hasTarget ? 1 : 0,
    req.body.target_id ?? null,
    req.params.outcomeId
  );
  res.json(db.prepare("SELECT * FROM story_check_outcomes WHERE id = ?").get(req.params.outcomeId));
});

storyRouter.delete("/outcomes/:outcomeId", (req, res) => {
  db.prepare("DELETE FROM story_check_outcomes WHERE id = ?").run(req.params.outcomeId);
  res.json({ ok: true });
});

storyRouter.post("/scenes/:id/rewards", (req, res) => {
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const position =
    (db.prepare("SELECT MAX(position) as m FROM story_scene_rewards WHERE scene_id = ?").get(target.id) as {
      m: number | null;
    }).m ?? -1;
  db.prepare(
    "INSERT INTO story_scene_rewards (scene_id, what, where_found, notes, artifact_id, position) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(
    target.id,
    req.body.what ?? "",
    req.body.where_found ?? "",
    req.body.notes ?? "",
    req.body.artifact_id ?? null,
    position + 1
  );
  res.status(201).json(sceneExtras(target.id).rewards);
});

storyRouter.put("/rewards/:rewardId", (req, res) => {
  const { what, where_found, notes, artifact_id } = req.body as Record<string, unknown>;
  db.prepare(
    `UPDATE story_scene_rewards SET
       what = COALESCE(?, what), where_found = COALESCE(?, where_found),
       notes = COALESCE(?, notes),
       artifact_id = CASE WHEN ? THEN ? ELSE artifact_id END
     WHERE id = ?`
  ).run(
    (what as string) ?? null,
    (where_found as string) ?? null,
    (notes as string) ?? null,
    artifact_id !== undefined ? 1 : 0,
    (artifact_id as number) ?? null,
    req.params.rewardId
  );
  res.json(db.prepare("SELECT * FROM story_scene_rewards WHERE id = ?").get(req.params.rewardId));
});

storyRouter.delete("/rewards/:rewardId", (req, res) => {
  db.prepare("DELETE FROM story_scene_rewards WHERE id = ?").run(req.params.rewardId);
  res.json({ ok: true });
});

storyRouter.post("/scenes/:id/transitions", (req, res) => {
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const { to_scene_id, label } = req.body as { to_scene_id: number; label?: string };
  if (!to_scene_id) return res.status(400).json({ error: "to_scene_id is required" });
  db.prepare(
    "INSERT OR IGNORE INTO story_scene_transitions (from_scene_id, to_scene_id, label) VALUES (?, ?, ?)"
  ).run(target.id, to_scene_id, label ?? "");
  res.status(201).json(sceneExtras(target.id).transitions);
});

storyRouter.delete("/transitions/:transitionId", (req, res) => {
  // Рераут между сценами живёт за счёт этого перехода: когда он уходит,
  // подметаем и рерауты, что разрывали его (см. pruneRoutesForKeys).
  const tid = Number(req.params.transitionId);
  const t = db
    .prepare("SELECT from_scene_id, to_scene_id FROM story_scene_transitions WHERE id=?")
    .get(tid) as { from_scene_id: number; to_scene_id: number } | undefined;
  db.prepare("DELETE FROM story_scene_transitions WHERE id = ?").run(tid);
  if (t) pruneRoutesForKeys([`scene:${t.from_scene_id}`, `scene:${t.to_scene_id}`]);
  res.json({ ok: true });
});

// Смена «Условия перехода» (label) существующего перехода. Рераут между сценами
// редактирует именно эту строку — это его «частный случай». INSERT OR IGNORE в
// POST выше молча ронял новую строку, если такая связь уже была, поэтому здесь
// UPDATE по id.
storyRouter.put("/transitions/:transitionId", (req, res) => {
  const id = Number(req.params.transitionId);
  const { label } = req.body as { label?: string };
  if (label === undefined) return res.status(400).json({ error: "label is required" });
  const row = db
    .prepare("SELECT id FROM story_scene_transitions WHERE id = ?")
    .get(id) as { id: number } | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  db.prepare("UPDATE story_scene_transitions SET label = ? WHERE id = ?").run(label, id);
  res.json({ ok: true, id });
});

/**
 * Кампания берёт связи сеттинга себе — целиком и один раз (решение D0 §12).
 *
 * Построчного наследования нет намеренно: правка связи обычно означает «этой
 * стрелки здесь больше нет», а удалить чужую (сеттинговую) строку нельзя, и
 * пришлось бы заводить невидимую запись «связи нет» — сущность, которую за
 * столом нельзя ни увидеть, ни отменить, не зная про неё. Поэтому первая же
 * правка внутри кампании копирует весь набор, и дальше кампания ведёт свой.
 *
 * Флаг `own_arc_transitions` нужен отдельно от «есть ли строки»: Мастер может
 * стереть в кампании все связи до единой, и без флага это было бы неотличимо
 * от «своих связей нет» — связи сеттинга вернулись бы сами.
 */
function ensureCampaignOwnsTransitions(campaignId: number): void {
  const row = db
    .prepare("SELECT own_arc_transitions FROM campaigns WHERE id = ?")
    .get(campaignId) as { own_arc_transitions: number } | undefined;
  if (!row || row.own_arc_transitions === 1) return;
  db.transaction(() => {
    db.prepare(
      `INSERT OR IGNORE INTO story_arc_transitions (from_arc_id, to_arc_id, label, position, campaign_id)
       SELECT from_arc_id, to_arc_id, label, position, ?
         FROM story_arc_transitions WHERE campaign_id IS NULL`
    ).run(campaignId);
    db.prepare("UPDATE campaigns SET own_arc_transitions = 1 WHERE id = ?").run(campaignId);
  })();
}

storyRouter.post("/arcs/:id/transitions", (req, res) => {
  const { to_arc_id, label, campaign_id } = req.body as {
    to_arc_id: number;
    label?: string;
    campaign_id?: number;
  };
  if (!to_arc_id) return res.status(400).json({ error: "to_arc_id is required" });
  const campaignId = campaign_id ? Number(campaign_id) : null;
  if (campaignId) ensureCampaignOwnsTransitions(campaignId);
  db.prepare(
    "INSERT OR IGNORE INTO story_arc_transitions (from_arc_id, to_arc_id, label, campaign_id) VALUES (?, ?, ?, ?)"
  ).run(Number(req.params.id), to_arc_id, label ?? "", campaignId);
  res.status(201).json({ ok: true });
});

storyRouter.delete("/arc-transitions/:transitionId", (req, res) => {
  // Удаление изнутри кампании: если кампания ещё смотрит на заготовку
  // сеттинга, сначала снимаем с неё копию целиком, а стираем уже СВОЮ строку —
  // связь сеттинга при этом остаётся нетронутой.
  const campaignId = req.query.campaign_id ? Number(req.query.campaign_id) : null;
  const row = db
    .prepare("SELECT from_arc_id, to_arc_id, label, campaign_id FROM story_arc_transitions WHERE id = ?")
    .get(req.params.transitionId) as
    | { from_arc_id: number; to_arc_id: number; label: string; campaign_id: number | null }
    | undefined;
  if (!row) return res.status(404).json({ error: "not found" });

  if (campaignId && row.campaign_id == null) {
    ensureCampaignOwnsTransitions(campaignId);
    db.prepare(
      "DELETE FROM story_arc_transitions WHERE campaign_id = ? AND from_arc_id = ? AND to_arc_id = ? AND label = ?"
    ).run(campaignId, row.from_arc_id, row.to_arc_id, row.label);
    return res.json({ ok: true });
  }
  db.prepare("DELETE FROM story_arc_transitions WHERE id = ?").run(req.params.transitionId);
  res.json({ ok: true });
});

// Вернуть связи сеттинга: свой набор кампании стирается целиком, флаг
// снимается, и карта снова показывает заготовку.
storyRouter.delete("/campaigns/:id/arc-transitions", (req, res) => {
  const campaignId = Number(req.params.id);
  db.transaction(() => {
    db.prepare("DELETE FROM story_arc_transitions WHERE campaign_id = ?").run(campaignId);
    db.prepare("UPDATE campaigns SET own_arc_transitions = 0 WHERE id = ?").run(campaignId);
  })();
  res.json({ ok: true });
});

// Отказаться от кампанийной версии приключения и вернуться к версии сеттинга.
// Стирается только копия (`campaign_id` + `source_arc_id`); оригинал и
// прогресс кампании не трогаются.
storyRouter.delete("/arcs/:id/campaign-override", (req, res) => {
  const campaignId = Number(req.query.campaign_id);
  if (!campaignId) return res.status(400).json({ error: "campaign_id is required" });
  const info = db
    .prepare("DELETE FROM story_arcs WHERE campaign_id = ? AND source_arc_id = ?")
    .run(campaignId, Number(req.params.id));
  res.json({ ok: true, removed: info.changes });
});

// --------------------------------------------------- набор звука у сцены

/**
 * Набор пульта звука, привязанный к сцене: «из чего собран пульт для этого
 * места». Ссылка на готовый набор, а не свой список звуков, — один и тот же
 * «Таверна» пойдёт в десяток сцен, и собирать пульт заново под каждую значило
 * бы делать работу, которая уже сделана.
 *
 * Ровно один набор на сцену: PUT заменяет, а не добавляет. Два набора
 * одновременно пульт включить не может, и хранить второй было бы враньём.
 */
storyRouter.get("/scenes/:id/sound-set", (req, res) => {
  res.json(sceneSoundSet(Number(req.params.id)));
});

storyRouter.put("/scenes/:id/sound-set", (req, res) => {
  const setId = req.body?.sound_set_id == null ? null : Number(req.body.sound_set_id);
  const campaignId = req.body?.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });

  db.prepare(
    "DELETE FROM generic_links WHERE from_type = 'scene' AND from_id = ? AND section = ?"
  ).run(target.id, SCENE_SOUND_SECTION);
  if (setId != null && Number.isFinite(setId)) {
    db.prepare(
      `INSERT OR IGNORE INTO generic_links (from_type, from_id, to_type, to_id, section)
       VALUES ('scene', ?, 'sound_set', ?, ?)`
    ).run(target.id, setId, SCENE_SOUND_SECTION);
  }
  res.json({ scene_id: target.id, sound: sceneSoundSet(target.id) });
});

// ------------------------------------------------- представление сцены
//
// Фон + послойные картинки для показа игрокам на второй экран (см.
// .scratch/presentation/spec.md). Правки идут через resolveWritableScene:
// первая правка из кампании клонирует/отвязывает сцену, оригинал сеттинга не
// страдает. Чтение — сквозь заготовку и override кампании, как GET сцены.

function presentationSceneId(sceneId: number, campaignId: number | null): number | null {
  const scene = db.prepare("SELECT * FROM story_scenes WHERE id = ?").get(sceneId) as
    | SceneRow
    | undefined;
  if (!scene) return null;
  if (campaignId != null && scene.campaign_id == null && scene.setting_id != null) {
    return overrideMap(campaignId, scene.setting_id).get(scene.id)?.id ?? scene.id;
  }
  return scene.id;
}

function sceneMaps(sceneId: number) {
  return db.prepare(
    `SELECT m.id, m.name, m.grid, m.width, m.height
     FROM map_bindings b JOIN maps m ON m.id = b.map_id
     WHERE b.target_type = 'scene' AND b.target_id = ? AND m.archived_at IS NULL
     ORDER BY m.name, m.id`
  ).all(contentSceneId(sceneId));
}

storyRouter.get("/scenes/:id/maps", (req, res) => {
  const campaignId = req.query.campaign_id ? Number(req.query.campaign_id) : null;
  const shownId = presentationSceneId(Number(req.params.id), campaignId);
  if (shownId == null) return res.status(404).json({ error: "not found" });
  res.json({ scene_id: shownId, maps: sceneMaps(shownId) });
});

storyRouter.post("/scenes/:id/maps", (req, res) => {
  const mapId = req.body?.map_id;
  if (!Number.isInteger(mapId) || mapId <= 0) return res.status(400).json({ error: "map_id must be a positive integer" });
  if (!db.prepare("SELECT id FROM maps WHERE id = ? AND archived_at IS NULL").get(mapId)) {
    return res.status(400).json({ error: "map not found" });
  }
  const campaignId = req.body?.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  db.prepare("INSERT OR IGNORE INTO map_bindings (map_id, target_type, target_id) VALUES (?, 'scene', ?)").run(mapId, target.id);
  res.status(201).json({ scene_id: target.id, maps: sceneMaps(target.id) });
});

storyRouter.delete("/scenes/:id/maps/:mapId", (req, res) => {
  const mapId = Number(req.params.mapId);
  if (!Number.isInteger(mapId) || mapId <= 0) return res.status(400).json({ error: "invalid map id" });
  const campaignId = req.query.campaign_id ? Number(req.query.campaign_id) : null;
  const shownId = presentationSceneId(Number(req.params.id), campaignId);
  if (shownId == null) return res.status(404).json({ error: "not found" });
  if (!db.prepare("SELECT id FROM map_bindings WHERE target_type = 'scene' AND target_id = ? AND map_id = ?")
    .get(contentSceneId(shownId), mapId)) return res.status(404).json({ error: "not found" });
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  db.prepare("DELETE FROM map_bindings WHERE target_type = 'scene' AND target_id = ? AND map_id = ?").run(target.id, mapId);
  res.json({ scene_id: target.id, maps: sceneMaps(target.id) });
});

storyRouter.get("/scenes/:id/presentation", (req, res) => {
  const campaignId = req.query.campaign_id ? Number(req.query.campaign_id) : null;
  const shownId = presentationSceneId(Number(req.params.id), campaignId);
  if (shownId == null) return res.status(404).json({ error: "not found" });
  res.json(readScenePresentation(shownId));
});

storyRouter.put("/scenes/:id/presentation", (req, res) => {
  const campaignId = req.body?.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const { patch, error } = validatePresentationPatch(req.body ?? {});
  if (error) return res.status(400).json({ error });
  if (Object.keys(patch).length > 0) {
    const sets = Object.keys(patch)
      .map((k) => `presentation_${k} = ?`)
      .join(", ");
    db.prepare(`UPDATE story_scenes SET ${sets} WHERE id = ?`).run(...Object.values(patch), target.id);
  }
  res.json(readScenePresentation(target.id));
});

// Фон — файлом или из библиотеки (JSON { source: {kind:"resource"|"gallery", id} }):
// Пульт добавляет картинку сцене посреди игры (2026-10-29, Q5а).
storyRouter.post("/scenes/:id/presentation/background", (req, res) => {
  presentationUpload(req, res, async (err: unknown) => {
    if (err) return res.status(400).json({ error: err instanceof Error ? err.message : "upload failed" });
    const uploaded = (req as unknown as { file?: Express.Multer.File }).file;
    let file = uploaded;
    if (!file && req.body?.source) {
      try {
        const src = cutsceneMediaSource("image", req.body.source);
        // Источник читается на месте; cleanupUpload его не трогает — только загрузку.
        file = { originalname: src.name, path: src.file } as Express.Multer.File;
      } catch (e) {
        const status = (e as { status?: number }).status ?? 400;
        return res.status(status).json({ error: e instanceof Error ? e.message : "bad source" });
      }
    }
    if (!file) return res.status(400).json({ error: "file is required" });
    try {
      const body = req.body as Record<string, unknown>;
      const campaignId = body?.campaign_id != null ? Number(body.campaign_id) : null;
      const target = resolveWritableScene(Number(req.params.id), campaignId);
      if (!target) return res.status(404).json({ error: "not found" });
      let folder: string;
      try {
        folder = scenePresentationFolder(target.id);
      } catch (e) {
        return res.status(400).json({ error: e instanceof Error ? e.message : "no folder" });
      }
      const { buffer, ext } = await processPresentationImage(file);
      const current = db
        .prepare("SELECT presentation_background_path FROM story_scenes WHERE id = ?")
        .get(target.id) as { presentation_background_path: string | null };
      const dest = path.join(folder, `background${ext}`);
      await storePresentationFile(buffer, dest, current?.presentation_background_path);
      db.prepare("UPDATE story_scenes SET presentation_background_path = ? WHERE id = ?").run(
        vaultRel(dest),
        target.id
      );
      res.json(readScenePresentation(target.id));
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : "upload failed" });
    } finally {
      cleanupUpload(uploaded);
    }
  });
});

storyRouter.post("/scenes/:id/presentation/layers", (req, res) => {
  presentationUpload(req, res, async (err: unknown) => {
    if (err) return res.status(400).json({ error: err instanceof Error ? err.message : "upload failed" });
    const file = (req as unknown as { file?: Express.Multer.File }).file;
    if (!file) return res.status(400).json({ error: "file is required" });
    try {
      const body = req.body as Record<string, unknown>;
      const campaignId = body?.campaign_id != null ? Number(body.campaign_id) : null;
      const target = resolveWritableScene(Number(req.params.id), campaignId);
      if (!target) return res.status(404).json({ error: "not found" });
      const { patch, error } = validateLayerPatch(body, true);
      if (error) return res.status(400).json({ error });
      let folder: string;
      try {
        folder = scenePresentationFolder(target.id);
      } catch (e) {
        return res.status(400).json({ error: e instanceof Error ? e.message : "no folder" });
      }
      const { buffer, ext, width, height } = await processPresentationImage(file);
      const dest = path.join(folder, layerFileName(ext));
      await storePresentationFile(buffer, dest, null);
      const position = (
        db.prepare("SELECT MAX(position) as m FROM scene_presentation_layers WHERE scene_id = ?").get(target.id) as {
          m: number | null;
        }
      ).m ?? -1;
      // Новый слой — по размеру картинки (contain-fit), а не на весь экран:
      // явно присланная геометрия главнее.
      const fit = containFitGeometry(width, height);
      const info = db
        .prepare(
          `INSERT INTO scene_presentation_layers
             (scene_id, name, image_path, has_button, visible_on_enter, position, x_pct, y_pct, w_pct, h_pct)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          target.id,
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
      const created = db.prepare("SELECT * FROM scene_presentation_layers WHERE id = ?").get(info.lastInsertRowid) as {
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

// Слой правится на writable-строке: после первой правки из кампании id слоёв
// уже принадлежат копии, поэтому чужой id здесь 404 — клиент перечитывает
// представление и работает с новыми id.
function presentationLayerOf(targetSceneId: number, layerId: number) {
  const layer = db.prepare("SELECT * FROM scene_presentation_layers WHERE id = ?").get(layerId) as
    | { scene_id: number }
    | undefined;
  if (!layer || layer.scene_id !== targetSceneId) return null;
  return layer;
}

storyRouter.put("/scenes/:id/presentation/layers/reorder", (req, res) => {
  const campaignId = req.body?.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const { order } = req.body as { order: number[] };
  if (!Array.isArray(order) || order.length === 0 || order.length > 500) {
    return res.status(400).json({ error: "order must be non-empty array ≤500" });
  }
  if (order.some((id) => typeof id !== "number" || !Number.isInteger(id) || id <= 0)) {
    return res.status(400).json({ error: "order contains invalid id" });
  }
  if (new Set(order).size !== order.length) return res.status(400).json({ error: "order contains duplicates" });
  const rows = db
    .prepare(`SELECT id FROM scene_presentation_layers WHERE id IN (${order.map(() => "?").join(",")}) AND scene_id = ?`)
    .all(...order, target.id) as { id: number }[];
  if (rows.length !== order.length) return res.status(400).json({ error: "all ids must belong to this scene" });
  const upd = db.prepare("UPDATE scene_presentation_layers SET position = ? WHERE id = ?");
  db.transaction((ids: number[]) => ids.forEach((id, i) => upd.run(i, id)))(order);
  res.json(readScenePresentation(target.id)?.layers ?? []);
});

// Литеральный reorder — строго раньше :lid, иначе "reorder" разберётся как id слоя.
storyRouter.put("/scenes/:id/presentation/layers/:lid", (req, res) => {
  const campaignId = req.body?.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  if (!presentationLayerOf(target.id, Number(req.params.lid))) {
    return res.status(404).json({ error: "layer not found — refetch presentation after first campaign edit" });
  }
  const { patch, error } = validateLayerPatch(req.body ?? {}, false);
  if (error) return res.status(400).json({ error });
  if (Object.keys(patch).length > 0) {
    const sets = Object.keys(patch)
      .map((k) => `${k} = ?`)
      .join(", ");
    db.prepare(`UPDATE scene_presentation_layers SET ${sets} WHERE id = ?`).run(
      ...Object.values(patch),
      req.params.lid
    );
  }
  res.json(db.prepare("SELECT * FROM scene_presentation_layers WHERE id = ?").get(req.params.lid));
});

storyRouter.delete("/scenes/:id/presentation/layers/:lid", (req, res) => {
  // campaign_id едет query (api.del тела не несёт) или телом — как удобнее.
  const rawCampaign = (req.query.campaign_id ?? req.body?.campaign_id) as string | number | undefined;
  const campaignId = rawCampaign != null ? Number(rawCampaign) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  if (!presentationLayerOf(target.id, Number(req.params.lid))) {
    return res.status(404).json({ error: "layer not found — refetch presentation after first campaign edit" });
  }
  // Только строка: файл остаётся на диске (его могут делить копии сцен через
  // дедуп), сироты подчищаются sweepOrphans.
  db.prepare("DELETE FROM scene_presentation_layers WHERE id = ?").run(req.params.lid);
  res.json({ ok: true });
});

// ------------------------------------------------- входящие связи сцены
//
// «Откуда сюда можно прийти»: явные переходы других сцен + исходы проверок,
// ведущие в эту. Зеркало exitsFrom из story/stage.ts (тот — «куда дальше»).
// Ищем по обеим строкам (сама сцена и заготовка, сквозь которую она читается):
// переходы и исходы кампанейских копий указывают на копии, оригинальных —
// на оригиналы. Имена источников — как есть, тем же уговором, что у exits.
storyRouter.get("/scenes/:id/incoming", (req, res) => {
  const sceneId = Number(req.params.id);
  const exists = db.prepare("SELECT id FROM story_scenes WHERE id = ?").get(sceneId);
  if (!exists) return res.status(404).json({ error: "not found" });
  const contentId = contentSceneId(sceneId);
  const ids = contentId === sceneId ? [sceneId] : [sceneId, contentId];
  const placeholders = ids.map(() => "?").join(",");

  const transitions = db
    .prepare(
      `SELECT t.id, t.from_scene_id, t.label, s.name AS from_scene_name
       FROM story_scene_transitions t
       JOIN story_scenes s ON s.id = t.from_scene_id
       WHERE t.to_scene_id IN (${placeholders}) AND s.archived_at IS NULL
       ORDER BY s.name, t.id`
    )
    .all(...ids);

  const outcomes = db
    .prepare(
      `SELECT o.check_id, o.label, o.consequence, c.what AS check_what,
              c.scene_id AS from_scene_id, s.name AS from_scene_name
       FROM story_check_outcomes o
       JOIN story_scene_checks c ON c.id = o.check_id
       JOIN story_scenes s ON s.id = c.scene_id
       WHERE o.target_type = 'scene' AND o.target_id IN (${placeholders}) AND s.archived_at IS NULL
       ORDER BY s.name, c.id, o.id`
    )
    .all(...ids);

  res.json({ transitions, outcomes });
});

// ─── Улики узлового дизайна (гриллинг 2026-09-28) ─────────────────────────
//
// Улика живёт на сцене, как проверка и переход, и так же уходит в копию сцены
// кампании при первой правке. В отличие от проверок, правка и удаление по id
// тоже идут через копию: иначе правка улики из кампании переписала бы
// оригинал сеттинга у всех остальных кампаний.
//
// Цели — id оригиналов сеттинга (как to_scene_id у переходов); «найдено»
// висит на исходной улике (source_clue_id ?? id), поэтому переживает копию.

const CLUE_TARGETS = new Set(["scene", "secret", "adventure"]);

/** Цель улики: пусто, сцена или тайна, и она существует. Иначе — текст ошибки. */
function invalidClueTarget(type: unknown, id: unknown, fromSceneId: number | null): string | null {
  if (type == null && id == null) return null;
  if (type == null || id == null || !CLUE_TARGETS.has(String(type))) return "invalid target";
  if (type === "adventure") {
    // Улика кампании ведёт в приключение целиком (Q43), и не в своё же.
    const adv = db.prepare("SELECT id, kind, is_default FROM story_arcs WHERE id = ?").get(Number(id)) as
      | { id: number; kind: string; is_default: number }
      | undefined;
    if (!adv || adv.kind !== "adventure" || adv.is_default) return "target not found";
    const from =
      fromSceneId == null
        ? undefined
        : (db.prepare("SELECT arc_id FROM story_scenes WHERE id = ?").get(fromSceneId) as { arc_id: number | null } | undefined);
    const own = from?.arc_id != null ? originalArcId(rootArcId(from.arc_id)) : null;
    if (own != null && own === originalArcId(adv.id)) return "clue cannot point to its own adventure";
    return null;
  }
  const table = type === "scene" ? "story_scenes" : "story_secrets";
  if (!db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(Number(id))) return "target not found";
  if (type === "scene" && fromSceneId != null) {
    const from = db.prepare("SELECT id, source_scene_id FROM story_scenes WHERE id = ?").get(fromSceneId) as
      | { id: number; source_scene_id: number | null }
      | undefined;
    if (from && (from.source_scene_id ?? from.id) === originalSceneId("scene", id)) return "clue cannot point to its own scene";
  }
  return null;
}

/**
 * Цель-сцена — всегда id оригинала сеттинга: холст показывает копию кампании,
 * и без приведения улика указывала бы на строку, которой в других кампаниях
 * нет, а счётчики её бы не нашли.
 */
function originalSceneId(type: unknown, id: unknown): number | null {
  if (id == null) return null;
  if (type === "adventure") return originalArcId(Number(id));
  if (type !== "scene") return Number(id);
  const row = db.prepare("SELECT source_scene_id FROM story_scenes WHERE id = ?").get(Number(id)) as
    | { source_scene_id: number | null }
    | undefined;
  return row?.source_scene_id ?? Number(id);
}

function cluesOfScene(sceneId: number): ClueRow[] {
  return db
    .prepare("SELECT * FROM story_clues WHERE scene_id = ? ORDER BY position, id")
    .all(sceneId) as ClueRow[];
}

/**
 * Строка улики, в которую должна уйти правка из кампании: сама улика, если
 * её сцена уже принадлежит кампании (или правят вне кампании), иначе её
 * двойник в копии сцены — копия заводится здесь же.
 */
function resolveWritableClue(clueId: number, campaignId: number | null): ClueRow | null {
  const clue = db.prepare("SELECT * FROM story_clues WHERE id = ?").get(clueId) as ClueRow | undefined;
  if (!clue) return null;
  if (clue.scene_id == null || campaignId == null) return clue;
  const scene = resolveWritableScene(clue.scene_id, campaignId);
  if (!scene || scene.id === clue.scene_id) return clue;
  const root = clue.source_clue_id ?? clue.id;
  return (
    (db
      .prepare("SELECT * FROM story_clues WHERE scene_id = ? AND COALESCE(source_clue_id, id) = ?")
      .get(scene.id, root) as ClueRow | undefined) ?? null
  );
}

// Улика в узле. Правка из кампании заводит копию сцены (resolveWritableScene).
storyRouter.post("/scenes/:id/clues", (req, res) => {
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const target = resolveWritableScene(Number(req.params.id), campaignId);
  if (!target) return res.status(404).json({ error: "not found" });
  const { text, how, target_type, target_id } = req.body as Record<string, unknown>;
  const bad = invalidClueTarget(target_type, target_id, target.id);
  if (bad) return res.status(400).json({ error: bad });
  const position =
    (db.prepare("SELECT MAX(position) AS m FROM story_clues WHERE scene_id = ?").get(target.id) as {
      m: number | null;
    }).m ?? -1;
  const info = db
    .prepare(
      `INSERT INTO story_clues (arc_id, scene_id, text, how, target_type, target_id, position)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      target.arc_id,
      target.id,
      String(text ?? ""),
      String(how ?? ""),
      target_type ?? null,
      originalSceneId(target_type, target_id),
      position + 1
    );
  res.status(201).json({ id: Number(info.lastInsertRowid), scene_id: target.id, clues: cluesOfScene(target.id) });
});

// Улика в лоток неразмещённых: места ещё нет, есть только приключение.
storyRouter.post("/arcs/:id/clues", (req, res) => {
  const arcId = Number(req.params.id);
  if (!db.prepare("SELECT id FROM story_arcs WHERE id = ?").get(arcId)) return res.status(404).json({ error: "not found" });
  const { text, how } = req.body as Record<string, unknown>;
  const info = db
    .prepare("INSERT INTO story_clues (arc_id, scene_id, text, how) VALUES (?, NULL, ?, ?)")
    .run(arcId, String(text ?? ""), String(how ?? ""));
  res.status(201).json(db.prepare("SELECT * FROM story_clues WHERE id = ?").get(Number(info.lastInsertRowid)));
});

// Правка улики; scene_id кладёт улику из лотка в узел.
storyRouter.put("/clues/:clueId", (req, res) => {
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const clue = resolveWritableClue(Number(req.params.clueId), campaignId);
  if (!clue) return res.status(404).json({ error: "not found" });
  const body = req.body as Record<string, unknown>;

  let sceneId = clue.scene_id;
  let arcId = clue.arc_id;
  if (body.scene_id !== undefined && body.scene_id !== clue.scene_id) {
    // Из лотка в узел. Узел в кампании — через копию, как любая правка сцены.
    if (body.scene_id == null) return res.status(400).json({ error: "clue cannot return to the tray" });
    const scene = resolveWritableScene(Number(body.scene_id), campaignId);
    if (!scene) return res.status(400).json({ error: "scene not found" });
    sceneId = scene.id;
    arcId = scene.arc_id;
  }
  const targetChanged = body.target_type !== undefined || body.target_id !== undefined;
  const targetType = targetChanged ? (body.target_type ?? null) : clue.target_type;
  const targetId = targetChanged ? (body.target_id ?? null) : clue.target_id;
  if (targetChanged || sceneId !== clue.scene_id) {
    const bad = invalidClueTarget(targetType, targetId, sceneId);
    if (bad) return res.status(400).json({ error: bad });
  }
  db.prepare(
    `UPDATE story_clues SET text = ?, how = ?, target_type = ?, target_id = ?, scene_id = ?, arc_id = ?, proposed = ?
     WHERE id = ?`
  ).run(
    body.text !== undefined ? String(body.text) : clue.text,
    body.how !== undefined ? String(body.how) : clue.how,
    targetType,
    originalSceneId(targetType, targetId),
    sceneId,
    arcId,
    // Принять предложенную можно, «разпринять» — нет: это уже правка Мастера.
    body.proposed === false || body.proposed === 0 ? 0 : clue.proposed,
    clue.id
  );
  res.json(db.prepare("SELECT * FROM story_clues WHERE id = ?").get(clue.id));
});

storyRouter.delete("/clues/:clueId", (req, res) => {
  const campaignId = req.query.campaign_id != null ? Number(req.query.campaign_id) : null;
  const clue = resolveWritableClue(Number(req.params.clueId), campaignId);
  if (!clue) return res.status(404).json({ error: "not found" });
  db.prepare("DELETE FROM story_clues WHERE id = ?").run(clue.id);
  res.json({ ok: true });
});

// «Найдено» в кампании. Пишется на исходную улику и сцену не копирует:
// отметка — ход игры, а не правка приключения.
storyRouter.put("/clues/:clueId/state", (req, res) => {
  const { campaign_id, found } = req.body as { campaign_id?: number; found?: boolean };
  if (!campaign_id) return res.status(400).json({ error: "campaign_id is required" });
  const clue = db.prepare("SELECT id, source_clue_id FROM story_clues WHERE id = ?").get(req.params.clueId) as
    | { id: number; source_clue_id: number | null }
    | undefined;
  if (!clue) return res.status(404).json({ error: "not found" });
  const sid = found ? req.body.session_id ?? null : null;
  if (!validMeeting(campaign_id, sid)) return res.status(400).json({ error: "Выберите сессию этой кампании" });
  db.prepare(
    `INSERT INTO campaign_clue_state (campaign_id, clue_id, found, marked_session_id, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(campaign_id, clue_id) DO UPDATE SET found = excluded.found,
       marked_session_id = CASE WHEN excluded.found=0 THEN NULL
         ELSE coalesce(excluded.marked_session_id,campaign_clue_state.marked_session_id) END,
       updated_at = datetime('now')`
  ).run(Number(campaign_id), clue.source_clue_id ?? clue.id, found ? 1 : 0, sid);
  res.json({ ok: true });
});

/**
 * Все улики приключения (корень и главы) — то, из чего список выводов
 * считает правило трёх. Сборка графа — story/clues.ts, общая с холстом.
 *
 * `node_id` — id оригинала сеттинга, в том же пространстве, что и цели улик;
 * `found` — отметка кампании (без кампании всегда false).
 */
// «Предложить улики» (Q28): запрос для внешнего чата — структура приключения
// в тех же строках, что показаны на холсте (кампания — через campaign_id).
storyRouter.get("/arcs/:id/clues/prompt", (req, res) => {
  const campaignId = req.query.campaign_id != null ? Number(req.query.campaign_id) : null;
  const graph = adventureClueGraph(Number(req.params.id), campaignId);
  if (!graph) return res.status(404).json({ error: "not found" });
  res.json({ prompt: cluePrompt(graph) });
});

// Ответ чата → предложенные улики (proposed = 1). Негодные строки не валят
// весь ответ: они возвращаются списком с причиной.
storyRouter.post("/arcs/:id/clues/proposals", (req, res) => {
  const campaignId = req.body.campaign_id != null ? Number(req.body.campaign_id) : null;
  const graph = adventureClueGraph(Number(req.params.id), campaignId);
  if (!graph) return res.status(404).json({ error: "not found" });
  const list = parseProposals(String(req.body.answer ?? ""));
  if (!list) return res.status(400).json({ error: "в ответе не нашлось JSON со списком улик" });
  const secretIds = new Set(
    (
      db
        .prepare(`SELECT id FROM story_secrets WHERE arc_id IN (${graph.arc_ids.map(() => "?").join(",")})`)
        .all(...graph.arc_ids) as { id: number }[]
    ).map((r) => r.id)
  );
  const skipped: { index: number; reason: string }[] = [];
  let added = 0;
  db.transaction(() => {
    list.forEach((item, index) => {
      const it = (item ?? {}) as Record<string, unknown>;
      const from = parseLabel(it.from);
      const to = parseLabel(it.to);
      const text = String(it.text ?? "").trim().slice(0, 500);
      const node = from?.type === "scene" ? graph.nodes.get(from.id) : undefined;
      if (!node) return skipped.push({ index, reason: `нет узла «${String(it.from)}»` });
      if (!text) return skipped.push({ index, reason: "пустая улика" });
      const ok =
        to?.type === "scene" ? graph.nodes.has(to.id) && to.id !== from!.id : to?.type === "secret" && secretIds.has(to.id);
      if (!ok) return skipped.push({ index, reason: `нет цели «${String(it.to)}»` });
      const scene = resolveWritableScene(node.shown_id, null);
      if (!scene) return skipped.push({ index, reason: "узел недоступен" });
      const position =
        (db.prepare("SELECT MAX(position) AS m FROM story_clues WHERE scene_id = ?").get(scene.id) as { m: number | null })
          .m ?? -1;
      db.prepare(
        `INSERT INTO story_clues (arc_id, scene_id, text, how, target_type, target_id, position, proposed)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(scene.arc_id, scene.id, text, String(it.how ?? "").trim().slice(0, 300), to!.type, to!.id, position + 1);
      added++;
    });
  })();
  res.json({ added, skipped });
});

// Все предложенные приключения разом: принять или отклонить.
function proposedIds(arcId: number, campaignId: number | null): number[] | null {
  const graph = adventureClueGraph(arcId, campaignId);
  return graph ? graph.clues.filter((c) => c.proposed).map((c) => c.id) : null;
}
storyRouter.post("/arcs/:id/clues/proposals/accept", (req, res) => {
  const ids = proposedIds(Number(req.params.id), req.body.campaign_id != null ? Number(req.body.campaign_id) : null);
  if (!ids) return res.status(404).json({ error: "not found" });
  const accept = db.prepare("UPDATE story_clues SET proposed = 0 WHERE id = ?");
  db.transaction(() => ids.forEach((id) => accept.run(id)))();
  res.json({ accepted: ids.length });
});
storyRouter.delete("/arcs/:id/clues/proposals", (req, res) => {
  const ids = proposedIds(Number(req.params.id), req.query.campaign_id != null ? Number(req.query.campaign_id) : null);
  if (!ids) return res.status(404).json({ error: "not found" });
  const drop = db.prepare("DELETE FROM story_clues WHERE id = ?");
  db.transaction(() => ids.forEach((id) => drop.run(id)))();
  res.json({ rejected: ids.length });
});

// «Выводы» кампании (шаг 8): приключения-узлы и улики между ними.
storyRouter.get("/campaigns/:id/lines", (req, res) => {
  res.json(readLines(Number(req.params.id)));
});

storyRouter.put("/campaigns/:id/lines", (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare("SELECT id FROM campaigns WHERE id=? AND role='gm' AND archived_at IS NULL").get(id))
    return res.status(404).json({ error: "Кампания не найдена" });
  const result = updateLines(id,req.body);
  if ("error" in result) return res.status(result.status).json({error:result.error});
  res.json(result);
});

// Граф уже учитывает копии сцен, заготовки, лоток и отметки по оригиналу улики.
storyRouter.get("/campaigns/:id/line-clues", (req, res) => {
  const id = Number(req.params.id);
  const meetings = db.prepare("SELECT clue_id, marked_session_id FROM campaign_clue_state WHERE campaign_id=? AND found=1")
    .all(id) as {clue_id:number;marked_session_id:number|null}[];
  const byClue = new Map(meetings.map(m=>[m.clue_id,m.marked_session_id]));
  res.json(campaignAdventures(id).flatMap(a=>{
    const graph = adventureClueGraph(Number(a.id),id);
    return graph ? [...graph.clues,...graph.tray].filter(c=>!c.proposed).map(c=>({
      ...c, adventure_id:a.id, marked_session_id:byClue.get(c.root_id) ?? null
    })) : [];
  }));
});

storyRouter.get("/campaigns/:id/reveals", (req, res) => {
  if (!db.prepare("SELECT id FROM campaigns WHERE id = ?").get(req.params.id)) return res.status(404).json({ error: "not found" });
  res.json(campaignReveals(Number(req.params.id)));
});

storyRouter.get("/arcs/:id/clues", (req, res) => {
  const campaignId = req.query.campaign_id != null ? Number(req.query.campaign_id) : null;
  const graph = adventureClueGraph(Number(req.params.id), campaignId);
  if (!graph) return res.status(404).json({ error: "not found" });
  const counts = nodeCounts(graph);
  const arcPh = graph.arc_ids.map(() => "?").join(",");
  // «Посещён» (Q14): сцену отметили пройденной или запускали на Пульте
  // в сессии этой кампании. Обе отметки — по показанной строке.
  const visited = new Set<number>(
    campaignId != null
      ? (
          db
            .prepare(
              `${DONE_SCENES_SQL}
               UNION
               SELECT j.scene_id FROM session_scenes j JOIN sessions se ON se.id = j.session_id WHERE se.campaign_id = @c`
            )
            .all({ c: campaignId }) as { scene_id: number }[]
        ).map((r) => r.scene_id)
      : []
  );
  const nameOf = (id: number) => graph.nodes.get(id)?.name ?? "";
  res.json({
    root_arc_id: graph.root_arc_id,
    clues: graph.clues,
    tray: graph.tray,
    nodes: [...graph.nodes.values()].map((n) => ({
      ...n,
      ...counts.get(n.id),
      visited: visited.has(n.shown_id),
      passage_from: [...new Set(graph.passage_sources.get(n.id) ?? [])].map(nameOf),
    })),
    // Главы — группы списка выводов, в порядке приключения.
    chapters: db
      .prepare(`SELECT id, name FROM story_arcs WHERE id IN (${arcPh}) AND id != ? ORDER BY position, id`)
      .all(...graph.arc_ids, graph.root_arc_id),
    // Тайны приключения — цели понятийных улик (Q2); revealed — отметка кампании.
    secrets: db
      .prepare(
        `SELECT t.id, t.title, COALESCE(st.revealed, 0) AS revealed FROM story_secrets t
         LEFT JOIN campaign_secret_state st ON st.secret_id = t.id AND st.campaign_id = ?
         WHERE t.arc_id IN (${arcPh}) ORDER BY t.position, t.id`
      )
      .all(campaignId ?? -1, ...graph.arc_ids),
    // Уровень кампании (шаг 8): куда ещё могут вести улики и кто ведёт сюда.
    adventures: mapAdventures(graph.root_arc_id, campaignId)
      .filter((a) => a.id !== graph.root_arc_id)
      .map((a) => ({ id: a.id, name: a.name })),
    adventures_in: adventureCluesIn(graph.root_arc_id, campaignId),
  });
});
