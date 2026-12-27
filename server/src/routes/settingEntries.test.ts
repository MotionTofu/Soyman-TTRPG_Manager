import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { parsePassport, updatePassport } from "../services/settingWorld";
import { settingEntriesRouter } from "./settingEntries";

it("сохраняет поля Атласа и старые записи, а связи ограничивает сеттингом", async () => {
  const app = express();
  app.use(express.json());
  app.use("/setting-entries", settingEntriesRouter);
  const api = request(app);
  const insertSetting = db.prepare("INSERT INTO settings (name, folder_path) VALUES (?, ?)");
  const setting = Number(insertSetting.run("Берег", "Берег").lastInsertRowid);
  const other = Number(insertSetting.run("Остров", "Остров").lastInsertRowid);
  const insertLegacy = db.prepare("INSERT INTO setting_entries (setting_id, category, title, fields, visible_to_players) VALUES (?, ?, ?, ?, ?)");
  const property = Number(insertLegacy.run(setting, "world_truth", "Реки", '{"formula":"Реки текут вспять","strictness":"hard"}', 1).lastInsertRowid);
  const note = Number(insertLegacy.run(setting, "notes", "Задумка", "{}", 0).lastInsertRowid);
  const foreign = Number(insertLegacy.run(other, "world_truth", "Остров", "{}", 0).lastInsertRowid);

  const claim = (await api.post("/setting-entries").send({
    setting_id: setting,
    category: "claim",
    title: "Сообщение сторожа",
    fields: { status: "accepted", claim: "Вода солёная", confirmation: "Сторож это сказал", knowledge: "Лодочники слышали" },
    related_entry_ids: [property, note, foreign, property, String(property)],
  }).expect(201)).body;
  expect(claim.related_entry_ids).toEqual([property]);
  expect(claim.visible_to_players).toBe(0);
  expect(claim.fields).toEqual({ status: "accepted", claim: "Вода солёная", confirmation: "Сторож это сказал", knowledge: "Лодочники слышали" });

  const changed = (await api.put(`/setting-entries/${property}`).send({
    fields: { formula: "Реки текут вспять", strictness: "hard", conditions: "Полнолуние", status: "unknown" },
    related_entry_ids: [claim.id, property],
  }).expect(200)).body;
  expect(changed.fields).toEqual({ formula: "Реки текут вспять", strictness: "hard", conditions: "Полнолуние" });
  expect(changed.related_entry_ids).toEqual([claim.id]);
  expect(changed.visible_to_players).toBe(1);

  const updated = (await api.put(`/setting-entries/${claim.id}`).send({
    fields: { ...claim.fields, evidence: "Проба воды" },
  }).expect(200)).body;
  expect(updated.related_entry_ids).toEqual([property]);
  const filtered = await api.get(`/setting-entries?setting_id=${setting}&category=claim`).expect(200);
  expect(filtered.body[0].related_entry_ids).toEqual([property]);

  await api.delete(`/setting-entries/${property}`).expect(200);
  const remaining = await api.get(`/setting-entries?setting_id=${setting}&category=claim`).expect(200);
  expect(remaining.body[0].related_entry_ids).toEqual([]);
});

it.each(["skill", "supply"])("сохраняет прежний %s при правке статуса и все ответы при смене шаблона", async (wiki_template) => {
  const app = express();
  app.use(express.json(), settingEntriesRouter);
  const api = request(app);
  const setting_id = Number(db.prepare("INSERT INTO settings (name, folder_path) VALUES (?, ?)").run("Шахта", "Шахта").lastInsertRowid);
  const answers = {
    skill_rules: "По ночам", skill_cost: "Сон", skill_limits: "Один раз",
    supply_start: "Шахта", supply_path: "По реке", supply_stop: "Лёд",
    law_conditions: "Кроме зимы", secret_truth: "Знает сторож", wiki_tags: "уголь",
  };
  const entry = (await api.post("/").send({
    setting_id, category: "article", content: "Лишний жетон", fields: { ...answers, wiki_template, status: "accepted" },
  }).expect(201)).body;
  const path = "/" + entry.id;
  const changed = await api.put(path).send({ fields: { status: "open_question" } }).expect(200);
  expect(changed.body.fields).toEqual({ ...answers, wiki_template, status: "open_question" });
  const details = { phenomenon_when: "В полночь", phenomenon_interaction: "Погасить свечу" };
  await api.put(path).send({ fields: { ...details, wiki_template: "phenomenon" } }).expect(200);
  await api.put(path).send({ fields: { wiki_template: "law", law_limits: "Только в городе" } }).expect(200);
  const list = await api.get("/?setting_id=" + setting_id).expect(200);
  expect(list.body[0]).toMatchObject({ content: "Лишний жетон", fields: {
    ...answers, ...details, status: "open_question", wiki_template: "law", law_limits: "Только в городе",
  } });
});

it("меняет шаблон и категорию без потери анкеты, связей, видимости и ответов других шаблонов", async () => {
  const app = express();
  app.use(express.json(), settingEntriesRouter);
  const api = request(app);
  const setting_id = Number(db.prepare("INSERT INTO settings (name, folder_path) VALUES (?, ?)").run("Петля", "Петля").lastInsertRowid);
  const legacy = { practices: "Окна закрывают", languages: "Старый язык", status: "accepted", future_key: "Сохранить" };
  const id = Number(db.prepare("INSERT INTO setting_entries (setting_id, category, fields, visible_to_players) VALUES (?, 'tradition', ?, 1)").run(setting_id, JSON.stringify(legacy)).lastInsertRowid);
  const article = (await api.post("/").send({ setting_id, category: "article", title: "Закон", fields: { wiki_template: "law", law_effect: "Темнота" } }).expect(201)).body;
  expect(article.fields.law_effect).toBe("Темнота");
  await api.put("/" + id).send({ fields: { wiki_folder: "custom", wiki_template: "secret", secret_truth: "Свет", wiki_tags: "ночь" }, related_entry_ids: [article.id] }).expect(200);
  await api.put("/" + id).send({ fields: { wiki_template: "free", wiki_tags: "" } }).expect(200);
  await api.put("/" + id).send({ category: "claim" }).expect(400);
  const rows = (await api.get("/").query({ setting_id }).expect(200)).body;
  expect(rows[0]).toMatchObject({ category: "tradition", related_entry_ids: [article.id], visible_to_players: 1, fields: {
    wiki_folder: "custom", wiki_template: "free", practices: legacy.practices, languages: legacy.languages, secret_truth: "Свет",
  } });
  expect(rows[0].fields.wiki_tags).toBeUndefined();
  expect((db.prepare("SELECT json_extract(fields, '$.future_key') AS value FROM setting_entries WHERE id = ?").get(id))).toEqual({ value: "Сохранить" });
  const passport = updatePassport('{"promise":"Оставить","signature":["Признак"]}', {
    world_folders: [{ id: "custom", name: "Поверья", includes: ["culture"] }], pinned_entries: [id], inspiration: "Книга",
  });
  db.prepare("UPDATE settings SET passport = ? WHERE id = ?").run(updatePassport(passport, { tone: "Тишина" }), setting_id);
  await api.delete("/" + id).expect(200);
  const result = db.prepare("SELECT passport FROM settings WHERE id = ?").get(setting_id) as {passport:string};
  expect(parsePassport(result.passport)).toEqual({ ...parsePassport(passport), tone: "Тишина", pinned_entries: [] });
});
