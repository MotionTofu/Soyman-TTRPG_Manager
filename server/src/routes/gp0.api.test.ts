import express from "express";
import request from "supertest";
import { beforeAll, expect, it, vi } from "vitest";
import { db } from "../db/db";
import type { AuthedRequest } from "../services/auth";
import { systemsRouter } from "./systems";
import { statblocksRouter } from "./statblocks";
import { financeRouter } from "./finance";
import { campaignsRouter } from "./campaigns";
import { broadcastToCampaign } from "../services/realtime";

vi.mock("../services/realtime", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/realtime")>(),
  broadcastToCampaign: vi.fn(),
}));

const app = express().use(express.json());
app.use((req: AuthedRequest, _res, next) => {
  const gm = !req.get("as-player");
  req.user = { id: gm ? 1 : 2, role: gm ? "gm" : "player", username: "test", playerId: gm ? null : 1, isAdmin: gm, tokenVersion: 0 };
  next();
});
app.use("/systems", systemsRouter);
app.use("/statblocks", statblocksRouter);
app.use("/finance", financeRouter);
app.use("/campaigns", campaignsRouter);

beforeAll(() => {
  db.exec(`
    INSERT INTO systems(id,name) VALUES (101,'Игра'),(102,'Другая');
    INSERT INTO system_sections(id,system_id,name) VALUES(101,101,'Раздел'),(102,102,'Чужой раздел');
    INSERT INTO compendium_entries(id,system_id,section_id,name,description,data,secret) VALUES
      (101,101,101,'Меч','Клинок','{"damage":2}','скрытая цель'),
      (102,101,101,'Не связан','','{}',''),
      (103,102,102,'Чужая запись','','{}','');
    INSERT INTO campaigns(id,name,system_id,currency) VALUES
      (101,'А',101,'RUB'),(102,'Б',101,'USD'),(103,'В',102,'USD'),(104,'Г',101,'RUB');
    UPDATE campaigns SET archived_at = '2026-11-25' WHERE id = 104;
    INSERT INTO players(id,name) VALUES(1,'Ира');
    INSERT INTO characters(id,player_id,campaign_id,character_name) VALUES(101,1,101,'Ада');
    INSERT INTO statblocks(id,owner_type,owner_id,format,content) VALUES
      (101,'character',101,'dnd_character','{"systemId":101,"characterName":"Ада","entryId":101,"spellEntryId":103}');
    INSERT INTO campaign_extra_payments(campaign_id,date,amount) VALUES
      (101,'2026-11-25',100),(102,'2026-11-25',100),(104,'2026-11-25',300);
  `);
});

it("сводка сохраняет обе валюты и исключает архивную кампанию", async () => {
  const { body } = await request(app).get("/finance/summary").expect(200);
  expect(body.earnedByCurrency).toEqual([{ currency: "RUB", earned: 100 }, { currency: "USD", earned: 100 }]);
  expect(body.earned).toBeNull();
});

it("смена валюты не переименовывает существующие поступления", async () => {
  await request(app).put("/campaigns/101").send({ currency: "EUR" }).expect(409);
  expect(db.prepare("SELECT currency FROM campaigns WHERE id = 101").get()).toEqual({ currency: "RUB" });
});

it("показывает только выбранной кампании и только видимые поля карточки", async () => {
  vi.mocked(broadcastToCampaign).mockClear();
  await request(app).post("/systems/101/show-entries").send({ campaign_id: 101, entry_ids: [101] }).expect(200);
  expect(broadcastToCampaign).toHaveBeenCalledTimes(1);
  expect(broadcastToCampaign).toHaveBeenCalledWith(101, "show-entries", {
    campaign_id: 101, system_id: 101, entries: [{ id: 101, name: "Меч", description: "Клинок", kind: "wiki" }],
  });
});

it("без адресата, при несовпадении системы или архивации ничего не рассылает", async () => {
  vi.mocked(broadcastToCampaign).mockClear();
  for (const campaign_id of [undefined, 103, 104, 0, "101"]) {
    const res = await request(app).post("/systems/101/show-entries").send({ campaign_id, entry_ids: [101] });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  }
  await request(app).post("/systems/101/show-entries").send({ campaign_id: 101, entry_ids: [101, 103] }).expect(400);
  await request(app).post("/systems/101/show-entries").set("as-player", "1").send({ campaign_id: 101, entry_ids: [101] }).expect(403);
  expect(broadcastToCampaign).not.toHaveBeenCalled();
});

it("полный справочник доступен только в личной копии мастера", async () => {
  const path = "/statblocks/101/portable?kind=backup";
  await request(app).get(path).set("as-player", "1").expect(403);
  const { body } = await request(app).get(path).expect(200);
  expect(body.catalog.entries.map((e: { id: number }) => e.id)).toEqual([101, 102]);
  expect(body.format).toBe("soyman-1shot-backup");
});

it("в HTML героя нет соседнего справочника, тайны мастера и лишней записи", async () => {
  const { body } = await request(app).get("/statblocks/101/portable").set("as-player", "1").expect(200);
  expect(body.format).toBe("soyman-1shot-portable");
  expect(body.catalog.entries.map((e: { id: number }) => e.id)).toEqual([101]);
  expect(JSON.stringify(body)).not.toMatch(/скрытая цель|Чужая запись|Чужой раздел|Не связан/);
});
