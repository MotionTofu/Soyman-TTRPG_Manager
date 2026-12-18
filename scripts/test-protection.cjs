const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const os=require("node:os");
const crypto=require("node:crypto");
const copies=require("../server/copies.cjs");
const {schedule}=require("../server/protect.cjs");
const Database=require("../server/node_modules/better-sqlite3");

function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"soyman-protection-"));
  const vaultRoot=path.join(root,"vault"),dbDir=path.join(root,"data"),store=path.join(root,"store");
  fs.mkdirSync(vaultRoot);
  fs.mkdirSync(dbDir);
  const db=new Database(path.join(dbDir,"app.db"));
  db.exec(`CREATE TABLE resources (id INTEGER PRIMARY KEY,file_path TEXT);
    INSERT INTO resources VALUES(1,'first'),(2,'second');
    CREATE TABLE login_devices(id INTEGER PRIMARY KEY);
    INSERT INTO login_devices VALUES(1);
    CREATE TABLE player_visibility_grants(campaign_id INTEGER,player_id INTEGER,target_id INTEGER REFERENCES resources(id));
    INSERT INTO player_visibility_grants VALUES(1,1,1),(2,2,2);`);
  db.close();
  fs.writeFileSync(path.join(vaultRoot,"first"),crypto.randomBytes(4194305));
  fs.writeFileSync(path.join(vaultRoot,"second"),"text");
  const password=crypto.randomUUID();
  const key=copies.init(store,password);
  const repo=copies.open(store,copies.unlock(store,password));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return {root,store,profile:{dbDir,vaultRoot},key,repo};
}

test("версии, закрепление, независимое расшифрование, права",t=>{
  const {root,store,profile,key,repo}=fixture(t);
  const a=repo.create(profile,"full",true);
  assert.throws(()=>copies.unlock(store,"wrong password"));
  assert.throws(()=>repo.create({...profile,id:"another"}));
  assert.throws(()=>repo.list({...profile,id:"another"}));
  const b=repo.create(profile);
  assert.equal(b.added,0);
  fs.writeFileSync(path.join(profile.vaultRoot,"second"),"new");
  assert.deepEqual(repo.compare(a.id,profile).changed,["RPG-Vault/second"]);
  const c=repo.create(profile);
  assert(c.added<100);
  assert.throws(()=>repo.rotate({count:-1}));
  assert(repo.rotate({count:1,limit:10}).overLimit);
  assert.deepEqual(repo.list().map(p=>p.id),[c.id,a.id]);
  const target=path.join(root,"trial");
  const other=copies.open(store,copies.unlock(store,key,"recovery"));
  other.restore(a.id,target);
  assert.throws(()=>other.restore(a.id,target));
  assert.equal(fs.readFileSync(path.join(target,"RPG-Vault","second"),"utf8"),"text");
  const db=new Database(path.join(target,"data","app.db"),{readonly:true});
  assert.deepEqual(db.prepare("SELECT * FROM player_visibility_grants").raw().all(),[[1,1,1],[2,2,2]]);
  assert.equal(db.prepare("SELECT count(*) FROM login_devices").pluck().get(),0);
  db.close();
  repo.pin(a.id,false);
  repo.rotate({count:1});
  assert.equal(repo.list().length,1);
  repo.restore(c.id,path.join(root,"latest"));
});

test("неполная копия, повреждение, блокировка параллельной ротации",t=>{
  const {root,store,profile,repo}=fixture(t);
  const p=repo.create(profile,"selection",false,["second"]);
  assert.equal(p.omitted,1);
  repo.restore(p.id,path.join(root,"selection"));
  assert(fs.existsSync(path.join(root,"selection",".restore-incomplete")));
  fs.mkdirSync(path.join(store,".busy-files"));
  assert.throws(()=>repo.rotate({count:1}));
  repo.create(profile,"database");
  fs.rmdirSync(path.join(store,".busy-files"));
  const pack=path.join(store,p.id+".pack");
  fs.truncateSync(pack,8);
  assert.throws(()=>repo.restore(p.id,path.join(root,"broken")));
  assert(fs.existsSync(path.join(root,"broken",".restore-incomplete")));
  assert.throws(()=>repo.create(profile));
  assert.equal(repo.list().length,2);
});

test("минутный опрос, реальные снимки и восстановление при моделируемом отказе",t=>{
  const {root,profile,repo}=fixture(t);
  for(const [playing,minutes] of [[true,5],[false,15]]) {
    const start=Date.now();
    const points=[];
    for(let i=0;i<minutes*2;i++){
      const now=start+i*60000;
      if(schedule(points,now,"standard",playing,false).kinds.includes("database")){
        const p=repo.create(profile,"database");
        points.unshift({...p,time:now});
      }
      assert(now-points[0].time<=minutes*60000);
    }
    const candidate=path.join(root,"failure-"+minutes);
    repo.restore(points[0].id,candidate);
    const db=new Database(path.join(candidate,"data","app.db"),{readonly:true});
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
    db.close();
    console.log({minutes,playing,lastAgeSeconds:((start+(minutes*2-1)*60000)-points[0].time)/1000});
  }
  assert.deepEqual(schedule([],0,"manual",false,true).kinds,["database"]);
  assert.deepEqual(schedule([],0,"manual",true,false).kinds,[]);
  assert.equal(schedule([],0,"economy",false,false).intervals.full,1440);
});

test("новая база с последней полной копией, запрет подмены",t=>{
  const {root,store,profile,repo}=fixture(t);
  const full=repo.create(profile);
  const db=new Database(path.join(profile.dbDir,"app.db"));
  db.exec("ALTER TABLE resources ADD COLUMN file_sha256 TEXT; DELETE FROM player_visibility_grants WHERE player_id=2");
  const p=repo.create(profile,"database");
  const target=path.join(root,"recover");
  repo.recover(p.id,full.id,target);
  assert(!fs.existsSync(path.join(target,".restore-incomplete")));
  const trial=new Database(path.join(target,"data","app.db"),{readonly:true});
  assert.equal(trial.prepare("SELECT count(*) FROM player_visibility_grants").pluck().get(),1);
  trial.close();
  db.prepare("UPDATE resources SET file_sha256=? WHERE id=2").run("a".repeat(64));
  db.close();
  const next=repo.create(profile,"database");
  assert.throws(()=>repo.recover(next.id,full.id,path.join(root,"wrong")));
  assert(fs.existsSync(path.join(root,"wrong",".restore-incomplete")));
  assert(fs.existsSync(store));
});
