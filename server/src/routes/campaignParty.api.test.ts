import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { ensureProjectWorkbook } from "../services/projectWorkbooks";
import { campaignsRouter } from "./campaigns";
import { apiRoleGate } from "../services/playerAccess";

const app = express().use(express.json()).use(campaignsRouter);
const add = (sql: string, ...args: number[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
it("показывает старые данные без записи и меняет только выбранные поля в одной кампании", async () => {
  const c = add("INSERT INTO campaigns(name) VALUES('Партия')");
  const other = add("INSERT INTO campaigns(name) VALUES('Соседи')");
  const player = add("INSERT INTO players(name,notes) VALUES('Анна','Не менять')");
  const hero = add(
    "INSERT INTO characters(player_id,campaign_id,character_name,backstory) VALUES(?,?,'Энн','Биография')",
    player,
    c,
  );
  const session = add("INSERT INTO sessions(campaign_id,date) VALUES(?,'2026-03-16')", c);
  const journal = add(
    "INSERT INTO world_exploration_entries(player_id,campaign_id,session_id,kind,description) VALUES(?,?,?,'','Лампа')",
    player,
    c,
    session,
  );
  const line = add("INSERT INTO story_secrets(campaign_id,kind,title) VALUES(?,'thread','Мост')", c);
  const gm = add("INSERT INTO users(username,password_hash,role) VALUES('party-gm','test','gm')");
  const book = ensureProjectWorkbook(db, gm, "campaign", c)!;
  db.prepare("UPDATE workbook_instances SET answers_json=? WHERE id=?").run(
    JSON.stringify({ heroes: { situation: "Не трогать", cards: [{ ending: "Ответ" }] } }),
    book,
  );
  const old = () =>
    [
      ["players", player],
      ["characters", hero],
      ["workbook_instances", book],
      ["world_exploration_entries", journal],
      ["story_secrets", line],
    ].map(([table, key]) => db.prepare("SELECT * FROM " + table + " WHERE id=?").get(key));
  const snapshot = old();
  const path = "/" + c + "/party";
  const put = (revision: number, change: unknown, at = path) => request(app).put(at).send({ revision, change });
  expect((await request(app).get(path)).body.revision).toBe(0);
  expect(db.prepare("SELECT 1 FROM campaign_party WHERE campaign_id=?").get(c)).toBeUndefined();
  expect((await request(app).get("/" + c + "/player-journals")).body[0].session_id).toBe(session);
  db.prepare(
    "INSERT INTO participations(context_type,context_id,entity_type,entity_id,data) VALUES('campaign',?,'character',?,?)",
  ).run(c, hero, JSON.stringify({ why_here: "Письмо", extra: "Ещё" }));
  const before = { why_here: "Письмо", stake: "", why_now: "" };
  const action = {
    kind: "hero",
    hero,
    before,
    participation: { ...before, stake: "Риск" },
    fields: { job: "", goal: "Узнать", help: "", later: "", end: "" },
  };
  await put(0, action, "/" + other + "/party").expect(400);
  await put(0, action).expect(200);
  await put(0, action).expect(409);
  await put(1, action).expect(409);
  const participation = db
    .prepare("SELECT data FROM participations WHERE context_id=? AND entity_id=? AND entity_type='character'")
    .get(c, hero) as { data: string };
  expect(JSON.parse(participation.data)).toEqual({ why_here: "Письмо", stake: "Риск", extra: "Ещё" });
  await put(0, { kind: "journal", journal, line: null }, "/" + other + "/party").expect(400);
  await put(1, { kind: "motive", hero, line: -1, reason: "Личная" }).expect(400);
  await put(1, { kind: "motive", hero, line, reason: "" }).expect(200);
  await put(2, { kind: "moment", hero, moment: { session, text: "Сцена" } }).expect(200);
  await put(3, { kind: "journal", journal, line }).expect(200);
  const read = async () => (await request(app).get(path).expect(200)).body;
  expect(await read()).toMatchObject({
    revision: 4,
    heroes: { [hero]: action.fields },
    motives: { [hero]: { [line]: "" } },
    journals: { [journal]: line },
  });
  await put(4, { kind: "motive", hero, line, reason: null }).expect(200);
  expect((await read()).moments[hero].text).toBe("Сцена");
  expect(old()).toEqual(snapshot);
  db.prepare("UPDATE campaign_party SET document='broken' WHERE campaign_id=?").run(c);
  await put(5, action).expect(500);
  expect(db.prepare("SELECT document FROM campaign_party WHERE campaign_id=?").get(c)).toEqual({ document: "broken" });
});
it("не открывает сведения Мастера токену игрока", async () => {
  const server = express()
    .use((req, _res, next) => {
      Object.assign(req, { user: { role: "player", playerId: 1 } });
      next();
    })
    .use(apiRoleGate)
    .use("/campaigns", campaignsRouter);
  await request(server).get("/campaigns/1/party").expect(403);
  await request(server).put("/campaigns/1/party").expect(403);
});
