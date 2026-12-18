import { createHash, randomUUID } from "node:crypto";
import { balances, calendarDay, commandKey, shares, tariffAt, type Entry, type Tariff } from "@soyman/shared";
import { z } from "zod";
import { db } from "../db/db";

export class LedgerError extends Error {}
function check(ok: unknown, message = "Проверьте сумму, валюту и назначение операции"): asserts ok {
  if (!ok) throw new LedgerError(message);
}
const id = z.number().int().positive();
const day = z.string().refine(calendarDay);
const unit = z.string().trim().min(1).max(16);
const terms = z
  .object({
    model: z.enum(["seat", "present", "roster", "payer", "month", "gift", "free"]),
    policy: z.enum(["attended", "reserved", "late", "manual"]),
    until: day.optional(),
    payer: id.optional(),
  })
  .strict();
const schema = z
  .object({
    command_id: z.string().refine(commandKey),
    revision: z.string(),
    day,
    unit,
    kind: z.enum([
      "confirm",
      "rate",
      "personal",
      "booking",
      "fx",
      "month",
      "receipt",
      "gift",
      "expense",
      "discount",
      "adjust",
      "allocate",
      "reserve",
      "release",
      "unreserve",
      "refund",
      "reverse",
    ]),
    amount: z.number().int().min(-1e12).max(1e12).default(0),
    note: z.string().trim().max(512).default(""),
    player: id.optional(),
    meeting: id.optional(),
    source: id.optional(),
    target: id.optional(),
    players: z.array(id).optional(),
    terms: terms.optional(),
    base: unit.optional(),
    quote: z.number().finite().positive().max(1e9).optional(),
  })
  .strict();

export function entriesFor(campaign: number) {
  const entries = (
    db.prepare("SELECT * FROM money_entries WHERE campaign=? ORDER BY id").all(campaign) as (Omit<
      Entry,
      "terms"
    > & { terms: string })[]
  ).map((e) => ({ ...e, terms: JSON.parse(e.terms) as Entry["terms"] }));
  const confirmed = entries.find((e) => e.kind === "confirm");
  return confirmed
    ? entries.map((e) => (e.unit ? e : { ...e, originalUnit: e.unit, unit: confirmed.unit }))
    : entries;
}
export function active(campaign: number) {
  return !!db.prepare("SELECT 1 FROM money_entries WHERE campaign=? LIMIT 1").get(campaign);
}
type Meeting = {
  id: number;
  date: string;
  status: string;
  stake_override: number | null;
  payment_override: string | null;
};
export function book(campaign: number) {
  const c = db
    .prepare(
      "SELECT currency,payment_type,payment_frequency,session_rate,rate_split FROM campaigns WHERE id=? AND role='gm'",
    )
    .get(campaign) as
    | {
        currency: string | null;
        payment_type: string;
        payment_frequency: string;
        session_rate: number;
        rate_split: string;
      }
    | undefined;
  check(c, "Кампания мастера недоступна");
  const entries = entriesFor(campaign);
  const meetings = db
    .prepare(
      "SELECT id,date,status,stake_override,payment_override FROM sessions WHERE campaign_id=? AND archived_at IS NULL ORDER BY date,id",
    )
    .all(campaign) as Meeting[];
  const roster = db
    .prepare(
      "SELECT player_id FROM campaign_roster r JOIN players p ON p.id=r.player_id WHERE r.campaign_id=? AND r.status='active' AND p.archived_at IS NULL ORDER BY player_id",
    )
    .pluck()
    .all(campaign) as number[];
  const attendance = db
    .prepare(
      "SELECT a.session_id,a.player_id,a.attended FROM session_attendance a JOIN sessions s ON a.session_id=s.id WHERE s.campaign_id=? AND s.status='planned' ORDER BY a.session_id,a.player_id",
    )
    .all(campaign);
  const revision = createHash("sha256")
    .update(JSON.stringify([c, entries.at(-1)?.id, meetings, roster, attendance]))
    .digest("hex");
  return { c, entries, meetings, roster, revision };
}
type Book = ReturnType<typeof book>;

function pricing(b: Book, date: string, s?: Meeting) {
  const { c, entries } = b;
  const rate = tariffAt(entries, date, null, s?.id);
  const mode = s?.payment_override || c.payment_type;
  const model =
    mode === "free"
      ? "free"
      : mode !== "paid"
        ? "gift"
        : c.payment_frequency === "per_month"
          ? "month"
          : c.rate_split === "per_table"
            ? "present"
            : "seat";
  const fallback = {
    amount: mode === "paid" ? Math.round((c.session_rate || 0) * 100) : 0,
    unit: c.currency?.trim() || "",
    terms: { model, policy: "attended" } as Tariff,
  };
  if (rate?.kind === "booking") return rate;
  if (s?.payment_override === "free" || s?.payment_override === "negotiable") return fallback;
  if (mode === "paid" && s?.stake_override != null)
    return {
      ...fallback,
      amount: Math.round(s.stake_override * 100),
      terms: { ...fallback.terms, model: "seat" as const },
    };
  return rate ?? fallback;
}
export function meetingPrice(b: Book, s: Meeting) {
  const fixed = b.entries.find((e) => e.meeting === s.id && e.kind === "held");
  const p = fixed ?? pricing(b, s.date, s);
  return {
    amount: p.amount,
    unit: p.unit,
    model: p.terms.model,
    policy: p.terms.policy,
    booked: "kind" in p && p.kind === "booking",
    fixed: !!fixed,
    revision: b.revision,
  };
}
function writer(campaign: number, actor: number, command: string) {
  const insert =
    db.prepare(`INSERT INTO money_entries(campaign,actor,command,kind,day,unit,amount,player,meeting,source,target,note,terms)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  return (
    kind: Entry["kind"],
    date: string,
    currency: string,
    amount: number,
    opts: Partial<Pick<Entry, "player" | "meeting" | "source" | "target" | "note">> & { terms?: object } = {},
  ) => {
    check(Number.isSafeInteger(amount) && Math.abs(amount) <= 1e12 && currency.trim() && calendarDay(date));
    return Number(
      insert.run(
        campaign,
        actor,
        command,
        kind,
        date,
        currency,
        amount,
        opts.player ?? null,
        opts.meeting ?? null,
        opts.source ?? null,
        opts.target ?? null,
        opts.note ?? "",
        JSON.stringify(opts.terms ?? {}),
      ).lastInsertRowid,
    );
  };
}
// В старой форме цена места — явное исключение. Сохраняем единицу вместе
// с ценой, чтобы переименование валюты кампании не меняло договорённость.
export function agreeSeat(meeting: number, actor: number) {
  const s = db
    .prepare(
      `SELECT s.campaign_id,s.date,s.stake_override,c.currency FROM sessions s
    JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=? AND c.role='gm' AND coalesce(s.payment_override,c.payment_type)='paid'`,
    )
    .get(meeting) as
    { campaign_id: number; date: string; stake_override: number | null; currency: string } | undefined;
  if (!s || s.stake_override == null) return;
  check(s.stake_override >= 0 && s.currency?.trim());
  writer(s.campaign_id, actor, randomUUID())(
    "booking",
    s.date,
    s.currency.trim(),
    Math.round(s.stake_override * 100),
    { meeting, terms: { model: "seat", policy: "attended" }, note: "Согласованная цена места" },
  );
}

function personal(b: Book, date: string, p: number, rate: { amount: number; unit: string }) {
  const own = tariffAt(b.entries, date, p);
  return own && own.unit === rate.unit ? own.amount : rate.amount;
}

// Вызывается внутри той же транзакции, что и смена статуса встречи.
export function capture(meeting: number, actor: number, bill: number[] = []) {
  const s = db
    .prepare("SELECT s.* FROM sessions s JOIN campaigns c ON c.id=s.campaign_id WHERE s.id=? AND c.role='gm'")
    .get(meeting) as Meeting & { campaign_id: number };
  if (
    !s ||
    s.status !== "held" ||
    db.prepare("SELECT 1 FROM money_entries WHERE meeting=? AND kind='held'").get(meeting)
  )
    return;
  const b = book(s.campaign_id);
  const rate = pricing(b, s.date, s);
  const { model, policy, payer } = rate.terms;
  if (model === "free" && !b.entries.length) {
    db.prepare("UPDATE sessions SET payment_override='free' WHERE id=?").run(meeting);
    return;
  }
  const present = db
    .prepare("SELECT player_id FROM session_attendance WHERE session_id=? AND attended=1 ORDER BY player_id")
    .pluck()
    .all(meeting) as number[];
  check(
    present.every((p) => b.roster.includes(p)),
    "Проверьте состав участников встречи",
  );
  check(Array.isArray(bill) && bill.every((p) => b.roster.includes(p)) && new Set(bill).size === bill.length);
  const players =
    model === "payer"
      ? [payer!]
      : model === "roster"
        ? b.roster
        : model === "present"
          ? present
          : policy === "reserved"
            ? [...new Set([...b.roster, ...present])]
            : policy === "manual"
              ? bill
              : policy === "late"
                ? [...new Set([...present, ...bill])]
                : present;
  if (model === "payer") check(b.roster.includes(payer!), "Выберите действующего плательщика за стол");
  if (["present", "roster"].includes(model))
    check(players.length || !rate.amount, "Не выбраны участники для распределения цены стола");
  const add = writer(s.campaign_id, actor, randomUUID());
  add("held", s.date, rate.unit, rate.amount, {
    meeting,
    terms: { ...rate.terms, participants: present, bill: players },
  });
  if (["free", "month", "gift"].includes(model)) return;
  for (const share of shares(model, rate.amount, players)) {
    const amount =
      model === "seat" && s.stake_override == null && !("kind" in rate && rate.kind === "booking")
        ? personal(b, s.date, share.player, rate)
        : share.amount;
    add("charge", s.date, rate.unit, amount, { meeting, player: share.player, terms: rate.terms });
  }
}

export function execute(campaign: number, actor: number, body: unknown) {
  const parsed = schema.safeParse(body);
  check(parsed.success, "Проверьте реквизиты, дату и сумму команды");
  const x = parsed.data;
  const { kind, day: date, unit: currency, amount, player, meeting, note, command_id: key } = x;
  return db
    .transaction(() => {
      const payload = JSON.stringify(x);
      const prev = db.prepare("SELECT * FROM money_commands WHERE key=?").get(key) as
        { campaign: number; actor: number; payload: string; result: string } | undefined;
      if (prev) {
        check(
          prev.campaign === campaign && prev.actor === actor && prev.payload === payload,
          "Ключ уже использован для другой команды",
        );
        return { result: JSON.parse(prev.result), replay: true };
      }
      const b = book(campaign);
      check(x.revision === b.revision, "Данные изменились. Сверьте журнал и повторите действие");
      const add = writer(campaign, actor, key);
      const { entries, roster, meetings } = b;
      const planned = meetings.find((m) => m.id === meeting && m.status === "planned");
      const { available, remaining } = balances(entries);
      const src = entries.find((e) => e.id === x.source);
      const dst = entries.find((e) => e.id === x.target);
      const member = player && (roster.includes(player) || entries.some((e) => e.player === player));
      const valid = amount > 0;
      if (src && calendarDay(src.day) && src.command) check(date >= src.day, "Дата раньше исходной операции");
      if (dst && calendarDay(dst.day) && dst.command) check(date >= dst.day, "Дата раньше начисления");
      switch (kind) {
        case "confirm":
          check(entries.some((e) => !e.unit) && note, "Укажите причину подтверждения исторической валюты");
          add(kind, date, currency, 0, { note });
          break;
        case "fx":
          check(x.base && x.base !== currency && x.quote);
          add(kind, date, currency, 0, { note, terms: { base: x.base, quote: x.quote } });
          break;
        case "personal":
          check(player && roster.includes(player) && amount >= 0 && (!x.terms?.until || date <= x.terms.until));
          add(kind, date, currency, amount, { player, note, terms: { until: x.terms?.until } });
          break;
        case "rate":
        case "booking": {
          const t = x.terms;
          check(t && amount >= 0 && (!t.until || date <= t.until));
          if (t.model === "payer") check(t.payer && roster.includes(t.payer), "Укажите плательщика");
          if (kind === "booking") check(planned && note, "Укажите согласованные условия и будущую встречу");
          else check(!meeting);
          add(kind, date, currency, amount, { meeting, note, terms: t });
          break;
        }
        case "month": {
          const rate = pricing(b, date);
          check(
            rate.terms.model === "month" && rate.unit === currency && x.players?.length,
            "Проверьте месячный тариф на выбранную дату и состав",
          );
          check(new Set(x.players).size === x.players.length);
          for (const p of x.players) {
            check(
              roster.includes(p) &&
                !entries.some(
                  (e) => e.kind === "month" && e.player === p && e.day.slice(0, 7) === date.slice(0, 7),
                ),
              "Проверьте состав. За этот месяц уже может быть начисление",
            );
            add(kind, date, currency, personal(b, date, p, rate), { player: p, note, terms: rate.terms });
          }
          break;
        }
        case "expense":
        case "gift":
        case "receipt":
          check(valid && (kind === "expense" || member || (kind === "gift" && !player)));
          add(kind, date, currency, amount, { player: kind === "expense" ? null : player, note });
          break;
        case "refund":
        case "reserve":
        case "allocate":
          check(
            src && src.kind === "receipt" && src.unit === currency && valid && amount <= available.get(src.id)!,
            "Недостаточно свободного аванса в этой валюте",
          );
          if (kind === "allocate")
            check(dst && dst.unit === currency && dst.player === src.player && amount <= remaining.get(dst.id)!);
          if (kind === "refund") check(note, "Укажите причину возврата");
          if (kind === "reserve") check(planned);
          add(kind, date, currency, amount, {
            player: src.player,
            source: src.id,
            note,
            meeting: kind === "reserve" ? meeting : kind === "allocate" ? dst?.meeting : null,
            target: kind === "allocate" ? dst?.id : null,
          });
          break;
        case "release":
        case "unreserve":
          check(
            src &&
              src.kind === (kind === "release" ? "allocate" : "reserve") &&
              src.unit === currency &&
              note &&
              valid &&
              amount <=
                src.amount -
                  entries.filter((e) => e.kind === kind && e.target === src.id).reduce((a, e) => a + e.amount, 0),
          );
          add(kind, date, currency, amount, {
            player: src.player,
            source: src.source,
            target: src.id,
            meeting: src.meeting,
            note,
          });
          break;
        case "discount":
        case "adjust":
          check(
            dst &&
              dst.unit === currency &&
              remaining.has(dst.id) &&
              note &&
              amount !== 0 &&
              (kind === "discount"
                ? valid && amount <= remaining.get(dst.id)!
                : amount + remaining.get(dst.id)! >= 0),
          );
          add(kind, date, currency, amount, { player: dst.player, target: dst.id, meeting: dst.meeting, note });
          break;
        case "reverse":
          check(
            src &&
              src.unit === currency &&
              ["expense", "gift", "receipt", "refund", "adjust", "discount"].includes(src.kind) &&
              note &&
              !entries.some((e) => e.kind === "reverse" && e.source === src.id),
          );
          if (src.kind === "receipt")
            check(available.get(src.id) === src.amount, "Сначала освободите распределённые средства");
          if (src.kind === "adjust") check(remaining.get(src.target!)! >= src.amount);
          if (src.kind === "refund") check(!entries.some((e) => e.kind === "reverse" && e.source === src.source));
          add(kind, date, currency, -src.amount, {
            source: src.id,
            target: src.target,
            player: src.player,
            meeting: src.meeting,
            note,
            terms: { original: src.kind },
          });
          break;
      }
      const updated = book(campaign);
      const result = { command_id: key, revision: updated.revision, lastEntry: updated.entries.at(-1)?.id };
      db.prepare("INSERT INTO money_commands VALUES (?,?,?,?,?)").run(
        key,
        campaign,
        actor,
        payload,
        JSON.stringify(result),
      );
      return { result, replay: false };
    })
    .immediate();
}
