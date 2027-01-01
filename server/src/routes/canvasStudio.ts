import { Router } from "express";
import { z } from "zod";
import { db } from "../db/db";
import { SESSION_NUMBER_SQL } from "../services/sessionNumber";
import { pultState } from "./pult";
import { launchScene } from "../story/stage";

export const studioRouter = Router();

// Ключи объектов исходных графов остаются ссылками. У локальной карточки
// свой ключ, поэтому даже одноимённая сцена не может заменить оригинал.
const id = z.int().positive();
const key = z
  .string()
  .regex(/^[a-zA-Z_][\w-]*:[\w:@.-]+$/)
  .max(170);
const point = z.object({ x: z.number(), y: z.number() });
const card = z.strictObject({
  id: key,
  type: z.string().min(1).max(60),
  name: z.string().max(512),
  text: z.string(),
  value: z.number().optional(),
  max: id.optional(),
  image: z
    .string()
    .regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/)
    .optional(),
  path: z.array(point).optional(),
  color: z.string().optional(),
  libraryKey: z.string().min(1).max(240).optional(),
  parent: key.optional(),
});
const edge = z.strictObject({
  id: key,
  a: key,
  b: key,
  kind: z.string().min(1),
  note: z.string(),
  shape: z.enum(["default", "step", "straight"]),
  effect: z.string().optional(),
});
const document = z.strictObject({
  kind: z.string().max(90),
  pinned: z.boolean(),
  cards: z.array(card),
  edges: z.array(edge),
  positions: z.record(key, point),
  hidden: z.array(key),
  folded: z.array(key),
  groups: z.record(key, key),
  sizes: z.record(key, z.enum(["small", "normal", "large"])),
  plan: z.array(key),
  session: id.nullable(),
  drafts: z.array(z.strictObject({ text: z.string(), session: id.nullable(), done: z.boolean() })),
  found: z.array(key),
  notes: z.record(key, z.string()),
});
export function parseWorkspace(value: unknown, campaign: number | null) {
  const parsed = document.safeParse(value);
  if (!parsed.success) return { error: "Проверьте данные карточек и связей" } as const;
  const d = parsed.data;
  if (new Set(d.cards.map(x => x.id)).size !== d.cards.length ||
      new Set(d.edges.map(e => e.id)).size !== d.edges.length || d.edges.some(e => e.a === e.b))
    return { error: "Повтор карточки или недопустимая связь" } as const;
  if (d.session && !db.prepare(
    "SELECT 1 FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=? AND s.campaign_id=? AND c.role='gm' AND s.archived_at IS NULL"
  ).get(d.session, campaign)) return { error: "Выберите встречу этой кампании" } as const;
  return { value: JSON.stringify(d) } as const;
}
const input = z.strictObject({ revision: z.int().nonnegative(), document: z.unknown() });
const scopeRe = /^(?:free|setting|campaign|arc):[1-9]\d*(?::[1-9]\d*)?$/;
function context(scope: string) {
  if (!scopeRe.test(scope)) return;
  const [type, raw, c] = scope.split(":");
  if (c && type !== "arc") return;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) return;
  if (type === "free") {
    const b = db
      .prepare(
        "SELECT owner_type, owner_id FROM canvas_boards WHERE scope_type='free' AND scope_id=? AND archived_at IS NULL",
      )
      .get(n) as { owner_type: string; owner_id: number } | undefined;
    if (!b) return;
    return { campaign: b.owner_type === "campaign" ? b.owner_id : null };
  }
  if (type === "arc") {
    const a = db.prepare("SELECT setting_id,campaign_id FROM story_arcs WHERE id=? AND archived_at IS NULL").get(n) as
      { setting_id: number; campaign_id: number | null } | undefined;
    if (!a || (a.campaign_id && a.campaign_id !== Number(c))) return;
    if (
      c &&
      !db
        .prepare("SELECT 1 FROM campaigns WHERE id=? AND setting_id=? AND archived_at IS NULL")
        .get(Number(c), a.setting_id)
    )
      return;
    return { campaign: Number(c) || null };
  }
  if (
    db
      .prepare(
        type === "campaign"
          ? "SELECT 1 FROM campaigns WHERE id=? AND archived_at IS NULL"
          : "SELECT 1 FROM settings WHERE id=? AND archived_at IS NULL",
      )
      .get(n)
  )
    return { campaign: type === "campaign" ? n : null };
}

studioRouter.get("/index", (_req, res) => {
  res.json(
    db
      .prepare(
        `SELECT scope,updated_at,revision,
    (SELECT a.name FROM story_arcs a WHERE a.id=CAST(substr(scope,5) AS INTEGER) AND a.archived_at IS NULL AND scope LIKE 'arc:%') AS arc_name,
    (SELECT a.setting_id FROM story_arcs a WHERE a.id=CAST(substr(scope,5) AS INTEGER) AND a.archived_at IS NULL AND scope LIKE 'arc:%') AS setting_id,
    json_extract(document,'$.kind') AS kind,
    json_extract(document,'$.pinned') AS pinned,json_extract(document,'$.session') AS session,
    json_array_length(document,'$.cards') AS count,
    (SELECT group_concat(json_extract(value,'$.name'),' ') FROM json_each(document,'$.cards')) AS titles
    FROM canvas_workspaces ORDER BY updated_at DESC`,
      )
      .all(),
  );
});
studioRouter.get("/boards/:scope", (req, res) => {
  if (!context(req.params.scope)) return res.status(404).json({ error: "Доска недоступна" });
  const row = db.prepare("SELECT revision,document FROM canvas_workspaces WHERE scope=?").get(req.params.scope) as
    { revision: number; document: string } | undefined;
  res.json(row ? { revision: row.revision, document: JSON.parse(row.document) } : { revision: 0, document: null });
});
studioRouter.put("/boards/:scope", (req, res) => {
  const scope = req.params.scope,
    ctx = context(scope);
  if (!ctx) return res.status(404).json({ error: "Доска недоступна" });
  const parsed = input.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Проверьте данные карточек и связей" });
  const { revision, document: d } = parsed.data;
  const { value, error } = parseWorkspace(d, ctx.campaign);
  if (!value) return res.status(400).json({ error });
  const updated =
    revision === 0
      ? db.prepare("INSERT OR IGNORE INTO canvas_workspaces(scope,revision,document) VALUES (?,1,?)").run(scope, value)
      : db
          .prepare(
            "UPDATE canvas_workspaces SET revision=revision+1,document=?,updated_at=datetime('now') WHERE scope=? AND revision=?",
          )
          .run(value, scope, revision);
  if (updated.changes !== 1)
    return res
      .status(409)
      .json({
        error: "Доска изменена в другом окне. Сохраните свою версию отдельной доской или перечитайте изменения.",
      });
  res.json({ revision: revision + 1 });
});
studioRouter.get("/next", (_req, res) => {
  res.json(
    db
      .prepare(
        `SELECT s.id,s.campaign_id,c.name,s.date,s.live_mode,${SESSION_NUMBER_SQL} AS number
 FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.archived_at IS NULL AND c.archived_at IS NULL AND c.role='gm'
 AND (s.live_mode='live' OR (s.status='planned' AND s.date>=date('now','localtime'))) ORDER BY CASE WHEN s.live_mode='live' THEN 0 ELSE 1 END,s.date,s.id LIMIT 1`,
      )
      .get() ?? null,
  );
});
studioRouter.get("/materials", (req, res) => {
  const campaign = Number(req.query.campaign) || null,
    setting = Number(req.query.setting) || null;
  const player = campaign && db.prepare("SELECT 1 FROM campaigns WHERE id=? AND role='player'").get(campaign);
  const sessions = campaign && !player
    ? db
        .prepare(
          `SELECT s.id,s.title,s.status,s.live_mode,s.date,${SESSION_NUMBER_SQL} AS number
    FROM sessions s WHERE s.campaign_id=? AND s.archived_at IS NULL ORDER BY s.date DESC,s.id DESC`,
        )
        .all(campaign)
    : [];
  const materials = db
    .prepare(
      `SELECT 'map:'||id AS id, name FROM maps WHERE archived_at IS NULL
    UNION ALL SELECT 'sound_set:'||id,name FROM sound_sets
    UNION ALL SELECT 'playlist:'||id,name FROM playlists
    UNION ALL SELECT 'bundle:'||id,name FROM canvas_bundles WHERE setting_id IS NULL OR setting_id=?
    UNION ALL SELECT 'resource:'||id,name FROM resources WHERE type<>'pdf_notes' AND archived_at IS NULL AND (scope='global' OR setting_id=? OR campaign_id=?)
    ORDER BY name`,
    )
    .all(setting, setting, campaign);
  const checks = setting && !player
    ? db
        .prepare(
          `SELECT k.id,k.what,k.difficulty,k.on_success,k.on_failure,s.id AS scene,
    o.id AS outcome,o.label,o.consequence,o.target_type,o.target_id
    FROM story_scenes s JOIN story_scene_checks k ON k.scene_id=COALESCE(s.library_scene_id,s.id)
    LEFT JOIN story_check_outcomes o ON o.check_id=k.id
    WHERE s.archived_at IS NULL AND s.setting_id=? AND (s.campaign_id=? OR (s.campaign_id IS NULL AND NOT EXISTS
    (SELECT 1 FROM story_scenes copy WHERE copy.source_scene_id=s.id AND copy.campaign_id=? AND copy.archived_at IS NULL)))
    ORDER BY k.position,o.position`,
        )
        .all(setting, campaign, campaign)
    : [];
  res.json({ sessions, materials, checks });
});
studioRouter.get("/meeting/:id", (req, res) => {
  const row = db.prepare("SELECT scenes FROM canvas_session_plans WHERE session_id=?").get(Number(req.params.id)) as
    { scenes: string } | undefined;
  res.json({ snapshot: row ? JSON.parse(row.scenes) : null });
});
// Как в Пульте, показ игрокам включается отдельной командой.
studioRouter.post("/meeting/:id/launch", (req, res) => {
  const session = Number(req.params.id),
    scene = Number(req.body?.scene_id);
  const valid = db
    .prepare(
      `SELECT 1 FROM sessions s JOIN campaigns c ON c.id=s.campaign_id
    JOIN story_scenes t ON t.setting_id=c.setting_id
    WHERE s.id=? AND c.role='gm' AND s.live_mode='live' AND s.archived_at IS NULL AND t.id=? AND t.archived_at IS NULL
    AND (t.campaign_id=c.id OR (t.campaign_id IS NULL AND NOT EXISTS (SELECT 1 FROM story_scenes copy WHERE copy.source_scene_id=t.id AND copy.campaign_id=c.id AND copy.archived_at IS NULL)))`,
    )
    .get(session, scene);
  if (!valid || pultState(session)?.paused_at) return res.status(400).json({ error: "Нужна идущая встреча и доступная сцена этой кампании" });
  res.json(launchScene(session, scene, false));
});
