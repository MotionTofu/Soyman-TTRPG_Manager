import type { AuthedRequest } from "../services/auth";
import { active, agreeSeat, book, capture, LedgerError, meetingPrice } from "../services/ledger";
import { calendarDay, clockTime, commandKey, currencyTotal } from "@soyman/shared";
import { pultState } from "./pult";
import { Router } from "express";
import { assertPlayerDisplayOwner, publishSessionDisplay } from "../services/playerDisplay";
import { CutsceneRequestError } from "../services/cutsceneErrors";
import { collectCutsceneMedia } from "../services/cutsceneMedia";
import { battleInfo, carryBattle, closeBattle, closeBattleSilently, openBattle, pullPendingBattle, sessionBattles } from "../services/battles";
import { sessionEvents } from "../services/chronicle";
import { db } from "../db/db";
import { createProfile, initialProfile, sessionProfile, flagExternal } from "./sessionProfile";
import { freezeNumber, SESSION_NUMBER_SQL } from "../services/sessionNumber";
import { syncSessionMentions } from "./sessionNotes";
import { ensureSubfolder, openInFileExplorer, sessionFolder, rollbackSessionFolders, toFileUrl } from "../services/filesystem";
import { sessionEarnings } from "../services/finance";
import {
  carriedSceneIds,
  currentScene,
  exitsFrom,
  launchScene,
  sceneJournal,
  sceneSoundSet,
  plannedSceneIds,
  plannedScenes,
  sessionCastUnion,
  scenePreview,
} from "../story/stage";
import { contentSceneId, withLibraryContent } from "../story/library";
import { linkTargetName } from "../story/cast";
import { scenesUnder, searchScenes, storyTree } from "../story/tree";

export const sessionsRouter = Router();
sessionsRouter.use("/:id/profile", sessionProfile);

function getCampaignFolder(campaignId: number): string {
  const row = db
    .prepare("SELECT folder_path FROM campaigns WHERE id = ?")
    .get(campaignId) as { folder_path: string } | undefined;
  return row?.folder_path ?? "";
}

sessionsRouter.get("/:id", (req, res) => {
  const session = db
    .prepare(
      `SELECT s.*, c.name as campaign_name, c.payment_type as campaign_payment_type,
              c.session_rate as campaign_session_rate, c.currency,
              ${SESSION_NUMBER_SQL} as session_number,
              (SELECT group_concat(text, char(10)) FROM (SELECT text FROM session_notes n WHERE n.session_id = s.id ORDER BY n.created_at, n.id)) as notes_text
       FROM sessions s
       JOIN campaigns c ON c.id = s.campaign_id
       WHERE s.id = ?`
    )
    .get(req.params.id) as Record<string, unknown> | undefined;
  if (!session) return res.status(404).json({ error: "not found" });

  const attendance = db
    .prepare(
      `SELECT p.id as player_id, p.name, (cr.status='active' AND p.archived_at IS NULL) AS eligible,
              COALESCE(sa.attended, 0) as attended,
              COALESCE(sa.amount_paid, 0) as amount_paid,
              COALESCE(sa.amount_forgiven, 0) as amount_forgiven
       FROM campaign_roster cr
       JOIN players p ON p.id = cr.player_id
       LEFT JOIN session_attendance sa
         ON sa.session_id = ? AND sa.player_id = p.id
       WHERE cr.campaign_id = (SELECT campaign_id FROM sessions WHERE id = ?)
         AND (cr.status='active' OR sa.attended=1)
       ORDER BY p.name`
    )
    .all(req.params.id, req.params.id);

  // archived_at filter matters here: without it, an "archived" (deleted)
  // resource kept showing forever on the session page since this was the
  // only place reading session.resources — the resources.ts router's own
  // GET / already filters archived rows, but this embedded query didn't.
  const resources = (
    db
      .prepare("SELECT * FROM resources WHERE session_id = ? AND archived_at IS NULL ORDER BY name")
      .all(req.params.id) as { file_path: string | null }[]
  ).map((r) => ({ ...r, file_url: r.file_path ? toFileUrl(r.file_path) : null }));

  const price = db.prepare("SELECT 1 FROM campaigns WHERE id=? AND role='gm'").get(session.campaign_id)
    ? meetingPrice(book(Number(session.campaign_id)),session as unknown as Parameters<typeof meetingPrice>[1]) : null;
  res.json({
    ...session, price,
    passport: parseSessionPassport(session.passport),
    outcomes: parseOutcomes(session.outcomes),
    effective_payment_type:
      price ? (price.model==="free"?"free":price.model==="gift"?"negotiable":"paid") :
      (session.payment_override as string) || (session.campaign_payment_type as string),
    attendance,
    resources,
    earned: sessionEarnings(Number(req.params.id)),
  });
});

// Паспорт вечера и «Что изменилось» (спека campaign-paper, Q42/Q45): закрытые
// наборы ключей, приходят целиком.
sessionsRouter.put("/:id/passport", (req, res) => {
  if (!db.prepare("SELECT 1 FROM sessions WHERE id = ?").get(req.params.id)) return res.status(404).json({ error: "not found" });
  const body = (req.body ?? {}) as { passport?: unknown; outcomes?: unknown };
  if (body.passport !== undefined)
    db.prepare("UPDATE sessions SET passport = ? WHERE id = ?").run(serializeSessionPassport(body.passport), req.params.id);
  if (body.outcomes !== undefined)
    db.prepare("UPDATE sessions SET outcomes = ? WHERE id = ?").run(serializeOutcomes(body.outcomes), req.params.id);
  const row = db.prepare("SELECT passport, outcomes FROM sessions WHERE id = ?").get(req.params.id) as { passport: string; outcomes: string };
  res.json({ passport: parseSessionPassport(row.passport), outcomes: parseOutcomes(row.outcomes) });
});

sessionsRouter.post("/", (req, res) => {
  const { campaign_id, date, status, payment_override, stake_override, start_time } =
    req.body as {
      campaign_id: number;
      date: string;
      status?: string;
      payment_override?: string | null;
      stake_override?: number;
      start_time?: string | null;
    };
  const key = req.body.command_id;
  if (!Number.isSafeInteger(campaign_id) || !calendarDay(date) || !clockTime(start_time) ||
      !commandKey(key) || (stake_override != null && !currencyTotal(stake_override, null))) {
    return res.status(400).json({ error: "Проверьте кампанию, дату, время, сумму и ключ команды" });
  }
  const input=initialProfile.optional().safeParse(req.body.profile);
  if(!input.success)return res.status(400).json({error:"Проверьте параметры встречи"});
  const payload = JSON.stringify([campaign_id, date, status, payment_override, stake_override, start_time,...(input.data?[input.data]:[])]);
  const created: string[] = [];
  let committed = false;
  try {
    const result = db.transaction(() => {
      if (key) {
        const previous = db.prepare("SELECT * FROM meeting_commands WHERE key=?").get(key) as
          { payload: string; session_id: number } | undefined;
        if (previous) {
          const session = db.prepare("SELECT * FROM sessions WHERE id=?").get(previous.session_id);
          if (!session || previous.payload !== payload) return { code: 409, body: { error: "Команда уже выполнена" } };
          return { code: 200, body: session };
        }
      }
      const campaign = getCampaignFolder(campaign_id);
      if (!campaign) return { code: 404, body: { error: "Не найдена папка кампании" } };
      const folder = sessionFolder(campaign, date, created);
      const info = db
        .prepare(
          `INSERT INTO sessions (campaign_id, date, status, payment_override, stake_override, start_time, folder_path)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          campaign_id,
          date,
          status ?? "planned",
          payment_override || null,
          stake_override ?? null,
          start_time || null,
          folder
        );
      if(input.data)createProfile(Number(info.lastInsertRowid),input.data);
      // План собирают из выбранных предложений прошлой игры.
      // Бой, перенесённый «в следующую сессию», которой не было (Q24), встаёт сюда.
      pullPendingBattle(Number(info.lastInsertRowid), campaign_id);

      if (stake_override!=null) agreeSeat(Number(info.lastInsertRowid),(req as AuthedRequest).user?.id??0);
      if (status==="held") { freezeNumber(db,Number(info.lastInsertRowid)); capture(Number(info.lastInsertRowid),(req as AuthedRequest).user?.id??0); }
      if (key) db.prepare("INSERT INTO meeting_commands VALUES (?,?,?)").run(key, payload, info.lastInsertRowid);
      return { code: 201, body: db.prepare("SELECT * FROM sessions WHERE id=?").get(info.lastInsertRowid) };
    }).immediate();
    committed = true;
    if (result.code === 200) res.locals.replayed = true;
    return res.status(result.code).json(result.body);
  } catch (error) {
    if (!committed) rollbackSessionFolders(created);
    if (error instanceof LedgerError) return res.status(409).json({error:error.message});
    throw error;
  }
});

sessionsRouter.put("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .get(req.params.id) as
    | {
        campaign_id:number;
        status:string;
        date:string;
        title: string | null;
        payment_override: string | null;
        stake_override: number | null;
        inworld_year: number | null;
        inworld_month: number | null;
        inworld_day: number | null;
        inworld_year_end: number | null;
        inworld_month_end: number | null;
        inworld_day_end: number | null;
        start_time: string | null;
        battle_playlist_id: number | null;
      }
    | undefined;
  if (!existing) return res.status(404).json({ error: "not found" });

  const {
    date,
    status,
    title,
    payment_override,
    stake_override,
    idea_notes,
    main_events,
    main_events_visible,
    inworld_year,
    inworld_month,
    inworld_day,
    inworld_year_end,
    inworld_month_end,
    inworld_day_end,
    start_time,
    battle_playlist_id,
    cheatsheet_data,
  } = req.body as {
    date?: string;
    status?: string;
    title?: string | null;
    payment_override?: string | null;
    stake_override?: number | null;
    idea_notes?: string;
    main_events?: string;
    main_events_visible?: boolean;
    inworld_year?: number | null;
    inworld_month?: number | null;
    inworld_day?: number | null;
    inworld_year_end?: number | null;
    inworld_month_end?: number | null;
    inworld_day_end?: number | null;
    start_time?: string | null;
    battle_playlist_id?: number | null;
    cheatsheet_data?: string | null;
  };

  // Дата сессии правится здесь же, обычным патчем. Раньше для этого был
  // «перенос»: он заводил НОВУЮ сессию и помечал старую rescheduled — то есть
  // не переносил, а плодил пустой дубль, теряя название, задумку, состав и
  // всю подготовку. Ни одна сессия в базе им так и не воспользовалась.
  //
  // Папку на диске за датой НЕ двигаем. Она названа датой для удобства, а
  // ссылается на неё folder_path; переименование каталога на внешнем или
  // сетевом диске, да ещё с возможно открытыми файлами, стоит дороже, чем
  // расхождение имени с датой.
  if ((date !== undefined && !calendarDay(date)) || !clockTime(start_time) ||
      (stake_override != null && !currencyTotal(stake_override, null))) {
    return res.status(400).json({ error: "Проверьте дату, время и ставку" });
  }
  const sid=Number(req.params.id);
  if ((status!==undefined||date!==undefined||start_time!==undefined) && (pultState(sid)?.suspended || db.prepare("SELECT 1 FROM sessions WHERE id=? AND live_mode IS NOT NULL").get(sid))) return res.status(409).json({error:"Завершите или продолжите игру в Пульте"});
  if (status==="held" && existing.status!=="held" && db.prepare("SELECT 1 FROM sessions WHERE id=? AND combat_active=1").get(sid)) return res.status(409).json({error:"Сначала завершите или перенесите бой"});
  const outside=req.body.external===true;
  if (outside && (status!=="held" || existing.status!=="planned" || db.prepare("SELECT 1 FROM money_entries WHERE meeting=?").get(sid))) return res.status(409).json({error:"Проверьте условия и операции встречи в журнале"});
  const fixed=db.prepare("SELECT 1 FROM money_entries WHERE meeting=? AND kind='held'").get(sid);
  if (db.prepare("SELECT 1 FROM money_entries WHERE meeting=? AND kind='booking'").get(sid)
    && (stake_override!==undefined || payment_override!==undefined))
    return res.status(409).json({error:"Измените согласованные условия в журнале бронирований"});
  if (fixed && ((status && status!=="held") || (date && date!==existing.date) ||
      (payment_override!==undefined && payment_override!==existing.payment_override) ||
      (stake_override!==undefined && stake_override!==existing.stake_override))) {
    return res.status(409).json({error:"Стоимость зафиксирована. Внесите поправку в журнале кампании"});
  }
  try {
  db.transaction(()=>{
  if (status==="held" && !fixed && req.body.participants!==undefined) {
    const b=book(existing.campaign_id);
    const ids=req.body.participants;
    if (req.body.revision!==b.revision || !Array.isArray(ids) || !ids.every(p=>b.roster.includes(p)))
      throw new LedgerError("Обновите состав и условия встречи");
    // Явка выбывших сохраняется отдельно от списка плательщиков.
    const mark=db.prepare("INSERT INTO session_attendance(session_id,player_id,attended) VALUES(?,?,?) ON CONFLICT(session_id,player_id) DO UPDATE SET attended=excluded.attended");
    for (const p of b.roster) mark.run(sid,p,Number(ids.includes(p)));
  }
  // Проведённая задним числом посреди боя (Q74) — бой закрывается молча.
  if (status === "held") closeBattleSilently(Number(req.params.id));

  db.prepare(
    `UPDATE sessions SET
       date = COALESCE(?, date),
       status = COALESCE(?, status),
       title = ?,
       payment_override = ?,
       stake_override = ?,
       idea_notes = COALESCE(?, idea_notes),
       main_events = COALESCE(?, main_events),
       main_events_visible = COALESCE(?, main_events_visible),
       inworld_year = ?,
       inworld_month = ?,
       inworld_day = ?,
       inworld_year_end = ?,
       inworld_month_end = ?,
       inworld_day_end = ?,
       start_time = ?,
       battle_playlist_id = ?,
       cheatsheet_data = CASE WHEN ? THEN ? ELSE cheatsheet_data END
     WHERE id = ?`
  ).run(
    date ?? null,
    status ?? null,
    title === undefined ? existing.title : title || null,
    payment_override === undefined ? existing.payment_override : payment_override || null,
    stake_override === undefined ? existing.stake_override : stake_override,
    idea_notes ?? null,
    main_events ?? null,
    main_events_visible === undefined ? null : main_events_visible ? 1 : 0,
    inworld_year === undefined ? existing.inworld_year : inworld_year,
    inworld_month === undefined ? existing.inworld_month : inworld_month,
    inworld_day === undefined ? existing.inworld_day : inworld_day,
    inworld_year_end === undefined ? existing.inworld_year_end : inworld_year_end,
    inworld_month_end === undefined ? existing.inworld_month_end : inworld_month_end,
    inworld_day_end === undefined ? existing.inworld_day_end : inworld_day_end,
    start_time === undefined ? existing.start_time : start_time || null,
    battle_playlist_id === undefined ? existing.battle_playlist_id : battle_playlist_id,
    cheatsheet_data !== undefined ? 1 : 0,
    cheatsheet_data ?? null,
    req.params.id
  );
  if (stake_override!=null && stake_override!==existing.stake_override) agreeSeat(sid,(req as AuthedRequest).user?.id??0);
  if(status==="held") freezeNumber(db,sid);
  if(outside) flagExternal(sid);
  if (status==="held" && !fixed && !outside && !db.prepare("SELECT 1 FROM session_profiles WHERE session_id=? AND json_extract(document,'$.external')=1").get(sid)) capture(sid,(req as AuthedRequest).user?.id??0,req.body.bill);
  }).immediate();
  } catch(error) {
    if (error instanceof LedgerError) return res.status(409).json({error:error.message});
    throw error;
  }
  if (idea_notes !== undefined) syncSessionMentions(Number(req.params.id));
  res.json(db.prepare("SELECT * FROM sessions WHERE id = ?").get(req.params.id));
});

// Combat/turn-order state — always fully overwritten (not the optional-field
// COALESCE pattern above), since Старт/Следующий/Предыдущий always know the
// exact target state rather than "leave unspecified fields alone".
sessionsRouter.put("/:id/combat", (req, res) => {
  const { active, turn_entry_id, round } = req.body as {
    active: boolean;
    turn_entry_id: number | null;
    round?: number;
  };
  const sessionId = Number(req.params.id);
  // Бой (шаг 4) живёт от «Старт» до «Конец боя»: заводится и закрывается здесь,
  // чем бы его ни включили — режимом или трекером.
  if (active) openBattle(sessionId, turn_entry_id ?? null, Math.max(1, Math.floor(round ?? 1)));
  else closeBattle(sessionId);
  db.prepare(
    "UPDATE sessions SET combat_active = ?, combat_turn_entry_id = ?, combat_round = ? WHERE id = ?"
  ).run(
    active ? 1 : 0,
    turn_entry_id ?? null,
    active ? Math.max(1, Math.floor(round ?? 1)) : 0,
    req.params.id
  );
  res.json(db.prepare("SELECT * FROM sessions WHERE id = ?").get(req.params.id));
});

// Идущий бой сессии для пульта (шаг 4): имя, таймер, куда переносить.
sessionsRouter.get("/:id/battle", (req, res) => {
  res.json(battleInfo(Number(req.params.id)));
});

// «Бои вечера» (Q21): строка на бой, итоги по сторонам, время по сессиям.
sessionsRouter.get("/:id/battles", (req, res) => {
  res.json(sessionBattles(Number(req.params.id)));
});

// «Продолжить в следующей сессии» (Q24).
sessionsRouter.post("/:id/combat/carry", (req, res) => {
  const result = carryBattle(Number(req.params.id));
  if (!result) return res.status(400).json({ error: "боя нет" });
  res.json(result);
});

// Перед удалением сессии из архива (спека campaign-paper, Q39): сколько за неё
// внесено и перенос этих денег в «Сверх сессий» кампании — по строке на
// игрока, с датой сессии. Внесённое у сессии обнуляется в той же транзакции,
// чтобы перенос не посчитался дважды, если удаление потом не пройдёт.
sessionsRouter.get("/:id/paid", (req, res) => {
  const row = db
    .prepare("SELECT COALESCE(SUM(amount_paid), 0) AS total FROM session_attendance WHERE session_id = ?")
    .get(req.params.id) as { total: number };
  res.json({ total: row.total });
});

sessionsRouter.post("/:id/paid-to-extra", (req, res) => {
  const session = db.prepare("SELECT id, campaign_id, date FROM sessions WHERE id = ?").get(req.params.id) as
    | { id: number; campaign_id: number; date: string }
    | undefined;
  if (!session) return res.status(404).json({ error: "not found" });
  if (active(session.campaign_id)) return res.status(409).json({error:"Используйте журнал оплаты кампании"});
  const rows = db
    .prepare("SELECT player_id, amount_paid FROM session_attendance WHERE session_id = ? AND amount_paid > 0")
    .all(session.id) as { player_id: number; amount_paid: number }[];
  const [y, m, d] = session.date.split("-");
  const comment = `из отменённой сессии от ${d}.${m}${y ? `.${y}` : ""}`;
  db.transaction(() => {
    const insert = db.prepare(
      "INSERT INTO campaign_extra_payments (campaign_id, player_id, date, amount, comment) VALUES (?, ?, ?, ?, ?)"
    );
    for (const r of rows) insert.run(session.campaign_id, r.player_id, session.date, r.amount_paid, comment);
    db.prepare("UPDATE session_attendance SET amount_paid = 0 WHERE session_id = ?").run(session.id);
  })();
  res.json({ moved: rows.reduce((n, r) => n + r.amount_paid, 0) });
});

sessionsRouter.get("/:id/calendar-events", (req, res) => {
  const events = sessionEvents(Number(req.params.id));
  if (!events) return res.status(404).json({ error: "not found" });
  res.json(events);
});

sessionsRouter.delete("/:id", (req, res) => {
  if(pultState(Number(req.params.id))?.suspended || db.prepare("SELECT 1 FROM sessions WHERE id=? AND live_mode IS NOT NULL").get(req.params.id))return res.status(409).json({error:"Сначала завершите встречу"});
  db.prepare(
    "UPDATE sessions SET archived_at = datetime('now') WHERE id = ?"
  ).run(req.params.id);
  res.json({ ok: true });
});

// Reveals the session's whole "resources" folder in the OS file explorer —
// the general-purpose storage the "Ресурсы" section's category subfolders
// (pdf/images/audio/other) live under, see resources.ts's CATEGORY_SUBDIR.
sessionsRouter.post("/:id/reveal-resources", (req, res) => {
  const row = db
    .prepare("SELECT folder_path FROM sessions WHERE id = ?")
    .get(req.params.id) as { folder_path: string | null } | undefined;
  if (!row || !row.folder_path) return res.status(404).json({ error: "not found" });
  const folder = ensureSubfolder(row.folder_path, "resources");
  openInFileExplorer(folder, false);
  res.json({ ok: true });
});

sessionsRouter.put("/:id/restore", (req, res) => {
  db.prepare("UPDATE sessions SET archived_at = NULL WHERE id = ?").run(req.params.id);
  res.json(db.prepare("SELECT * FROM sessions WHERE id = ?").get(req.params.id));
});

sessionsRouter.put("/:id/attendance", (req, res) => {
  const { attendance } = req.body as {
    attendance: {
      player_id: number;
      attended: boolean;
      amount_paid: number;
      amount_forgiven?: number;
    }[];
  };
  if (!Array.isArray(attendance) || attendance.some(row => !row ||
      !currencyTotal(row.amount_paid ?? 0, null) || !currencyTotal(row.amount_forgiven ?? 0, null))) {
    return res.status(400).json({ error: "Проверьте суммы" });
  }
  const owner=db.prepare("SELECT campaign_id FROM sessions WHERE id=?").pluck().get(req.params.id) as number;
  if (db.prepare("SELECT 1 FROM money_entries WHERE meeting=? AND kind='held'").get(req.params.id) ||
      (attendance.some(a=>a.amount_paid || a.amount_forgiven) && (active(owner) || (req as AuthedRequest).user))) {
    return res.status(409).json({error:"Используйте журнал оплаты кампании"});
  }
  const upsert = db.prepare(
    `INSERT INTO session_attendance (session_id, player_id, attended, amount_paid, amount_forgiven)
     VALUES (@session_id, @player_id, @attended, @amount_paid, @amount_forgiven)
     ON CONFLICT(session_id, player_id) DO UPDATE SET
       attended = @attended, amount_paid = @amount_paid, amount_forgiven = @amount_forgiven`
  );
  const tx = db.transaction((rows: typeof attendance) => {
    for (const row of rows) {
      upsert.run({
        session_id: Number(req.params.id),
        player_id: row.player_id,
        attended: row.attended ? 1 : 0,
        amount_paid: row.amount_paid || 0,
        amount_forgiven: row.amount_forgiven || 0,
      });
    }
  });
  tx(attendance || []);
  res.json({ ok: true, earned: sessionEarnings(Number(req.params.id)) });
});


// ------------------------------------------------------------- пульт сессии

/**
 * Всё, что нужно переключателю сцен за один запрос.
 *
 * Одним запросом, а не пятью, потому что это открывается в момент начала игры
 * и должно быть на экране сразу: «сейчас», «дальше» и заготовка — части одной
 * картинки, и показывать их по очереди значит мигать.
 */
sessionsRouter.get("/:id/stage", (req, res) => {
  const sessionId = Number(req.params.id);
  const session = db.prepare("SELECT id FROM sessions WHERE id = ?").get(sessionId) as
    | { id: number }
    | undefined;
  if (!session) return res.status(404).json({ error: "not found" });

  const scene = currentScene(sessionId);
  res.json({
    planned: plannedScenes(sessionId),
    current: scene,
    exits: scene ? exitsFrom(scene.id) : [],
    sound: scene ? sceneSoundSet(scene.id) : null,
    journal: sceneJournal(sessionId),
  });
});

/**
 * Заготовка вечера. Читается и подготовкой, и пультом.
 *
 * Вместе со списком едет и то, какие сцены переехали с прошлого вечера
 * несыгранными: считать это на клиенте значило бы тащить туда историю сессий
 * кампании ради двух пометок в дереве.
 */
sessionsRouter.get("/:id/planned", (req, res) => {
  const sessionId = Number(req.params.id);
  res.json({ ids: plannedSceneIds(sessionId), carried: carriedSceneIds(sessionId) });
});

/**
 * Отметить или снять сцену. По одной, а не списком целиком: галочка главы
 * шлёт свои сцены пачкой в этот же маршрут, а перезапись всего списка теряла
 * бы правки, сделанные в другом окне за те же секунды.
 */
sessionsRouter.post("/:id/planned", (req, res) => {
  const sessionId = Number(req.params.id);
  const ids = Array.isArray(req.body?.scene_ids)
    ? (req.body.scene_ids as unknown[]).map(Number).filter(Number.isFinite)
    : [];
  const on = req.body?.on !== false;
  const write = db.transaction(() => {
    const add = db.prepare(
      "INSERT OR IGNORE INTO session_planned_scenes (session_id, scene_id) VALUES (?, ?)"
    );
    const drop = db.prepare(
      "DELETE FROM session_planned_scenes WHERE session_id = ? AND scene_id = ?"
    );
    for (const id of ids) (on ? add : drop).run(sessionId, id);
  });
  write();
  res.json({ ids: plannedSceneIds(sessionId), carried: carriedSceneIds(sessionId) });
});

/**
 * Запуск сцены. Возвращает набор звука, который надо включить, — переключает
 * его клиент: движок звука живёт в главном окне браузера, а не на сервере.
 */
sessionsRouter.post("/:id/launch", (req, res) => {
  const sceneId = Number(req.body?.scene_id);
  if (!Number.isFinite(sceneId)) return res.status(400).json({ error: "нужен scene_id" });
  try {
    const id=Number(req.params.id);
    const valid=db.prepare(`SELECT 1 FROM sessions s JOIN campaigns c ON c.id=s.campaign_id JOIN story_scenes t ON t.setting_id=c.setting_id
      WHERE s.id=? AND s.live_mode='live' AND s.status='planned' AND s.archived_at IS NULL AND c.role='gm'
        AND t.id=? AND t.archived_at IS NULL AND (t.campaign_id IS NULL OR t.campaign_id=c.id)`).get(id,sceneId);
    if (!valid || pultState(id)?.paused_at) return res.status(409).json({error:"Запуск доступен во время игры для сцен этой кампании"});
    res.json(launchScene(id,sceneId,req.body?.switchDisplay===true));
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : "не вышло" });
  }
});

import { partyPlace, setPartyPlace } from "../services/partyPlace";
import { parseOutcomes, parseSessionPassport, serializeOutcomes, serializeSessionPassport } from "../services/settingWorld";

/**
 * «Партия здесь» (решения 2026-09-11, §3). Точка кампании сессии: пульт знает
 * сессию, а не кампанию, поэтому маршрут — от сессии.
 */
sessionsRouter.get("/:id/party-place", (req, res) => {
  const row = db.prepare("SELECT campaign_id FROM sessions WHERE id = ?").get(Number(req.params.id)) as
    | { campaign_id: number }
    | undefined;
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(partyPlace(row.campaign_id));
});

sessionsRouter.put("/:id/party-place", (req, res) => {
  const locationId = Number(req.body?.location_id);
  if (!Number.isInteger(locationId) || locationId <= 0) return res.status(400).json({ error: "location_id is required" });
  const result = setPartyPlace(Number(req.params.id), locationId);
  if ("error" in result) return res.status(result.status).json({ error: result.error });
  res.json(partyPlace(result.campaignId));
});

/**
 * Состав всех сцен сессии, объединением — панели пульта показывают его
 * строками без крестика: удалить участника из панели значило бы удалить его из
 * сцены, а это правка приключения, а не пульта.
 */
sessionsRouter.get("/:id/cast-union", (req, res) => {
  const sessionId = Number(req.params.id);
  const rows = sessionCastUnion(sessionId);
  res.json(
    rows.map((r) => ({ ...r, name: linkTargetName(r.to_type, r.to_id) }))
  );
});

/** Лента вечера отдельно от всего пульта: её показывают под «Основными событиями». */
sessionsRouter.get("/:id/journal", (req, res) => {
  res.json(sceneJournal(Number(req.params.id)));
});

/**
 * Предпросмотр сцены: зачитка, состав, проверки, звук и выходы. Звук при этом
 * не трогаем — иначе перебор вариантов «куда дальше» устроил бы за столом
 * дискотеку.
 */
sessionsRouter.get("/:id/preview/:sceneId", (req, res) => {
  const preview = scenePreview(Number(req.params.sceneId));
  if (!preview) return res.status(404).json({ error: "not found" });
  res.json(preview);
});

// ------------------------------------------------- дерево и поиск сцен

/**
 * Дерево «приключение → глава → сцена» для подготовки.
 *
 * По умолчанию ограничено приключениями кампании: в сеттинге владельца их 19 и
 * 50 глав, и всё дерево целиком — это список, в котором ничего не найти.
 * `?scope=setting` снимает ограничение — домашняя заготовка из «Сцен вне
 * приключений» нужна регулярно, а ходить за ней в профиль кампании это работа
 * не на своём месте.
 */
sessionsRouter.get("/:id/story-tree", (req, res) => {
  const session = db
    .prepare(
      `SELECT s.campaign_id, c.setting_id FROM sessions s
       JOIN campaigns c ON c.id = s.campaign_id WHERE s.id = ?`
    )
    .get(req.params.id) as { campaign_id: number; setting_id: number | null } | undefined;
  if (!session?.setting_id) return res.json([]);

  const wide = req.query.scope === "setting";
  const arcIds = wide
    ? []
    : (
        db
          .prepare("SELECT arc_id FROM campaign_adventures WHERE campaign_id = ? ORDER BY position, arc_id")
          .all(session.campaign_id) as { arc_id: number }[]
      ).map((r) => r.arc_id);

  // У кампании не отмечено ни одного приключения — показываем сеттинг целиком,
  // иначе подготовка встретит Мастера пустым деревом.
  res.json(storyTree(session.setting_id, arcIds));
});

/** Сцены, которые принесёт галочка приключения или главы. */
sessionsRouter.get("/story-tree/arcs/:arcId/scenes", (req, res) => {
  res.json(scenesUnder(Number(req.params.arcId)));
});

/** Поиск сцен для пульта: сеттинг плюс полка заготовок. */
sessionsRouter.get("/:id/scene-search", (req, res) => {
  const q = String(req.query.q ?? "").trim();
  if (q.length < 2) return res.json([]);
  const session = db
    .prepare(
      `SELECT c.setting_id FROM sessions s JOIN campaigns c ON c.id = s.campaign_id WHERE s.id = ?`
    )
    .get(req.params.id) as { setting_id: number | null } | undefined;
  if (!session?.setting_id) return res.json([]);
  res.json(searchScenes(session.setting_id, q));
});

// ------------------------------------------------------------- резюме

/**
 * Что вышло из вечера: сколько прошло внутриигровых дней и какие тайны
 * раскрылись именно в этой сессии.
 *
 * Дни считаются по промежутку сессии. Дат нет — строки нет вовсе: приглашать
 * поставить дату задним числом, когда вечер кончился, поздно.
 */
sessionsRouter.get("/:id/summary", (req, res) => {
  const sessionId = Number(req.params.id);
  const session = db
    .prepare(
      `SELECT s.*, c.setting_id FROM sessions s
       JOIN campaigns c ON c.id = s.campaign_id WHERE s.id = ?`
    )
    .get(sessionId) as Record<string, unknown> | undefined;
  if (!session) return res.status(404).json({ error: "not found" });

  const revealed = db
    .prepare(
      `SELECT sec.id, sec.title FROM campaign_secret_state st
       JOIN story_secrets sec ON sec.id = st.secret_id
       WHERE st.revealed_session_id = ? AND st.revealed = 1
       ORDER BY sec.id`
    )
    .all(sessionId) as { id: number; title: string }[];

  const planned = plannedSceneIds(sessionId).length;
  const played = (
    db
      .prepare("SELECT COUNT(DISTINCT scene_id) c FROM session_scenes WHERE session_id = ?")
      .get(sessionId) as { c: number }
  ).c;

  res.json({
    held: session.status === "held",
    planned,
    played,
    revealed,
    // Календарь у клиента: месяцы и эра живут в сеттинге, и считать дни надо
    // тем же способом, что и полоса времени, иначе они разойдутся.
    settingId: session.setting_id ?? null,
    from:
      session.inworld_year == null
        ? null
        : { year: session.inworld_year, month: session.inworld_month, day: session.inworld_day },
    to:
      session.inworld_year_end == null
        ? null
        : {
            year: session.inworld_year_end,
            month: session.inworld_month_end,
            day: session.inworld_day_end,
          },
  });
});

// ------------------------------------------------- состояние экрана показа
//
// Серверный источник правды для окна игроков (`/sessions/:id/live/show`) и
// превью пульта: что на экране, какие слои видны, идёт ли трансляция. Пишет
// только пульт; читатели подхватывают изменения по BroadcastChannel-пингу
// клиента (см. dataSync.ts). Пустая сцена show-state не трогает вовсе —
// экран держит последний кадр (решение Q19).

const SHOW_MODES = ["black", "scene", "cover", "map"] as const;
const ROTATIONS = [0, 90, 180, 270];

// Отображение на экране игроков (гриллинг 2026-10-23): поворот и вписывание —
// настройка монитора, держатся через все кадры; масштаб и сдвиг — подстройка
// одного кадра, поэтому помнят свой кадр (`frame`) и на другом читаются
// сброшенными. Размер экрана сообщает само окно показа. rotation/fit = null —
// «в этой сессии не задавали», пульт подставляет память монитора.
const showFrame = (s: { mode: string; scene_id: number | null; map_id: number | null }) =>
  `${s.mode}:${s.scene_id ?? ""}:${s.map_id ?? ""}`;

function storedDisplay(raw: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function readDisplay(raw: string | undefined, frame: string) {
  const d = storedDisplay(raw);
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const own = d.frame === frame;
  return {
    rotation: ROTATIONS.includes(d.rotation as number) ? (d.rotation as number) : null,
    fit: d.fit === "contain" || d.fit === "cover" ? d.fit : null,
    zoom: (own && num(d.zoom)) || 1,
    pan_x: (own && num(d.pan_x)) || 0,
    pan_y: (own && num(d.pan_y)) || 0,
    screen_w: num(d.screen_w),
    screen_h: num(d.screen_h),
  };
}

function readShowState(sessionId: number) {
  const row = db.prepare("SELECT * FROM session_show_state WHERE session_id = ?").get(sessionId) as
    | { session_id: number; mode: string; scene_id: number | null; map_id: number | null; visible_layer_ids: string; shown: number; display: string; updated_at: string }
    | undefined;
  if (!row) {
    const blank = { session_id: sessionId, mode: "black", scene_id: null, map_id: null, visible_layer_ids: [] as number[], shown: 0 };
    return { ...blank, display: readDisplay(undefined, showFrame(blank)) };
  }
  let ids: number[] = [];
  try {
    const parsed: unknown = JSON.parse(row.visible_layer_ids ?? "[]");
    if (Array.isArray(parsed)) ids = parsed.filter((v): v is number => typeof v === "number" && Number.isInteger(v));
  } catch {
    ids = [];
  }
  return { ...row, visible_layer_ids: ids, display: readDisplay(row.display, showFrame(row)) };
}

sessionsRouter.get("/:id/show-state", (req, res) => {
  const session = db.prepare("SELECT id, campaign_id FROM sessions WHERE id = ?").get(req.params.id) as
    | { id: number; campaign_id: number }
    | undefined;
  if (!session) return res.status(404).json({ error: "not found" });
  res.json(readShowState(session.id));
});

sessionsRouter.put("/:id/show-state", (req, res) => {
  const session = db.prepare("SELECT id, campaign_id FROM sessions WHERE id = ?").get(req.params.id) as
    | { id: number; campaign_id: number }
    | undefined;
  if (!session) return res.status(404).json({ error: "not found" });
  const body = (req.body ?? {}) as {
    mode?: string;
    scene_id?: number | null;
    map_id?: number | null;
    visible_layer_ids?: unknown;
    shown?: number | boolean;
    display?: unknown;
  };

  try { assertPlayerDisplayOwner(); }
  catch (error) { if (error instanceof CutsceneRequestError) return res.status(error.status).json({ error: error.message }); throw error; }
  const current = readShowState(session.id);
  const mode = body.mode !== undefined ? body.mode : current.mode;
  if (!SHOW_MODES.includes(mode as (typeof SHOW_MODES)[number])) {
    return res.status(400).json({ error: "mode must be black|scene|cover|map" });
  }
  let sceneId: number | null = body.scene_id !== undefined ? body.scene_id : current.scene_id;
  if (mode === "scene" || mode === "map") {
    if (sceneId == null || !Number.isInteger(sceneId)) return res.status(400).json({ error: "scene_id is required for scene/map" });
    const scene = db.prepare("SELECT id FROM story_scenes WHERE id = ? AND archived_at IS NULL").get(sceneId);
    if (!scene) return res.status(400).json({ error: "scene not found" });
  } else if (body.scene_id === undefined) {
    sceneId = current.scene_id;
  }

  let mapId: number | null = null;
  if (mode === "map") {
    mapId = body.map_id !== undefined ? body.map_id : current.map_id;
    if (mapId == null || !Number.isInteger(mapId) || mapId <= 0) {
      return res.status(400).json({ error: "map_id is required for mode=map" });
    }
    const linked = db.prepare(
      `SELECT m.id FROM maps m JOIN map_bindings b ON b.map_id = m.id
       WHERE m.id = ? AND m.archived_at IS NULL AND b.target_type = 'scene' AND b.target_id = ?`
    ).get(mapId, contentSceneId(sceneId!));
    // Если привязку сняли во время показа, экран всё ещё можно выключить.
    if (!linked && body.shown !== 0 && body.shown !== false) {
      return res.status(400).json({ error: "map is not linked to scene" });
    }
  }

  // Чужие/удалённые id не храним: молча пересекаем с существующими слоями
  // (гонка «слой удалили, а пульт его ещё показывает» — штатная).
  let ids: number[] = Array.isArray(body.visible_layer_ids)
    ? body.visible_layer_ids.filter((v): v is number => typeof v === "number" && Number.isInteger(v))
    : current.visible_layer_ids;
  if (body.visible_layer_ids !== undefined) {
    const ownerTable = mode === "cover" ? "campaign_presentation_layers" : "scene_presentation_layers";
    const ownerCol = mode === "cover" ? "campaign_id" : "scene_id";
    const ownerId = mode === "cover" ? session.campaign_id : mode === "scene" && sceneId != null ? contentSceneId(sceneId) : null;
    if (ownerId != null && ids.length > 0) {
      const rows = db
        .prepare(`SELECT id FROM ${ownerTable} WHERE ${ownerCol} = ? AND id IN (${ids.map(() => "?").join(",")})`)
        .all(ownerId, ...ids) as { id: number }[];
      const keep = new Set(rows.map((r) => r.id));
      ids = ids.filter((id) => keep.has(id));
    } else if (ownerId == null) {
      ids = [];
    }
  }

  let shown: number;
  if (body.shown !== undefined) {
    shown = body.shown === true || body.shown === 1 ? 1 : 0;
  } else {
    shown = current.shown;
  }

  const raw = (db.prepare("SELECT display FROM session_show_state WHERE session_id = ?").get(session.id) as
    | { display: string }
    | undefined)?.display;
  const display = storedDisplay(raw);
  if (body.display !== undefined) {
    const patch = body.display;
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return res.status(400).json({ error: "display must be an object" });
    const p = patch as Record<string, unknown>;
    if ("rotation" in p) {
      if (!ROTATIONS.includes(p.rotation as number)) return res.status(400).json({ error: "rotation must be 0|90|180|270" });
      display.rotation = p.rotation;
    }
    if ("fit" in p) {
      if (p.fit !== "contain" && p.fit !== "cover") return res.status(400).json({ error: "fit must be contain|cover" });
      display.fit = p.fit;
    }
    const ranges = { zoom: [0.25, 8], pan_x: [-2, 2], pan_y: [-2, 2], screen_w: [1, 20000], screen_h: [1, 20000] } as const;
    const frame = showFrame({ mode, scene_id: sceneId, map_id: mapId });
    const camera = "zoom" in p || "pan_x" in p || "pan_y" in p;
    // Подстройка чужого кадра не наследуется: правка масштаба нового кадра
    // начинается с нулевого сдвига, а не с прошлогоднего.
    if (camera && display.frame !== frame) {
      delete display.zoom;
      delete display.pan_x;
      delete display.pan_y;
    }
    for (const [key, [lo, hi]] of Object.entries(ranges)) {
      if (!(key in p)) continue;
      const v = p[key];
      if (typeof v !== "number" || !Number.isFinite(v)) return res.status(400).json({ error: `${key} must be a number` });
      display[key] = Math.min(hi, Math.max(lo, v));
    }
    if (camera) display.frame = frame;
  }

  db.transaction(() => {
  db.prepare(
    `INSERT INTO session_show_state (session_id, mode, scene_id, map_id, visible_layer_ids, shown, display, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(session_id) DO UPDATE SET
       mode = excluded.mode, scene_id = excluded.scene_id, map_id = excluded.map_id,
       visible_layer_ids = excluded.visible_layer_ids, shown = excluded.shown,
       display = excluded.display, updated_at = datetime('now')`
  ).run(session.id, mode, sceneId, mapId, JSON.stringify(ids), shown, JSON.stringify(display));
  publishSessionDisplay(session.id);
  })();
  collectCutsceneMedia();
  res.json(readShowState(session.id));
});
