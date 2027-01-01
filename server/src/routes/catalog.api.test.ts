import { afterAll, beforeAll, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { db } from "../db/db";
import { VAULT_ROOT } from "../services/filesystem";
import { storeDeduped } from "../services/vaultDedup";
import { fixtureToken } from "../test/fixtureToken";

let server: typeof import("../index");
let token: string;
const media = path.join(path.dirname(process.env.CONFIG_DIR!),"media");
const api = () => request(server.app);
const get = (url:string) => api().get("/api/"+url).auth(token,{type:"bearer"});
const post = (url:string) => api().post("/api/catalog/"+url).auth(token,{type:"bearer"});

beforeAll(async()=>{
  process.env.PORT="0";
  process.env.SOYMAN_LIBRARY_ROOTS=media;
  fs.mkdirSync(media);
  server=await import("../index");
  await server.serverReady;
  token=(await api().post("/api/auth/setup").send({username:"owner",password:"test123"}).expect(201)).body.token;
},30000);
afterAll(()=>{server?.httpServer.close()});

it("проверяет содержимое носителя и сохраняет ссылки при объединении",async()=>{
  const folder=path.join(media,"disk"), moved=folder+"2", file=path.join(media,"one.txt");
  fs.mkdirSync(folder);
  fs.writeFileSync(file,"Текст");
  fs.writeFileSync(path.join(folder,"test.txt"),"Текст");
  await post("connect").send({path:VAULT_ROOT}).expect(400);
  const {source}=(await post("connect").send({path:folder}).expect(200)).body;
  expect((await post("connect").send({path:folder})).body.added).toBe(0);
  await post("connect").send({path:file}).expect(200);
  const [a,b]=(await get("catalog")).body.items;
  expect([a.kind,b.kind]).toEqual(["single","folder"]);
  const url="catalog/"+b.id+"/file";
  await get(url).expect(200);
  fs.renameSync(folder,moved);
  expect((await get("catalog")).body.items[1]).toMatchObject({available:false,id:b.id,name:"test.txt"});
  await get(url).expect(410);
  fs.writeFileSync(path.join(moved,"test.txt"),"Чужой");
  await post("connect").send({path:moved,source}).expect(409);
  fs.writeFileSync(path.join(moved,"test.txt"),"Текст");
  await post("connect").send({path:moved,source}).expect(200);
  await get(url).expect(200);
  const pair={alias:b.id,primary:a.id};
  db.exec("INSERT INTO campaigns(id,name) VALUES(88,'Юг')");
  db.prepare("UPDATE resources SET campaign_id=88 WHERE id=?").run(a.id);
  await post("merge").send(pair).expect(409);
  db.prepare("UPDATE resources SET campaign_id=NULL WHERE id=?").run(a.id);
  await post("merge").send(pair).expect(200);
  expect((await get("catalog")).body.items).toHaveLength(1);
  expect((await get("catalog?expanded=1")).body.items).toHaveLength(2);
  await get(url).expect(200);
  await api().delete("/api/catalog/merge/"+b.id).auth(token,{type:"bearer"}).expect(200);
  expect((await get("catalog")).body.items).toHaveLength(2);
  await get("catalog").set("X-Forwarded-For","192.168.1.1").expect(403);
  const player=fixtureToken({id:42,role:"player",playerId:42,isAdmin:false,username:"test",tokenVersion:0});
  for(const endpoint of ["catalog",url,"resources/gallery-page","resources/totals"])
    await api().get("/api/"+endpoint).auth(player,{type:"bearer"}).expect(403);
});

it("проверяет папку без записи и оставляет копию при отключении оригинала",async()=>{
  const folder=path.join(media,"offline");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder,"night.wav"),"example");
  const {source}=(await post("connect").send({path:folder}).expect(200)).body;
  const {id}=(await get("catalog")).body.items[0];
  const input={id,revision:0,confirm:true};
  await post("offline").send({...input,confirm:false}).expect(400);
  await post("offline").send(input).expect(200);
  await post("offline").send(input).expect(409);
  fs.writeFileSync(path.join(folder,"rain.wav"),"added");
  fs.writeFileSync(path.join(folder,"night.wav"),"changed");
  expect((await get("catalog/inspect/"+source).expect(200)).body).toEqual({added:["rain.wav"],changed:["night.wav"],missing:[]});
  await post("offline").send({...input,revision:1}).expect(409);
  fs.renameSync(folder,folder+"-unplugged");
  const {sources}=(await get("media/catalog").expect(200)).body;
  const clip=sources.find((x:{key:string})=>x.key==="resource:"+id);
  expect(clip).toMatchObject({offline:1,missing:false});
  expect(clip.offlineUrl).toContain("/files/");
  expect(sources.some((x:{name:string})=>x.name==="rain.wav")).toBe(false);
  expect((await get("catalog/storage")).body.history[0].action).toContain("night.wav");
});
it("не полагается на устаревший индекс физических копий",async()=>{
  const [a,b,c]=["a","b","c"].map(name=>path.join(VAULT_ROOT,name));
  const buf=Buffer.from("one");
  await storeDeduped(buf,a);
  await storeDeduped(buf,b);
  expect(fs.statSync(a).ino).toBe(fs.statSync(b).ino);
  fs.writeFileSync(a,"two");
  await storeDeduped(buf,c);
  expect(fs.readFileSync(c)).toEqual(buf);
  expect(fs.readFileSync(a,"utf8")).toBe("two");
});

it("фильтрует до разбиения на страницы и ищет на кириллице",async()=>{
  const add=db.prepare("INSERT INTO resources(name,category,campaign_id) VALUES(?,'image',?)");
  for(let i=0;i<122;i++) add.run("Маяк "+i,i===121?null:88);
  const url="resources/gallery-page?where=campaign:88&q="+encodeURIComponent("МАЯК");
  const first=(await get(url).expect(200)).body;
  expect(first.hits).toBe(121);
  expect(first.rows).toHaveLength(120);
  const last=(await get(url+"&page=1").expect(200)).body;
  expect(last.rows).toHaveLength(1);
  expect(last.rows[0].name).toBe("Маяк 0");
});
