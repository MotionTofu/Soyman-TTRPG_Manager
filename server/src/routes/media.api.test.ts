import { it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../db/db";
import { attachUser } from "../services/auth";
import { fixtureToken } from "../test/fixtureToken";
import { filesRouter } from "./files";
import { mediaRouter } from "./media";

const app = express().use(express.json()).use(attachUser).use("/api/media", mediaRouter).use("/api/files", filesRouter);
const token = (id: number, role: "gm" | "player" = "gm") =>
  "Bearer " + fixtureToken({ id, username: "media-" + id, role, playerId: null, isAdmin: false, tokenVersion: 0 });
it("читает источники без выдачи путей, разделяет пользователей и проверяет ревизию", async () => {
  const auth = token(919901);
  await request(app).post("/api/files/relink").set("Authorization", auth).send({}).expect(403);
  await request(app).post("/api/files/relink-batch").set("Authorization", auth).send({}).expect(403);
  const cat = await request(app).get("/api/media/catalog").set("Authorization", auth).expect(200);
  expect(cat.body.sources).toBeInstanceOf(Array);
  expect(cat.text).not.toContain('"file_path"');
  await request(app).get("/api/media").set("Authorization", token(919902, "player")).expect(403);
  const card = {
    key: "media:test",
    version: 0,
    name: "Письмо",
    kind: "handout",
    tags: "",
    folder: "",
    project: "",
    body: "Текст",
    secret: "Закрыто",
    note: "",
    items: [],
    query: "",
    mode: "",
    exclude: [],
    filter: "",
    zoom: 100,
    motion: false,
    effect: "",
    states: [],
    threshold: 4,
    rule: "",
    loop: false,
    shuffle: false,
  };
  const document = {
    cards: [card],
    favorites: [],
    pins: [],
    archive: [],
    recent: [],
    bag: [],
    searches: [],
    layouts: [{ name: "Обзор", blocks: [] }],
    layout: 0,
    project: "",
    contextLayouts: [],
    metadata: [],
    links: [],
  };
  const put = (revision: number) =>
    request(app).put("/api/media").set("Authorization", auth).send({ revision, document });
  const save = await put(0).expect(200);
  expect(save.body.document.cards[0].version).toBe(1);
  await put(0).expect(409);
  await put(1).expect(409);
  card.version = 1;
  card.name = "Газета";
  await put(1).expect(200);
  expect(
    (await request(app).get("/api/media/versions/media:test").set("Authorization", auth)).body.map(
      (x: { name: string }) => x.name,
    ),
  ).toEqual(["Газета", "Письмо"]);
  expect((await request(app).get("/api/media").set("Authorization", token(919903))).body.document).toBeNull();
  document.cards = [];
  await put(2).expect(409);
});
it("два запуска не распускают плейлисты и связи старого набора", () => {
  const dir = mkdtempSync(join(tmpdir(), "soyman-playlist-"));
  let conn = openDatabase(dir);
  try {
    conn.exec(`INSERT INTO resources(id,name,category) VALUES(731,'Дождь','audio');
 INSERT INTO playlists(id,name,scope) VALUES(731,'Ночь','setting'),(732,'Игра','session');
 INSERT INTO playlist_items(playlist_id,resource_id,position,custom_name) VALUES(731,731,4,'Гроза'),(732,731,0,'Ливень');
 ALTER TABLE sound_sets ADD COLUMN background_playlist_id INTEGER REFERENCES playlists(id);
 INSERT INTO sound_sets(id,name,background_playlist_id) VALUES(731,'Фон',731);`);
    for (let i = 0; i < 2; i++) {
      conn.close();
      conn = openDatabase(dir);
      expect(
        conn.prepare("SELECT custom_name FROM playlist_items WHERE resource_id=731 ORDER BY position").pluck().all(),
      ).toEqual(["Ливень", "Гроза"]);
      expect(conn.prepare("SELECT background_playlist_id FROM sound_sets WHERE id=731").pluck().get()).toBe(731);
    }
  } finally {
    if (conn.open) conn.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
