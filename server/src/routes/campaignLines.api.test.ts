import express from "express";
import request from "supertest";
import { describe, it, expect } from "vitest";
import { db } from "../db/db";
import { storyRouter } from "./story";

const app = express().use(express.json()).use(storyRouter);
const add = (sql: string, ...args: number[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
describe("Сюжет кампании", () => {
  it("оставляет общую нить, выдачу и вторую кампанию в исходном виде", async () => {
    const s = add("INSERT INTO settings(name) VALUES ('Крик')");
    const a = add("INSERT INTO story_arcs(setting_id,name) VALUES (?, 'Поезд')", s);
    const c = add("INSERT INTO campaigns(setting_id,name) VALUES (?, 'Одна')", s);
    const d = add("INSERT INTO campaigns(setting_id,name) VALUES (?, 'Другая')", s);
    for (const id of [c, d]) add("INSERT INTO campaign_adventures(campaign_id,arc_id) VALUES (?,?)", id, a);
    const t = add("INSERT INTO story_secrets(arc_id,title,content,kind) VALUES (?, 'Нить','Текст','thread')", a);
    add("INSERT INTO campaign_secret_state(campaign_id,secret_id,note,pinned) VALUES (?,?,'Заметка',1)", c, t);
    const path = (n: number) => "/campaigns/" + n + "/lines";
    const original = () => db.prepare("SELECT * FROM story_secrets WHERE id=?").get(t);
    const before = original();
    const empty = (await request(app).get(path(c)).expect(200)).body;
    const edit = {
      ...empty,
      entries: [
        { id: t, status: 3, title: "Иное", refs: ["a:" + a] },
        { id: -1, status: 0, title: "Новая" },
      ],
      order: [-1, t],
      pairs: [[-1, t, "Связь"]],
    };
    await request(app).put(path(c)).send(edit).expect(200);
    await request(app).put(path(c)).send(empty).expect(409);
    expect((await request(app).get(path(d))).body).toEqual(empty);
    expect(original()).toEqual(before);
    const state = () => db.prepare("SELECT * FROM campaign_secret_state WHERE campaign_id=? AND secret_id=?").get(c, t);
    expect(state()).toMatchObject({ revealed: 0, note: "Заметка", pinned: 1 });
    await request(app)
      .put("/secrets/" + t + "/state")
      .send({ campaign_id: c, revealed: true })
      .expect(200);
    expect(state()).toMatchObject({ revealed: 1, note: "Заметка", pinned: 1 });
    expect((await request(app).get(path(c))).body).toEqual({ ...edit, revision: 1 });
    await request(app)
      .put("/secrets/" + t + "/state")
      .send({ campaign_id: d, revealed: true })
      .expect(200);
    expect((await request(app).get(path(d))).body.entries).toEqual([{ id: t, status: 0 }]);
    expect(original()).toEqual(before);
  });
  it("проверяет встречу, сохраняет старую заметку вехи и источник улики", async () => {
    const c = add("INSERT INTO campaigns(name) VALUES ('Встречи')");
    const sid = add("INSERT INTO sessions(campaign_id,date) VALUES (?,'2026-01-03')", c);
    const m = add("INSERT INTO story_milestones(campaign_id,title) VALUES (?,'Веха')", c);
    const clue = add("INSERT INTO story_clues(text) VALUES ('Ключ')");
    const mark = "/milestones/" + m + "/state";
    await request(app).put(mark).send({ campaign_id: c, achieved: true, note: "Важно" }).expect(200);
    await request(app).put(mark).send({ campaign_id: c, achieved: false }).expect(200);
    const data = { campaign_id: c, session_id: sid };
    await request(app)
      .put(mark)
      .send({ ...data, achieved: true, session_id: 999999 })
      .expect(400);
    await request(app)
      .put(mark)
      .send({ ...data, achieved: true })
      .expect(200);
    expect(db.prepare("SELECT * FROM campaign_milestone_state WHERE milestone_id=?").get(m)).toMatchObject({
      note: "Важно",
      marked_session_id: sid,
    });
    await request(app)
      .put("/clues/" + clue + "/state")
      .send({ ...data, found: true })
      .expect(200);
    expect(db.prepare("SELECT * FROM campaign_clue_state WHERE clue_id=?").get(clue)).toMatchObject({
      found: 1,
      marked_session_id: sid,
    });
  });
});
