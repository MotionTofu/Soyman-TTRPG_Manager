const path = require("path"),
  fs = require("fs"),
  assert = require("node:assert/strict"),
  crypto = require("crypto");
// После сборки shared, сервера и клиента. Playwright — локальная тестовая зависимость.
// Указать адрес частной сети явно. Тест открывает его только на время входа игрока.
const { chromium } = require(process.env.PLAYWRIGHT_DIR || "playwright");
const address = process.argv[2];
if (!address) throw Error("node scripts/accept-first-meeting.cjs <частный IPv4>");

const root = fs.mkdtempSync(path.join(require("os").tmpdir(), "soyman-walk-"));
for (const k of ["CONFIG_DIR", "DB_DIR", "VAULT_ROOT", "BACKUP_DIR"]) process.env[k] = path.join(root, k);
for (const k of ["ADMIN_USERNAME", "ADMIN_PASSWORD", "JWT_SECRET"]) delete process.env[k];
process.env.PORT = "0";
process.env.SEED_DEFAULT_SYSTEMS = "false";
const start = Date.now();
const { httpServer, serverReady } = require("../server/dist/index.js");
const { db } = require("../server/dist/db/db");
const { disableLan } = require("../server/dist/services/lan");
const pass = crypto.randomUUID();
let b, p;
const timeout = setTimeout(() => {
  disableLan();
  console.error("Превышено время проверки");
  process.exit(1);
}, 180000);
(async () => {
  await serverReady;
  console.log("Профиль и снимки экрана", root);
  const base = "http://127.0.0.1:" + httpServer.address().port;
  assert.ok(db.name.startsWith(root));
  console.log("HTTP", Date.now() - start);
  b = await chromium.launch({ channel: "chrome", headless: true, args: ["--disable-background-networking"] });
  const errors = [];
  let requests = 0;
  const newPage = async (origin, width, mobile = false) => {
    const ctx = await b.newContext({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile });
    await ctx.route("**/*", (r) =>
      r
        .request()
        .url()
        .startsWith(origin + "/")
        ? r.continue()
        : r.abort(),
    );
    const page = await ctx.newPage();
    page.setDefaultTimeout(16000);
    page.on("pageerror", (e) => errors.push(String(e).slice(0, 120)));
    page.on("response", (r) => {
      requests++;
      if (r.status() >= 400 && r.status() !== 401) errors.push([r.status(), new URL(r.url()).pathname]);
    });
    return page;
  };
  p = await newPage(base, 1440);
  const btn = (name) => p.getByRole("button", { name, exact: true }).first();
  const launch = Date.now();
  await p.goto(base);
  const login = p.getByPlaceholder("например, Мастер");
  await login.waitFor();
  console.log(
    "login ready",
    Date.now() - launch,
    requests,
    await p.evaluate(() => performance.getEntriesByType("resource").reduce((n, r) => n + r.transferSize, 0)),
  );
  await login.fill("Pilot");
  await p.locator("input[type=password]").first().fill(pass);
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.textContent.trim()), "Показать");
  await p.keyboard.press("Enter");
  await p.keyboard.press("Enter");
  await p.locator("input[type=password]").last().fill(pass);
  await btn("Создать и войти").click();
  await btn("Скрыть подсказки").click();
  await btn("Показать подсказки").click();
  await p.locator(".onboarding-steps button").first().click();
  await p.getByPlaceholder("Как называется кампания").fill("Север");
  await btn("Создать и вернуться").click();
  await btn("Запланировать сессию").click();
  const campaign = db.prepare("SELECT * FROM campaigns WHERE name='Север'").get();
  assert.equal(campaign.setting_id, null);
  assert.equal(campaign.system_id, null);
  const modal = p.locator(".home-session-modal");
  await modal.locator("select").first().selectOption(String(campaign.id));
  await modal.locator("input[type=date]").fill("2028-02-29");
  await modal.locator("input[type=time]").fill("10:15");
  let lost = true;
  await p.route("**/api/sessions", async (route) => {
    if (!lost || route.request().method() !== "POST") return route.continue();
    lost = false;
    const r = await route.fetch();
    assert.equal(r.status(), 201);
    await route.abort();
  });
  await btn("Создать").click();
  await p.waitForTimeout(1000);
  await btn("Создать").click();
  await modal.waitFor({ state: "hidden" });
  const rows = db.prepare("SELECT * FROM sessions").all();
  assert.equal(rows.length, 1);
  const id = rows[0].id;
  console.log("meeting", id, rows[0].date, rows[0].start_time);
  const charId = 88;
  const token = await p.evaluate(() => sessionStorage.getItem("rpgManagerAuthToken"));
  assert.ok(token);
  const api = async (url, body, method = body ? "POST" : "GET") => {
    const r = await fetch(base + "/api/" + url, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(body),
    });
    assert.ok(r.ok, url + " " + r.status);
    return r.json();
  };
  assert.equal(campaign.payment_type, "free");
  const paid = await api("campaigns", { name: "Юг", payment_type: "paid", currency: "USD", session_rate: 100 });
  const evening = await api("sessions", { campaign_id: paid.id, date: "2028-02-29", start_time: "19:45" });
  db.exec(
    "INSERT INTO players(id,name) VALUES(88,'Участник'); INSERT INTO campaigns(name) VALUES('Чужая тайна')",
  );
  db.prepare("INSERT INTO characters(id,player_id,campaign_id,character_name) VALUES(?,88,?,'Сова')").run(
    charId,
    campaign.id,
  );
  db.prepare(
    "INSERT INTO statblocks(owner_type,owner_id,format,content) VALUES('character',?,'dnd_character',?)",
  ).run(
    charId,
    JSON.stringify({
      characterName: "Сова",
      classes: [],
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    }),
  );
  db.prepare("INSERT INTO campaign_roster(player_id,campaign_id) VALUES(88,?)").run(campaign.id);
  db.prepare("INSERT INTO campaign_roster(player_id,campaign_id) VALUES(88,?)").run(paid.id);
  db.prepare("INSERT INTO characters(player_id,campaign_id,character_name) VALUES(88,?,'Кит')").run(paid.id);
  await api("auth/players", { player_id: 88, username: "Phone", password: pass });
  await p.goto(base + "/sessions/" + id);
  const action = btn("Начать");
  await action.waitFor();
  const widths = [320, 360, 390, 768, 1440];
  for (const width of widths) {
    await p.setViewportSize({ width, height: 920 });
    await p.waitForTimeout(400);
    const fields = p.locator(".sp-field input");
    const rects = await fields.evaluateAll((nodes) =>
      nodes.map((n) => [n.value, n.getBoundingClientRect().x, n.getBoundingClientRect().right]),
    );
    const box = await action.boundingBox();
    console.log("GM", width, box, rects);
    if (rects.some(([s, x, right]) => right - x < (s.includes(":") ? 65 : 104) || right > width))
      errors.push("clipped " + width);
    await p.screenshot({ path: root + "/gm" + width + ".png", animations: "disabled" });
    assert.ok(box && box.x >= 0 && box.x + box.width <= width);
    await action.click({ trial: true, timeout: 2500 });
  }
  for (const themeId of ["light", "dark"]) {
    await p.evaluate(
      (themeId) => localStorage.setItem("rpgManagerTheme", JSON.stringify({ themeId })),
      themeId,
    );
    await p.reload();
    await action.waitFor();
    const contrast = await p
      .locator(".sp-field .sp-label")
      .first()
      .evaluate((el) => {
        const fg = getComputedStyle(el).color;
        let bg;
        for (let n = el; n; n = n.parentElement) {
          bg = getComputedStyle(n).backgroundColor;
          if (bg !== "rgba(0, 0, 0, 0)") break;
        }
        const lum = (color) =>
          color
            .match(/[0-9]+/g)
            .slice(0, 3)
            .map((n) => Number(n) / 255)
            .map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)))
            .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0) + 0.05;
        return [
          document.documentElement.dataset.themeId,
          fg,
          bg,
          Math.max(lum(fg) / lum(bg), lum(bg) / lum(fg)),
        ];
      });
    console.log("contrast", contrast);
    assert.ok(contrast[3] >= 4.5);
  }
  const lan = await api("lan");
  assert.ok(lan.addresses.includes(address), "Выберите локальный адрес компьютера");
  await api("lan", { address }, "PUT");
  const host = "http://" + address + ":" + httpServer.address().port;
  const phone = await newPage(host, 360, true);
  await phone.goto(host + "/campaigns/" + campaign.id);
  await phone.getByPlaceholder("твой логин").fill("Phone");
  await phone.locator("input[type=password]").first().fill(pass);
  await phone.getByRole("button", { name: "Войти", exact: true }).click();
  await phone.getByText("Север", { exact: true }).first().waitFor();
  await phone.reload();
  await phone.getByText("Север", { exact: true }).first().waitFor();
  await phone.waitForTimeout(800);
  console.log("player campaign", errors);
  await phone.goto(host);
  await phone.locator(".meeting-time").first().waitFor();
  for (const width of widths) {
    await phone.setViewportSize({ width, height: 900 });
    await phone.waitForTimeout(300);
    const times = await phone.locator(".meeting-time").allInnerTexts();
    console.log("phone", width, times);
    assert.match(times.join(" "), /10:15/);
    assert.match(times.join(" "), /19:45/);
    assert.doesNotMatch(await phone.locator("body").innerText(), /Чужая тайна/);
    await phone.screenshot({ path: root + "/player" + width + ".png", animations: "disabled" });
  }
  await phone.setViewportSize({ width: 360, height: 900 });
  await phone.goto(host + "/sheets");
  await phone.locator(".player-library-card").filter({ hasText: "Сова" }).first().click();
  await phone.locator(".sheet-page").waitFor();
  await phone.waitForTimeout(800);
  await phone.screenshot({ path: root + "/sheet.png" });
  console.log("sheet", phone.url().split("/").slice(-2), errors);
  const playerToken = await phone.evaluate(() => sessionStorage.getItem("rpgManagerAuthToken"));
  assert.equal(
    (await fetch(host + "/api/sessions/" + id, { headers: { Authorization: "Bearer " + playerToken } }))
      .status,
    403,
  );
  await p.setViewportSize({ width: 320, height: 900 });
  await action.focus();
  await p.keyboard.press("Enter");
  await btn("Завершить").waitFor();
  await btn("Завершить").focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(1500);
  assert.equal(db.prepare("SELECT status FROM sessions WHERE id=?").pluck().get(id), "held");
  console.log("HELD", errors);
  const io = require("../client/node_modules/socket.io-client").io;
  const connect = () =>
    io(host, {
      transports: ["websocket"],
      reconnection: false,
      auth: { token: playerToken },
      forceNew: true,
    });
  const sock = connect();
  await new Promise((ok, no) => {
    sock.once("connect", ok);
    sock.once("connect_error", no);
  });
  const gone = new Promise((ok) => sock.once("disconnect", ok));
  const fresh = crypto.randomUUID();
  await api("auth/players/88/password", { password: fresh }, "PUT");
  await gone;
  assert.equal(
    (await fetch(host + "/api/auth/me", { headers: { Authorization: "Bearer " + playerToken } })).status,
    401,
  );
  const retry = connect();
  await new Promise((ok, no) => {
    retry.once("connect", () => no(Error("reconnect")));
    retry.once("connect_error", ok);
  });
  retry.close();
  console.log("revoked HTTP and Socket.IO");
  const playerLogin = () => api("auth/login", { username: "Phone", password: fresh, remember: true });
  const trusted = await playerLogin();
  const headers = { Authorization: "Bearer " + trusted.token };
  const devices = await (await fetch(host + "/api/auth/devices", { headers })).json();
  const current = devices.find((d) => d.current);
  assert.ok(current.trusted);
  const revoked = await fetch(host + "/api/auth/devices/" + current.id, { method: "DELETE", headers });
  assert.equal(revoked.status, 200);
  assert.equal((await fetch(host + "/api/auth/me", { headers })).status, 401);
  assert.equal((await playerLogin()).user.role, "player");
  console.log("trusted device revoked, player signed in again");
  await api("lan", { address: null }, "PUT");
  await api(
    "sessions/" + id + "/attendance",
    { attendance: [{ player_id: 88, attended: true, amount_paid: 0 }] },
    "PUT",
  );
  await api(
    "sessions/" + evening.id + "/attendance",
    { attendance: [{ player_id: 88, attended: true, amount_paid: 100 }] },
    "PUT",
  );
  const letter = path.join(process.env.VAULT_ROOT, "letter.txt");
  fs.writeFileSync(letter, "fixture");
  db.exec("INSERT INTO resources(name,file_path) VALUES('Письмо','letter.txt')");
  const state = () =>
    [
      "SELECT username,role,is_admin,player_id FROM users",
      "SELECT * FROM campaign_roster",
      "SELECT id,campaign_id,date,start_time,status FROM sessions",
      "SELECT * FROM session_attendance",
      "SELECT id,name,file_path FROM resources",
      "SELECT id,currency FROM campaigns",
    ].map((q) => db.prepare(q + " ORDER BY rowid").all());
  const before = state();
  const totals = () => db.prepare(
    "SELECT c.payment_type,c.currency,a.amount_paid FROM session_attendance a " +
    "JOIN sessions s ON a.session_id=s.id JOIN campaigns c ON c.id=s.campaign_id WHERE a.player_id=88 ORDER BY s.id",
  ).all();
  assert.deepEqual(totals().map((r) => [r.payment_type, r.amount_paid]), [["free", 0], ["paid", 100]]);
  assert.equal(totals()[1].currency, "USD");
  const key = (await api("auth/recovery/key", { password: pass })).key;
  const [zip, other] = await Promise.all([api("backup", {}), api("backup", {})]);
  assert.notEqual(zip.path, other.path);
  const form = new FormData();
  form.append("name", "Restored");
  form.append("folderPath", path.join(root, "other"));
  form.append("file", new Blob([fs.readFileSync(zip.path)]), "copy.zip");
  const imp = await fetch(base + "/api/storages/import-backup", {
    headers: { Authorization: "Bearer " + token },
    method: "POST",
    body: form,
  });
  const restored = await imp.json();
  assert.equal(imp.status, 201, JSON.stringify(restored));
  assert.ok(restored.summary.verified);
  await api("storages/" + restored.id + "/activate", {});
  const newPass = crypto.randomUUID();
  await api("auth/recovery", { key, password: newPass });
  const confirmed = await api("auth/login", { username: "Pilot", password: newPass });
  assert.ok(confirmed.user.isAdmin);
  assert.equal((await playerLogin()).user.role, "player");
  assert.deepEqual(state(), before);
  console.log("restored payments", totals());
  assert.equal(fs.readFileSync(path.join(process.env.VAULT_ROOT, "letter.txt"), "utf8"), "fixture");
  console.log("RESTORED", restored.summary);
  assert.deepEqual(errors, []);
})()
  .catch(async (e) => {
    console.error(e.message.slice(0, 900));
    if (p) {
      console.log((await p.locator("body").innerText()).slice(0, 800));
      await p.screenshot({ path: root + "/failure.png" });
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    clearTimeout(timeout);
    disableLan();
    await b?.close();
    httpServer.close();
    db.close();
  });
