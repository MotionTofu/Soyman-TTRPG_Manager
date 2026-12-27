import { z } from "zod";
import { db } from "../db/db";

const id = z.int().refine((n) => n !== 0);
const text = z.string();
const line = z
  .strictObject({
    // Положительный ключ — ссылка на story_secrets, отрицательный — своя линия.
    id,
    status: z.int().min(0).max(4),
    title: text.optional(),
    now: text.optional(),
    details: z.array(text).max(7).optional(),
    refs: z.array(z.string().regex(/^[ahsmct]:[1-9]\d*$/)).optional(),
    hooks: z.array(text).optional(),
    log: z.array(z.strictObject({ session: z.int().positive().nullable(), text })).optional(),
  })
  .refine((l) => l.id > 0 || !!l.title?.trim());
const schema = z.strictObject({
  revision: z.int().nonnegative(),
  entries: z.array(line),
  order: z.array(id),
  pairs: z.array(z.tuple([id, id, text])),
});
type Document = z.infer<typeof schema>;

export function readLines(campaign: number): Document {
  const row = db.prepare("SELECT document, revision FROM campaign_story_lines WHERE campaign_id=?").get(campaign) as
    { document: string; revision: number } | undefined;
  if (!row) return { revision: 0, entries: [], order: [], pairs: [] };
  // При повреждённом документе не заменяем его пустым.
  return schema.parse({ ...JSON.parse(row.document), revision: row.revision });
}

function save(campaign: number, { revision, ...document }: Document) {
  db.prepare(
    `INSERT INTO campaign_story_lines(campaign_id, revision, document) VALUES (?,?,?)
    ON CONFLICT(campaign_id) DO UPDATE SET revision=excluded.revision, document=excluded.document`,
  ).run(campaign, revision + 1, JSON.stringify(document));
  return { ...document, revision: revision + 1 };
}

export function validMeeting(campaign: number, session: unknown) {
  return (
    session == null ||
    (Number.isSafeInteger(session) &&
      !!db
        .prepare("SELECT 1 FROM sessions WHERE id=? AND campaign_id=? AND archived_at IS NULL")
        .get(session, campaign))
  );
}

// Снимок прежнего состояния до первого переключения «Раскрыта» (в том числе с пульта).
export function rememberThread(campaign: number, secret: number) {
  const source = db
    .prepare(
      `SELECT coalesce(st.revealed,0) AS done FROM story_secrets s
    LEFT JOIN campaign_secret_state st ON st.secret_id=s.id AND st.campaign_id=?
    WHERE s.id=? AND s.kind='thread' AND (s.campaign_id=? OR s.campaign_id IS NULL)`,
    )
    .get(campaign, secret, campaign) as { done: number } | undefined;
  if (!source) return;
  const doc = readLines(campaign);
  if (!doc.entries.some((x) => x.id === secret)) {
    doc.entries.push({ id: secret, status: source.done ? 3 : 0 });
    save(campaign, doc);
  }
}

export function updateLines(campaign: number, value: unknown) {
  return db.transaction(() => {
    const parsed = schema.safeParse(value);
    const invalid = { error: "Проверьте данные линий и выбранную сессию.", status: 400 };
    if (!parsed.success) return invalid;
    const next = parsed.data;
    const prev = readLines(campaign);
    if (prev.revision !== next.revision)
      return {
        status: 409,
        error: "Сюжет изменился в другом окне. Обновите страницу и повторите правку.",
      };
    const threads = db
      .prepare(
        `SELECT s.id FROM story_secrets s WHERE s.kind='thread' AND
    (s.campaign_id=? OR (s.campaign_id IS NULL AND s.arc_id IN
      (SELECT arc_id FROM campaign_adventures WHERE campaign_id=? UNION
       SELECT a.id FROM story_arcs a JOIN campaigns c ON c.setting_id=a.setting_id WHERE c.id=? AND a.is_default=1)))`,
      )
      .all(campaign, campaign, campaign) as { id: number }[];
    const known = new Set([
      ...threads.map((t) => t.id),
      ...prev.entries.map((l) => l.id),
      ...prev.order,
      ...prev.pairs.flatMap(([a, b]) => [a, b]),
    ]);
    const ids = new Set(next.entries.map((l) => l.id));
    if (ids.size !== next.entries.length || prev.entries.some((l) => !ids.has(l.id))) return invalid;
    const old = new Map(prev.entries.map((l) => [l.id, l]));
    for (const l of next.entries) {
      if (l.id > 0 && !known.has(l.id)) return invalid;
      known.add(l.id);
      const before = old.get(l.id)?.log ?? [];
      const after = l.log ?? [];
      if (before.some((e, i) => e.text !== after[i]?.text || e.session !== after[i]?.session)) return invalid;
      for (const entry of after.slice(before.length)) if (!validMeeting(campaign, entry.session)) return invalid;
    }
    if (
      new Set(next.order).size !== next.order.length ||
      next.order.some((n) => !known.has(n)) ||
      next.pairs.some(([a, b]) => a === b || !known.has(a) || !known.has(b))
    )
      return invalid;
    return save(campaign, next);
  })();
}
