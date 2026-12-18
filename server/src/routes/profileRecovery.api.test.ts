import { beforeAll, afterAll, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import request from "supertest";
import { db } from "../db/db";
import { VAULT_ROOT } from "../services/filesystem";
import { verifyToken, signToken } from "../services/auth";
import { checkEntries } from "../services/backupFormat";

let server: typeof import("../index");
let owner: string;
const root = path.dirname(process.env.CONFIG_DIR!);
const api = () => request(server.app);
const post = (url: string, token = owner) => api().post("/api/" + url).auth(token, {type:"bearer"});
const login = async (username: string, password: string) => (await api().post("/api/auth/login").send({ username, password, remember:true }).expect(200)).body.token as string;
const data = () => ["campaigns","players","characters","sessions","session_attendance","campaign_extra_payments","resources"]
  .map(t => db.prepare("SELECT * FROM " + t + " ORDER BY rowid").all()).concat([db.prepare("SELECT id,role,username,is_admin,player_id FROM users ORDER BY id").all()]);

beforeAll(async () => {
  process.env.PORT = "0";
  server = await import("../index");
  await server.serverReady;
  owner = (await api().post("/api/auth/setup").send({ username:"owner", password:"test123" }).expect(201)).body.token;
  const campaign = await post("campaigns").send({ name:"Север", payment_type:"paid", currency:"USD" }).expect(201);
  expect(campaign.body.setting_id).toBeNull();
  const id = campaign.body.id;
  const session = await post("sessions").send({ campaign_id:id, date:"2028-02-29", start_time:"10:15", command_id:"first" }).expect(201);
  db.exec("INSERT INTO players(id,name) VALUES(88,'Участник')");
  db.prepare("INSERT INTO characters(player_id,campaign_id,character_name) VALUES(88,?,'Сова')").run(id);
  db.prepare("INSERT INTO session_attendance(session_id,player_id,attended,amount_paid) VALUES(?,88,1,100)").run(session.body.id);
  db.prepare("INSERT INTO resources(name,file_path) VALUES('Письмо','letter.txt')").run();
  fs.writeFileSync(path.join(VAULT_ROOT,"letter.txt"),"Вложение");
  await post("auth/players").send({ player_id:88, username:"player", password:"test123" }).expect(201);
},30000);

afterAll(() => { server?.httpServer.close(); });

it("отзыв, истечение, смена пароля игрока и удаление учётки", async () => {
  const personal = await login("player","test123");
  const second = await login("player","test123");
  const device = verifyToken(personal)!;
  await api().delete("/api/auth/devices/"+device.jti).auth(second,{type:"bearer"}).expect(200);
  expect(verifyToken(personal)).toBeNull();
  expect(verifyToken(second)).toBeTruthy();
  await api().put("/api/auth/players/88/password").auth(owner,{type:"bearer"}).send({password:"changed"}).expect(200);
  expect(verifyToken(second)).toBeNull();
  const id = Number(db.prepare("INSERT INTO users(username,password_hash) VALUES('temp','test')").run().lastInsertRowid);
  const token = signToken({ id, role:"player",username:"temp",playerId:null,isAdmin:false,tokenVersion:0 });
  expect(verifyToken(token)).toBeTruthy();
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now()+13*3600000);
    expect(verifyToken(token)).toBeNull();
  } finally { vi.useRealTimers(); }
  db.prepare("DELETE FROM users WHERE id=?").run(id);
  expect(verifyToken(token)).toBeNull();
});

it("параллельные архивы, сбой копирования, лимит, восстановление и возврат", async () => {
  // Штатная миграция заполняет пустые uid на открытии. Заранее задаём
  // их в контрольных записях, чтобы проверять полное совпадение строк.
  for (const table of ["campaigns","characters","players","sessions","resources"]) {
    db.prepare("UPDATE " + table + " SET uid=lower(hex(randomblob(16))) WHERE uid IS NULL").run();
  }
  const before = data();
  const key = (await post("auth/recovery/key").send({password:"test123"}).expect(200)).body.key;
  const copy = () => post("backup").send({ dir:path.join(root,"archives") });
  const [a,b] = await Promise.all([copy().expect(200),copy().expect(200)]);
  expect(a.body.path).not.toEqual(b.body.path);
  const previous = fs.readFileSync(a.body.path);
  const spy = vi.spyOn(fs,"copyFileSync").mockImplementationOnce(() => { throw new Error("disk full"); });
  try { await copy().expect(500); } finally { spy.mockRestore(); }
  expect(fs.readFileSync(a.body.path).equals(previous)).toBe(true);
  expect(fs.readdirSync(path.dirname(a.body.path))).toHaveLength(2);
  const zip = new AdmZip(b.body.path);
  const entries = zip.getEntries();
  expect(() => checkEntries(Array(10001).fill(entries[0]))).toThrow();
  const destination = path.join(root,"restored");
  const restore = (file: Buffer) => post("storages/import-backup").field("name","Restore").field("folderPath",destination).attach("file",file,"backup.zip");
  zip.updateFile("RPG-Vault/letter.txt",Buffer.from("broken"));
  await restore(zip.toBuffer()).expect(400);
  expect(fs.existsSync(destination)).toBe(false);
  const restored = await restore(previous).expect(201);
  expect(restored.body.summary).toMatchObject({ verified:true, files:1, restored:{sessions:1,players:1,accounts:2} });
  const original = owner;
  await post("storages/"+restored.body.id+"/activate").expect(200);
  expect(verifyToken(owner)).toBeNull();
  expect(data()).toEqual(before);
  expect(fs.readFileSync(path.join(VAULT_ROOT,"letter.txt"),"utf8")).toBe("Вложение");
  const recover = () => api().post("/api/auth/recovery").send({ key, password:"restored" });
  await recover().expect(200);
  await recover().expect(401);
  owner = await login("owner","restored");
  expect(verifyToken(owner)?.isAdmin).toBe(true);
  expect(verifyToken(await login("player","changed"))?.playerId).toBe(88);
  expect(data()).toEqual(before);
  expect((await api().get("/api/finance/summary").auth(owner,{type:"bearer"})).body.earnedByCurrency).toEqual([{earned:100,currency:"USD"}]);
  fs.writeFileSync(path.join(VAULT_ROOT,"letter.txt"),"new");
  await post("storages/default/activate").expect(200);
  expect(verifyToken(owner)).toBeNull();
  expect(verifyToken(original)).toBeTruthy();
  const blocked = path.join(root,"not-a-folder");
  fs.writeFileSync(blocked,"file");
  const { addStorage, getActiveStorage } = await import("../services/storages");
  const candidate = addStorage("broken",blocked,path.join(root,"candidate-files"));
  await post("storages/"+candidate.id+"/activate", original).expect(500);
  expect(getActiveStorage().id).toBe("default");
  expect(verifyToken(original)).toBeTruthy();
  expect(data()).toEqual(before);
  expect(fs.readFileSync(path.join(VAULT_ROOT,"letter.txt"),"utf8")).toBe("Вложение");
},30000);
