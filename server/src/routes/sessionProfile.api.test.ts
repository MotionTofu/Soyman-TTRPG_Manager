import express from "express";
import request from "supertest";
import { it, expect } from "vitest";
import { db } from "../db/db";
import { sessionsRouter } from "./sessions";
import { calendarRouter } from "./calendar";
import { sessionNotesRouter } from "./sessionNotes";
import { playerRouter } from "./player";
const add = (q: string, ...args: number[]) => Number(db.prepare(q).run(...args).lastInsertRowid);
const app = express()
  .use(express.json())
  .use((req, _res, next) => {
    if (req.headers.player)
      Object.assign(req, {
        user: { id: Number(req.headers.account), role: "player", playerId: Number(req.headers.player) },
      });
    next();
  })
  .use("/s", sessionNotesRouter)
  .use("/s", sessionsRouter)
  .use("/calendar", calendarRouter)
  .use("/player", playerRouter);
const api = request(app);
function fixture() {
  const c = add("INSERT INTO campaigns(name) VALUES ('Тест профиля')");
  const s = add("INSERT INTO sessions(campaign_id,title,date,idea_notes) VALUES (?,'Начало','2027-01-03','Прежде')", c);
  const p = add("INSERT INTO players(name) VALUES ('Анна')");
  add("INSERT INTO campaign_roster(player_id,campaign_id) VALUES (?,?)", p, c);
  add("INSERT INTO session_attendance(session_id,player_id,amount_paid,amount_forgiven) VALUES (?,?,15,25)", s, p);
  return { s, c, p, path: "/s/" + s + "/profile" };
}
it("Профиль хранит явку и паспорт атомарно, защищает версии и старые оплаты", async () => {
  const { s, p, path } = fixture();
  const expected = { title: "Начало", idea_notes: "Прежде", passport: {} };
  const body = {
    revision: 0,
    patch: { secret: "Закрыто" },
    passport: { expected, values: { ...expected, idea_notes: "Шахта" } },
    presence: [{ player: p, expected: false, attended: true }],
  };
  await api.put(path).send(body).expect(200);
  await api.put(path).send(body).expect(409);
  await api
    .put(path)
    .send({ ...body, revision: 1, patch: { secret: "Позднее" } })
    .expect(409);
  expect((await api.get(path)).body.document.secret).toBe("Закрыто");
  const actual = (await api.get("/s/" + s)).body;
  expect(actual.idea_notes).toBe("Шахта");
  expect(actual.attendance[0]).toMatchObject({ attended: 1, amount_paid: 15, amount_forgiven: 25 });
});
it("Перенос без даты и отмена сохраняют запись и историю, начало игры блокирует перенос", async () => {
  const { s, path } = fixture();
  const change = (revision: number, action: string, expectedStatus: string, expectedDate = "2027-01-03") =>
    api.put(path).send({
      revision,
      patch: {},
      schedule: {
        date: "2027-02-01",
        time: null,
        reason: "Снег",
        title: "Начало",
        action,
        expectedStatus,
        expectedTime: null,
        expectedDate,
      },
    });
  await change(0, "waiting", "planned").expect(200);
  expect((await api.get("/calendar")).body.some((x: { id: number }) => x.id === s)).toBe(false);
  await change(1, "cancel", "waiting").expect(200);
  await change(2, "restore", "cancelled").expect(200);
  expect((await api.get("/s/" + s)).body).toMatchObject({
    id: s,
    date: "2027-02-01",
    status: "planned",
    idea_notes: "Прежде",
  });
  expect((await api.get(path)).body.document.history).toHaveLength(3);
  await api
    .post("/s/" + s + "/live")
    .send({ mode: "live" })
    .expect(200);
  const started = (await api.get(path)).body;
  expect(started.document.snapshot.local).toEqual([]);
  await change(started.revision, "cancel", "planned", "2027-02-01").expect(409);
  await api
    .post("/s/" + s + "/live")
    .send({ mode: null })
    .expect(200);
});
it("Игрок видит только опубликованные поля своей кампании", async () => {
  const { c, p, path } = fixture();
  await api
    .put(path)
    .send({ revision: 0, patch: { secret: "Тайна" } })
    .expect(200);
  const body = { revision: 0, recap: "Встреча", materials: [{ name: "Улика", id: "Мастер", text: "Карта" }] };
  await api
    .put(path + "/publication")
    .send(body)
    .expect(200);
  await api
    .put(path + "/publication")
    .send(body)
    .expect(409);
  await api.get(path).set("player", String(p)).expect(403);
  const url = "/player/campaigns/" + c + "/visible";
  await api.get(url).set("player", "999999").expect(404);
  const result = await api.get(url).set("player", String(p)).expect(200);
  expect(result.body.schedule[0].publication).toEqual({
    recap: "Встреча",
    materials: [{ name: "Улика", text: "Карта" }],
  });
  expect(result.text).not.toContain("Тайна");
  const design={paper:"news",images:["data:image/webp;base64,UklGRg=="]};
  const publish=(images:string[])=>api.put(path+"/publication").send({
    revision:1,recap:"Встреча",materials:[{...body.materials[0],design:{...design,images}}]
  });
  await publish(["/files/private.webp"]).expect(400);
  await publish(design.images).expect(200);
  const shown=await api.get(url).set("player", String(p)).expect(200);
  expect(shown.body.schedule[0].publication.materials[0]).toEqual({name:"Улика",text:"Карта",design});
  await api.put(path+"/publication").send({revision:2,recap:"Встреча",materials:[]}).expect(200);
  expect((await api.get(url).set("player",String(p))).text).not.toContain("UklGRg");
});
it("Внешний расчёт не создаёт начислений, проведение задним числом не сдвигает номер", async () => {
  const { s, c, path } = fixture();
  db.prepare("UPDATE campaigns SET payment_type='paid',session_rate=100 WHERE id=?").run(c);
  await api
    .put("/s/" + s)
    .send({ status: "held", external: true })
    .expect(200);
  const old = (await api.get("/s/" + s)).body.session_number;
  const earlier = add("INSERT INTO sessions(campaign_id,date) VALUES (?,'2026-01-01')", c);
  await api
    .put("/s/" + earlier)
    .send({ status: "held", external: true })
    .expect(200);
  expect((await api.get("/s/" + s)).body.session_number).toBe(old);
  expect((await api.get(path)).body.document.external).toBe(true);
  expect(db.prepare("SELECT * FROM money_entries WHERE campaign=?").all(c)).toHaveLength(0);
});

it("Ответ попадает в состав, личная заметка доступна только автору", async () => {
  const { s, c, p, path } = fixture();
  const a = add("INSERT INTO users (username,password_hash,role,player_id) VALUES ('first-profile','x','player',?)", p);
  const b = add(
    "INSERT INTO users (username,password_hash,role,player_id) VALUES ('second-profile','x','player',?)",
    p,
  );
  const url = "/player/campaigns/" + c + "/meetings/" + s;
  const headers = { player: String(p), account: String(a) };
  const body = { revision: 0, expected: "Ожидается", reply: "Подтвердил", note: "Личное" };
  await api.put(url).set(headers).send(body).expect(200);
  await api.put(url).set(headers).send(body).expect(409);
  expect((await api.get(url).set(headers)).body.note).toBe("Личное");
  expect((await api.get(url).set({ ...headers, account: String(b) })).body.note).toBe("");
  const gm = await api.get(path).expect(200);
  expect(gm.body.document.people[p].reply).toBe("Подтвердил");
  expect(gm.text).not.toContain("Личное");
});
