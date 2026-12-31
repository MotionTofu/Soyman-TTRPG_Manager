import { balances } from "@soyman/shared";
import { active, entriesFor } from "./ledger";
import type { CurrencyTotal } from "@soyman/shared";
import { db } from "../db/db";

// Заработок (спека campaign-paper, Q38): внесённое за любую существующую
// сессию — и в архиве тоже, отменённые уходят туда, — плюс «Сверх сессий».
// Удалили сессию насовсем — её деньги ушли с ней (или перенесены в «Сверх
// сессий» по выбору Мастера). Долг считается отдельно и только по сыгранным.
export function campaignEarnings(campaignId: number): {
  earned: number | null;
  earnedByCurrency?: CurrencyTotal[];
  heldSessions: number;
} {
  const paid = db
    .prepare(
      `SELECT COALESCE(SUM(sa.amount_paid), 0) AS earned FROM session_attendance sa
         JOIN sessions s ON s.id = sa.session_id WHERE s.campaign_id = ?`
    )
    .get(campaignId) as { earned: number };
  const extra = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS earned FROM campaign_extra_payments WHERE campaign_id = ?")
    .get(campaignId) as { earned: number };
  const held = db
    .prepare("SELECT COUNT(*) AS n FROM sessions WHERE campaign_id = ? AND status = 'held' AND archived_at IS NULL")
    .get(campaignId) as { n: number };
  if (active(campaignId)) {
    const earnedByCurrency=balances(entriesFor(campaignId)).rows.filter(r=>!r.player).map(r=>({currency:r.unit || null,earned:r.income/100}));
    const currency=db.prepare("SELECT currency FROM campaigns WHERE id=?").pluck().get(campaignId);
    return { earned:earnedByCurrency.length===0?0:earnedByCurrency.length===1 && earnedByCurrency[0].currency===currency?earnedByCurrency[0].earned:null,
      earnedByCurrency,heldSessions:held.n };
  }
  return { earned: paid.earned + extra.earned, heldSessions: held.n };
}

export function sessionEarnings(sessionId: number): number {
  const journal = db.prepare("SELECT sum(CASE kind WHEN 'allocate' THEN amount WHEN 'release' THEN -amount ELSE 0 END) FROM money_entries WHERE meeting=? AND kind IN ('held','allocate','release')").pluck().get(sessionId);
  if (typeof journal==="number") return journal/100;
  const row = db
    .prepare(
      "SELECT COALESCE(SUM(amount_paid), 0) as earned FROM session_attendance WHERE session_id = ?"
    )
    .get(sessionId) as { earned: number };
  return row.earned;
}

export function totalEarnings(): {
  // Старый скаляр определён только для рублей и для пустой сводки.
  earned: number | null;
  earnedByCurrency: CurrencyTotal[];
  heldSessions: number;
  playedSessions: number;
  campaigns: number;
} {
  const counts = db
    .prepare(
      `SELECT COUNT(DISTINCT s.id) as heldSessions,
              (SELECT COUNT(*) FROM campaigns
               WHERE archived_at IS NULL AND role = 'gm' AND status = 'active') as campaigns
       FROM sessions s
       JOIN campaigns c ON c.id = s.campaign_id
       WHERE s.status = 'held' AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.role = 'gm'`
    )
    .get() as { heldSessions: number; campaigns: number };
  // Считаем оба источника независимо, иначе JOIN размножит платежи.
  // Встречи из архива входят в сумму, архивные кампании — нет.
  const earnedByCurrency = db.prepare(`
    WITH payments AS (
      SELECT s.campaign_id, sa.amount_paid AS amount
      FROM session_attendance sa JOIN sessions s ON s.id = sa.session_id
      UNION ALL
      SELECT campaign_id, amount FROM campaign_extra_payments
    ), amounts AS (
      SELECT c.id, NULLIF(TRIM(c.currency), '') AS currency, p.amount
      FROM payments p JOIN campaigns c ON c.id = p.campaign_id
      WHERE c.archived_at IS NULL AND c.role = 'gm' AND p.amount <> 0
        AND NOT EXISTS (SELECT 1 FROM money_entries e WHERE e.campaign=c.id)
      UNION ALL
      SELECT c.id,coalesce(NULLIF(e.unit,''),(SELECT u.unit FROM money_entries u WHERE u.kind='confirm' AND u.campaign=e.campaign)),e.amount * CASE WHEN coalesce(json_extract(e.terms,'$.original'),e.kind)='refund' THEN -1 ELSE 1 END / 100.0
      FROM money_entries e JOIN campaigns c ON c.id=e.campaign
      WHERE c.archived_at IS NULL AND c.role='gm' AND coalesce(json_extract(e.terms,'$.original'),e.kind) IN ('receipt','refund','gift')
    )
    SELECT currency, ROUND(SUM(amount), 8) AS earned FROM amounts
    GROUP BY currency, CASE WHEN currency IS NULL THEN id END
    ORDER BY currency IS NULL, currency, MIN(id)
  `).all() as CurrencyTotal[];
  const earned = earnedByCurrency.length === 0 ? 0
    : earnedByCurrency.length === 1 && earnedByCurrency[0].currency === "RUB" ? earnedByCurrency[0].earned : null;

  const player = db
    .prepare(
      `SELECT COUNT(DISTINCT s.id) as playedSessions
       FROM sessions s
       JOIN campaigns c ON c.id = s.campaign_id
       WHERE s.status = 'held' AND s.archived_at IS NULL AND c.archived_at IS NULL AND c.role = 'player'`
    )
    .get() as { playedSessions: number };

  return { ...counts, earned, earnedByCurrency, playedSessions: player.playedSessions };
}

export function effectivePaymentType(
  campaignPaymentType: string,
  sessionOverride: string | null
): string {
  return sessionOverride || campaignPaymentType;
}

export interface UnpaidSession {
  currency?: string;
  session_id: number;
  campaign_id: number;
  campaign_name: string;
  date: string;
  title: string | null;
  expected: number;
  paid: number;
  /** Прощённое Мастером — в долг не идёт, но и в «заработано» тоже. */
  forgiven: number;
}

// Mirrors the client's defaultStake() (client/src/pages/SessionDetailPage.tsx):
// stake_override wins outright, otherwise rate_split='per_table' divides the
// campaign's session_rate across attended players, 'per_person' charges it in
// full to each. Only held sessions the player actually attended and that are
// effectively 'paid' count — a session paid less than expected is "unpaid".
export function unpaidSessionsForPlayer(playerId: number): UnpaidSession[] {
  const rows = db
    .prepare(
      `SELECT s.id as session_id, s.campaign_id, c.name as campaign_name, s.date, s.title,
              s.stake_override, c.session_rate, c.rate_split, c.payment_type, s.payment_override,
              sa.amount_paid, sa.amount_forgiven
       FROM sessions s
       JOIN campaigns c ON c.id = s.campaign_id
       JOIN session_attendance sa ON sa.session_id = s.id AND sa.player_id = ?
       WHERE s.status = 'held' AND s.archived_at IS NULL AND sa.attended = 1
         AND NOT EXISTS(SELECT 1 FROM session_profiles sp WHERE sp.session_id=s.id AND json_extract(sp.document,'$.external')=1)
         AND NOT EXISTS(SELECT 1 FROM money_entries e WHERE e.campaign=c.id)
       ORDER BY s.date DESC`
    )
    .all(playerId) as {
    session_id: number;
    campaign_id: number;
    campaign_name: string;
    date: string;
    title: string | null;
    stake_override: number | null;
    session_rate: number | null;
    rate_split: string;
    payment_type: string;
    payment_override: string | null;
    amount_paid: number;
    amount_forgiven: number;
  }[];

  const result: UnpaidSession[] = [];
  for (const row of rows) {
    const paymentType = effectivePaymentType(row.payment_type, row.payment_override);
    if (paymentType !== "paid") continue;
    let expected = row.stake_override ?? row.session_rate ?? 0;
    if (row.stake_override == null && row.rate_split === "per_table") {
      const attended = db
        .prepare("SELECT COUNT(*) as n FROM session_attendance WHERE session_id = ? AND attended = 1")
        .get(row.session_id) as { n: number };
      expected = (row.session_rate ?? 0) / (attended.n > 0 ? attended.n : 1);
    }
    // Прощённое закрывает долг наравне с оплаченным: Мастер решил, что этих
    // денег не будет, и напоминать о них больше не о чем. В заработок оно при
    // этом не идёт — totalEarnings суммирует только amount_paid.
    if (expected > 0 && row.amount_paid + row.amount_forgiven < expected) {
      result.push({
        session_id: row.session_id,
        campaign_id: row.campaign_id,
        campaign_name: row.campaign_name,
        date: row.date,
        title: row.title,
        expected,
        paid: row.amount_paid,
        forgiven: row.amount_forgiven,
      });
    }
  }
  const campaigns=db.prepare(`SELECT DISTINCT c.id,c.name FROM campaigns c JOIN money_entries e ON e.campaign=c.id
    WHERE e.player=? AND e.kind IN ('charge','month') AND c.archived_at IS NULL`).all(playerId) as {id:number;name:string}[];
  for (const c of campaigns) {
    const entries=entriesFor(c.id).filter(e=>e.player===playerId);
    const {remaining}=balances(entries);
    for (const e of entries) {
      const owed=remaining.get(e.id);
      if (!owed || owed<=0) continue;
      const related=entries.filter(a=>a.meeting===e.meeting && (a.target===e.id || a.kind==="release" && entries.some(o=>o.id===a.target && o.target===e.id)));
      const paid=related.reduce((n,a)=>n+(a.kind==="allocate"?a.amount:a.kind==="release"?-a.amount:0),0);
      result.push({session_id:e.meeting ?? -e.id,campaign_id:c.id,campaign_name:c.name,date:e.day,
        title:e.meeting ? db.prepare("SELECT title FROM sessions WHERE id=?").pluck().get(e.meeting) as string|null : "Месяц "+e.day.slice(0,7),
        expected:(owed+paid)/100,paid:paid/100,forgiven:0,currency:e.unit});
    }
  }
  return result;
}

export interface CampaignDebt {
  currency?: string;
  player_id: number;
  player_name: string;
  owed: number;
  sessions: number;
}

/**
 * Кто и сколько должен по одной кампании.
 *
 * Считается тем же `unpaidSessionsForPlayer`, что показывает игроку его
 * собственный долг, — иначе два конца показывали бы разные числа. Здесь
 * результат только сужается до одной кампании и складывается по игрокам.
 *
 * Ростер, а не посещаемость: выбывший (`status = 'left'`) долг за собой
 * уносит, и Мастеру он нужен на виду не меньше, чем долг действующего.
 */
function rosterOf(campaignId: number): { id: number; name: string }[] {
  return db
    .prepare(
      `SELECT p.id, p.name FROM campaign_roster r
         JOIN players p ON p.id = r.player_id
        WHERE r.campaign_id = ? AND p.archived_at IS NULL
        ORDER BY p.name`
    )
    .all(campaignId) as { id: number; name: string }[];
}

export function debtsForCampaign(campaignId: number): CampaignDebt[] {
  const out: CampaignDebt[] = [];
  if (active(campaignId)) {
    const entries=entriesFor(campaignId);
    const {rows,remaining}=balances(entries);
    for (const r of rows) if (r.player && r.debt>0) out.push({
      player_id:r.player,player_name:String(db.prepare("SELECT name FROM players WHERE id=?").pluck().get(r.player)??"Участник "+r.player),
      owed:r.debt/100,currency:r.unit,sessions:entries.filter(e=>e.player===r.player && e.unit===r.unit && (remaining.get(e.id)??0)>0).length,
    });
    return out;
  }
  for (const p of rosterOf(campaignId)) {
    const mine = unpaidSessionsForPlayer(p.id).filter((u) => u.campaign_id === campaignId);
    if (mine.length === 0) continue;
    const owed = mine.reduce((sum, u) => sum + (u.expected - u.paid - u.forgiven), 0);
    if (owed <= 0) continue;
    out.push({
      player_id: p.id,
      player_name: p.name,
      owed: Math.round(owed * 100) / 100,
      sessions: mine.length,
    });
  }
  return out;
}

/**
 * Сколько игроков не доплатили за каждую сессию кампании — хвост «не оплатили N»
 * на строке вкладки «Сессии» (гриллинг 2026-10-23, Q8). Тем же счётом, что и
 * `debtsForCampaign`, чтобы строки сходились с «должны N игроков».
 */
export function unpaidCountBySession(campaignId: number): Map<number, number> {
  const counts = new Map<number, number>();
  if (active(campaignId)) {
    const entries=entriesFor(campaignId);
    const {remaining}=balances(entries);
    for (const e of entries) if(e.meeting && (remaining.get(e.id)??0)>0) counts.set(e.meeting,(counts.get(e.meeting)??0)+1);
    return counts;
  }
  for (const p of rosterOf(campaignId)) {
    for (const u of unpaidSessionsForPlayer(p.id)) {
      if (u.campaign_id === campaignId) counts.set(u.session_id, (counts.get(u.session_id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Прежняя сумма одной сессии — чтобы «Оплатил» можно было отменить. */
export interface PaidBefore {
  session_id: number;
  amount_paid: number;
}

/**
 * «Оплатил» на «Обзоре» кампании (гриллинг 2026-10-23, Q22): весь долг игрока
 * по кампании закрывается полной ставкой — каждой его неоплаченной сессии
 * ставится внесённое = ожидаемое минус прощённое. Частичная оплата остаётся
 * делом итогов сессии. Долг берётся тем же `unpaidSessionsForPlayer`, что и
 * показывает его, — закрывается ровно то, что было видно.
 */
export function settleCampaignDebt(campaignId: number, playerId: number): PaidBefore[] {
  const unpaid = unpaidSessionsForPlayer(playerId).filter((u) => u.campaign_id === campaignId);
  const update = db.prepare("UPDATE session_attendance SET amount_paid = ? WHERE session_id = ? AND player_id = ?");
  db.transaction(() => {
    for (const u of unpaid) update.run(u.expected - u.forgiven, u.session_id, playerId);
  })();
  return unpaid.map((u) => ({ session_id: u.session_id, amount_paid: u.paid }));
}

/** Откат «Оплатил»: прежние суммы, только у сессий этой кампании. */
export function restoreCampaignPayments(campaignId: number, playerId: number, rows: PaidBefore[]): void {
  const update = db.prepare(
    `UPDATE session_attendance SET amount_paid = ?
      WHERE session_id = ? AND player_id = ?
        AND session_id IN (SELECT id FROM sessions WHERE campaign_id = ?)`
  );
  db.transaction(() => {
    for (const r of rows) update.run(r.amount_paid, r.session_id, playerId, campaignId);
  })();
}
