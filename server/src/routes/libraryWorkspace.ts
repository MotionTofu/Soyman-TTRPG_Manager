import { Router } from "express";
import { z } from "zod";
import { db } from "../db/db";
import type { AuthedRequest } from "../services/auth";

const key = z
  .string()
  .min(1)
  .max(240)
  .refine((k) => !["__proto__", "prototype", "constructor"].includes(k));
const text = z.string().max(50000),
  title = z.string().max(240),
  keys = z.array(key).max(10000);
export const cardSnapshot = z
  .object({
    key,
    version: z.int().nonnegative(),
    source: title.optional(),
    page: z.int().positive().optional(),
    blocks: z
      .array(z.object({ id: key, kind: title, label: title, value: text }).strict())
      .max(250)
      .optional(),
  })
  .strict();
const card = cardSnapshot.extend({
  name: title.min(1),
  kind: title.min(1),
  text,
  url: z.string().max(4096).optional(),
  color: title.optional(),
  comment: text.optional(),
  archived: z.boolean().optional(),
});
const filter = z
  .object({
    q: title,
    kind: title,
    tags: title,
    mode: title,
    scope: title.optional(),
    only: z.boolean().optional(),
    fav: z.boolean().optional(),
  })
  .strict();
const settings = z
  .object({
    tags: keys.optional(),
    shelf: z.number().int().nullable().optional(),
    fav: z.boolean().optional(),
    alias: title.optional(),
    scope: title.optional(),
    kind: title.optional(),
    files: keys.optional(),
  })
  .strict();
const collection = z
  .object({
    id: key,
    name: title.min(1),
    mode: title,
    ids: keys,
    exclude: keys,
    done: keys,
    filter,
    comments: z.record(key, text),
    sections: keys,
    section: z.record(key, title),
    archived: z.boolean().optional(),
    pinned: z.boolean().optional(),
  })
  .strict();
const layout = z
  .object({
    name: title.min(1),
    blocks: z
      .array(
        z
          .object({
            name: title,
            width: z.int().min(1).max(6),
            count: z.int().min(1).max(100),
            title,
            source: title,
            view: title,
            query: title,
          })
          .strict(),
      )
      .max(80),
  })
  .strict();
const workspace = z
  .object({
    cards: z.array(card).max(10000),
    meta: z.record(key, settings),
    quick: keys,
    queue: keys,
    inbox: keys,
    recent: keys,
    sets: z.array(collection),
    searches: z.array(filter.extend({ name: title })),
    layouts: z.array(layout).min(1),
    layout: z.int().nonnegative(),
    scope: title,
    view: title,
    session: z.int().nullable(),
    memo: text,
    compare: keys,
  })
  .strict();
type Workspace = z.infer<typeof workspace>;
function read(id: number) {
  const row = db.prepare("SELECT revision,document FROM library_workspaces WHERE user_id=?").get(id) as
    { revision: number; document: string } | undefined;
  return { revision: row?.revision ?? 0, document: row ? (JSON.parse(row.document) as Workspace) : null };
}
export const workspaceRouter = Router();
workspaceRouter.get("/", (req: AuthedRequest, res) => res.json(read(req.user!.id)));
workspaceRouter.get("/sources", (req: AuthedRequest, res) => {
  const user = req.user!.id;
  const notes = db
    .prepare(
      `SELECT 'pdf:'||n.id as id,b.key as source,n.page_number as page,n.quote,n.body,n.updated_at FROM pdf_notes n JOIN library_books b ON b.source_type='resource' AND b.source_id=n.resource_id WHERE n.author_user_id=?
 UNION ALL SELECT 'md:'||n.id,b.key,NULL,n.quote,n.body,n.updated_at FROM library_annotations n JOIN library_books b ON b.source_type='resource' AND b.source_id=n.resource_id WHERE n.author_user_id=?
 UNION ALL SELECT 'article:'||n.id,b.key,NULL,n.quote,n.body,n.updated_at FROM mastering_annotations n JOIN library_books b ON b.source_type='mastering' AND b.source_id=n.book_id WHERE n.author_user_id=? ORDER BY updated_at DESC`,
    )
    .all(user, user, user);
  const meetings = db
    .prepare(
      `SELECT s.id,s.title,s.date,s.status,s.live_mode,s.campaign_id,c.name AS campaign FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.archived_at IS NULL AND c.archived_at IS NULL AND c.role='gm' AND s.status IN ('planned','held') ORDER BY s.live_mode IS NOT NULL DESC,s.status='planned' DESC,CASE WHEN s.status='planned' THEN s.date END,s.date DESC,s.id`,
    )
    .all();
  const adventures = db
    .prepare(
      `SELECT a.id,a.name,s.name AS setting FROM story_arcs a
       JOIN settings s ON s.id=a.setting_id
       WHERE a.archived_at IS NULL AND s.archived_at IS NULL AND a.campaign_id IS NULL
       ORDER BY s.name,a.position,a.id`,
    )
    .all();
  res.json({ notes, meetings, adventures });
});
workspaceRouter.get("/find", (req: AuthedRequest, res) => {
  const q = String(req.query.q || "")
    .trim()
    .toLocaleLowerCase("ru");
  if (q.length < 2 || q.length > 240) return res.json([]);
  const rows = db
    .prepare(
      `SELECT b.key FROM library_books b JOIN mastering_notes m ON b.source_type='mastering' AND m.id=b.source_id WHERE m.archived_at IS NULL AND instr(lower_u(m.content),?)>0
 UNION ALL SELECT b.key FROM library_books b JOIN workbook_instances w ON b.source_type='workbook' AND w.id=b.source_id WHERE w.author_user_id=? AND w.archived_at IS NULL AND instr(lower_u(w.answers_json),?)>0`,
    )
    .all(q, req.user!.id, q) as { key: string }[];
  res.json(rows.map((x) => x.key));
});
workspaceRouter.get("/versions/:key", (req: AuthedRequest, res) => {
  const rows = db
    .prepare("SELECT snapshot FROM library_card_versions WHERE user_id=? AND card_key=? ORDER BY version DESC")
    .all(req.user!.id, req.params.key) as { snapshot: string }[];
  res.json(rows.map((x) => JSON.parse(x.snapshot)));
});
workspaceRouter.put("/", (req: AuthedRequest, res) => {
  const user = req.user!.id,
    body = z.object({ revision: z.int().nonnegative(), document: workspace }).safeParse(req.body);
  if (!body.success || body.data.document.layout >= body.data.document.layouts.length)
    return res.status(400).json({ error: "Проверьте поля и длину записей Библиотеки" });
  const { revision, document } = body.data;
  const next = db
    .transaction(() => {
      const old = read(user);
      if (old.revision !== revision) return null;
      const cards = new Map(document.cards.map((c) => [c.key, c]));
      if (cards.size !== document.cards.length || old.document?.cards.some((c) => !cards.has(c.key))) return null;
      const previous = new Map(old.document?.cards.map((c) => [c.key, c]));
      for (const c of document.cards) if (c.version !== (previous.get(c.key)?.version ?? 0)) return null;
      const insert = db.prepare("INSERT INTO library_card_versions(user_id,card_key,version,snapshot) VALUES(?,?,?,?)");
      for (const c of document.cards) {
        if (JSON.stringify(previous.get(c.key)) === JSON.stringify(c)) continue;
        c.version++;
        insert.run(user, c.key, c.version, JSON.stringify(c));
      }
      db.prepare(
        `INSERT INTO library_workspaces(user_id,revision,document) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,document=excluded.document`,
      ).run(user, revision + 1, JSON.stringify(document));
      return { revision: revision + 1, document };
    })
    .immediate();
  if (!next)
    return res
      .status(409)
      .json({ error: "Библиотека изменилась в другом окне. Обновите данные и повторите сохранение." });
  res.json(next);
});
