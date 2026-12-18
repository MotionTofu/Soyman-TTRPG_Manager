import express from "express";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { expect, it, vi } from "vitest";
import { db } from "../db/db";
import { VAULT_ROOT } from "../services/filesystem";
import { campaignSignalMiddleware } from "../services/campaignSignals";
import { sessionsRouter } from "./sessions";

const emit = vi.fn();
const app = express().use(express.json()).use(campaignSignalMiddleware(emit)).use("/sessions", sessionsRouter);
const root = path.join(VAULT_ROOT,"Campaigns","pilot","Sessions");
db.prepare("INSERT INTO campaigns(id,name,folder_path) VALUES (261,'Пилот',?)").run(path.join("Campaigns","pilot"));
db.exec("INSERT INTO players(id,name) VALUES(261,'Игрок'); INSERT INTO characters(player_id,campaign_id,character_name) VALUES(261,261,'Сова')");
const body = { campaign_id:261, date:"2028-02-29", start_time:"09:30", command_id:"meeting-1" };
const post = (values = {}) => request(app).post("/sessions").send({ ...body,...values });

it("до создания каталога проверяет календарь, сохраняет старую запись", async () => {
  await post({ date:"2026-02-31" }).expect(400);
  await post({ start_time:"24:01" }).expect(400);
  expect(fs.existsSync(root)).toBe(false);
  const old = db.prepare("INSERT INTO sessions(campaign_id,date) VALUES(261,'2025-02-29')").run().lastInsertRowid;
  await request(app).put("/sessions/"+old).send({ date:"2026-02-31", title:"нет" }).expect(400);
  expect(db.prepare("SELECT date FROM sessions WHERE id=?").pluck().get(old)).toBe("2025-02-29");
});

it("ошибка SQL в конце команды не оставляет сессию, папку или событие", async () => {
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON meeting_commands BEGIN SELECT RAISE(ABORT,'test'); END");
  try { await post().expect(500); } finally { db.exec("DROP TRIGGER stop"); }
  expect(db.prepare("SELECT id FROM sessions WHERE date=?").get(body.date)).toBeUndefined();
  expect(fs.existsSync(root)).toBe(false);
  expect(emit).not.toHaveBeenCalled();
});

it("сбой файловой системы оставляет соседний каталог и его содержимое", async () => {
  const marker = path.join(root,body.date,"mine");
  fs.mkdirSync(path.dirname(marker),{recursive:true});
  fs.writeFileSync(marker,"safe");
  const mkdir = fs.mkdirSync;
  const spy = vi.spyOn(fs,"mkdirSync").mockImplementation((dir, options) => {
    if (path.basename(String(dir)) === "map") throw new Error("test disk full");
    return mkdir(dir,options);
  });
  try { await post().expect(500); } finally { spy.mockRestore(); }
  expect(fs.readFileSync(marker,"utf8")).toBe("safe");
  expect(fs.readdirSync(root)).toEqual([body.date]);
  expect(emit).not.toHaveBeenCalled();
});

it("потеря ответа и повтор дают один результат, событие и каталог", async () => {
  const first = await post().expect(201);
  expect((await post().expect(200)).body).toEqual(first.body);
  await post({ start_time:"10:30" }).expect(409);
  expect(emit).toHaveBeenCalledTimes(1);
  expect(fs.readdirSync(root)).toHaveLength(2);
  expect(db.prepare("SELECT id FROM sessions WHERE date=?").all(body.date)).toHaveLength(1);
  await post({ command_id:undefined, start_time:"10:30" }).expect(201);
});
