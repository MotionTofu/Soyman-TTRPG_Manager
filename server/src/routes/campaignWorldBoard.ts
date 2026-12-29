import { Router } from "express";
import { z } from "zod";
import { CAMPAIGN_ENTITY_STATES } from "@soyman/shared";
import { db } from "../db/db";
import { readLines, validMeeting } from "../services/campaignLines";
import { requireKind } from "../db/entityKinds";

const id = z.int().positive();
const line = z.int().refine((n) => n !== 0);
const kind = z.enum(["location", "community", "being", "artifact", "entry"]);
const card = z.strictObject({ name: z.string().trim().min(1), description: z.string(), type: kind });
const key = z.string().regex(/^(location|community|being|artifact|entry|local):[1-9]\d*$/);
const schema = z.strictObject({
  local: z.record(z.string().regex(/^[1-9]\d*$/), card),
  entries: z.array(id),
  pins: z.array(key),
  links: z.record(key, z.array(line)),
  states: z.record(key, z.string()),
});
type Board = z.infer<typeof schema>;
const input = z.strictObject({
  revision: z.int().nonnegative(),
  change: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("local"), id: id.optional(), card }),
    z.strictObject({ kind: z.literal("entries"), ids: z.array(id).min(1) }),
    z.strictObject({ kind: z.literal("pins"), pins: z.array(key) }),
    z.strictObject({ kind: z.literal("links"), key, lines: z.array(line) }),
    z.strictObject({ kind: z.literal("state"), key, state: z.string(), note: z.string(), session: id.nullable() }),
  ]),
});
const invalid = { status: 400, error: "Проверьте объект, линию или встречу этой кампании." };
const conflict = { status: 409, error: "Мир уже изменён в другом окне. Обновите данные и повторите действие." };
function read(campaign: number) {
  const row = db.prepare("SELECT document,revision FROM campaign_world_board WHERE campaign_id=?").get(campaign) as
    { document: string; revision: number } | undefined;
  return {
    revision: row?.revision ?? 0,
    ...schema.parse(row ? JSON.parse(row.document) : { local: {}, entries: [], pins: [], links: {}, states: {} }),
  };
}
function article(campaign: number, id: number) {
  return db
    .prepare(
      "SELECT e.title FROM setting_entries e JOIN campaigns c ON c.setting_id=e.setting_id WHERE c.id=? AND e.id=? AND e.category<>'notes'",
    )
    .get(campaign, id) as { title: string } | undefined;
}
function extra(campaign: number, doc: Board, ref: string) {
  const [type, n] = ref.split(":");
  if (type === "local") return doc.local[n];
  if (type === "entry" && doc.entries.includes(+n)) {
    const entry = article(campaign, +n);
    if (entry) return { type: "entry" as const, name: entry.title || "Без названия" };
  }
}
// Новые объекты пользуются общим журналом записей кампании. Графа определяет
// их устойчивый адрес, в том числе в «Итогах» и в истории замен.
export function worldRecordName(campaign: number, aspect: string) {
  const match = /^world(?:-state)?:((?:local|entry):[1-9]\d*)$/.exec(aspect);
  if (!match) return;
  return extra(campaign, read(campaign), match[1])?.name;
}
function exists(campaign: number, doc: Board, ref: string) {
  const [type, n] = ref.split(":");
  if (type === "entry" || type === "local") return !!extra(campaign, doc, ref);
  const { table } = requireKind(type);
  return !!db
    .prepare(
      `SELECT 1 FROM participations p JOIN ${table} e ON e.id=p.entity_id JOIN campaigns c ON c.id=p.context_id
 WHERE p.context_type='campaign' AND c.id=? AND p.entity_type=? AND p.entity_id=? AND e.archived_at IS NULL AND e.setting_id=c.setting_id`,
    )
    .get(campaign, type, +n);
}
function ownsLine(campaign: number, n: number) {
  if (n < 0) return readLines(campaign).entries.some((l) => l.id === n);
  return !!db
    .prepare(
      `SELECT 1 FROM story_secrets s WHERE s.kind='thread' AND s.id=? AND
 (s.campaign_id=? OR (s.campaign_id IS NULL AND s.arc_id IN
 (SELECT arc_id FROM campaign_adventures WHERE campaign_id=? UNION
 SELECT a.id FROM story_arcs a JOIN campaigns c ON c.setting_id=a.setting_id WHERE c.id=? AND a.is_default=1)))`,
    )
    .get(n, campaign, campaign, campaign);
}
const entryStates = [
  { key: "base", label: "как в сеттинге" },
  { key: "detail", label: "уточнение" },
  { key: "exception", label: "исключение" },
  { key: "refuted", label: "опровергнуто" },
];
function apply(campaign: number, { revision, change: c }: z.infer<typeof input>) {
  const { revision: current, ...doc } = read(campaign);
  if (current !== revision) return conflict;
  switch (c.kind) {
    case "local": {
      const n = c.id ?? Object.keys(doc.local).length + 1;
      if (c.id && doc.local[n]?.type !== c.card.type) return invalid;
      doc.local[n] = c.card;
      break;
    }
    case "entries":
      if (!c.ids.every((n) => article(campaign, n))) return invalid;
      doc.entries = [...new Set([...doc.entries, ...c.ids])];
      break;
    case "pins":
      if (!c.pins.every((k) => exists(campaign, doc, k))) return invalid;
      doc.pins = [...new Set([...doc.pins.filter((k) => !exists(campaign, doc, k)), ...c.pins])];
      break;
    case "links":
      if (!exists(campaign, doc, c.key) || !c.lines.every((n) => ownsLine(campaign, n))) return invalid;
      doc.links[c.key] = [...new Set([...(doc.links[c.key] ?? []).filter((n) => !ownsLine(campaign, n)), ...c.lines])];
      break;
    case "state": {
      const obj = extra(campaign, doc, c.key);
      if (!obj || !validMeeting(campaign, c.session)) return invalid;
      const states = obj.type === "entry" ? entryStates : CAMPAIGN_ENTITY_STATES[obj.type];
      const before = states.find((s) => s.key === doc.states[c.key]) ?? states[0],
        after = states.find((s) => s.key === c.state);
      if (!after || after.key === before.key) return invalid;
      const text = before.label + " → " + after.label + (c.note.trim() ? " · " + c.note.trim() : "");
      db.prepare(
        `INSERT INTO entity_records(campaign_id,owner_type,owner_id,aspect,text,status,certainty,known_to,session_id)
 VALUES(?,'campaign',?,?,?,'established','known','gm',?)`,
      ).run(campaign, campaign, "world-state:" + c.key, text, c.session);
      doc.states[c.key] = after.key;
      break;
    }
  }
  db.prepare(
    `INSERT INTO campaign_world_board(campaign_id,revision,document) VALUES(?,?,?)
 ON CONFLICT(campaign_id) DO UPDATE SET revision=excluded.revision,document=excluded.document`,
  ).run(campaign, revision + 1, JSON.stringify(doc));
  return { revision: revision + 1, ...doc };
}
export const worldBoardRouter = Router();
worldBoardRouter
  .route("/campaigns/:id/world-board")
  .all((req, res, next) => {
    if (
      !db.prepare("SELECT 1 FROM campaigns WHERE id=? AND role='gm' AND archived_at IS NULL").get(Number(req.params.id))
    )
      return res.status(404).json({ error: "Кампания не найдена" });
    next();
  })
  .get((req, res) => res.json(read(Number(req.params.id))))
  .put((req, res) => {
    const parsed = input.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: invalid.error });
    const result = db.transaction(apply).immediate(Number(req.params.id), parsed.data);
    if ("error" in result) return res.status(result.status).json({ error: result.error });
    res.json(result);
  });

export { read as readWorldLinks, apply as applyWorldLinks };
