import { parseSessionPassport, serializeSessionPassport } from "../services/settingWorld";
import { Router } from "express";
import { z } from "zod";
import { calendarDay, clockTime } from "@soyman/shared";
import { db } from "../db/db";
import type { AuthedRequest } from "../services/auth";
import { pultState } from "./pult";

export const sessionProfile = Router({ mergeParams: true });
const text = z.string().max(50000),
  key = z.string().max(260),
  id = z.int().positive(),
  lines = z.array(text).max(2000);
const guest = z.object({ name: key, hero: key, attended: z.boolean(), reply: key, comment: text });
import { cardSnapshot } from "./libraryWorkspace";
const material = z.object({
  library: cardSnapshot.optional(),
  name: key,
  text,
  kind: key,
  scenes: lines,
  pinned: z.boolean(),
  ready: z.boolean(),
  hidden: z.boolean(),
  shown: z.boolean().optional(),
});
const person = z.object({ reply: key, comment: text, hero: key, attended: z.boolean().optional() });
const fields = z
  .object({
    focus: lines,
    secret: text,
    answers: z.record(key, text),
    source: z.union([id, z.literal(0), z.literal(-1)]),
    stop: text,
    proposals: lines,
    accepted: lines,
    publicDraft: text,
    people: z.record(key, person),
    guests: z.array(guest),
    materials: z.record(key, material),
    duration: z.int().min(0).max(1440),
    actualMinutes: z.int().min(0).max(100000),
    format: key,
    place: text,
    message: text,
    label: key,
    series: key,
    reason: text,
    corrections: z.record(key, text),
    cover: z.string().max(2000),
    hiddenScenes: lines,
    review: z.record(key, key),
  })
  .partial()
  .strict();
export const initialProfile = z
  .object({ title: key, format: key, place: text, duration: z.int().min(0).max(1440), message: text, series: key })
  .strict();
export function createProfile(id: number, input: z.infer<typeof initialProfile>) {
  const { title, ...document } = input;
  if (title) db.prepare("UPDATE sessions SET title=? WHERE id=?").run(title, id);
  saveSessionProfile(id, document);
}
const schedule = z.object({
  date: z.string().refine((v) => calendarDay(v)),
  time: z
    .string()
    .nullable()
    .refine((v) => clockTime(v)),
  title: key,
  action: z.enum(["save", "cancel", "waiting", "restore"]),
  reason: text,
  scope: z.enum(["one", "later", "all"]).optional(),
  expectedDate: z.string(),
  expectedStatus: key,
  expectedTime: z.string().nullable(),
});
const base = z.object({ title: key.nullable(), idea_notes: z.string(), passport: z.record(key, z.string()) });
const edit = z.object({
  revision: z.int(),
  patch: fields,
  schedule: schedule.optional(),
  passport: z.object({ expected: base, values: base }).optional(),
  presence: z.array(z.object({ player: id, attended: z.boolean(), expected: z.boolean() })).optional(),
});
type Profile = z.infer<typeof fields> & { history?: string[]; external?: boolean; snapshot?: unknown };
interface Row {
  idea_notes: string;
  passport: string;
  id: number;
  date: string;
  start_time: string | null;
  status: string;
  campaign_id: number;
  live_mode: string | null;
  title: string | null;
  archived_at: string | null;
  role: string;
}
export function readSessionProfile(sid: number) {
  const row = db.prepare("SELECT revision, document FROM session_profiles WHERE session_id=?").get(sid) as
    { revision: number; document: string } | undefined;
  return { revision: row?.revision ?? 0, document: JSON.parse(row?.document || "{}") as Profile };
}
export function saveSessionProfile(sid: number, document: Profile) {
  db.prepare(
    `INSERT INTO session_profiles(session_id,revision,document) VALUES(?,1,?)
 ON CONFLICT(session_id) DO UPDATE SET revision=revision+1,document=excluded.document`,
  ).run(sid, JSON.stringify(document));
}
export function flagExternal(sid: number) {
  const { document } = readSessionProfile(sid);
  saveSessionProfile(sid, { ...document, external: true });
}
export function snapshotPlan(sid: number) {
  const { document } = readSessionProfile(sid);
  if (document.snapshot) return;
  const p = JSON.parse(pultState(sid)?.document || "{}");
  const local = (p.cards ?? [])
    .filter((x: { kind: string }) => x.kind === "Сцена")
    .map((x: { id: string; name: string }) => ({ id: x.id, name: x.name }));
  saveSessionProfile(sid, {
    ...document,
    snapshot: { local, reserve: p.reserve ?? [], order: p.marks?.order ?? "", extra: p.marks?.planLayout ?? "" },
  });
}
function publication(sid: number) {
  const row = db.prepare("SELECT * FROM session_publications WHERE session_id=?").get(sid) as
    { recap: string; materials: string; revision: number } | undefined;
  return { recap: row?.recap ?? "", materials: JSON.parse(row?.materials ?? "[]"), revision: row?.revision ?? 0 };
}
sessionProfile.use((req, res, next) => {
  const sid = Number((req.params as { id?: string }).id);
  const row = db
    .prepare("SELECT s.*, c.role FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=?")
    .get(sid) as Row | undefined;
  if (!row || row.role !== "gm" || (req as AuthedRequest).user?.role === "player")
    return res.status(403).json({ error: "Встреча недоступна" });
  if (row.archived_at && req.method !== "GET") return res.status(409).json({ error: "Сначала восстановите встречу" });
  res.locals.row = row;
  next();
});
sessionProfile.get("/", (_, res) => {
  const row: Row = res.locals.row;
  res.json({ ...readSessionProfile(row.id), publication: publication(row.id) });
});
// Только готовый снимок. Ссылок на файлы, идентификаторов источников и заметок в нём нет.
const design = z.object({
  paper: z.enum(["letter", "type", "news"]),
  images: z.array(z.string().max(1500000).regex(/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/)).max(12),
}).strict();
sessionProfile.put("/publication", (req, res) => {
  const parsed = z
    .object({ revision: z.int(), recap: text, materials: z.array(z.object({ id: key, name: key, text, design: design.optional() }).strict()) })
    .strict()
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Проверьте содержимое публикации" });
  const row: Row = res.locals.row;
  const p = parsed.data;
  if (publication(row.id).revision !== p.revision)
    return res.status(409).json({ error: "Публикация изменилась. Обновите страницу" });
  db.prepare(
    `INSERT INTO session_publications(session_id,revision,recap,materials) VALUES (?,1,?,?)
 ON CONFLICT(session_id) DO UPDATE SET revision=revision+1,recap=excluded.recap,materials=excluded.materials`,
  ).run(row.id, p.recap, JSON.stringify(p.materials));
  res.json(publication(row.id));
});
sessionProfile.put("/", (req, res) => {
  const parsed = edit.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Проверьте поля профиля встречи" });
  const { patch, revision, schedule: s } = parsed.data,
    row: Row = res.locals.row;
  const old = readSessionProfile(row.id);
  const conflict = (error: string) => res.status(409).json({ error });
  if (old.revision !== revision) return conflict("Встреча изменилась в другом окне. Обновите страницу");
  if (
    patch.source &&
    patch.source > 0 &&
    !db
      .prepare(
        "SELECT 1 FROM sessions WHERE id=? AND campaign_id=? AND id<>? AND status='held' AND archived_at IS NULL",
      )
      .get(patch.source, row.campaign_id, row.id)
  )
    return conflict("Выберите сыгранную встречу этой кампании");
  const { passport, presence } = parsed.data;
  if (passport) {
    const { expected } = passport;
    if (
      expected.title !== row.title ||
      expected.idea_notes !== (row.idea_notes ?? "") ||
      serializeSessionPassport(expected.passport) !== serializeSessionPassport(parseSessionPassport(row.passport))
    )
      return conflict("Паспорт изменился. Обновите страницу");
  }
  if (presence?.length) {
    if (
      row.status !== "planned" ||
      row.live_mode === "rehearsal" ||
      db.prepare("SELECT 1 FROM money_entries WHERE kind='held' AND meeting=?").get(row.id)
    )
      return conflict("Явка уже зафиксирована");
    for (const x of presence) {
      const current = db
        .prepare(
          "SELECT COALESCE(a.attended,0) FROM campaign_roster r LEFT JOIN session_attendance a ON a.session_id=? AND a.player_id=r.player_id WHERE r.campaign_id=? AND r.player_id=?",
        )
        .pluck()
        .get(row.id, row.campaign_id, x.player);
      if (current !== Number(x.expected)) return conflict("Состав или явка изменились. Обновите страницу");
    }
  }
  const document = { ...old.document, ...patch };
  if (s) {
    if (s.expectedDate !== row.date || s.expectedStatus !== row.status || s.expectedTime !== row.start_time)
      return conflict("Расписание уже изменилось");
    if (
      row.live_mode ||
      pultState(row.id)?.suspended ||
      row.status === "held" ||
      db.prepare("SELECT 1 FROM money_entries WHERE meeting=? AND kind='held'").get(row.id)
    )
      return conflict("Нельзя перенести начатую или проведённую встречу");
    if (s.action === "save" && row.status !== "planned") return conflict("Сначала восстановите встречу");
  }
  db.transaction(() => {
    if (passport) {
      const { values: v, expected } = passport;
      db.prepare("UPDATE sessions SET title=?,idea_notes=?,passport=? WHERE id=?").run(
        v.title,
        v.idea_notes,
        JSON.stringify(v.passport) === JSON.stringify(expected.passport)
          ? row.passport
          : serializeSessionPassport(v.passport),
        row.id,
      );
    }
    for (const x of presence ?? []) {
      db.prepare(
        "INSERT INTO session_attendance(session_id,player_id,attended) VALUES(?,?,?) ON CONFLICT(session_id,player_id) DO UPDATE SET attended=excluded.attended",
      ).run(row.id, x.player, Number(x.attended));
    }
    if (s) {
      const status = s.action === "cancel" ? "cancelled" : s.action === "waiting" ? "waiting" : "planned";
      const affected = [row];
      if (s.scope && s.scope !== "one" && s.action === "save" && old.document.series) {
        const rows = db
          .prepare(
            `SELECT s.* FROM sessions s JOIN session_profiles p ON p.session_id=s.id
 WHERE s.campaign_id=? AND s.id<>? AND s.status='planned' AND s.live_mode IS NULL AND s.archived_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM money_entries e WHERE e.meeting=s.id AND e.kind='held') AND json_extract(p.document,'$.series')=? AND s.date>=? AND NOT EXISTS(SELECT 1 FROM pult_state u WHERE u.session_id=s.id AND u.suspended=1)`,
          )
          .all(row.campaign_id, row.id, old.document.series, s.scope === "later" ? row.date : "") as Row[];
        affected.push(...rows);
      }
      for (const r of affected) {
        const date =
          status !== "planned"
            ? r.date
            : new Date(Date.parse(r.date) + Date.parse(s.date) - Date.parse(row.date)).toISOString().slice(0, 10);
        const doc = r === row ? document : readSessionProfile(r.id).document;
        const label =
          status === "waiting" ? "Без даты" : status === "cancelled" ? "Отмена" : date + " " + (s.time ?? "");
        doc.history = [...(doc.history ?? []), r.date + " " + (r.start_time ?? "") + " → " + label + " " + s.reason];
        db.prepare("UPDATE sessions SET status=?,date=?,start_time=?,title=? WHERE id=?").run(
          status,
          date,
          s.time,
          r === row ? s.title || null : r.title,
          r.id,
        );
        if (r !== row) saveSessionProfile(r.id, doc);
      }
    }
    saveSessionProfile(row.id, document);
  }).immediate();
  res.json({ ...readSessionProfile(row.id), publication: publication(row.id) });
});
