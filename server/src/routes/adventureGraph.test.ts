import { beforeEach, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { db } from "../db/db";
import { entityRelationsRouter } from "./entityRelations";

const app = express();
app.use(express.json(), entityRelationsRouter);
const insert = (sql: string, ...args: unknown[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
let setting: number, campaign: number, a: number, b: number, x: number, y: number;
const url = (base = false) => "/adventure-graph?" + (base ? "setting=" + setting : "campaign=" + campaign);
const get = async (base = false) => (await request(app).get(url(base)).expect(200)).body;
beforeEach(() => {
  setting = insert("INSERT INTO settings(name) VALUES ('Граф')");
  campaign = insert("INSERT INTO campaigns(name,setting_id) VALUES ('Прогон',?)", setting);
  a = insert("INSERT INTO story_arcs(name,setting_id) VALUES ('Арка',?)", setting);
  b = insert("INSERT INTO story_arcs(name,setting_id,parent_id,kind) VALUES ('Глава',?,?,'chapter')", setting, a);
  insert("INSERT INTO campaign_adventures(campaign_id,arc_id) VALUES(?,?)", campaign, a);
  x = insert("INSERT INTO story_scenes(name,setting_id,arc_id) VALUES ('Вход',?,?)", setting, b);
  y = insert("INSERT INTO story_scenes(name,setting_id,arc_id) VALUES ('Выход',?,?)", setting, b);
});
it("объединяет версии, обе сыгранные встречи и исходную отметку улики без изменения источников", async () => {
  const copy = insert(
    "INSERT INTO story_scenes(name,setting_id,arc_id,source_scene_id,campaign_id) VALUES ('Версия',?,?,?,?)",
    setting,
    b,
    x,
    campaign,
  );
  const c = insert("INSERT INTO story_clues(arc_id,scene_id,text) VALUES (?,?,'Оригинал')", b, x);
  insert(
    "INSERT INTO story_clues(arc_id,scene_id,text,source_clue_id,target_type,target_id) VALUES (?,?,'Улика',?,'scene',?)",
    b,
    copy,
    c,
    y,
  );
  insert("INSERT INTO campaign_clue_state(campaign_id,clue_id,found) VALUES(?,?,1)", campaign, c);
  for (const id of [x, copy]) {
    const z = insert("INSERT INTO sessions(campaign_id,date,status) VALUES (?,'2026-01-01','held')", campaign);
    insert("INSERT INTO session_scenes(session_id,scene_id) VALUES (?,?)", z, id);
  }
  const data = await get();
  expect(data.nodes.filter((n: { key: string }) => n.key === "s:" + x)).toEqual([
    expect.objectContaining({ id: copy, name: "Версия" }),
  ]);
  expect(data.nodes).toContainEqual(expect.objectContaining({ key: "c:" + c, name: "Улика", marked: -1 }));
  expect(data.edges.filter((e: { kind: string }) => e.kind === "Сыграна")).toHaveLength(2);
  expect((await get(true)).nodes).toContainEqual(expect.objectContaining({ key: "s:" + x, name: "Вход" }));
});
it("замена и скрытие локальны, проверка версии не даёт затереть изменения", async () => {
  const input = { action: "save", a: "s:" + x, b: "s:" + y, kind: "Открывает", note: "условие" };
  const dep = async (base = false) => (await get(base)).edges.find((e: { revision: number }) => e.revision);
  await request(app).post(url(true)).send(input).expect(200);
  const original = await dep();
  expect(original.inherited).toBe(true);
  const change = { ...input, id: Number(original.id.slice(4)), revision: 1, note: "своё" };
  await request(app).post(url()).send(change).expect(200);
  await request(app).post(url()).send(change).expect(409);
  const local = await dep();
  expect(local.note).toBe("своё");
  const remove = { ...change, id: Number(local.id.slice(4)), action: "remove" };
  await request(app).post(url()).send(remove).expect(200);
  expect((await dep()).hidden).toBe(true);
  expect((await dep(true)).note).toBe("условие");
  await request(app)
    .post(url())
    .send({ ...remove, revision: 2, action: "restore" })
    .expect(200);
  expect(await dep()).toEqual(original);
  await request(app)
    .post(url())
    .send({ ...input, b: "s:99999999" })
    .expect(409);
});
