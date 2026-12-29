import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { entityRelationsRouter } from "./entityRelations";
import type { LinkWorkspace } from "@soyman/shared";

const app = express().use(express.json()).use(entityRelationsRouter);
const insert = (sql: string, ...args: unknown[]) =>
  Number(db.prepare("INSERT INTO " + sql).run(...args).lastInsertRowid);
const get = async (self: string, campaign?: number): Promise<LinkWorkspace> => {
  const res = await request(app).get("/workspace").query({ self, campaign }).expect(200);
  return res.body;
};
const fields = { label: "Доверяет", tone: "positive", description: "Тайна", visibility: 0, mutual: false };
it("сохраняет независимые прежние направления, сравнивает версии и отделяет изменение кампании", async () => {
  const s = insert("settings(name) VALUES('Город')");
  const c = insert("campaigns(setting_id,name) VALUES(?,'Один')", s),
    d = insert("campaigns(setting_id,name) VALUES(?,'Два')", s);
  const a = insert("setting_beings(setting_id,name) VALUES(?,'А')", s),
    b = insert("setting_beings(setting_id,name) VALUES(?,'Б')", s);
  for (const [x, y] of [
    [a, b],
    [b, a],
  ])
    insert(
      "entity_relations(from_type,from_id,to_type,to_id,label,description) VALUES('being',?,'being',?,'Дружба','Старая')",
      x,
      y,
    );
  const snapshot = () => db.prepare("SELECT * FROM entity_relations").all();
  const start = snapshot(),
    self = "being:" + a;
  const work = await get(self, c);
  expect(work.rows).toHaveLength(2);
  const r = work.rows[0];
  const post = (action: string, row = r) =>
    request(app)
      .post("/workspace")
      .send({ self, campaign: c, change: { action, key: row.key, version: row.version, fields } });
  await post("edit").expect(200);
  await post("edit").expect(409);
  const changed = (await get("being:" + b, c)).rows[0];
  const graph = async (campaign: number) =>
    (await request(app).get("/world-graph").query({ campaign }).expect(200)).body;
  expect((await graph(c)).rows).toEqual((await get(self, c)).rows);
  expect((await graph(d)).rows).toEqual(work.rows);
  expect((await request(app).get("/world-graph").query({ focus: self }).expect(200)).body.rows).toEqual(work.rows);
  expect(changed).toMatchObject({ origin: "changed", label: fields.label, base: { label: "Дружба" } });
  expect((await get(self, d)).rows).toEqual(work.rows);
  await post("end", changed).expect(200);
  expect((await graph(c)).rows[0].ended).toBe(true);
  expect((await get(self, c)).rows[0].ended).toBe(true);
  await post("revert", (await get(self, c)).rows[0]).expect(200);
  expect((await get(self, c)).rows).toEqual(work.rows);
  expect(snapshot()).toEqual(start);
});
it("добавляет место в основу только из сеттинга, откатывает неполный пакет и повторно читает взаимную связь", async () => {
  const s = insert("settings(name) VALUES('Мир')"),
    c = insert("campaigns(setting_id,name) VALUES(?,'Кампания')", s);
  const a = insert("setting_beings(setting_id,name) VALUES(?,'Иван')", s);
  const l = insert("setting_locations(setting_id,name) VALUES(?,'Лес')", s);
  const self = "being:" + a,
    to = "location:" + l;
  const item = { from: self, to, fields: { ...fields, label: "Обитает в", tone: null, structure: "habitat" } };
  const post = (items: unknown[], campaign?: number) =>
    request(app)
      .post("/workspace")
      .send({ self, campaign, change: { action: "add", items } });
  await post([item, { ...item, to: "location:991234" }]).expect(400);
  expect((await get(self)).rows).toHaveLength(0);
  await post([item], c).expect(200);
  expect((await get(to, c)).rows[0].origin).toBe("campaign");
  expect((await get(to)).rows).toHaveLength(0);
  await post([item]).expect(200);
  expect(db.prepare("SELECT 1 FROM being_locations WHERE being_id=? AND location_id=?").get(a, l)).toBeTruthy();
  const friend = "being:" + insert("setting_beings(setting_id,name) VALUES(?,'Лев')", s);
  const pair = { from: self, to: friend, fields: { ...fields, mutual: true } };
  await post([pair, pair], c).expect(200, { changed: 1, skipped: 1 });
  expect((await get(friend, c)).rows).toMatchObject([{ mutual: true, visibility: 0 }]);
  expect((await get(friend)).rows).toHaveLength(0);
});

it("не переносит смену владельца в сеттинг и не восстанавливает двух владельцев", async () => {
  const s = insert("settings(name) VALUES('Городок')"),
    campaign = insert("campaigns(setting_id,name) VALUES(?,'Общее дело')", s);
  const first = insert("setting_beings(setting_id,name) VALUES(?,'Нина')", s);
  const second = insert("setting_beings(setting_id,name) VALUES(?,'Пётр')", s);
  const item = insert("artifacts(setting_id,name,owner_type,owner_id) VALUES(?,'Ключ','being',?)", s, first);
  const self = "artifact:" + item;
  const original = (await get(self, campaign)).rows[0];
  const change = {
    action: "add",
    items: [
      { from: "being:" + second, to: self, fields: { ...fields, label: "Владеет", tone: null, structure: "owner" } },
    ],
  };
  const post = (change: unknown) => request(app).post("/workspace").send({ self, campaign, change });
  await post(change).expect(409);
  await post({ ...change, replace: [original.version] }).expect(200);
  const rows = (await get(self, campaign)).rows;
  expect(rows.filter((r) => !r.ended).map((r) => r.from)).toEqual(["being:" + second]);
  const old = rows.find((r) => r.ended)!;
  await post({ action: "revert", key: old.key, version: old.version }).expect(409);
  expect((await get(self)).rows).toEqual([original]);
});

it("проверяет запись справочника и не путает локальный предмет с исходным", async () => {
  const s = insert("settings(name) VALUES('Мир предметов')");
  const campaign = insert("campaigns(setting_id,name) VALUES(?,'Башня')", s);
  const self = "being:" + insert("setting_beings(setting_id,name) VALUES(?,'Страж')", s);
  const sys = insert("systems(name) VALUES('Проверка связей')");
  const section = insert("system_sections(system_id,name) VALUES(?,'Существа')", sys);
  const entry = insert("compendium_entries(system_id,section_id,name) VALUES(?,?,'Дракон')", sys, section);
  const doc = {
    local: { 1: { type: "artifact", name: "Медаль", description: "" } },
    entries: [],
    pins: [],
    links: {},
    states: {},
  };
  insert("campaign_world_board(campaign_id,revision,document) VALUES(?,1,?)", campaign, JSON.stringify(doc));
  const post = (to: string, f: unknown) =>
    request(app)
      .post("/workspace")
      .send({ self, campaign, change: { action: "add", items: [{ from: self, to, fields: f }] } });
  await post("compendium_entry:99999999", fields).expect(400);
  await post("compendium_entry:" + entry, fields).expect(200);
  await post("local:1", { ...fields, label: "Владеет", tone: null, structure: "owner" }).expect(200);
  const work = await get(self, campaign);
  const graph = (await request(app).get("/world-graph").query({ campaign }).expect(200)).body;
  expect(graph.rows).toEqual(work.rows);
  expect(graph.nodes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ key: "local:1", local: true }),
      expect.objectContaining({ name: "Дракон" }),
    ]),
  );
  expect((await request(app).get("/world-graph").query({ setting: s }).expect(200)).body.rows).toEqual([]);
  expect(work.rows).toHaveLength(2);
  expect(work.targets.find((t) => t.key === "compendium_entry:" + entry)).toMatchObject({
    name: "Дракон",
    missing: false,
  });
  expect((await get(self)).rows).toHaveLength(0);
});

it("правит описание перехода в сеттинге и не затрагивает остальные поля перехода", async () => {
  const s = insert("settings(name) VALUES('Город переходов')");
  const a = insert("setting_locations(setting_id,name) VALUES(?,'Дом')", s);
  const b = insert("setting_locations(setting_id,name) VALUES(?,'Сад')", s);
  const exit = insert(
    "location_exits(from_location_id,to_location_id,how,travel_time,note,secret) VALUES(?,?,'Шагом','Час','Код',1)",
    a,
    b,
  );
  const self = "location:" + a;
  const r = (await get(self)).rows[0];
  const change = {
    action: "edit",
    key: r.key,
    version: r.version,
    fields: { ...fields, label: r.label, tone: null, structure: "exit", mutual: true, description: "По воде" },
  };
  await request(app).post("/workspace").send({ self, change }).expect(200);
  expect(db.prepare("SELECT * FROM location_exits WHERE id=?").get(exit)).toMatchObject({
    how: "По воде",
    travel_time: "Час",
    note: "Код",
    secret: 1,
  });
  expect((await get("location:" + b)).rows[0]).toMatchObject({ description: "По воде", mutual: true });
});

it("граф разделяет героев и упоминания, не меняет исходные строки и не удваивает факты", async () => {
  const setting = insert("settings(name) VALUES('Граф')");
  const campaign = insert("campaigns(setting_id,name) VALUES(?,'Один')", setting);
  const player = insert("players(name) VALUES('Игрок')");
  const id = insert("characters(player_id,campaign_id,character_name) VALUES(?,?,'Следопыт')", player, campaign);
  const a = insert("setting_beings(setting_id,name) VALUES(?,'А')", setting);
  const b = insert("setting_locations(setting_id,name) VALUES(?,'Б')", setting);
  insert("being_locations(being_id,location_id) VALUES(?,?)", a, b);
  insert("generic_links(from_type,from_id,to_type,to_id,section) VALUES('being',?,'location',?,'mention')", a, b);
  insert("entity_relations(from_type,from_id,to_type,to_id,label) VALUES('character',?,'being',?,'Знакомы')", id, a);
  const graph = async (query: object) => (await request(app).get("/world-graph").query(query).expect(200)).body;
  const start = db.prepare("SELECT total_changes() n").get();
  expect((await graph({ setting })).rows).toMatchObject([{ structure: "habitat" }, { structure: "mention" }]);
  const hero = await graph({ focus: "character:" + id });
  expect(hero.campaign).toBe(campaign);
  expect(hero.rows).toMatchObject([
    { origin: "campaign", label: "Знакомы" },
    { structure: "habitat" },
    { structure: "mention" },
  ]);
  expect(db.prepare("SELECT total_changes() n").get()).toEqual(start);
  await request(app).get("/world-graph").expect(400);
});
