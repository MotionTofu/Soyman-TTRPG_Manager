import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../db/db";
import { book, execute } from "../services/ledger";
import { balances } from "@soyman/shared";
import { financeRouter } from "./finance";
import { sessionsRouter } from "./sessions";
import { campaignEarnings, debtsForCampaign, totalEarnings } from "../services/finance";
import type { AuthedRequest } from "../services/auth";

const app = express()
  .use(express.json())
  .use((req: AuthedRequest, _res, next) => {
    req.user = {
      id: 1,
      role: req.headers.player ? "player" : "gm",
      playerId: null,
      username: "Test",
      isAdmin: false,
      tokenVersion: 1,
    };
    next();
  })
  .use("/finance", financeRouter)
  .use("/sessions", sessionsRouter);
db.exec(`
  INSERT INTO players(id,name) VALUES(1,'А'),(2,'Б'),(3,'В'),(4,'Г');
  INSERT INTO campaigns(id,name,payment_type,session_rate) VALUES(1,'A','paid',100),(2,'B','paid',25),(3,'C','free',0);
  INSERT INTO campaign_roster(campaign_id,player_id) VALUES(1,1),(1,2),(1,3),(2,4);
`);
function command(fields: object, c = 1) {
  return { command_id: randomUUID(), revision: book(c).revision, day: "2026-04-01", unit: "RUB", ...fields };
}
function submit(fields: object, c = 1) {
  execute(c, 1, command(fields, c));
  return book(c).entries.at(-1)!;
}
function meeting(day: string, c = 1) {
  return Number(db.prepare("INSERT INTO sessions(campaign_id,date) VALUES(?,?)").run(c, day).lastInsertRowid);
}
function held(id: number, participants: number[], bill: number[] = [], c = 1) {
  return request(app)
    .put("/sessions/" + id)
    .send({ status: "held", participants, bill, revision: book(c).revision });
}
function totals() {
  return balances(book(1).entries).rows.find((r) => !r.player && r.unit === "RUB")!;
}

it("приёмка, роль, потеря ответа, неизменность стоимости, изоляция команд", async () => {
  const id = meeting("2026-04-01");
  await held(id, [1]).expect(200);
  expect(debtsForCampaign(1)[0].owed).toBe(100);
  const target = book(1).entries.at(-1)!.id;
  const source = submit({ kind: "receipt", amount: 12000, player: 1 }).id;
  expect(() => submit({ kind: "allocate", amount: 10000, source, target, unit: "USD" })).toThrow();
  expect(() => submit({ kind: "refund", amount: 100, source, note: "x" }, 2)).toThrow();
  submit({ kind: "allocate", amount: 10000, source, target });
  expect(totals()).toMatchObject({ debt: 0, free: 2000 });
  expect(debtsForCampaign(1)).toEqual([]);
  const refund = command({ kind: "refund", amount: 2000, source, note: "Аванс" });
  const url = "/finance/1/ledger";
  await request(app).get(url).set("player", "1").expect(403);
  await request(app).post(url).set("player", "1").send(refund).expect(403);
  const first = await request(app).post(url).send(refund).expect(200);
  const other = command({ kind: "expense", amount: 750 });
  submit({ kind: "rate", amount: 20000, terms: { model: "seat", policy: "attended" } });
  expect((await request(app).post(url).send(refund).expect(200)).body).toEqual(first.body);
  expect(() => execute(1, 2, refund)).toThrow();
  expect(() => execute(1, 1, other)).toThrow();
  expect(() => execute(1, 1, { ...refund, amount: 1 })).toThrow();
  expect(totals()).toMatchObject({ debt: 0, free: 0, refunded: 2000, income: 10000, charged: 10000 });
  expect((await request(app).get("/sessions/" + id)).body.price.amount).toBe(10000);
  await request(app)
    .put("/sessions/" + id)
    .send({ stake_override: 50 })
    .expect(409);
  expect(campaignEarnings(1).earned).toBe(100);
  expect(totalEarnings().earned).toBe(100);
  const usd = meeting("2026-04-02");
  submit({
    kind: "booking",
    meeting: usd,
    amount: 10000,
    note: "Договор",
    terms: { model: "seat", policy: "attended" },
    unit: "USD",
  });
  await held(usd, [1]).expect(200);
  expect(debtsForCampaign(1)[0]).toMatchObject({ currency: "USD", owed: 100 });
  submit({ kind: "receipt", amount: 10000, unit: "USD", player: 1 });
  expect(totalEarnings().earnedByCurrency).toEqual([
    { earned: 100, currency: "RUB" },
    { earned: 100, currency: "USD" },
  ]);
});

it("стол, округление, пропуски, личная ставка, скидка и ручной месяц", async () => {
  for (const [model, policy, expected] of [
    ["present", "attended", [5001, 5000]],
    ["roster", "attended", [3334, 3334, 3333]],
    ["payer", "attended", [10001]],
    ["seat", "late", [10001, 10001, 10001]],
    ["seat", "manual", [10001]],
    ["seat", "reserved", [10001, 10001, 10001]],
  ] as const) {
    submit({ kind: "rate", amount: 10001, terms: { model, policy, payer: 3, until: "2026-04-30" } });
    const id = meeting("2026-04-05");
    await held(id, [1, 2], [3]).expect(200);
    expect(
      book(1)
        .entries.filter((e) => e.meeting === id && e.kind === "charge")
        .map((e) => e.amount),
    ).toEqual(expected);
  }
  submit({ kind: "personal", player: 2, amount: 1250 });
  const m = meeting("2026-05-05");
  await held(m, [2]).expect(200);
  const charge = book(1).entries.at(-1)!;
  expect(charge.amount).toBe(1250);
  submit({ kind: "discount", day: "2026-05-05", amount: 250, target: charge.id, note: "Льгота" });
  submit({ kind: "adjust", day: "2026-05-05", amount: -100, target: charge.id, note: "Уточнение" });
  expect(balances(book(1).entries).remaining.get(charge.id)).toBe(900);
  submit({ kind: "rate", day: "2026-06-01", amount: 30000, terms: { model: "month", policy: "attended" } });
  await held(meeting("2026-06-05"), [1, 2]).expect(200);
  expect(book(1).entries.at(-1)!.kind).toBe("held");
  const month = { kind: "month", day: "2026-07-12", players: [1, 2] };
  submit(month);
  expect(() => submit({ ...month, players: [3, 1] })).toThrow();
  expect(
    book(1)
      .entries.filter((e) => e.kind === "month")
      .map((e) => e.amount),
  ).toEqual([30000, 1250]);
});

it("резерв, перенос, возврат, исправление, взнос и расход", () => {
  const source = submit({ kind: "receipt", amount: 3000, player: 4 }, 2).id;
  const reserve = submit({ kind: "reserve", source, meeting: meeting("2026-06-12", 2), amount: 2000 }, 2);
  expect(() => submit({ kind: "refund", source, amount: 2000, note: "нет" }, 2)).toThrow();
  submit({ kind: "unreserve", source: reserve.id, amount: 2000, note: "перенос" }, 2);
  const refund = submit({ kind: "refund", source, amount: 2000, note: "возврат" }, 2);
  submit({ kind: "reverse", source: refund.id, note: "ошибка" }, 2);
  submit({ kind: "gift", amount: 500 }, 2);
  submit({ kind: "expense", amount: 250 }, 2);
  expect(balances(book(2).entries).rows[0]).toMatchObject({ reserved: 0, free: 3000, profit: 3250 });
});

it("отказ в конце транзакции не оставляет ни начисления, ни смены статуса", async () => {
  const id = meeting("2026-05-10");
  db.exec(
    "CREATE TRIGGER stop_money BEFORE INSERT ON money_entries WHEN NEW.kind='charge' BEGIN SELECT RAISE(ABORT,'test'); END",
  );
  try {
    await held(id, [1]).expect(500);
  } finally {
    db.exec("DROP TRIGGER stop_money");
  }
  expect(book(1).meetings.find((m) => m.id === id)?.status).toBe("planned");
  expect(book(1).entries.some((e) => e.meeting === id)).toBe(false);
  await held(meeting("2026-05-12", 3), [], [], 3).expect(200);
  expect(book(3).entries).toEqual([]);
});

it("неизвестная единица сохраняется, пустую подтверждает мастер, бронирование переживает изменение валюты", async () => {
  db.exec(
    "INSERT INTO campaigns(id,name,currency,payment_type) VALUES(5,'test','талер','paid'); INSERT INTO money_entries(campaign,kind,amount,unit,day) VALUES(5,'gift',123,'','2026-01-01')",
  );
  const id = meeting("2026-03-01", 5);
  await request(app)
    .put("/sessions/" + id)
    .send({ stake_override: 121.25 })
    .expect(200);
  db.exec("UPDATE campaigns SET currency='USD' WHERE id=5");
  expect((await request(app).get("/sessions/" + id)).body.price).toMatchObject({
    amount: 12125,
    unit: "талер",
    booked: true,
  });
  expect(book(5).entries[0].unit).toBe("");
  submit({ kind: "confirm", unit: "талер", note: "По договору" }, 5);
  expect(book(5).entries[0]).toMatchObject({ originalUnit: "", unit: "талер" });
  expect(totalEarnings().earnedByCurrency).toContainEqual({ currency: "талер", earned: 1.23 });
  expect(() => submit({ kind: "confirm", unit: "USD", note: "Повтор" }, 5)).toThrow();
});

it("не меняет сумму зачёта при переносе и не разрешает повторное освобождение", async () => {
  const id = meeting("2026-01-10", 2);
  await held(id, [4], [], 2).expect(200);
  const target = book(2).entries.at(-1)!.id;
  const source = submit({ kind: "receipt", amount: 2500, player: 4 }, 2).id;
  const a = submit({ kind: "allocate", source, target, amount: 2500 }, 2);
  const release = { kind: "release", source: a.id, amount: 1500, note: "На другую встречу" };
  submit(release, 2);
  expect(() => submit(release, 2)).toThrow();
  expect(balances(book(2).entries).remaining.get(target)).toBe(1500);
  expect(balances(book(2).entries).available.get(source)).toBe(1500);
  expect(debtsForCampaign(2)[0].owed).toBe(15);
});

it("скрытое поле цены не создаёт платную бронь для бесплатной встречи", async () => {
  const id = meeting("2026-03-10", 2);
  await request(app)
    .put("/sessions/" + id)
    .send({ payment_override: "free", stake_override: 80 })
    .expect(200);
  expect((await request(app).get("/sessions/" + id)).body.price).toMatchObject({
    model: "free",
    booked: false,
    amount: 0,
  });
  await held(id, [4], [], 2).expect(200);
  expect(book(2).entries.filter(e => e.meeting === id && e.kind === "charge")).toHaveLength(0);
});
