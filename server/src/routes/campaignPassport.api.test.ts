// Паспорт кампании (спека campaign-paper, Q7/Q16): закрытый набор ключей и
// переезд «Препродакшена» в паспорт без потерь.

import { describe, it, expect, beforeAll } from "vitest";
import express from "express";
import request from "supertest";
import { db, migratePreproductionToPassport } from "../db/db";
import { campaignsRouter } from "./campaigns";

let app: express.Express;
let campaignId = 0;

beforeAll(() => {
  campaignId = Number(db.prepare("INSERT INTO campaigns (name) VALUES ('Паспортная')").run().lastInsertRowid);
  app = express();
  app.use(express.json());
  app.use("/api/campaigns", campaignsRouter);
});

describe("паспорт кампании", () => {
  it("пишется по закрытому набору ключей, пустые и чужие отбрасываются", async () => {
    const res = await request(app)
      .put(`/api/campaigns/${campaignId}/passport`)
      .send({ passport: { premise: " Город сокровищ ", promise: "", hack: "x", stakes: "Ренна ищет брата" } });
    expect(res.status).toBe(200);
    expect(res.body.passport).toEqual({ premise: "Город сокровищ", stakes: "Ренна ищет брата" });
    const got = await request(app).get(`/api/campaigns/${campaignId}`);
    expect(got.body.passport).toEqual({ premise: "Город сокровищ", stakes: "Ренна ищет брата" });
  });

  it("ключи листа 1 тетради v4 сохраняются и читаются", async () => {
    const passport = { decisions_change: "Кто правит каналом", open_outcome: "Вернут ли канал городу", format: "кампания", horizon: "10–12 встреч" };
    const res = await request(app).put(`/api/campaigns/${campaignId}/passport`).send({ passport: { premise: "Город сокровищ", stakes: "Ренна ищет брата", ...passport } });
    expect(res.body.passport).toMatchObject(passport);
    expect((await request(app).get(`/api/campaigns/${campaignId}`)).body.passport).toMatchObject(passport);
    await request(app).put(`/api/campaigns/${campaignId}/passport`).send({ passport: { premise: "Город сокровищ", stakes: "Ренна ищет брата" } });
  });

  it("не затирает старые ответы и проверяет закрепления и одновременную правку", async () => {
    const sid = db.prepare("INSERT INTO settings (name,folder_path) VALUES ('Основа','Основа')").run().lastInsertRowid;
    const entry = db.prepare("INSERT INTO setting_entries (setting_id,category,title) VALUES (?, 'article','Ведомость')").run(sid).lastInsertRowid;
    const other = db.prepare("INSERT INTO settings (name,folder_path) VALUES ('Другая','Другая')").run().lastInsertRowid;
    const old = { experience: "  Тревога  ", tension: "а".repeat(22000), unknown: { v: 42 }, promise: "Было" };
    const id = db.prepare("INSERT INTO campaigns (name, setting_id, passport) VALUES ('Игра',?,?)").run(sid, JSON.stringify(old)).lastInsertRowid;
    const path = `/api/campaigns/${id}`;
    const materials = [`entry:${entry}`];
    const raw = () => JSON.parse(db.prepare("SELECT passport FROM campaigns WHERE id=?").pluck().get(id) as string);
    expect((await request(app).get(path + "/passport/materials")).body).toEqual([{ref: materials[0],name:"Ведомость"}]);
    await request(app).put(path + "/passport").send({ passport: { materials, intro: "Письмо", first_prep: "До первой игры" } }).expect(200);
    await request(app).put(path).send({ passport_patch: { regularity: "По субботам" } }).expect(200);
    expect(raw()).toEqual({ ...old, materials, intro: "Письмо", first_prep: "До первой игры", regularity: "По субботам" });
    await request(app).put(path + "/passport").send({ passport: { promise: "Новое" }, before: { promise: "Иное" } }).expect(409);
    expect(raw().promise).toBe("Было");
    await request(app).put(path + "/passport").send({ passport: { promise: "" } }).expect(200);
    expect(raw().promise).toBeUndefined();
    await request(app).put(path).send({ setting_id: other }).expect(200);
    expect((await request(app).get(path)).body.passport_materials).toEqual([]);
    await request(app).put(path + "/passport").send({ passport: { materials } }).expect(409);
    await request(app).put(path).send({ setting_id: sid }).expect(200);
    expect((await request(app).get(path)).body.passport_materials).toHaveLength(1);
    db.prepare("UPDATE campaigns SET passport='{' WHERE id=?").run(id);
    await request(app).put(path + "/passport").send({ passport: { intro: "Другое" } }).expect(409);
    expect(db.prepare("SELECT passport FROM campaigns WHERE id=?").pluck().get(id)).toBe("{");
  });

  it("«Препродакшен» переезжает: дописывается ниже, длинное не режется, повтор не дублирует", () => {
    const long = "нить ".repeat(1000).trim();
    db.prepare(
      `INSERT INTO preproduction (campaign_id, adventure_challenge, gameplay_styles, background, adventure_stakes_hooks, threads_clues_lore)
       VALUES (?, 'Найти казну', 'налёты', '', 'Долг таверне', ?)`
    ).run(campaignId, long);
    migratePreproductionToPassport(db);
    migratePreproductionToPassport(db);
    const raw = (db.prepare("SELECT passport FROM campaigns WHERE id = ?").get(campaignId) as { passport: string }).passport;
    const passport = JSON.parse(raw) as Record<string, string>;
    expect(passport.promise).toBe("Найти казну");
    expect(passport.activity).toBe("налёты");
    expect(passport.tension).toBe(long);
    expect(passport.stakes).toBe("Ренна ищет брата\n\nДолг таверне");
    expect(passport.background).toBeUndefined();
  });
});
