import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { apiRoleGate } from "../services/playerAccess";
import { entityRecordsRouter } from "./entityRecords";
const app = express().use(express.json()).use(entityRecordsRouter);
const add = (sql: string, ...args: number[]) => Number(db.prepare("INSERT INTO " + sql).run(...args).lastInsertRowid);
it("читает прежний мир без записи, разделяет кампании и сохраняет исходные данные", async () => {
  const s = add("settings(name) VALUES('Город')"),
    other = add("settings(name) VALUES('Остров')");
  const a = add("campaigns(name,setting_id) VALUES('Петля',?)", s),
    b = add("campaigns(name) VALUES('Без сеттинга')");
  const entry = add("setting_entries(setting_id,category,title,content) VALUES(?,'law','Закон','До рассвета')", s);
  const foreign = add("setting_entries(setting_id,category,title) VALUES(?,'law','Чужая')", other);
  const loc = add("setting_locations(setting_id,name,description) VALUES(?,'Шахта','Основа')", s);
  const link = add(
    `participations(context_type,context_id,entity_type,entity_id,data) VALUES('campaign',?,'location',?,'{"state":"damaged","extra":"Не менять"}')`,
    a,
    loc,
  );
  const note = add(
    "entity_records(campaign_id,owner_type,owner_id,aspect,text) VALUES(?,'location',?,'note','Северный вход')",
    a,
    loc,
  );
  const session = add("sessions(campaign_id,date,status) VALUES(?,'2026-03-10','held')", a);
  const line = add("story_secrets(campaign_id,kind,title) VALUES(?,'thread','Шахта')", a);
  const before = () =>
    [
      ["setting_entries", entry],
      ["setting_locations", loc],
      ["entity_records", note],
      ["campaigns", a],
    ].map(([t, id]) => db.prepare("SELECT * FROM " + t + " WHERE id=?").get(id));
  const old = before();
  const path = (n = a) => "/campaigns/" + n + "/world-board";
  const put = (revision: number, change: unknown, n = a) => request(app).put(path(n)).send({ revision, change });
  expect((await request(app).get(path())).body.revision).toBe(0);
  expect(db.prepare("SELECT 1 FROM campaign_world_board WHERE campaign_id=?").get(a)).toBeUndefined();
  expect((await request(app).get("/campaigns/" + a + "/world")).body.entities[0]).toMatchObject({
    state: "damaged",
    description: "Основа",
  });
  await put(0, { kind: "entries", ids: [entry, foreign] }).expect(400);
  await put(0, { kind: "entries", ids: [entry] }).expect(200);
  await put(0, { kind: "pins", pins: [] }).expect(409);
  const key = "entry:" + entry;
  await put(1, { kind: "pins", pins: [key, "location:" + loc] }).expect(200);
  await put(2, { kind: "links", key, lines: [-99] }).expect(400);
  await put(2, { kind: "links", key, lines: [line] }).expect(200);
  await put(3, { kind: "state", key, state: "detail", note: "Уточнение", session }).expect(200);
  await put(0, { kind: "local", card: { type: "being", name: "Кучер", description: "На станции" } }, b).expect(200);
  await put(1, { kind: "state", key: "local:1", state: "missing", note: "", session }, b).expect(400);
  const records = "/campaigns/" + a + "/records";
  const draft = {
    owner_type: "campaign",
    owner_id: a,
    aspect: "world:" + key,
    text: "Обход",
    status: "draft",
    certainty: "rumor",
    session_id: session,
  };
  await request(app)
    .post(records)
    .send({ ...draft, aspect: "world:local:1" })
    .expect(400);
  const created = (await request(app).post(records).send(draft).expect(201)).body;
  expect(created.owner_name).toBe("Закон");
  await request(app)
    .put("/records/" + created.id)
    .send({ status: "established" })
    .expect(200);
  const next = (
    await request(app)
      .post("/records/" + created.id + "/replace")
      .send({ text: "Выход" })
      .expect(201)
  ).body;
  expect(next.replaces_id).toBe(created.id);
  expect((await request(app).get(records + "?session_id=" + session)).body.records).toContainEqual(
    expect.objectContaining({ id: created.id, certainty: "rumor", text: "Обход", replaced_by: next.id }),
  );
  const state = "/campaigns/" + a + "/world/location/" + loc + "/state";
  await request(app).put(state).send({ before: "intact", state: "destroyed" }).expect(409);
  await request(app)
    .put(state)
    .send({ before: "damaged", state: "destroyed", session_id: null, note: "Взрыв" })
    .expect(200);
  expect(JSON.parse(db.prepare("SELECT data FROM participations WHERE rowid=?").pluck().get(link) as string)).toEqual({
    extra: "Не менять",
    state: "destroyed",
  });
  expect(before()).toEqual(old);
  db.prepare("UPDATE campaign_world_board SET document='bad' WHERE campaign_id=?").run(a);
  await put(4, { kind: "pins", pins: [] }).expect(500);
  expect(db.prepare("SELECT document FROM campaign_world_board WHERE campaign_id=?").pluck().get(a)).toBe("bad");
});
it("закрывает сведения Мастера для игрока", async () => {
  const server = express()
    .use((req, _res, next) => {
      Object.assign(req, { user: { role: "player", playerId: 1 } });
      next();
    })
    .use(apiRoleGate)
    .use(entityRecordsRouter);
  await request(server).get("/campaigns/1/world-board").expect(403);
  await request(server).put("/campaigns/1/world-board").expect(403);
});
