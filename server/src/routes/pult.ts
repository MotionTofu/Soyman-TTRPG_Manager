import type { AuthedRequest } from "../services/auth";
import { draftFromPult } from "./entityRecords";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/db";

export const pultRouter = Router({ mergeParams: true });

type Meeting = { campaign_id: number; status: string; live_mode: string | null; live_started_at: string | null };
interface State {
  revision: number;
  document: string;
  paused_at: number | null;
  paused_ms: number;
  suspended: number;
  ended_at: number | null;
}
export function pultState(id: number) {
  return db.prepare("SELECT * FROM pult_state WHERE session_id=?").get(id) as State | undefined;
}
function ensure(id: number) {
  db.prepare("INSERT OR IGNORE INTO pult_state(session_id) VALUES (?)").run(id);
}
export function record(id: number, kind: string, text: string, visit = "") {
  db.prepare("INSERT INTO pult_events(session_id,created_at,kind,text,visit) VALUES (?,?,?,?,?)").run(
    id,
    Date.now(),
    kind,
    text,
    visit,
  );
}
export function startClock(id: number) {
  ensure(id);
  db.prepare(
    "UPDATE pult_state SET paused_ms=0,paused_at=NULL,suspended=0,ended_at=NULL,revision=revision+1 WHERE session_id=?",
  ).run(id);
  record(id, "Встреча", "Игра началась");
}
export function endClock(id: number) {
  ensure(id);
  const now = Date.now();
  db.prepare(
    `UPDATE pult_state SET paused_ms=paused_ms+MAX(0,?-COALESCE(paused_at,?)),
    ended_at=?,paused_at=NULL,suspended=0,revision=revision+1 WHERE session_id=?`,
  ).run(now, now, now, id);
  record(id, "Встреча", "Игра завершена");
}
function read(id: number) {
  const row = pultState(id);
  return {
    ...row,
    revision: row?.revision ?? 0,
    document: JSON.parse(row?.document ?? "{}"),
    events: db.prepare("SELECT * FROM pult_events WHERE session_id=? ORDER BY id").all(id),
    original: JSON.parse(
      (
        db.prepare("SELECT scenes FROM canvas_session_plans WHERE session_id=?").get(id) as
          { scenes: string } | undefined
      )?.scenes ?? "null",
    ),
  };
}

pultRouter.use((req, res, next) => {
  const id = Number((req.params as { id?: string }).id);
  const meeting = db
    .prepare(
      `SELECT s.campaign_id,s.status,s.live_mode,s.live_started_at FROM sessions s
    JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=? AND c.role='gm' AND s.archived_at IS NULL`,
    )
    .get(id);
  if (!meeting || (req as AuthedRequest).user?.role === "player")
    return res.status(403).json({ error: "Встреча недоступна" });
  res.locals.meeting = meeting;
  res.locals.sid = id;
  next();
});
pultRouter.get("/", (_req, res) => res.json(read(res.locals.sid)));

const str = z.string().max(20000),
  key = z.string().max(160);
const document = z
  .object({
    clocks: z.array(z.object({ name: str, value: z.int().nonnegative(), max: z.int().positive().max(100) })),
    cards: z.array(
      z.object({ id: key, name: str, kind: key, text: str, visit: key, done: z.boolean(), source: key.optional() }),
    ),
    stars: z.array(key),
    recap: str,
    next: str,
    carry: z.array(z.int()),
    reserve: z.array(z.int()),
    conflict: z.array(
      z.object({
        name: str,
        round: z.int(),
        active: z.boolean(),
        rows: z.array(z.object({ name: str, score: z.number(), state: str })),
        carry: z.boolean(),
      }),
    ),
    local: z.object({ id: key, after: z.int() }).nullable(),
    marks: z.record(key, str),
  })
  .strict();
const change = z.object({
  revision: z.int(),
  document,
  event: z.object({ kind: key, text: str, visit: key }).optional(),
  correction: z.boolean().optional(),
});
pultRouter.put("/", (req, res) => {
  const id = res.locals.sid,
    m: Meeting = res.locals.meeting;
  const parsed = change.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Проверьте поля записи Пульта" });
  const { revision, document, event, correction } = parsed.data;
  if (m.live_mode === "rehearsal" || (m.status !== "planned" && !correction))
    return res.status(409).json({ error: "Откройте исправление итогов" });
  if ((pultState(id)?.revision ?? 0) !== revision)
    return res
      .status(409)
      .json({ error: "Встреча изменилась в другом окне. Проверьте обновления и повторите действие." });
  db.transaction(() => {
    ensure(id);
    db.prepare("UPDATE pult_state SET document=?,revision=revision+1 WHERE session_id=?").run(
      JSON.stringify(document),
      id,
    );
    if (event) record(id, event.kind, event.text, event.visit);
  })();
  res.json(read(id));
});

pultRouter.post("/draft", (req, res) => {
  const id = res.locals.sid,
    m: Meeting = res.locals.meeting;
  const state = pultState(id);
  if (!state || state.revision !== req.body?.revision || m.live_mode === "rehearsal")
    return res.status(409).json({ error: "Обновите список изменений" });
  const data = document.parse(JSON.parse(state.document));
  const card = data.cards.find((x) => x.id === req.body?.card);
  if (!card || card.done || !["Мир", "Сюжет", "Партия", "Последствие"].includes(card.kind))
    return res.status(409).json({ error: "Эта запись уже разобрана или недоступна" });
  db.transaction(() => {
    const text = [card.kind, card.name, card.text].filter(Boolean).join(" · ");
    draftFromPult(m.campaign_id, id, text);
    card.done = true;
    db.prepare("UPDATE pult_state SET document=?,revision=revision+1 WHERE session_id=?").run(JSON.stringify(data), id);
    record(id, "Черновик", card.name, card.visit);
  })();
  res.json(read(id));
});

pultRouter.post("/clock", (req, res) => {
  const id = res.locals.sid,
    m: Meeting = res.locals.meeting;
  const state = pultState(id);
  const action = req.body?.action;
  if (
    (m.live_mode !== "live" && !state?.suspended) ||
    m.status !== "planned" ||
    !["resume", "pause", "suspend"].includes(action) ||
    (action === "resume" ? !state?.paused_at : state?.suspended || (action === "pause" && state?.paused_at))
  )
    return res.status(409).json({ error: "Проверьте состояние встречи" });
  if (
    action === "resume" &&
    db.prepare("SELECT 1 FROM sessions WHERE live_mode IS NOT NULL AND id<>? AND archived_at IS NULL").get(id)
  )
    return res.status(409).json({ error: "Сначала приостановите другую встречу" });
  const now = Date.now();
  db.transaction(() => {
    ensure(id);
    const pausedAt = state?.paused_at ?? now;
    const resume = action === "resume";
    db.prepare(
      "UPDATE pult_state SET paused_at=?,paused_ms=paused_ms+?,suspended=?,revision=revision+1 WHERE session_id=?",
    ).run(resume ? null : pausedAt, resume ? Math.max(0, now - pausedAt) : 0, Number(action === "suspend"), id);
    db.prepare("UPDATE sessions SET live_mode=? WHERE id=?").run(action === "suspend" ? null : "live", id);
    record(id, "Встреча", resume ? "Игра продолжена" : action === "pause" ? "Перерыв" : "Отложено до продолжения");
  })();
  res.json(read(id));
});

// Меняется только явка одного игрока. Суммы и прощённое остаются в журнале.
pultRouter.put("/attendance", (req, res) => {
  const id = res.locals.sid,
    m: Meeting = res.locals.meeting;
  const parsed = z.object({ player_id: z.int().positive(), attended: z.boolean() }).safeParse(req.body);
  if (
    !parsed.success ||
    m.status !== "planned" ||
    m.live_mode === "rehearsal" ||
    db.prepare("SELECT 1 FROM money_entries WHERE meeting=? AND kind='held'").get(id)
  )
    return res.status(409).json({ error: "Явка фиксируется в журнале встречи" });
  const { player_id, attended } = parsed.data;
  if (
    !db.prepare("SELECT 1 FROM session_attendance WHERE player_id=? AND session_id=?").get(player_id, id) &&
    !db.prepare("SELECT 1 FROM campaign_roster WHERE player_id=? AND campaign_id=?").get(player_id, m.campaign_id)
  )
    return res.status(400).json({ error: "Игрок не входит в состав встречи" });
  db.prepare(
    "INSERT INTO session_attendance(session_id,player_id,attended) VALUES(?,?,?) ON CONFLICT(session_id,player_id) DO UPDATE SET attended=excluded.attended",
  ).run(id, player_id, Number(attended));
  res.json({ attended });
});

const layout = z.object({
  revision: z.int(),
  document: z.object({ current: key, layouts: z.record(key, z.array(key).max(50)) }),
});
pultRouter
  .route("/settings/:device")
  .get((req, res) => {
    const row = db
      .prepare("SELECT revision,document FROM pult_settings WHERE owner=? AND campaign_id=? AND device=?")
      .get((req as AuthedRequest).user?.id ?? 0, res.locals.meeting.campaign_id, req.params.device) as
      { revision: number; document: string } | undefined;
    res.json(row ? { revision: row.revision, document: JSON.parse(row.document) } : { revision: 0, document: null });
  })
  .put((req, res) => {
    const parsed = layout.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Неверная раскладка" });
    const { document, revision } = parsed.data;
    const args = [(req as AuthedRequest).user?.id ?? 0, res.locals.meeting.campaign_id, req.params.device];
    const result =
      revision === 0
        ? db.prepare("INSERT OR IGNORE INTO pult_settings VALUES (?,?,?,1,?)").run(...args, JSON.stringify(document))
        : db
            .prepare(
              "UPDATE pult_settings SET document=?,revision=revision+1 WHERE owner=? AND campaign_id=? AND device=? AND revision=?",
            )
            .run(JSON.stringify(document), ...args, revision);
    if (!result.changes) return res.status(409).json({ error: "Раскладка уже изменена в другом окне" });
    res.json({ document, revision: revision + 1 });
  });
