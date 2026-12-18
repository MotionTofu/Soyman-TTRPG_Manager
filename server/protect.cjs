// CLI администратора ОС. Не передавайте пароль аргументом командной строки.
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const copies = require("./copies.cjs");

function activeProfile() {
  const config = process.env.CONFIG_DIR;
  assert(config && path.isAbsolute(config),"Явно задайте CONFIG_DIR");
  const registry = JSON.parse(fs.readFileSync(path.join(config,"storages.json")));
  const profile = registry.storages.find(p=>p.id===registry.activeId);
  assert(profile && path.isAbsolute(profile.dbDir) && path.isAbsolute(profile.vaultRoot),"Проверьте профиль");
  return profile;
}

function schedule(points,now,mode,playing,event) {
  assert(["standard","economy","manual"].includes(mode));
  const last = kind => points.find(p=>p.kind===kind)?.time;
  const intervals = mode==="standard" ? {database:playing?5:15,full:60} : {database:60,full:1440};
  const elapsed = kind => last(kind) ? Math.round((now-last(kind))/1000) : null;
  // Резерв на минутный шаг планировщика и завершение проверки.
  const due = kind => !last(kind) || now-last(kind)>=(intervals[kind]-1)*60000-5000;
  const kinds = mode==="manual"?[]:["database","full"].filter(due);
  if(event && !kinds.includes("database")) kinds.unshift("database");
  return {mode,playing,intervals:mode==="manual"?null:intervals,ageSeconds:{database:elapsed("database"),full:elapsed("full")},kinds};
}

function store(root) {
  const {SOYMAN_COPY_PASSWORD:password,SOYMAN_COPY_KEY:key} = process.env;
  return copies.open(root,copies.unlock(root,key || password,key?"recovery":"password"));
}

function tick(file,event=false) {
  const config=JSON.parse(fs.readFileSync(file));
  const profile=activeProfile();
  assert(config.profile===profile.id && path.resolve(config.dbDir)===path.resolve(profile.dbDir),"Расписание другого профиля");
  const db=new Database(path.join(profile.dbDir,"app.db"),{readonly:true,fileMustExist:true});
  let playing;
  try {playing=!!db.prepare("SELECT 1 FROM sessions WHERE live_mode='live' AND archived_at IS NULL LIMIT 1").get()}
  finally {db.close()}
  assert(config.destinations.length);
  for(const root of config.destinations) {
    try {
      assert(path.isAbsolute(root));
      const repo=store(root);
      const plan=schedule(repo.list(profile),Date.now(),config.mode,playing,event);
      if (config.category) {
        assert(["database","full"].includes(config.category));
        plan.kinds=plan.kinds.filter(kind=>kind===config.category);
      }
      console.log(root,plan);
      for(const kind of plan.kinds) {
        assert.equal(activeProfile().id,profile.id);
        console.log(repo.create(profile,kind,event && kind==="database"));
      }
      if(config.rotation && plan.kinds.length) console.log(repo.rotate(config.rotation));
    } catch (e) {console.error(root,e.message);process.exitCode=1}
  }
}

function main([command,root,id,...args]) {
  assert(root && path.isAbsolute(root),"Укажите абсолютный путь к хранилищу или заданию");
  if(command==="init") return {recovery:copies.init(root,process.env.SOYMAN_COPY_PASSWORD)};
  if(command==="tick" || command==="event") return tick(root,command==="event");
  const repo=store(root);
  switch(command) {
    case "list": return repo.list();
    case "full": case "database": case "selection": case "checkpoint":
      return repo.create(activeProfile(),command==="checkpoint"?"full":command,command==="checkpoint",[id,...args].filter(Boolean));
    case "compare": return repo.compare(id,activeProfile());
    case "inspect": return repo.inspect(id);
    case "pin": case "unpin": return repo.pin(id,command==="pin");
    case "verify": return repo.restore(id);
    case "recover":
      assert(args[1] && path.isAbsolute(args[1]),"Нужна новая папка");
      return repo.recover(id,args[0],args[1]);
    case "restore":
      assert(args[0] && path.isAbsolute(args[0]),"Нужна новая папка");
      return repo.restore(id,args[0]);
    case "rotate": return repo.rotate(JSON.parse(id || "{}"));
    default: throw Error("Команды описаны в DATA_PROTECTION.md");
  }
}

if(require.main===module) {
  try {
    const result=main(process.argv.slice(2));
    if(result) console.log(JSON.stringify(result,null,2));
  } catch(e) {console.error(e.message);process.exitCode=1}
}
module.exports={schedule,tick};
