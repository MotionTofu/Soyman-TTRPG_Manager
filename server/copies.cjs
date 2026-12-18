// Запуск в отдельном процессе. В отличие от ZIP, объём ограничен доступным
// местом. В память читаем только индекс и блоки до 4 МиБ.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const {join} = path;
const uuid = () => crypto.randomUUID();
const bytes = n => crypto.randomBytes(n);
const hash = data => crypto.createHash("sha256").update(data).digest("hex");
const blockSize = 4 * 1024 ** 2;
const idPattern = /^\d{13}-[a-f0-9-]{36}$/;
const format = 1;

function encrypt(key, data, context) {
  const nonce = bytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(Buffer.from(context));
  return Buffer.concat([nonce,c.update(data),c.final(),c.getAuthTag()]);
}
function decrypt(key, data, context) {
  const c = crypto.createDecipheriv("aes-256-gcm", key, data.subarray(0,12));
  c.setAAD(Buffer.from(context));
  c.setAuthTag(data.subarray(-16));
  return Buffer.concat([c.update(data.subarray(12,-16)),c.final()]);
}
function derive(secret, salt) {
  assert(secret && secret.length>=12,"Нужен отдельный пароль архива (от 12 знаков) или ключ копии");
  return crypto.scryptSync(secret,salt,32,{N:65536,maxmem:128*1024**2});
}
function publish(name,data) {
  const temp = name+"."+uuid();
  fs.writeFileSync(temp,data,{flag:"wx",mode:0o600,flush:true});
  fs.renameSync(temp,name);
}
function init(root,password) {
  const key=bytes(32), recovery=bytes(32).toString("base64url"), salt=bytes(24).toString("hex");
  const wrap=(value,name)=>encrypt(derive(value,salt),key,name).toString("base64");
  const header={format,salt,password:wrap(password,"password"),recovery:wrap(recovery,"recovery")};
  fs.mkdirSync(root,{mode:0o700});
  publish(join(root,"store.json"),JSON.stringify(header));
  return recovery;
}
function unlock(root,secret,mode="password") {
  const header=JSON.parse(fs.readFileSync(join(root,"store.json")));
  assert.equal(header.format,format);
  return decrypt(derive(secret,header.salt), Buffer.from(header[mode],"base64"),mode);
}
function portable(name) {
  assert(name.split("/").every(x=>x && x!=="." && x!==".." && !/[\\\0<>:"|?*]|[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x)), "Непереносимый путь "+name);
  return name;
}
function checkDb(file,items,full) {
  const db=new Database(file,{readonly:true,fileMustExist:true});
  try {
    assert(db.pragma("user_version",{simple:true})<=3,"База новее приложения");
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
    assert.deepEqual(db.pragma("foreign_key_check"),[]);
    const stats={};
    for (const {name} of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()) {
      assert(/^\w+$/.test(name));
      stats[name]=db.prepare('SELECT count(*) FROM "' + name + '"').pluck().get();
    }
    const external=[], missing=[], files=new Map(items.map(item=>[item.name,item]));
    const digest=db.pragma("table_info(resources)").some(c=>c.name==="file_sha256")?"file_sha256":"NULL";
    for (const row of db.prepare("SELECT id,file_path,"+digest+" AS sha FROM resources WHERE file_path IS NOT NULL AND file_path<>'' ORDER BY id").iterate()) {
      const file=row.file_path.replaceAll("\\","/");
      if (/^(\/|[a-z]:)/i.test(file)) external.push(row.id);
      else {
        const item=files.get("RPG-Vault/"+file);
        if(!item) missing.push(row.id);
        else if(item.sha && row.sha && item.sha!==row.sha) throw Error("Содержимое не соответствует карточке "+row.id);
      }
    }
    if(full && missing.length) throw Error("Нет файлов карточек "+missing.slice(0,20).join(", "));
    if(stats.catalog_entries) for(const row of db.prepare("SELECT resource_id FROM catalog_entries ORDER BY resource_id").iterate()) external.push(row.resource_id);
    return {stats,external,omitted:missing.length};
  } finally {db.close()}
}
function inventory(root) {
  const result=[];
  function walk(dir,rel) {
    for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)) {
      const name=portable(rel+"/"+entry.name), file=join(dir,entry.name);
      assert(!entry.isSymbolicLink(),"Обнаружена ссылка "+name);
      if(entry.isDirectory()) walk(file,name);
      else {
        const s=fs.lstatSync(file);
        assert(s.isFile(),"Специальный файл "+name);
        result.push({name,size:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs});
      }
    }
  }
  walk(root,"RPG-Vault");
  return result;
}
function readBlock(fd,buf,offset) {
  let n=0;
  while(n<buf.length) {
    const read=fs.readSync(fd,buf,n,buf.length-n,offset+n);
    assert(read>0,"Неполный блок");
    n+=read;
  }
  return buf;
}
function keep(points,now,policy={}) {
  const slots=new Set(), retained=new Set();
  for(const p of points) {
    const age=now-p.time;
    const period=age<86400000?3600000:age<30*86400000?86400000:30*86400000;
    const slot=p.kind+"-"+period+"-"+Math.floor(p.time/period);
    if(p.pin || !slots.has("latest-"+p.kind) || (policy.count ? points.indexOf(p)<policy.count : age<365*86400000 && !slots.has(slot))) retained.add(p.id);
    slots.add(slot);
    slots.add("latest-"+p.kind);
  }
  return retained;
}
function open(root,key) {
  const file=(id,ext="point")=>{
    assert(idPattern.test(id));
    return join(root,id+"."+ext);
  };
  const load=id=>{
    const point=JSON.parse(decrypt(key,fs.readFileSync(file(id)),id));
    assert(point.format===format && point.id===id);
    return point;
  };
  const save=p=>publish(file(p.id),encrypt(key,Buffer.from(JSON.stringify(p)),p.id));
  const ids=()=>fs.readdirSync(root).filter(n=>n.endsWith(".point")).sort().reverse().map(n=>n.slice(0,-6));
  function locked(action,kind) {
    // Долгая полная копия не блокирует очередную точку базы.
    const locks=[];
    try {
      for(const name of (kind ? [kind] : ["files","database"])) {
        const lock=join(root,".busy-"+name);
        fs.mkdirSync(lock);
        locks.push(lock);
      }
      return action();
    } finally {for(const lock of locks) fs.rmdirSync(lock)}
  }
  function claim(profile) {
    const dbFile=fs.realpathSync(join(profile.dbDir,"app.db"));
    const owner=hash(Buffer.from(JSON.stringify([profile.id,dbFile,fs.realpathSync(profile.vaultRoot)])));
    // Два первых задания разных категорий могут начаться одновременно.
    const marker=join(root,"profile.sealed");
    if (!fs.existsSync(marker)) {
      for(const id of ids()) assert.equal(load(id).owner,owner,"Назначение другого профиля");
      try {fs.writeFileSync(marker,encrypt(key,Buffer.from(owner),"profile"),{mode:0o600,flag:"wx",flush:true})}
      catch(error) {if(error.code!=="EEXIST") throw error}
    }
    assert.equal(decrypt(key,fs.readFileSync(marker),"profile").toString(),owner,"Назначение другого профиля");
    return owner;
  }
  function create(profile,kind="full",pin=false,selected=[]) {
    assert(["full","database","selection"].includes(kind));
    const vault=fs.realpathSync(profile.vaultRoot), dbFile=join(profile.dbDir,"app.db");
    const rel=path.relative(vault,fs.realpathSync(root));
    assert(rel.startsWith(".."+path.sep) || rel===".." || path.isAbsolute(rel),"Хранилище находится в библиотеке");
    const owner=claim(profile);
    const all=kind==="database"?[]:inventory(vault);
    const time=Date.now(),id=time+"-"+uuid();
    const db=new Database(dbFile,{readonly:true,fileMustExist:true});
    const tmp=join(profile.dbDir,".point-"+uuid());
    const pack=file(id,"pack");
    try {
      try { db.prepare("VACUUM INTO ?").run(tmp); } finally { db.close(); }
      const files=kind==="selection"?all.filter(f=>selected.some(name=>f.name==="RPG-Vault/"+portable(name) || f.name.startsWith("RPG-Vault/"+name+"/"))):all;
      if(kind==="selection") assert(files.length,"Нет выбранных файлов");
      const audit=checkDb(tmp,files,kind==="full");
      const previous=new Map();
      for(const other of ids()) {
        const point=load(other);
        assert.equal(point.owner,owner,"Создайте отдельное хранилище для этого профиля");
        if(kind==="database" && point.kind!=="database") continue;
        for(const [h,ref] of Object.entries(point.blocks)) if(!previous.has(h)) previous.set(h,ref);
      }
      const blocks={},items=[],buf=Buffer.allocUnsafe(blockSize);
      let offset=0;
      const out=fs.openSync(pack,"wx",0o600);
      try {
        for(const {name,size} of [{name:"data/app.db",size:fs.statSync(tmp).size},...files]) {
          const fd=fs.openSync(name==="data/app.db"?tmp:join(vault,name.slice(10)),"r");
          const parts=[],sha=crypto.createHash("sha256");
          try {
            for(let pos=0;pos<size;pos+=blockSize) {
              const data=readBlock(fd,buf.subarray(0,Math.min(blockSize,size-pos)),pos);
              sha.update(data);
              const h=hash(data);
              parts.push(h);
              if(blocks[h]) continue;
              if(previous.has(h)) { blocks[h]=previous.get(h); continue; }
              const sealed=encrypt(key,data,h);
              fs.writeFileSync(out,sealed);
              blocks[h]=[id,offset,sealed.length];
              offset+=sealed.length;
            }
          } finally {fs.closeSync(fd)}
          items.push({name,size,parts,sha:sha.digest("hex")});
        }
        fs.fsyncSync(out);
      } finally {fs.closeSync(out)}
      if(kind!=="database") assert(hash(JSON.stringify(all))===hash(JSON.stringify(inventory(vault))),"Файлы изменились во время копирования");
      if(kind!=="database") checkDb(tmp,items,kind==="full");
      const point={format,id,time,owner,kind,pin,items,blocks,audit,added:offset};
      verify(point);
      if (!offset) fs.unlinkSync(pack);
      save(point);
      return summary(point);
    } catch (error) {
      if (!fs.existsSync(file(id))) fs.rmSync(pack,{force:true});
      throw error;
    } finally {fs.rmSync(tmp,{force:true})}
  }

  function verify(p,target) {
    const handles=new Map();
    const buffer=Buffer.allocUnsafe(blockSize+28);
    if(target) {
      const stat=fs.statfsSync(path.dirname(target));
      assert(stat.bavail*stat.bsize>summary(p).bytes+1024**3,"Недостаточно места для восстановления");
      fs.mkdirSync(target,{mode:0o700});
      fs.writeFileSync(join(target,".restore-incomplete"),p.id,{flag:"wx"});
      fs.mkdirSync(join(target,"RPG-Vault"));
    }
    const seen=new Set(),dirs=new Set();
    try {
      for(const item of p.items) {
        const name=portable(item.name);
        assert(name==="data/app.db" || name.startsWith("RPG-Vault/"));
        assert(!seen.has(name.toLowerCase()),"Повтор имени "+name);
        seen.add(name.toLowerCase());
        let fd;
        if(target) {
          const dir=path.dirname(join(target,name));
          if(!dirs.has(dir)){fs.mkdirSync(dir,{recursive:true});dirs.add(dir)}
          fd=fs.openSync(join(target,name),"wx",0o600);
        }
        let total=0;
        try {
          for(const h of item.parts) {
            const [pack,offset,size]=p.blocks[h];
            assert(size<=buffer.length && size>=28);
            if(!handles.has(pack)) handles.set(pack,fs.openSync(file(pack,"pack"),"r"));
            const data=decrypt(key,readBlock(handles.get(pack),buffer.subarray(0,size),offset),h);
            assert.equal(hash(data),h);
            if(target) fs.writeFileSync(fd,data);
            total+=data.length;
          }
          assert.equal(total,item.size);
        } finally {if(fd!==undefined) fs.closeSync(fd)}
      }
    } finally {for(const fd of handles.values()) fs.closeSync(fd)}
    assert(seen.has("data/app.db"));
    if(target) {
      const dbFile=join(target,"data","app.db");
      assert.deepEqual(checkDb(dbFile,p.items,p.kind==="full"),p.audit);
      for(const item of p.items) {
        const fd=fs.openSync(join(target,item.name),"r");
        try {
          assert.equal(fs.fstatSync(fd).size,item.size);
          item.parts.forEach((h,i)=>assert.equal(hash(readBlock(fd,buffer.subarray(0,Math.min(blockSize,item.size-i*blockSize)),i*blockSize)),h));
        } finally {fs.closeSync(fd)}
      }
      if (p.kind==="full") {
        if (p.audit.stats.login_devices) {
          const candidate=new Database(dbFile,{fileMustExist:true});
          try {candidate.exec("DELETE FROM login_devices")} finally {candidate.close()}
        }
        fs.unlinkSync(join(target,".restore-incomplete"));
      }
    }
    return summary(p);
  }
  function summary({id,time,kind,pin,items,added,audit,blocks}) {
    return {id,time,kind,pin,files:items.length-1,bytes:items.reduce((s,f)=>s+f.size,0),added,external:audit.external.length,omitted:audit.omitted,
      packs:[...new Set(Object.values(blocks).map(ref=>ref[0]))]};
  }
  function rotate(policy={}) {
    for (const [k,v] of Object.entries(policy)) assert(["limit","count"].includes(k) && Number.isSafeInteger(v) && v>0,"Некорректная политика ротации");
    const points=ids().map(id=>summary(load(id)));
    const retain=keep(points,Date.now(),policy);
    const packs=()=>new Set(points.filter(p=>retain.has(p.id)).flatMap(p=>p.packs));
    const usage=()=>[...packs()].reduce((s,id)=>s+fs.statSync(file(id,"pack")).size,0);
    const protectedKinds=new Set();
    const protect=new Set(points.filter(p=>{
      if(protectedKinds.has(p.kind)) return p.pin;
      protectedKinds.add(p.kind);return true;
    }).map(p=>p.id));
    if(policy.limit) for(const p of [...points].reverse()) {
      if(usage()<=policy.limit) break;
      if(!protect.has(p.id)) retain.delete(p.id);
    }
    const live=packs();
    for(const id of live) fs.statSync(file(id,"pack"));
    if (points.length>retain.size) for(const id of retain) verify(load(id));
    for(const p of points) if(!retain.has(p.id)) fs.unlinkSync(file(p.id));
    for(const id of new Set(points.flatMap(p=>p.packs))) if(!live.has(id)) fs.unlinkSync(file(id,"pack"));
    return {retained:[...retain],bytes:usage(),overLimit:!!policy.limit && usage()>policy.limit};
  }
  return {
    create:(...args)=>locked(()=>create(...args),args[1]==="database"?"database":"files"),
    list:(profile)=>{
      if(profile) claim(profile);
      return ids().map(id=>summary(load(id)));
    },
    inspect:id=>load(id).audit,
    compare:(id,profile)=>{
      const p=load(id);
      const audit=checkDb(join(profile.dbDir,"app.db"),[],false);
      const tables={};
      for(const table of new Set([...Object.keys(p.audit.stats),...Object.keys(audit.stats)])) {
        const archived=p.audit.stats[table],current=audit.stats[table];
        if(archived!==current) tables[table]={archived,current};
      }
      const local=new Map(inventory(profile.vaultRoot).map(f=>[f.name,f]));
      const missing=[],changed=[],buffer=Buffer.allocUnsafe(blockSize);
      for(const item of p.items.slice(1)) {
        const f=local.get(item.name);
        if(!f) { missing.push(item.name);continue; }
        local.delete(item.name);
        const fd=fs.openSync(join(profile.vaultRoot,item.name.slice(10)),"r");
        try {
          if(f.size!==item.size || item.parts.some((h,i)=>hash(readBlock(fd,buffer.subarray(0,Math.min(blockSize,item.size-i*blockSize)),i*blockSize))!==h)) changed.push(item.name);
        } finally { fs.closeSync(fd) }
      }
      return {tables,missing,changed,onlyLocal:[...local.keys()],external:p.audit.external};
    },
    pin:(id,pin)=>locked(()=>save({...load(id),pin})),
    restore:(id,target)=>locked(()=>verify(load(id),target)),
    recover:(database,full,target)=>locked(()=>{
      const p=load(database),base=load(full);
      assert(p.kind==="database" && base.kind==="full" && p.owner && p.owner===base.owner && p.time>=base.time,"Проверьте профиль и порядок точек");
      assert(target,"Нужна новая папка");
      const items=[p.items[0],...base.items.slice(1)];
      const blocks={};
      for(const item of items) for(const h of item.parts) blocks[h]=p.blocks[h] || base.blocks[h];
      return verify({...p,kind:"full",items,blocks,audit:{...p.audit,omitted:0}},target);
    }),
    rotate:policy=>locked(()=>rotate(policy))
  };
}
module.exports={open,init,unlock,keep};
