import express from "express";
import request from "supertest";
import { expect, it } from "vitest";
import { db } from "../db/db";
import { canvasRouter } from "./canvas";
import { sessionNotesRouter } from "./sessionNotes";

const app = express();
app.use(express.json());
app.use("/canvas", canvasRouter);
app.use("/sessions", sessionNotesRouter);
const insert = (sql: string, ...args: unknown[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
it("сохраняет дополнения отдельно, защищает ревизию, снимок плана и экран игроков", async () => {
  const setting = insert("INSERT INTO settings(name) VALUES ('Шахта')");
  const campaign = insert("INSERT INTO campaigns(name,setting_id) VALUES ('Петля',?)", setting);
  const player = insert("INSERT INTO campaigns(name,setting_id,role) VALUES ('Игрок',?,'player')", setting);
  const playerSession = insert("INSERT INTO sessions(campaign_id,date) VALUES (?,'2026-01-03')", player);
  const index = await request(app).get("/canvas/index").expect(200);
  expect(index.body.campaigns.find((c: { id: number }) => c.id === player).role).toBe("player");
  const materials = await request(app).get("/canvas/studio/materials?setting=" + setting + "&campaign=" + player).expect(200);
  expect(materials.body.sessions).toEqual([]);
  const arc = insert("INSERT INTO story_arcs(setting_id,name) VALUES (?,'Начало')", setting);
  const scene = insert(
    "INSERT INTO story_scenes(setting_id,arc_id,name,presentation_background_path) VALUES (?,?,'Спуск','test.jpg')",
    setting,
    arc,
  );
  const session = insert("INSERT INTO sessions(campaign_id,date) VALUES (?,'2026-01-02')", campaign);
  const board = insert("INSERT INTO canvas_boards(scope_type,scope_id) VALUES ('arc',?)", arc);
  insert("INSERT INTO canvas_nodes(board_id,node_type,node_id,x,y) VALUES (?,'scene',?,11,55)", board, scene);
  const url = "/canvas/studio/boards/arc:" + arc + ":" + campaign;
  const doc = {
    kind: "Глава",
    session,
    plan: ["s:" + scene],
    positions: { ["s:" + scene]: { x: 14, y: 84 } },
    cards: [],
    edges: [],
    notes: {},
    drafts: [],
    groups: {},
    sizes: {},
    found: [],
    hidden: [],
    folded: [],
    pinned: false,
  };
  const body = { revision: 0, document: doc };
  await request(app).put("/canvas/studio/boards/campaign:" + player)
    .send({ revision: 0, document: { ...doc, session: playerSession } }).expect(400);
  await request(app).put("/canvas/studio/boards/campaign:" + player)
    .send({ revision: 0, document: { ...doc, session: null } }).expect(200);
  await request(app)
    .get("/canvas/studio/materials?setting=" + setting + "&campaign=" + campaign)
    .expect(200);
  expect((await request(app).get(url)).body.revision).toBe(0);
  await request(app)
    .put(url)
    .send({ ...body, document: { ...doc, session: session + 88 } })
    .expect(400);
  await request(app).put(url).send(body).expect(200);
  await request(app).put(url).send(body).expect(409);
  expect((await request(app).get(url)).body.document).toEqual(doc);
  expect((await request(app).get("/canvas/studio/index").expect(200)).body[0].revision).toBe(1);
  expect(db.prepare("SELECT x,y FROM canvas_nodes WHERE board_id=?").get(board)).toEqual({ x: 11, y: 55 });
  const create = { name: "Подготовка", owner_type: "campaign", owner_id: campaign, document: doc };
  await request(app).post("/canvas/free-boards").send({ ...create, owner_id: null, owner_type: null }).expect(400);
  expect(db.prepare("SELECT id FROM canvas_boards WHERE name='Подготовка'").get()).toBeUndefined();
  const free = (await request(app).post("/canvas/free-boards").send(create).expect(201)).body;
  expect((await request(app).get("/canvas/studio/boards/free:" + free.id)).body.document).toEqual(doc);
  expect((await request(app).get("/canvas/studio/index")).body.find((b: {scope:string})=>b.scope.startsWith("arc:")).arc_name).toBe("Начало");
  const meeting = "/canvas/studio/meeting/" + session;
  await request(app)
    .post(meeting + "/launch")
    .send({ scene_id: scene })
    .expect(400);
  insert("INSERT INTO session_planned_scenes(session_id,scene_id) VALUES (?,?)", session, scene);
  await request(app)
    .post("/sessions/" + session + "/live")
    .send({ mode: "live" })
    .expect(200);
  db.prepare("DELETE FROM session_planned_scenes WHERE session_id=?").run(session);
  expect((await request(app).get(meeting)).body.snapshot).toEqual([{ id: scene, name: "Спуск" }]);
  insert("INSERT INTO session_show_state(session_id,mode,shown) VALUES (?,'cover',1)", session);
  await request(app)
    .post(meeting + "/launch")
    .send({ scene_id: scene })
    .expect(200);
  expect(db.prepare("SELECT mode,shown FROM session_show_state WHERE session_id=?").get(session)).toEqual({
    mode: "cover",
    shown: 1,
  });
  expect(db.prepare("SELECT scene_id FROM session_scenes WHERE session_id=?").all(session)).toEqual([
    { scene_id: scene },
  ]);
});
