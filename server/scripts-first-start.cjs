// node server/scripts-first-start.cjs [--lan] — только временные профили.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
async function run() {
  const { httpServer, serverReady } = require("./dist/index");
  await serverReady;
  const { db } = require("./dist/db/db");
  const { port, address } = httpServer.address();
  assert.equal(address, "127.0.0.1");
  const url = "http://" + address + ":" + port + "/api";
  assert.equal((await fetch(url + "/health")).status, 200);
  assert.equal(db.name, path.join(process.env.DB_DIR, "app.db"));
  assert.equal(
    db.prepare("SELECT COUNT(*) FROM systems").pluck().get() > 0,
    process.env.SEED_DEFAULT_SYSTEMS === "true",
  );
  const marker = path.join(process.env.VAULT_ROOT, "marker");
  if (process.env.REOPEN === "1") {
    assert.equal(fs.readFileSync(marker, "utf8"), process.env.DB_DIR);
    assert.ok(db.prepare("SELECT * FROM players WHERE name='Pilot'").get());
  } else {
    fs.writeFileSync(marker, process.env.DB_DIR);
    db.exec("INSERT INTO players(name) VALUES('Pilot')");
  }
  if (process.argv.includes("--lan")) {
    const headers = { "Content-Type": "application/json" };
    const setup = await fetch(url + "/auth/setup", {
      method: "POST",
      headers,
      body: JSON.stringify({ username: "owner", password: crypto.randomUUID() }),
    });
    headers.Authorization = "Bearer " + (await setup.json()).token;
    const state = await (await fetch(url + "/lan", { headers })).json();
    assert.equal(state.active, null);
    const address = state.addresses.at(-1);
    assert.ok(address);
    const toggle = async (address) =>
      assert.equal(
        (await fetch(url + "/lan", { method: "PUT", headers, body: JSON.stringify({ address }) })).status,
        200,
      );
    const probe = () =>
      fetch("http://" + address + ":" + port + "/api/health", { signal: AbortSignal.timeout(3000) });
    await assert.rejects(probe);
    await toggle(address);
    try {
      assert.equal((await probe()).status, 200);
    } finally {
      await toggle(null);
    }
    await assert.rejects(probe);
    console.log("LAN closed / reachable / closed");
  }
  httpServer.close();
  db.close();
  console.log("PASS", process.env.SEED_DEFAULT_SYSTEMS, process.env.ROOT_EXISTS, process.env.REOPEN);
}
if (process.argv.includes("--worker")) {
  run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
    require("./dist/index").httpServer.close();
  });
} else {
  for (const seed of ["true", "false"])
    for (const existing of ["0", "1"]) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "gp1-"));
      const env = {
        ...process.env,
        ADMIN_USERNAME: "",
        ADMIN_PASSWORD: "",
        JWT_SECRET: "",
        PORT: "0",
        ROOT_EXISTS: existing,
        SEED_DEFAULT_SYSTEMS: seed,
      };
      for (const key of ["CONFIG_DIR", "DB_DIR", "VAULT_ROOT", "BACKUP_DIR"]) env[key] = path.join(root, key);
      if (existing === "1") fs.mkdirSync(env.VAULT_ROOT);
      for (const REOPEN of ["0", "1"]) {
        const lan = process.argv.includes("--lan") && seed === "false" && existing === "1" && REOPEN === "1";
        const r = spawnSync(process.execPath, [__filename, "--worker", ...(lan ? ["--lan"] : [])], {
          env: { ...env, REOPEN },
          stdio: "inherit",
          timeout: 45000,
        });
        assert.equal(r.status, 0);
      }
    }
}
