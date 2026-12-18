import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { financeRouter } from "./finance";

it("сводка считает активные кампании мастера независимо от проведённых сессий", async () => {
  db.exec(`
    INSERT INTO campaigns (id, name, role, status, archived_at) VALUES
      (1, 'Без сессий', 'gm', 'active', NULL),
      (2, 'На паузе', 'gm', 'paused', NULL),
      (3, 'Завершена', 'gm', 'completed', NULL),
      (4, 'В роли игрока', 'player', 'active', NULL),
      (5, 'В архиве', 'gm', 'active', '2026-11-01');
    INSERT INTO sessions (campaign_id, date, status) VALUES
      (2, '2026-10-01', 'held'), (3, '2026-10-02', 'held'),
      (4, '2026-10-03', 'held'), (5, '2026-10-04', 'held');
  `);

  const app = express().use("/finance", financeRouter);
  const initial = await request(app).get("/finance/summary").expect(200);
  expect(initial.body).toMatchObject({ campaigns: 1, heldSessions: 2, playedSessions: 1 });

  db.prepare("UPDATE campaigns SET status = 'paused' WHERE id = 1").run();
  const afterPause = await request(app).get("/finance/summary").expect(200);
  expect(afterPause.body).toMatchObject({ campaigns: 0, heldSessions: 2, playedSessions: 1 });
});

it("сессии и взносы не перемножаются, пустые валюты разных кампаний учитываются раздельно", async () => {
  db.exec(`
    INSERT INTO campaigns (id, name, currency) VALUES
      (21,'Платная','RUB'),(22,'Вторая',''),(23,'Третья',NULL),(24,'Ещё одна','жетоны');
    INSERT INTO players(id, name) VALUES (21,'Ира');
    INSERT INTO sessions(id, campaign_id, date, archived_at)
      VALUES (21,21,'2026-11-25','2026-11-26');
    INSERT INTO session_attendance(session_id, player_id, amount_paid, amount_forgiven)
      VALUES (21,21,3.75,50);
    INSERT INTO campaign_extra_payments(campaign_id, date, amount)
      VALUES (21,'2026-11-25',1.25),(21,'2026-11-25',2.50);
  `);
  const app = express().use("/finance", financeRouter);
  const read = async () => (await request(app).get("/finance/summary").expect(200)).body;
  expect(await read()).toMatchObject({ earned: 7.5, earnedByCurrency: [{ currency: "RUB", earned: 7.5 }] });
  db.exec(`
    UPDATE campaigns SET name = 'Новое имя' WHERE id = 21;
    INSERT INTO campaign_extra_payments(campaign_id, date, amount)
      VALUES (22,'2026-11-25',10),(23,'2026-11-25',20),(24,'2026-11-25',5);
  `);
  expect((await read()).earnedByCurrency).toEqual([
    { currency: "RUB", earned: 7.5 }, { currency: "жетоны", earned: 5 },
    { currency: null, earned: 10 }, { currency: null, earned: 20 },
  ]);
});
