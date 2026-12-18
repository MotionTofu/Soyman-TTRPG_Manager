const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require("electron");
const path = require("path");
const http = require("http");
const fs = require("fs");
const { autoUpdater } = require("electron-updater");
const { setupLogging, getLogFile } = require("./logger");

const PORT = 4732;
const isPackaged = app.isPackaged;
const portable = isPackaged && !!process.env.PORTABLE_EXECUTABLE_DIR;
// Пустая папка рядом с EXE явно включает перенос данных. Старые
// установки без этой папки продолжают использовать прежний профиль.
const home = portable && path.join(process.env.PORTABLE_EXECUTABLE_DIR, "SoyMan-Data");
if (home && fs.statSync(home,{throwIfNoEntry:false})?.isDirectory()) {
  process.env.SOYMAN_PORTABLE_HOME = home;
  app.setPath("userData",home);
  app.setPath("sessionData",home);
}

// Одно приложение — один экземпляр. Порт у сервера фиксированный, поэтому
// второй запуск неизбежно упирался в занятый порт; до 2026-09-05 это значило
// ещё одну тройку процессов в диспетчере и никакого окна. Теперь повторный
// щелчок по ярлыку поднимает уже открытое окно — а именно этим Мастер и
// отвечает на «оно не открылось».
if (!app.requestSingleInstanceLock()) {
  app.quit();
  // Дальше по файлу идут регистрации обработчиков и старт сервера: после
  // app.quit() они всё равно выполнились бы до выхода, а сервер успел бы
  // подраться за порт с уже работающим экземпляром.
  process.exit(0);
}
app.on("second-instance", () => {
  const [win] = BrowserWindow.getAllWindows();
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

// Point the server at per-user data folders instead of the developer's
// hardcoded paths, so each installed copy keeps its own campaigns/vault.
// These are only used to seed the *default* storage profile on first run —
// after that, server/src/services/storages.ts tracks the active storage
// (and CONFIG_DIR, set below, is where that registry itself lives; it must
// stay put even when the user switches which storage is active).
const userData = app.getPath("userData");

// Раньше всего остального: до сюда ещё ничего не печатало и не падало, а
// начиная отсюда любой console.* и любая авария попадут в файл. См.
// electron/logger.js — там же и причина, по которой журнал вообще заведён.
setupLogging(userData);
console.log(`--- запуск ${app.getVersion()}, packaged=${isPackaged} ---`);

// Перехватчики нужны ради журнала, а не ради спасения: без них Node в свежих
// версиях гасит процесс на необработанном отказе промиса — молча, если
// консоли нет. Приложение при этом НЕ закрываем: упавший обработчик IPC не
// повод выкидывать Мастера из идущей сессии. Провал старта — другое дело, он
// разбирается отдельно, в createWindow.
process.on("uncaughtException", (err) => {
  console.error("[main] необработанное исключение:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[main] необработанный отказ промиса:", reason);
});

process.env.CONFIG_DIR = path.join(userData, "config");
process.env.DB_DIR = path.join(userData, "data");
process.env.VAULT_ROOT = path.join(userData, "RPG-Vault");
process.env.PORT = String(PORT);
// Папка расширения браузера для захвата с сайтов: настройки показывают её,
// чтобы загрузить расширение распакованным (routes/webCapture.ts).
process.env.SOYMAN_EXTENSION_DIR = isPackaged
  ? path.join(process.resourcesPath, "extension")
  : path.join(__dirname, "..", "extension");

// Иконка окна и панели задач. В .exe её зашивает electron-builder (win.icon),
// но окну её всё равно надо отдать явно — иначе в dev-запуске и в taskbar
// висит дефолтный логотип Electron. Файл лежит рядом с приложением, а не
// внутри electron/, потому что это тот же исходник, что и для сборщика;
// build/icon.png добавлен в "files" всех трёх конфигов, чтобы попасть в пакет.
const APP_ICON = path.join(__dirname, "..", "build", "icon.png");
const { installPlayerDisplay } = require("./playerDisplay");
const playerDisplay = installPlayerDisplay({ BrowserWindow, ipcMain, origin: `http://127.0.0.1:${PORT}`,
  icon: APP_ICON, preload: path.join(__dirname, "preload.js"),
  getDisplays: () => {
    const { screen } = require("electron");
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map(d => ({ id: d.label ? `screen-${d.label}` : `screen-${d.id}`,
      label: d.label || (d.id === primaryId ? "Основной экран" : `Экран ${d.id}`),
      left: d.workArea.x, top: d.workArea.y, width: d.workArea.width, height: d.workArea.height, primary: d.id === primaryId }));
  } });

// The "full" flavor bundles a `seed` resources folder (see seedIfNeeded()
// below); the "empty" flavor doesn't. Reuse that same signal to tell the
// server's migration (server/src/db/db.ts) not to seed its four default,
// content-less systems — the empty build should open on a truly blank app.
if (isPackaged && !fs.existsSync(path.join(process.resourcesPath, "seed"))) {
  process.env.SEED_DEFAULT_SYSTEMS = "false";
}

// In dev (running from the repo) server/dist sits next to this file's
// parent; in the packaged app everything is laid out the same way inside
// the resources folder because asar is disabled for this build.
const serverEntry = path.join(__dirname, "..", "server", "dist", "index.js");

// The "full" portable build ships a `seed` folder (see extraResources in
// electron-builder.full.json, built by scripts/build-seed.js) containing a
// DB + vault pre-loaded with Системы/Сеттинги. On a brand-new install (no DB
// yet in this user's data folder) we copy that seed in before the server
// starts. The "empty" build has no `seed` folder, so this is a no-op there.
// Never overwrites an existing DB — only runs once, on first launch.
function seedIfNeeded() {
  if (!isPackaged) return;
  const seedRoot = path.join(process.resourcesPath, "seed");
  if (!fs.existsSync(seedRoot)) return;
  const dbFile = path.join(process.env.DB_DIR, "app.db");
  if (fs.existsSync(dbFile)) return;

  const seedDb = path.join(seedRoot, "data", "app.db");
  const seedVault = path.join(seedRoot, "vault");
  const vaultRootMarker = path.join(seedRoot, "vault-root.txt");
  try {
    if (fs.existsSync(seedDb)) {
      fs.mkdirSync(process.env.DB_DIR, { recursive: true });
      fs.copyFileSync(seedDb, dbFile);
    }
    if (fs.existsSync(seedVault)) {
      fs.mkdirSync(process.env.VAULT_ROOT, { recursive: true });
      fs.cpSync(seedVault, process.env.VAULT_ROOT, { recursive: true });
    }
    // The DB's path columns still say wherever the seed was built from
    // (e.g. "E:\RPG-Vault\..."). Rewrite every occurrence to this install's
    // actual vault path so images/files resolve correctly.
    if (fs.existsSync(vaultRootMarker) && fs.existsSync(dbFile)) {
      const oldVaultRoot = fs.readFileSync(vaultRootMarker, "utf-8").trim();
      if (oldVaultRoot) rewriteVaultPaths(dbFile, oldVaultRoot, process.env.VAULT_ROOT);
    }
  } catch (err) {
    console.error("Failed to seed initial data:", err);
  }
}

// (table, column) pairs that store an absolute vault-relative path — see
// server/src/db/schema.sql. Campaign/character/session tables are excluded
// since seedIfNeeded only ever runs against the pruned "systems + settings"
// seed DB, which has no rows in those tables.
const VAULT_PATH_COLUMNS = [
  ["systems", "folder_path"],
  ["systems", "thumbnail_image_path"],
  ["settings", "folder_path"],
  ["settings", "background_image_path"],
  ["settings", "thumbnail_image_path"],
  ["setting_locations", "folder_path"],
  ["setting_locations", "map_image_path"],
  ["setting_beings", "avatar_image_path"],
  ["setting_beings", "thumbnail_image_path"],
  ["setting_beings", "folder_path"],
  ["setting_communities", "folder_path"],
  ["setting_communities", "thumbnail_image_path"],
  ["artifacts", "file_path"],
  ["artifacts", "folder_path"],
  ["resources", "file_path"],
  ["gallery_images", "image_path"],
];

function rewriteVaultPaths(dbFile, oldVaultRoot, newVaultRoot) {
  const Database = require(path.join(
    process.resourcesPath,
    "app",
    "server",
    "node_modules",
    "better-sqlite3"
  ));
  const db = new Database(dbFile);
  try {
    for (const [table, column] of VAULT_PATH_COLUMNS) {
      db.prepare(
        `UPDATE ${table} SET ${column} = REPLACE(${column}, ?, ?) WHERE ${column} LIKE ? || '%'`
      ).run(oldVaultRoot, newVaultRoot, oldVaultRoot);
    }
  } finally {
    db.close();
  }
}

// Сколько терпим молчащий сервер. Считаем по времени, а не по числу попыток:
// раньше стояло «80 попыток», и сколько это секунд, из кода прочитать было
// нельзя (выходило около пятидесяти). Двух минут хватает на перестройку базы
// после обновления на медленном диске — а именно этот случай и опасен, потому
// что там сервер жив и работу доделает.
const SERVER_TIMEOUT_MS = 120_000;

function waitForServer(url, deadline = Date.now() + SERVER_TIMEOUT_MS, attempt = 0) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        res.resume();
        resolve();
      })
      .on("error", () => {
        if (Date.now() >= deadline) {
          return reject(
            new Error(`Сервер не ответил за ${Math.round(SERVER_TIMEOUT_MS / 1000)} с`)
          );
        }
        // 3.4 — экспоненциальный бэкофф вместо ровных 150мс: быстрее на быстром диске, терпеливее на медленном
        const delay = Math.min(800, Math.round(120 * Math.pow(1.18, attempt)));
        setTimeout(() => waitForServer(url, deadline, attempt + 1).then(resolve, reject), delay);
      });
  });
}

// Auto-update: checks GitHub Releases (see package.json's "build.publish"),
// downloads silently in the background, then asks before restarting — never
// installs without the GM's OK, since that would yank the app out from under
// an in-progress session. Only wired up in packaged builds: the dev run has
// no publish feed configured and would just log noisy errors every launch.
autoUpdater.autoInstallOnAppQuit = false;

// Mirrors every autoUpdater event to the renderer (as "update-status") so the
// in-app "Проверить обновления" button (Настройки → О программе) can show
// live progress, not just the native menu/dialog flow.
function setupAutoUpdater(win) {
  const send = (payload) => {
    if (!win.isDestroyed()) win.webContents.send("update-status", payload);
  };
  autoUpdater.on("checking-for-update", () => send({ status: "checking" }));
  autoUpdater.on("update-available", (info) => send({ status: "available", version: info.version }));
  autoUpdater.on("update-not-available", () => send({ status: "not-available" }));
  autoUpdater.on("download-progress", (p) => send({ status: "downloading", percent: p.percent }));
  autoUpdater.on("update-downloaded", async (info) => {
    send({ status: "downloaded", version: info.version });
    const result = await dialog.showMessageBox(win, {
      type: "info",
      title: "Обновление готово",
      message: `Доступна версия ${info.version}. Установить и перезапустить приложение?`,
      buttons: ["Перезапустить и установить", "Позже"],
      defaultId: 0,
      cancelId: 1,
    });
    if (result.response === 0) autoUpdater.quitAndInstall();
  });
  autoUpdater.on("error", (err) => {
    console.error("Auto-update error:", err);
    send({ status: "error", message: String(err) });
  });
}

function checkForUpdates() {
  if (!isPackaged) return;
  if (portable) return;
  autoUpdater.checkForUpdates().catch((err) => console.error("Update check failed:", err));
}

function createMenu() {
  const template = [
    {
      label: "Файл",
      submenu: [
        {
          label: "Новое окно",
          accelerator: "CmdOrCtrl+Shift+N",
          click: openWindowFromFocused,
        },
        { type: "separator" },
        {
          label: "Открыть папку с данными",
          click: () => shell.openPath(userData),
        },
        {
          label: "Открыть папку хранилища (RPG-Vault)",
          click: () => shell.openPath(process.env.VAULT_ROOT),
        },
        { type: "separator" },
        {
          label: "Проверить обновления…",
          click: checkForUpdates,
        },
        { type: "separator" },
        { role: "quit", label: "Выход" },
      ],
    },
    {
      label: "Вид",
      submenu: [
        { role: "reload", label: "Обновить" },
        { role: "toggleDevTools", label: "Инструменты разработчика" },
        { type: "separator" },
        { role: "resetZoom", label: "Сбросить масштаб" },
        { role: "zoomIn", label: "Увеличить" },
        { role: "zoomOut", label: "Уменьшить" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Полный экран" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isSafeExplorerPath(p) {
  if (!p || typeof p !== "string" || p.includes("\0") || p.length > 2048) return false;
  if (/[\u202A-\u202E\u200B-\u200F\uFEFF]/.test(p)) return false;
  if (p.split(/[\\/]/).includes("..")) return false;
  const normalized = path.normalize(p);
  if (normalized.split(path.sep).includes("..")) return false;
  const resolved = path.resolve(normalized);
  if (!path.isAbsolute(resolved)) return false;
  if (resolved.startsWith("\\\\") || resolved.includes("\\\\?\\")) return false;
  return true;
}
ipcMain.handle("show-in-explorer", async (_event, folderPath) => {
  if (!isSafeExplorerPath(folderPath)) return { ok: false, error: "Недопустимый путь" };
  try {
    // shell.showItemInFolder хочет файл; для папки — openPath
    const stat = fs.statSync(folderPath);
    if (stat.isDirectory()) {
      await shell.openPath(folderPath);
    } else {
      shell.showItemInFolder(folderPath);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});
ipcMain.handle("open-path", async (_event, targetPath) => {
  if (!isSafeExplorerPath(targetPath)) return { ok: false, error: "Недопустимый путь" };
  try {
    const r = await shell.openPath(targetPath);
    if (r) return { ok: false, error: r };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

ipcMain.handle("pick-folder", async () => {
  const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle("pick-save-file", async (_event, defaultPath) => {
  const result = await dialog.showSaveDialog({
    defaultPath: typeof defaultPath === "string" && defaultPath.length > 0 ? defaultPath : undefined,
    filters: [{ name: "Zip архив", extensions: ["zip"] }],
  });
  if (result.canceled || !result.filePath) return null;
  return result.filePath;
});

ipcMain.handle("get-app-version", () => app.getVersion());

ipcMain.handle("check-for-updates", () => {
  if (!isPackaged) return { ok: false, reason: "dev" };
  checkForUpdates();
  return { ok: true };
});

ipcMain.handle("quit-and-install", () => {
  autoUpdater.quitAndInstall();
});

// Возврат клавиатурного фокуса после нативного диалога (confirm/alert). На
// Windows фокус уходит диалогу и обратно webContents уже не возвращается:
// поля не принимают ввод, пока не переключишься на другое окно и назад.
// Отсюда и лечение — сделать ровно это, но самим и незаметно.
ipcMain.on("restore-focus", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  win.focus();
  event.sender.focus();
});

// Открыть внешний URL в браузере пользователя по умолчанию (переход на Boosty
// из нижнего списка навигации). Без этого ссылка открылась бы новым окном
// Electron, а не системным браузером. Пускаем только http/https — произвольный
// протокол из рендерера наружу не уходит.
ipcMain.on("open-external", (_event, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) shell.openExternal(url);
});

// Контакт автора — Telegram. Приоритетно открываем установленный клиент
// глубокой ссылкой tg://; если его нет, промис отклоняется, и та же страница
// открывается в браузере (t.me сам предложит «открыть в Telegram», если
// приложение появится). Отдельный ipc, а не расширение open-external: общий
// канал сознательно заперт на http/https, а tg:// поднимает локальный клиент.
const TELEGRAM_DEEP_LINK = "tg://resolve?domain=brothertofu";
const TELEGRAM_WEB_URL = "https://t.me/brothertofu";
ipcMain.on("open-telegram", async () => {
  try {
    await shell.openExternal(TELEGRAM_DEEP_LINK);
  } catch {
    shell.openExternal(TELEGRAM_WEB_URL);
  }
});

// Все окна смотрят в один и тот же локальный сервер и одну базу, поэтому
// второе окно — это просто ещё один BrowserWindow: отдельная страница
// приложения, общие данные. Открывается со смещением, чтобы не легло ровно
// поверх исходного.
function spawnWindow(route = "/", parent = null) {
  if (playerDisplay.isDisplayRoute(`http://127.0.0.1:${PORT}${route}`)) {
    playerDisplay.open(null);
    return playerDisplay.getWindow();
  }
  const offset = parent && !parent.isDestroyed() ? parent.getPosition() : null;
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: "SoyMan_ttrpg",
    icon: APP_ICON,
    ...(offset ? { x: offset[0] + 40, y: offset[1] + 40 } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      preload: path.join(__dirname, "preload.js"),
    },
  });
  // Клиент на react-router с обычными путями, а сервер отдаёт index.html на
  // любой не-API маршрут — значит окно можно открыть сразу на нужной странице.
  win.loadURL(`http://127.0.0.1:${PORT}${route.startsWith("/") ? route : "/" + route}`);
  playerDisplay.register(win);
  win.webContents.on("did-create-window", child => playerDisplay.register(child));
  // Меню ПКМ редактора рисует сама страница; отсюда ей нужны только варианты
  // орфографии — системная проверка Windows отдаёт их лишь в этом событии.
  win.webContents.on("context-menu", (_event, params) => {
    if (params.isEditable) win.webContents.send("spell-context", { word: params.misspelledWord, suggestions: params.dictionarySuggestions });
  });
  if (!isPackaged) {
    win.webContents.openDevTools({ mode: "detach" });
  }
  return win;
}

// Открыть текущую страницу второй копией — окно просит об этом само (см.
// preload's openWindow), потому что маршрут знает только оно.
ipcMain.on("open-window", (event, route) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  spawnWindow(typeof route === "string" ? route : "/", parent);
});

// «Открыть в SoyMan» из уведомления расширения браузера: сервер живёт в этом
// процессе и шлёт событие (server/src/routes/webCapture.ts, OPEN_ROUTE_EVENT).
// Отдельным окном — текущее Мастера не уводится со страницы, где он правит.
process.on("soyman:open-route", (route) => {
  if (typeof route !== "string" || !route.startsWith("/")) return;
  const [main] = BrowserWindow.getAllWindows();
  const win = spawnWindow(route, main && !main.isDestroyed() ? main : null);
  win.once("ready-to-show", () => win.focus());
  win.focus();
});

function openWindowFromFocused() {
  const focused = BrowserWindow.getFocusedWindow();
  if (!focused) return spawnWindow("/");
  // Спросить у окна его маршрут напрямую нельзя (это делает рендерер), но
  // текущий URL знает и главный процесс.
  const url = new URL(focused.webContents.getURL());
  spawnWindow(url.pathname + url.search, focused);
}

// Текст аварии, который показывается на экране ошибки (error.html просит его
// через ipc). Хранится здесь, а не передаётся в окно параметром, чтобы не
// склеивать текст ошибки с URL.
let startupErrorText = "";

ipcMain.handle("startup-error-details", () => startupErrorText);
ipcMain.on("startup-error-open-log", () => {
  const file = getLogFile();
  if (file) shell.openPath(file);
});
ipcMain.on("startup-error-open-data", () => shell.openPath(userData));
ipcMain.on("startup-error-close", () => app.quit());

// Приложение не смогло стартовать. До 2026-09-05 это состояние выглядело как
// полное отсутствие реакции: окна нет, ошибки нет, процессы висят в
// диспетчере — потому что createWindow асинхронна, её отказ никто не ловил, а
// без единого окна Electron не выходит (window-all-closed не срабатывает).
//
// Теперь на месте молчания — окно с внятным текстом. И раз окно существует,
// обычное его закрытие само доводит приложение до выхода: висеть без единого
// окна больше не с чего.
function showStartupFailure(err, loadingWin) {
  startupErrorText = err && err.stack ? err.stack : String(err);
  console.error("[main] не удалось запустить приложение:", err);

  // Заставка создана без рамки и без preload — для экрана с кнопками не
  // годится ни то, ни другое, поэтому её окно уступает место новому. Для
  // Мастера это выглядит как смена содержимого: заставка исчезает, ошибка
  // появляется по центру.
  if (loadingWin && !loadingWin.isDestroyed()) loadingWin.destroy();

  const win = new BrowserWindow({
    width: 560, height: 470, backgroundColor: "#e8e4da", show: false,
    title: "SoyMan_ttrpg", icon: APP_ICON,
    webPreferences: { sandbox: true, preload: path.join(__dirname, "errorPreload.js") },
  });

  win.setMenu(null);
  win.center();
  win.loadFile(path.join(__dirname, "error.html"));
  win.once("ready-to-show", () => win.show());
}

async function createWindow() {
  // 3.4 — показываем спиннер пока сервер поднимается, вместо белого экрана
  let loadingWin = null;
  let loadingTimer = null;
  try {
    seedIfNeeded();
    process.env.APP_VERSION = app.getVersion();

    // Сюда приходят синхронные аварии старта сервера — открытие базы,
    // миграции. Именно так упал релиз 2026.9.3.
    const server = require(serverEntry);

    loadingTimer = setTimeout(() => {
      loadingWin = new BrowserWindow({
        width: 360, height: 180, resizable: false, frame: false, transparent: false,
        backgroundColor: "#e8e4da", show: true, alwaysOnTop: true, center: true,
        webPreferences: { sandbox: true },
      });
      // Разметка вынесена в electron/splash.html: строкой data:-URL её нельзя
      // было ни прочитать, ни поправить. В сборку файл попадает по build.files.
      loadingWin.loadFile(path.join(__dirname, "splash.html"));
    }, 400);

    // Ждём то, что случится раньше. serverReady (server/src/index.ts) даёт
    // мгновенный и точный ответ в обе стороны, но знает только про listen;
    // опрос /api/health переживёт случай «слушает, но не отвечает». Ни один
    // из двух сигналов по отдельности не покрывает оба.
    const healthWait = waitForServer(`http://127.0.0.1:${PORT}/api/health`);
    // Проигравший в гонке продолжает работать и может отказать позже (опрос —
    // по таймауту, serverReady — если порт занят). Некому ловить такой отказ,
    // и он всплыл бы как unhandledRejection уже после успешного старта.
    healthWait.catch(() => {});
    const ready = server && server.serverReady ? server.serverReady : new Promise(() => {});
    ready.catch(() => {});

    await Promise.race([ready, healthWait]);
  } catch (err) {
    clearTimeout(loadingTimer);
    return showStartupFailure(err, loadingWin);
  }

  clearTimeout(loadingTimer);
  if (loadingWin && !loadingWin.isDestroyed()) loadingWin.close();

  createMenu();

  const win = spawnWindow("/");

  if (!portable) setupAutoUpdater(win);
  checkForUpdates();
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
