import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { sessionNotesRouter } from "./sessionNotes";
import { sessionsRouter } from "./sessions";
const app = express().use(express.json()).use("/s", sessionNotesRouter).use("/s", sessionsRouter);
const add = (sql: string, ...args: number[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
it("Пульт сохраняет прежнюю историю, защищает версии, паузу и возобновление", async () => {
  const setting = add("INSERT INTO settings(name) VALUES ('Крик')");
  const c = add("INSERT INTO campaigns(name,setting_id) VALUES ('Тест',?)", setting);
  const scene = add("INSERT INTO story_scenes(name,setting_id) VALUES ('Шахта',?)", setting);
  const s = add("INSERT INTO sessions(campaign_id,date,idea_notes) VALUES (?,'2027-01-02','Замысел')", c);
  const b = "/s/" + s,
    path = b + "/pult";
  add("INSERT INTO session_notes(session_id,text) VALUES (?,'Прежняя запись')", s);
  const api = request(app);
  expect((await api.get(path)).body.revision).toBe(0);
  expect(db.prepare("SELECT * FROM pult_state WHERE session_id=?").get(s)).toBeUndefined();
  const body = {
    revision: 0,
    document: {
      clocks: [],
      cards: [],
      marks: {},
      stars: [],
      local: null,
      recap: "",
      next: "",
      reserve: [],
      carry: [],
      conflict: [],
    },
  };
  const player = add("INSERT INTO players(name) VALUES ('Игрок')");
  add("INSERT INTO session_attendance(session_id,player_id,amount_paid,amount_forgiven) VALUES (?,?,15,25)", s, player);
  await api
    .put(path + "/attendance")
    .send({ player_id: player, attended: true })
    .expect(200);
  expect(
    db
      .prepare("SELECT amount_paid,amount_forgiven FROM session_attendance WHERE session_id=? AND player_id=?")
      .get(s, player),
  ).toEqual({ amount_paid: 15, amount_forgiven: 25 });
  await api
    .put(path)
    .send({
      ...body,
      document: {
        ...body.document,
        cards: [{ kind: "Мир", name: "Тревога", id: "story", visit: "", done: false, text: "" }],
      },
    })
    .expect(200);
  await api
    .post(path + "/draft")
    .send({ revision: 1, card: "story" })
    .expect(200);
  await api
    .post(path + "/draft")
    .send({ revision: 2, card: "story" })
    .expect(409);
  await api.put(path).send(body).expect(409);
  const settings = { revision: 0, document: { current: "Моя", layouts: { Моя: ["План"] } } };
  await api
    .put(path + "/settings/test")
    .send(settings)
    .expect(200);
  await api
    .put(path + "/settings/test")
    .send(settings)
    .expect(409);
  expect((await api.get(path + "/settings/test")).body.document).toEqual(settings.document);
  await api
    .post(b + "/live")
    .send({ mode: "rehearsal" })
    .expect(400);
  await api
    .post(b + "/live")
    .send({ mode: "live" })
    .expect(200);
  const launch = () => api.post(b + "/launch").send({ scene_id: scene });
  await launch().expect(200);
  const clock = (action: string) => api.post(path + "/clock").send({ action });
  await clock("pause").expect(200);
  await launch().expect(409);
  await clock("suspend").expect(200);
  await api
    .post(b + "/live")
    .send({ mode: "live" })
    .expect(409);
  await clock("resume").expect(200);
  await launch().expect(200);
  await api
    .post(b + "/live")
    .send({ mode: null })
    .expect(200);
  await launch().expect(409);
  expect((await api.get(b + "/notes")).body.scenes).toHaveLength(2);
  expect((await api.get(b + "/notes")).body.notes[0].text).toBe("Прежняя запись");
  expect(db.prepare("SELECT idea_notes FROM sessions WHERE id=?").get(s)).toEqual({ idea_notes: "Замысел" });
  expect((await api.get(path)).body.events).toHaveLength(6);
});
