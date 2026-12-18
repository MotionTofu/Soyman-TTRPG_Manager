/** Денежные поля журнала — сотые доли исходной единицы. */
export type Tariff = {
  model: "seat" | "present" | "roster" | "payer" | "month" | "gift" | "free";
  policy: "attended" | "reserved" | "late" | "manual";
  payer?: number;
  until?: string;
};
export type EntryKind =
  | "confirm"
  | "rate"
  | "personal"
  | "booking"
  | "fx"
  | "held"
  | "charge"
  | "month"
  | "discount"
  | "adjust"
  | "receipt"
  | "gift"
  | "allocate"
  | "release"
  | "refund"
  | "reserve"
  | "unreserve"
  | "expense"
  | "reverse";
export interface Entry {
  id: number;
  kind: EntryKind;
  originalUnit?: string;
  day: string;
  unit: string;
  amount: number;
  player: number | null;
  meeting: number | null;
  source: number | null;
  target: number | null;
  note: string;
  actor: number;
  recorded: string;
  command: string;
  terms: Tariff & {
    base?: string;
    quote?: number;
    original?: EntryKind;
    participants?: number[];
    bill?: number[];
  };
}

export const operations: Record<EntryKind, string> = {
  confirm: "Подтвердить валюту",
  rate: "Тариф",
  personal: "Личная ставка",
  booking: "Бронь",
  fx: "Курс",
  held: "Проведено",
  charge: "Начисление",
  month: "За месяц",
  discount: "Скидка",
  adjust: "Поправка",
  receipt: "Поступление",
  gift: "Взнос",
  allocate: "Зачёт",
  release: "Снять зачёт",
  reserve: "Резерв",
  unreserve: "Снять резерв",
  refund: "Возврат",
  expense: "Расход",
  reverse: "Сторно",
};

export function balances(entries: Entry[]) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const sums = new Map<
    string,
    {
      unit: string;
      player: number | null;
      held: number;
      charged: number;
      received: number;
      allocated: number;
      reserved: number;
      refunded: number;
      expenses: number;
      gifts: number;
    }
  >();
  const available = new Map<number, number>();
  const remaining = new Map<number, number>();
  function add(map: Map<number, number>, key: number | null, delta: number) {
    if (key != null) map.set(key, (map.get(key) ?? 0) + delta);
  }
  for (const e of entries) {
    if (["confirm", "rate", "personal", "booking", "fx"].includes(e.kind)) continue;
    const k = e.kind === "reverse" ? e.terms.original : e.kind;
    const a = e.amount;
    if (k === "receipt") {
      if (e.kind === "reverse") add(available, e.source, a);
      else available.set(e.id, a);
    }
    if (k === "charge" || k === "month") remaining.set(e.id, a);
    if (k === "refund" || k === "allocate" || k === "reserve")
      add(available, e.kind === "reverse" ? (byId.get(e.source!)?.source ?? null) : e.source, -a);
    if (k === "release" || k === "unreserve") add(available, e.source, a);
    if (k === "discount" || k === "allocate") add(remaining, e.target, -a);
    if (k === "adjust" || k === "release")
      add(remaining, k === "release" ? (byId.get(e.target!)?.target ?? null) : e.target, a);
    for (const player of e.player ? [null, e.player] : [null]) {
      const key = JSON.stringify([e.unit, player]);
      const row = sums.get(key) ?? {
        unit: e.unit,
        player,
        held: 0,
        charged: 0,
        received: 0,
        allocated: 0,
        reserved: 0,
        refunded: 0,
        expenses: 0,
        gifts: 0,
      };
      switch (k) {
        case "held":
          row.held++;
          break;
        case "charge":
        case "month":
        case "adjust":
          row.charged += a;
          break;
        case "discount":
          row.charged -= a;
          break;
        case "gift":
          row.gifts += a;
          row.received += a;
          break;
        case "receipt":
          row.received += a;
          break;
        case "allocate":
          row.allocated += a;
          break;
        case "release":
          row.allocated -= a;
          break;
        case "reserve":
          row.reserved += a;
          break;
        case "unreserve":
          row.reserved -= a;
          break;
        case "refund":
          row.refunded += a;
          break;
        case "expense":
          row.expenses += a;
          break;
      }
      sums.set(key, row);
    }
  }
  const rows = [...sums.values()].map((r) => ({
    ...r,
    debt: r.charged - r.allocated,
    free: r.received - r.gifts - r.refunded - r.allocated - r.reserved,
    income: r.received - r.refunded,
    profit: r.received - r.refunded - r.expenses,
  }));
  return { rows, available, remaining };
}

export function tariffAt(entries: Entry[], day: string, player: number | null, meeting?: number) {
  const fixed = meeting && [...entries].reverse().find((e) => e.kind === "booking" && e.meeting === meeting);
  if (fixed) return fixed;
  return entries
    .filter(
      (e) =>
        e.kind === (player ? "personal" : "rate") &&
        e.player === player &&
        e.day <= day &&
        (!e.terms.until || day <= e.terms.until),
    )
    .sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id)[0];
}

export function shares(model: Tariff["model"], amount: number, ids: number[]) {
  const split = model === "present" || model === "roster";
  return [...ids]
    .sort((a, b) => a - b)
    .map((player, i) => ({
      player,
      amount: split ? Math.floor(amount / ids.length) + Number(i < amount % ids.length) : amount,
    }));
}
