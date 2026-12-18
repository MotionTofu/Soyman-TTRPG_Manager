import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { db } from "../db/db";
import { requireAdmin } from "../services/auth";
import { assertPathInside } from "../services/pathSafety";
import { assertVaultPath, isVaultPath, toFileUrl } from "../services/filesystem";

// Только явно разрешённые оператором корни. Привязка не путешествует с БД.
function permitted(file: string) {
  if (!path.isAbsolute(file)) throw Error();
  for (const root of (process.env.SOYMAN_LIBRARY_ROOTS ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(root)) continue;
    try { return assertPathInside(fs.realpathSync(root), fs.realpathSync(file), true); }
    catch { /* следующий корень */ }
  }
  throw Error();
}
function binding(id: string) {
  if (!/^[\da-f-]{36}$/.test(id)) throw Error();
  return path.join(path.dirname(db.name), "bindings", id);
}
type Entry = {source: string; member: string; digest: string; kind: string};
function original(row: Entry) {
  const root = permitted(fs.readFileSync(binding(row.source), "utf8"));
  return row.kind === "single" ? root : assertPathInside(root, path.join(root, row.member));
}
async function digest(file: string) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function* walk(root: string, dir = root): AsyncGenerator<string> {
  for (const item of await fs.promises.readdir(dir, {withFileTypes:true})) {
    if (item.isSymbolicLink()) continue;
    const file = assertPathInside(root, path.join(dir,item.name));
    if (item.isDirectory()) yield* walk(root, file);
    if (item.isFile()) yield file;
  }
}

export const catalogRouter = Router();
catalogRouter.use(requireAdmin(), (req,res,next) => {
  if (req.get("forwarded") || req.get("x-forwarded-for") || !["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")) return res.sendStatus(403);
  res.setHeader("Cache-Control","no-store");
  next();
});
catalogRouter.get("/", (req,res) => {
  const page = Math.max(0,Number(req.query.page) || 0);
  const q = String(req.query.q ?? "").trim().toLowerCase();
  const from = ` FROM resources r LEFT JOIN catalog_entries e ON e.resource_id=r.id
    LEFT JOIN catalog_sources s ON s.id=e.source LEFT JOIN catalog_aliases a ON a.alias=r.id
    WHERE (@expanded OR a.alias IS NULL OR NOT EXISTS (SELECT 1 FROM resources p WHERE p.id=a.primary_id AND p.archived_at IS NULL))
    AND r.archived_at IS NULL AND r.type NOT IN ('pdf_notes','statblock_template')
    AND (e.source IS NOT NULL OR r.file_path IS NOT NULL OR r.link_url IS NOT NULL)
    AND (@q='' OR instr(lower_u(r.name || ' ' || coalesce(e.member,'') || ' ' || coalesce(r.tags,'')),@q))`;
  const rows = db.prepare(`SELECT r.id,r.name,r.file_path,r.link_url,r.scope,r.campaign_id,r.setting_id,
    e.source,e.member,e.digest,s.kind,s.label,a.primary_id ${from} ORDER BY r.id DESC LIMIT 51 OFFSET @offset`)
    .all({q,expanded:Number(req.query.expanded==="1" || !!q),offset:Math.min(1e9,Math.floor(page))*50}) as (Entry & {file_path:string;link_url:string})[];
  res.json({more:rows.length>50,items:rows.slice(0,50).map(row=>{
    const {file_path,link_url,...item}=row;
    const managed = file_path && isVaultPath(file_path);
    let available=false;
    try { available=fs.statSync(row.source ? original(row) : managed ? assertVaultPath(file_path) : permitted(file_path || link_url)).isFile(); }
    catch { /* описание доступно без оригинала */ }
    return {...item,kind:row.kind || (managed?"managed":file_path?"external":"link"),available,
      url:managed && available ? toFileUrl(file_path) : null};
  })});
});

catalogRouter.post("/connect",async (req,res)=>{
  const profile = db.name;
  try {
    const target=permitted(req.body.path);
    const stat=fs.statSync(target);
    if (!stat.isFile() && !stat.isDirectory()) return res.sendStatus(400);
    const kind=stat.isDirectory()?"folder":"single";
    const source=String(req.body.source || crypto.randomUUID());
    const location=binding(source);
    const prior=db.prepare("SELECT kind FROM catalog_sources WHERE id=?").get(source) as {kind:string}|undefined;
    if (req.body.source && prior?.kind!==kind) return res.sendStatus(409);
    const entries=new Map<string,string>();
    if (kind==="single") entries.set("",await digest(target));
    else for await (const file of walk(target)) entries.set(path.relative(target,file).split(path.sep).join("/"),await digest(file));
    if (profile!==db.name || !entries.size) return res.sendStatus(409);
    if (!prior) {
      for (const {id} of db.prepare("SELECT id FROM catalog_sources").all() as {id:string}[]) {
        try {
          if (path.relative(fs.readFileSync(binding(id),"utf8"),target)==="") {
            return res.json({source:id,added:0});
          }
        } catch { /* привязка на другом компьютере */ }
      }
    }
    const old=db.prepare("SELECT member,digest FROM catalog_entries WHERE source=?").all(source) as Entry[];
    if (old.some(e=>entries.get(e.member)!==e.digest)) return res.status(409).json({error:"Состав или содержимое изменилось. Прежняя привязка сохранена."});
    if (prior && old.length!==entries.size && req.body.rescan!==true) return res.status(409).json({error:"Есть новые файлы. Подтвердите повторное сканирование."});
    for (const e of old) entries.delete(e.member);
    fs.mkdirSync(path.dirname(location),{recursive:true});
    const tmp=location+"-"+crypto.randomUUID();
    fs.writeFileSync(tmp,target,{flag:"wx",mode:0o600});
    db.transaction(()=>{
      if (!prior) db.prepare("INSERT INTO catalog_sources VALUES(?,?,?)").run(source,kind,path.basename(target));
      const card=db.prepare("INSERT INTO resources(uid,name,type,category) VALUES(?,?,'external','other')");
      const entry=db.prepare("INSERT INTO catalog_entries VALUES(?,?,?,?)");
      for (const [member,hash] of entries) {
        const id=card.run(crypto.randomUUID(),path.basename(member || target)).lastInsertRowid;
        entry.run(id,source,member,hash);
      }
      fs.renameSync(tmp,location);
    })();
    res.json({source,added:entries.size});
  } catch { res.status(400).json({error:"Проверьте носитель, путь и разрешённые корни библиотеки."}); }
});

catalogRouter.get("/:id/file",async (req,res)=>{
  const row=db.prepare("SELECT e.*,s.kind,r.name FROM catalog_entries e JOIN catalog_sources s ON s.id=e.source JOIN resources r ON r.id=e.resource_id WHERE r.archived_at IS NULL AND r.id=?").get(req.params.id) as Entry & {name:string};
  if (!row) return res.sendStatus(404);
  const profile=db.name;
  try {
    const file=original(row);
    if (await digest(file)!==row.digest || profile!==db.name) return res.sendStatus(409);
    res.attachment(path.basename(row.name)).type("application/octet-stream").sendFile(file);
  } catch { res.sendStatus(410); }
});

// Объединение в каталоге обратимо. Старые идентификаторы остаются адресами
// со своими правами, подписями и связями, в том числе внутри документов.
catalogRouter.post("/merge",async (req,res)=>{
  const {alias,primary}=req.body;
  if (!Number.isSafeInteger(alias) || !Number.isSafeInteger(primary) || alias===primary) return res.sendStatus(400);
  const profile=db.name;
  const read=db.prepare(`SELECT r.id,r.file_path,r.scope,r.campaign_id,r.setting_id,r.system_id,r.session_id,e.digest
    FROM resources r LEFT JOIN catalog_entries e ON e.resource_id=r.id
    WHERE r.id IN (?,?) AND r.archived_at IS NULL AND r.type NOT IN ('pdf_notes','statblock_template') ORDER BY r.id`);
  const rows=read.all(alias,primary) as ({file_path:string;digest:string} & Record<string,unknown>)[];
  if (rows.length!==2 || ["scope","campaign_id","setting_id","system_id","session_id"].some(k=>rows[0][k]!==rows[1][k])) return res.sendStatus(409);
  try {
    const hashes=await Promise.all(rows.map(r=>r.digest || digest(assertVaultPath(r.file_path))));
    if (hashes[0]!==hashes[1] || db.name!==profile || JSON.stringify(rows)!==JSON.stringify(read.all(alias,primary))) return res.sendStatus(409);
    if (db.prepare("SELECT 1 FROM catalog_aliases WHERE alias IN (?,?) OR primary_id=?").get(alias,primary,alias)) return res.sendStatus(409);
    db.prepare("INSERT INTO catalog_aliases VALUES(?,?)").run(alias,primary);
    res.json({alias,primary});
  } catch { res.sendStatus(409); }
});
catalogRouter.delete("/merge/:id",(req,res)=>{
  db.prepare("DELETE FROM catalog_aliases WHERE alias=?").run(req.params.id);
  res.json({ok:true});
});
