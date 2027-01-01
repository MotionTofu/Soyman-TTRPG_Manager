import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import hpp from "hpp";
import multer from "multer";
import fs from "fs";
import path from "path";
import { createServer } from "http";
import { emitToRoom, initRealtime } from "./services/realtime";
import { applyActiveStorageEnv } from "./services/storages";
// Resolve which storage profile is active and point DB_DIR/VAULT_ROOT at it
// before anything below opens a database connection or touches the vault.
import { db, initDatabase } from "./db/db";
// Разрешить активный профиль хранилища и навести DB_DIR/VAULT_ROOT на него
// нужно ДО открытия базы. Раньше это держалось порядком строк относительно
// `import { db }` (побочный эффект импорта) — и работало лишь потому, что
// сборка идёт в CommonJS: в ESM импорты поднимаются наверх, и база открылась
// бы не в том каталоге. Теперь порядок задан вызовами, а не расстановкой
// импортов, и переезд на ESM его не сломает.
import { setVaultRoot, isVaultPath, VAULT_ROOT, vaultAbs } from "./services/filesystem";
import { installLan } from "./services/lan";
const active = applyActiveStorageEnv();
setVaultRoot(active.vaultRoot);
initDatabase(active.dbDir);
import { thumbnailOf, THUMB_WIDTHS } from "./services/imageResize";
import { storagesRouter } from "./routes/storages";
import { clientJournalRouter } from "./routes/clientJournal";
import { appSettingsRouter } from "./routes/appSettings";
import { systemsRouter } from "./routes/systems";
import { settingsRouter } from "./routes/settings";
import { settingsGroupsRouter } from "./routes/settingsGroups";
import { albumsRouter } from "./routes/albums";
import { campaignGroupsRouter } from "./routes/campaignGroups";
import { systemGroupsRouter } from "./routes/systemGroups";
import { playerGroupsRouter } from "./routes/playerGroups";
import { playersRouter } from "./routes/players";
import { campaignsRouter } from "./routes/campaigns";
import { sessionsRouter } from "./routes/sessions";
import { sessionNotesRouter } from "./routes/sessionNotes";
import { mediaRouter } from "./routes/media";
import { catalogRouter } from "./routes/catalog";
import { resourcesRouter } from "./routes/resources";
import { pdfNotesRouter } from "./routes/pdfNotes";
import { pdfEntitySourcesRouter } from "./routes/pdfEntitySources";
import { isPrivatePdfNotesPath } from "./services/pdfNoteMarkdown";
import { masteringRouter } from "./routes/mastering";
import { bookLibraryRouter } from "./routes/bookLibrary";
import {workbooksRouter} from "./routes/workbooks";
import { calendarRouter } from "./routes/calendar";
import { searchRouter } from "./routes/search";
import { linksRouter } from "./routes/links";
import { mentionsRouter } from "./routes/mentions";
import { crossLinksRouter } from "./routes/crossLinks";
import { charactersRouter } from "./routes/characters";
import { archiveRouter } from "./routes/archive";
import { randomArticleRouter } from "./routes/randomArticle";
import { archivedFilesRouter } from "./routes/archivedFiles";
import { settingLocationsRouter } from "./routes/settingLocations";
import { settingBeingsRouter } from "./routes/settingBeings";
import { settingCommunitiesRouter } from "./routes/settingCommunities";
import { artifactsRouter } from "./routes/artifacts";
import { financeRouter } from "./routes/finance";
import { statblocksRouter } from "./routes/statblocks";
import { battlesRouter } from "./routes/battles";
import { creatureCardRouter } from "./routes/creatureCard";
import { linkNotesRouter } from "./routes/linkNotes";
import { campaignEntriesRouter } from "./routes/campaignEntries";
import { initiativeEntriesRouter } from "./routes/initiativeEntries";
import { settingEntriesRouter } from "./routes/settingEntries";
import { backupRouter } from "./routes/backup";
import { modulesRouter } from "./routes/modules";
import { galleryRouter } from "./routes/gallery";
import { entityRelationsRouter } from "./routes/entityRelations";
import { playlistsRouter } from "./routes/playlists";
import { soundsRouter, soundSetsRouter } from "./routes/sounds";
import { mapPacksRouter } from "./routes/mapPacks";
import { filesRouter } from "./routes/files";
import { authRouter } from "./routes/auth";
import { playerRouter } from "./routes/player";
import { syncRouter } from "./routes/sync";
import { webCaptureExtRouter, webCaptureRouter } from "./routes/webCapture";
import { workbenchRouter } from "./routes/workbench";
import { sharesRouter, sharePublicRouter } from "./routes/shares";
import { worldExplorationEntriesRouter } from "./routes/worldExplorationEntries";
import { campaignPlayerSectionsRouter } from "./routes/campaignPlayerSections";
import { visibilityGrantsRouter } from "./routes/visibilityGrants";
import { campaignSettingEntitiesRouter } from "./routes/campaignSettingEntities";
import { storyRouter } from "./routes/story";
import { sceneProfileRouter } from "./routes/sceneProfile";
import { participationsRouter } from "./routes/participations";
import { entityRecordsRouter } from "./routes/entityRecords";
import { vehiclePlansRouter } from "./routes/vehiclePlans";
import { campaignVesselsRouter } from "./routes/campaignVessels";
import { canvasRouter } from "./routes/canvas";
import { adventureImportRouter } from "./routes/adventureImport";
import { systemImportRouter } from "./routes/systemImport";
import { healthRouter } from "./routes/health";
import { mapsRouter } from "./routes/maps";
import { cutscenesRouter } from "./routes/cutscenes";
import { cutsceneRunsRouter } from "./routes/cutsceneRuns";
import { cutscenePreviewsRouter } from "./routes/cutscenePreviews";
import { playerDisplayRouter } from "./routes/playerDisplay";
import { recoverCutscenePurges } from "./services/cutsceneDeletion";
import { recoverCutsceneMediaUploads } from "./services/cutsceneMedia";
import { sweepOrphans } from "./services/orphans";
import { backfillCompendiumSummaries } from "./services/monsterSummary";
import { attachUser, requireAuth, bootstrapGmAccount, verifyToken, type AuthedRequest } from "./services/auth";
import { campaignSignalMiddleware } from "./services/campaignSignals";
import { systemSignalMiddleware } from "./services/systemSignals";
import { playerSignalMiddleware } from "./services/playerSignals";
import { signPath, verifySignedUrl } from "./services/signedUrl";
import { apiRoleGate } from "./services/playerAccess";

recoverCutscenePurges();
recoverCutsceneMediaUploads();
const accountReady = bootstrapGmAccount();

// One-off reconciliation at boot: clear any polymorphic statblock/gallery/date
// rows whose owner was removed before this sweep existed (e.g. by a pre-fix
// permanent delete or FK cascade). Cheap; a no-op once the DB is clean.
{
  const removed = sweepOrphans();
  if (removed > 0) console.log(`Cleaned ${removed} orphaned satellite row(s) at startup.`);
}

// Стартовый проход сводок бестиария: у импортированных систем data записей
// пустая, а её знает статблок — дозаполняем один раз здесь, чтобы список и
// профиль раздела читали готовое, не дописывая при каждом GET. Заполняется
// только пустое; руками заданное не трогается (см. monsterSummary).
{
  const fill = backfillCompendiumSummaries(db);
  if (fill.changed > 0) {
    console.log(
      `Compendium summaries: ${fill.changed}/${fill.checked} monsters filled ` +
        `(size ${fill.filled.size}, type ${fill.filled.creatureType}, ` +
        `alignment ${fill.filled.alignment}, CR ${fill.filled.cr}, ` +
        `${fill.conflicts.length} conflicts, ${fill.unknownTypes.length} unknown types).`
    );
  }
}

export const app = express();
// Local desktop usage (Electron serving its own built client, or the dev
// server proxying /api and /files) is always same-origin or has no Origin
// header at all — always allowed below. A hosted deployment additionally
// needs its player desktop app / mobile apps' origins allowed explicitly via
// ALLOWED_ORIGINS (comma-separated), since those aren't "the same machine"
// anymore. Capacitor apps typically send capacitor://localhost or
// http://localhost as their Origin — include those in ALLOWED_ORIGINS too.
const extraAllowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "blob:", "https:", "http:"],
      mediaSrc: ["'self'", "blob:", "data:"],
      connectSrc: ["'self'", "ws:", "wss:"],
      frameAncestors: ["'self'"],
      // helmet подмешивает свои дефолты ко всем директивам выше — в том числе
      // upgrade-insecure-requests. Из-за него Safari на iOS переписывает
      // http-субресурсы LAN-адреса (http://192.168.x.x/*.js) в https, а TLS
      // на сервере нет — весь JS на телефоне умирает и виден белый экран.
      // Loopback (127.0.0.1) апгрейду не подлежит, поэтому на ПК всё работало.
      "upgrade-insecure-requests": null,
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(hpp());

// Адрес хоста Мастера в локальной сети. Игроки подключаются к нему по wifi
// с телефонов — это основной сценарий приложения, а не «хостинг»: страница
// открыта с 192.168.x.x, и браузер на любом POST (в том числе на вход)
// шлёт Origin даже при том же хосте. Без этой проверки вход с телефона
// падал «Failed to fetch»: CORS отбивал запрос ещё до маршрута.
//
// Разрешаются только частные диапазоны. Чужой сайт из интернета так к
// серверу не пролезет: у него origin публичный, и он останется отвергнутым.
function isPrivateHost(host: string): boolean {
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  if (host.endsWith(".local")) return true; // mDNS-имя хоста в домашней сети
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 10 || a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true; // APIPA, если DHCP не дал адрес
    return false;
  }
  // IPv6: [::1], unique-local (fc00::/7) и link-local (fe80::/10).
  const v6 = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (v6.includes(":")) return /^(fc|fd|fe8|fe9|fea|feb)/.test(v6) || v6 === "::1";
  return false;
}

app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // same-origin, curl, native app
      try {
        if (isPrivateHost(new URL(origin).hostname)) return cb(null, true);
      } catch {
        /* malformed Origin — fall through to the allowlist check below */
      }
      if (extraAllowedOrigins.includes(origin)) return cb(null, true);
      // Расширение браузера для захвата с сайтов (routes/webCapture.ts). Своих
      // прав у источника нет: без ключа расширения или входа Мастера любой
      // маршрут отвечает 401, а вход живёт в заголовке, не в cookie.
      if (/^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin)) return cb(null, true);
      cb(new Error("Not allowed by CORS"));
    },
  })
);
// JSON limit: 1mb default — prevents OOM from 999mb payloads. Imports with
// ?include=images legitimately embed base64 (opt-in) and need up to 50mb.
// LSS character sheet JSON nests an inner JSON string (`data`) and can carry
// several ProseMirror text blocks — up to ~2-3mb in the wild.
//
// NOTE: /api/systems/import и /api/settings/import везут целый экспорт
// системы/сеттинга одним JSON (ДнД 5.5 — мегабайты и десятки мегабайт с
// картинками). Раньше они не попадали в isImport и резались дефолтным 1mb —
// body-parser бросал entity.too.large, а общий error-handler отдавал 500
// «internal server error» вместо понятного 413.
app.use((req, res, next) => {
  const p = req.path;
  const isImport =
    p.startsWith("/api/import") ||
    p.startsWith("/api/player/characters/import") ||
    /^\/api\/characters\/\d+\/import\/portable$/.test(p) ||
    p.startsWith("/api/sync") ||
    p.startsWith("/api/system-import") ||
    p.startsWith("/api/statblocks/import") ||
    p.startsWith("/api/systems") ||
    p.startsWith("/api/settings") ||
    p.startsWith("/api/story") ||
    p.startsWith("/api/modules") ||
    p.startsWith("/api/backup");
  const limit = /^\/api\/resources\/\d+\/markdown-content$/.test(p)
    ? "3mb"
    : /^\/api\/sessions\/\d+\/profile\/publication$/.test(p)
    ? "16mb"
    : p.startsWith("/api/mastering") || p === "/api/book-library/workspace" || p === "/api/media"
    ? "20mb" // Markdown до 10 МБ плюс JSON-экранирование при сохранении книги.
    : p.startsWith("/api/statblocks/import")
    ? "5mb"
    : // Sync split (D1.3): small character documents vs heavy immutable
      // artifacts. The character endpoint no longer accepts 50mb just
      // because portraits used to ride inside the snapshot.
      p.startsWith("/api/sync/artifacts")
      ? "20mb"
      : p.startsWith("/api/sync")
        ? "2mb"
        : isImport
          ? "50mb"
          : // Карта сохраняется целиком: плавные слои городской карты 200×200 — это мегабайты.
            // ponytail: потолок вместо сжатия маски; если сохранение станет заметным — плотная запись кусков маски.
            (p.startsWith("/api/maps") || p.startsWith("/api/canvas/studio/boards/") || p === "/api/canvas/free-boards")
            ? "16mb"
            : "1mb";
  return (express.json({ limit }) as unknown as express.RequestHandler)(req, res, next);
});
// Не менять глобальные привязки базы и файлов во время незавершённой записи
// другого запроса (например bcrypt, загрузка вложения или архива).
let activeWrites = 0;
app.use("/api", (req, res, next) => {
  if (["GET","HEAD","OPTIONS"].includes(req.method)) return next();
  if (activeWrites && /^\/storages\/[^/]+\/activate\/?$/i.test(req.path)) {
    return res.status(409).json({ error: "Дождитесь завершения записи и повторите переключение" });
  }
  activeWrites++;
  res.once("close", () => { activeWrites--; });
  next();
});
app.use(attachUser);
export const httpServer = createServer(app);
installLan(app, httpServer);

// Сигнал «данные кампании изменились» открытым экранам игроков (и Мастеру —
// на записи игроков): services/campaignSignals.ts. До роутеров, чтобы правило
// нашло кампанию удаляемой строки, пока она ещё есть.
app.use("/api", campaignSignalMiddleware((room, payload) => emitToRoom(room, "campaign-data-changed", payload)));
// Правка компендиума — игрокам, чьи листы его читают: services/systemSignals.ts.
app.use("/api", systemSignalMiddleware((room, payload) => emitToRoom(room, "system-data-changed", payload)));
// Правка записи игрока (имя, архив, напоминание) — его кабинету и партии: services/playerSignals.ts.
app.use("/api", playerSignalMiddleware((room, payload) => emitToRoom(room, "player-data-changed", payload)));

// Rate-limit auth — brute-force on /setup and /login must not be free.
//
// Считаются ТОЛЬКО неверные пароли (401), а не все обращения к /api/auth.
// Иначе бюджет тратила обычная работа: экран входа спрашивает
// /auth/status при каждой загрузке (в dev — дважды, StrictMode), клиент
// зовёт /auth/me, страница игрока — /auth/players, а выдача логина — POST
// /auth/players. Десяти запросов на 15 минут хватало на пару перезагрузок
// страницы, после чего телефон получал «слишком много попыток» ещё до того,
// как игрок нажал «Войти».
//
// 409 «логин занят» и 400 «заполните поля» подбором не являются и в счёт
// тоже не идут: это опечатки Мастера в форме выдачи доступа.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "слишком много попыток входа, попробуйте позже" },
});

// П2.1: в БД пути хранятся ОТНОСИТЕЛЬНО корня хранилища, но наружу — клиенту —
// они уходят как раньше, абсолютными: клиент показывает folder_path/file_path
// текстом (ArtifactDetailPage и т.п.) и не должен видеть «Campaigns\...»
// вместо «E:\RPG-Vault\Campaigns\...». Конвертация на границе ответа одной
// точкой: рекурсивно по JSON, ключи `*_path` (плюс old_path/new_path из
// relink-кандатов) → vaultAbs. Голый `path` НЕ трогается (пути валидации
// import'ов и `path` у JSON-pointer'ов — не файлы). Внешние absolute-пути
// (ресурсы вне vault) vaultAbs пропускает как есть.
function absolutizeVaultPaths(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(absolutizeVaultPaths);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      const isPathField =
        k.endsWith("_path") || k === "old_path" || k === "new_path";
      out[k] = isPathField && typeof val === "string" ? vaultAbs(val) : absolutizeVaultPaths(val);
    }
    return out;
  }
  return v;
}
// Подписываем /files URL короткоживущим HMAC (60с) вместо утечки JWT в ?token=
// — см. audit P0 C-01. Клиент перестаёт клеить ?token= (client/src/api/client.ts)
function signFileUrls(v: unknown): unknown {
  if (typeof v === "string") {
    if (v.startsWith("/files/") && !v.includes("sig=") && !v.includes("token=")) {
      try { return signPath(v, 60); } catch { return v; }
    }
    return v;
  }
  if (Array.isArray(v)) return v.map(signFileUrls);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = signFileUrls(val);
    }
    return out;
  }
  return v;
}
app.use((_req, res, next) => {
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (body === undefined) return origJson(body);
    let out = absolutizeVaultPaths(body);
    out = signFileUrls(out);
    return origJson(out);
  };
  next();
});

app.use("/api/auth", authLimiter, authRouter);
app.get("/api/health", (_req, res) => res.json({ ok: true }));

// Optional device sync for SoyMan_1shot (phase D1.1): own Bearer device
// credentials (never the main login tokens), mounted before the gm gate
// like the other self-authenticating routers. Pairing endpoints share the
// auth brute-force limiter: pairing tokens are high-entropy, this only
// stops blind enumeration.
app.use("/api/sync", authLimiter, syncRouter);

// Read-only character shares (phase D2.1). Management stays device-authed
// under /api/sync (same limiter and 2mb body split); the public read is a
// token capability with no login, mounted before the gm gate like the other
// self-authorizing routers. Its own in-route limiter caps enumeration.
app.use("/api/sync/shares", authLimiter, sharesRouter);

// Захват с сайтов: расширение браузера со своим ключом (не входом Мастера),
// до общего гейта. Свой лимитер, а не authLimiter: отключённое расширение,
// повторяющее отправку, не должно съедать попытки входа в приложение.
const webCaptureLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 401,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "слишком много неудачных попыток, попробуйте позже" },
});
app.use("/api/web-capture/ext", webCaptureLimiter, webCaptureExtRouter);
app.use("/api/public", sharePublicRouter);

// Player-role routes are already scoped to the caller's own player_id inside
// playerRouter (requireAuth("player")) — mounted before the blanket gm gate
// below so a player token isn't rejected before it even gets there. Every
// other /api/* route returns raw, unfiltered admin data (any campaign,
// anyone's finances, secrets before they're revealed) — those are for
// мастер-клиент / мобил-мастер only, never for a player token, now that a
// real player-role client (игрок-клиент / мобил-игрок) exists to actually
// exercise the distinction.
app.use("/api/player", playerRouter);

// Журнал медленных запросов и ошибок клиента — тоже до гейта: писать в него
// должна любая роль (зависание на телефоне игрока — ровно то, что нужно
// увидеть), а чтение и чистку роутер сам ограничивает мастером.
app.use("/api/client-journal", clientJournalRouter);

// Everything below is role-gated: gm tokens pass everything (the local
// desktop app logs in as the GM account created on first run); player tokens
// get a narrow ownership-checked allowlist — their own characters and the
// read-only compendium — so the desktop character editor works for players
// against the same routes. See services/playerAccess.ts.
app.use("/api", apiRoleGate);

// Not a plain express.static(VAULT_ROOT): that would bake in whatever
// VAULT_ROOT is at this line, and switching storages later wouldn't change
// where /files serves from. Building the static handler fresh per request
// picks up the current value instead. Gated behind auth (any role) once
// hosted — uploaded handouts/images shouldn't be guessable-URL public, but
// both gm and player clients legitimately need to load images/audio.
app.use("/files", (req: AuthedRequest, _res, next) => {
  // Plain <img>/<audio src> tags can't attach an Authorization header — the
  // desktop client appends ?token=... to every /files URL it renders (see
  // client/src/api/client.ts's withFileTokens) as a fallback for exactly
  // this route. attachUser already ran (header-only) before this point.
  if (!req.user && typeof req.query.token === "string") {
    const user = verifyToken(req.query.token);
    if (user) req.user = user;
  }
  // Signed url fallback (HMAC 60s) — does not expose long-lived JWT in URL
  if (!req.user && typeof req.query.sig === "string" && typeof req.query.exp === "string") {
    const filePath = (req as unknown as { path: string }).path || req.path;
    // req.path is "/vault-relative" part after /files mount, reconstruct full "/files/..."
    const fullPath = `/files${filePath}`;
    if (verifySignedUrl(fullPath, req.query.sig as string, req.query.exp as string)) {
      (req as unknown as { signedUrlValid?: boolean }).signedUrlValid = true;
    }
  }
  next();
});
// Generated PDF notes are private to their author. Generic /files URLs,
// including signed URLs, must never serve these vault files directly.
app.use("/files", (req, res, next) => {
  try {
    const candidate = path.join(VAULT_ROOT, decodeURIComponent(req.path));
    if (isPrivatePdfNotesPath(candidate)) return res.status(404).end();
  } catch { return res.status(400).end(); }
  next();
});
app.use("/files", (req: AuthedRequest, res, next) => {
  if ((req as unknown as { signedUrlValid?: boolean }).signedUrlValid) return next();
  return (requireAuth() as unknown as (req: AuthedRequest, res: unknown, next: () => void) => void)(req, res, next);
}, (req, res, next) => {
  // Митгация утечки ?token= (H4): файлы не должны кэшироваться публично и не
  // должны уходить в Referer. Полный фикс — грузить через Authorization header
  // (см. client/src/utils/fileUrl.ts), но пока ?token= остаётся fallback для
  // <img>/<audio> — режем кэш и реферер.
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});
app.use("/files", (req: AuthedRequest, res, next) => {
  if ((req as unknown as { signedUrlValid?: boolean }).signedUrlValid) return next();
  return (requireAuth() as unknown as (req: AuthedRequest, res: unknown, next: () => void) => void)(req, res, next);
}, async (req, res, next) => {
  const w = Number(req.query.w);
  if (!THUMB_WIDTHS.has(w)) return next();
  try {
    const abs = path.join(VAULT_ROOT, decodeURIComponent(req.path));
    if (!isVaultPath(abs) || !/\.(png|jpe?g|webp)$/i.test(abs)) return next();
    const buf = await thumbnailOf(abs, fs.statSync(abs).mtimeMs, w);
    res.type("image/webp").send(buf);
  } catch {
    next();
  }
}, (req, res, next) => {
  express.static(VAULT_ROOT, {
    setHeaders(response, file) {
      const name = path.basename(file);
      const attachment = /^[a-f0-9-]{36}-(.+)\.attachment$/i.exec(name);
      if (attachment) response.attachment(attachment[1]).type("application/octet-stream");
    },
  })(req, res, next);
});

app.use("/api/systems", systemsRouter);
app.use("/api/system-groups", systemGroupsRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/setting-groups", settingsGroupsRouter);
app.use("/api/albums", albumsRouter);
app.use("/api/campaign-groups", campaignGroupsRouter);
app.use("/api/player-groups", playerGroupsRouter);
app.use("/api/players", playersRouter);
app.use("/api", cutscenesRouter);
app.use("/api/cutscene-runs", cutsceneRunsRouter);
app.use("/api/cutscene-previews", cutscenePreviewsRouter);
app.use("/api/presentation", playerDisplayRouter);
app.use("/api/campaigns", campaignsRouter);
// Раньше sessionsRouter: иначе GET /live уходит в его /:id.
app.use("/api/sessions", sessionNotesRouter);
app.use("/api/sessions", sessionsRouter);
app.use("/api/media", mediaRouter);
app.use("/api/catalog", catalogRouter);
app.use("/api/resources", pdfNotesRouter);
app.use("/api/pdf-entity-sources", pdfEntitySourcesRouter);
app.use("/api/web-capture", webCaptureRouter);
app.use("/api/workbench", workbenchRouter);
app.use("/api/resources", resourcesRouter);
app.use("/api/mastering", masteringRouter);
app.use("/api/book-library", bookLibraryRouter);
app.use("/api/workbooks",workbooksRouter);
app.use("/api/calendar", calendarRouter);
app.use("/api/search", searchRouter);
app.use("/api/links", linksRouter);
app.use("/api/mentions", mentionsRouter);
app.use("/api/cross-links", crossLinksRouter);
app.use("/api/characters", charactersRouter);
app.use("/api/archive", archiveRouter);
app.use("/api/random-article", randomArticleRouter);
app.use("/api/archived-files", archivedFilesRouter);
app.use("/api/setting-locations", settingLocationsRouter);
app.use("/api/setting-beings", settingBeingsRouter);
app.use("/api/creature-card", creatureCardRouter);
app.use("/api/setting-communities", settingCommunitiesRouter);
app.use("/api/artifacts", artifactsRouter);
app.use("/api/finance", financeRouter);
app.use("/api/statblocks", statblocksRouter);
app.use("/api/battles", battlesRouter);
app.use("/api/link-notes", linkNotesRouter);
app.use("/api/campaign-entries", campaignEntriesRouter);
app.use("/api/initiative-entries", initiativeEntriesRouter);
app.use("/api/setting-entries", settingEntriesRouter);
app.use(["/api/backup", "/api/storages"], (req,res,next)=>{
  if (!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "") || req.get("forwarded") || req.get("x-forwarded-for")) return res.sendStatus(403);
  next();
});
app.use("/api/backup", backupRouter);
app.use("/api/storages", storagesRouter);
app.use("/api/app-settings", appSettingsRouter);
app.use("/api/modules", modulesRouter);
app.use("/api/gallery", galleryRouter);
app.use("/api/entity-relations", entityRelationsRouter);
app.use("/api/playlists", playlistsRouter);
app.use("/api/sounds", soundsRouter);
app.use("/api/sound-sets", soundSetsRouter);
app.use("/api/files", filesRouter);
app.use("/api/campaign-player-sections", campaignPlayerSectionsRouter);
// Старая картотека «Исследование Мира» — только для кампаний, где владелец
// сам играет (campaigns.role = 'player'); проверка внутри роутера.
app.use("/api/world-exploration-entries", worldExplorationEntriesRouter);
app.use("/api/visibility-grants", visibilityGrantsRouter);
app.use("/api/campaign-setting-entities", campaignSettingEntitiesRouter);
app.use("/api/story", storyRouter);
app.use("/api/story", sceneProfileRouter);
app.use("/api/participations", participationsRouter);
// Записи слоя кампании: /campaigns/:id/records и /records/:id (ADR-0006).
app.use("/api", entityRecordsRouter);
app.use("/api/vehicle-plans", vehiclePlansRouter);
app.use("/api/campaign-vessels", campaignVesselsRouter);
app.use("/api/canvas", canvasRouter);
app.use("/api/import", adventureImportRouter);
app.use("/api/system-import", systemImportRouter);
app.use("/api/health", healthRouter);
app.use("/api/maps", mapsRouter);
app.use("/api/map-packs", mapPacksRouter);

// In the packaged app (and when a built client exists next to the server),
// serve the compiled React app and fall back to it for any non-API route
// so client-side routing (react-router) works on page reload.
const clientDist = path.join(__dirname, "..", "..", "client", "dist");
if (fs.existsSync(clientDist)) {
  for (const size of [192,512]) {
    app.get("/install-"+size+".png", async (_req,res,next)=>{
      try {
        const { default: sharp } = await import("sharp");
        res.type("png").send(await sharp(path.join(clientDist,"app-icon.png")).resize(size,size).png().toBuffer());
      } catch (error) { next(error); }
    });
  }
  app.use(express.static(clientDist));
  app.get(/^(?!\/api|\/files).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

// Last-resort error handler: without one, a thrown route error (a SQL
// constraint, a failed fs op) returns Express's default HTML stack-trace page,
// which the client then shows verbatim. Log the full error server-side and
// hand the client a clean JSON message instead.
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error(`[${req.method} ${req.path}]`, err);
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "File too large — maximum 15 MB" });
    }
    return res.status(400).json({ error: "Upload error" });
  }
  // body-parser при превышении express.json({ limit }) бросает ошибку с
  // type === 'entity.too.large' / status 413. Без этой ветки она падала в
  // общий 500 «internal server error» — так импорт ДнД 5.5 (>1mb) выглядел
  // как падение сервера, а не как слишком большой запрос.
  const bodyErr = err as Error & { type?: string; status?: number };
  if (bodyErr?.type === "entity.too.large" || bodyErr?.status === 413) {
    return res.status(413).json({ error: "Файл слишком большой — максимум 50 МБ для импорта" });
  }
  res.status(500).json({ error: "internal server error" });
});

const PORT = process.env.PORT || 3001;
initRealtime(httpServer);

// Electron (electron/main.js) грузит этот файл через require и ждёт именно
// serverReady, а не только опроса /api/health. Причина: без него любая
// поломка сервера выглядела одинаково — молчащий порт и минута ожидания. С
// промисом отказ приходит мгновенно и с настоящей причиной.
//
// Без обработчика "error" сбой listen (занятый порт — а он у приложения
// фиксированный) поднимался бы необработанным событием и валил главный
// процесс без единого следа.
export const serverReady: Promise<void> = new Promise((resolve, reject) => {
  httpServer.once("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      reject(new Error(`Порт ${PORT} уже занят — вероятно, приложение уже запущено`));
    } else {
      reject(err);
    }
  });
  void accountReady.then(() => {
    const container = process.env.SOYMAN_CONTAINER_LISTEN === "1";
    if (container && (!process.env.CONFIG_DIR || !db.prepare("SELECT 1 FROM users WHERE role='gm' AND is_admin=1").get())) {
      throw Error("Сначала настройте отдельный профиль и владельца контейнера");
    }
    const host = container ? "0.0.0.0" : "127.0.0.1";
    httpServer.listen(Number(PORT), host, () => {
      const bound = httpServer.address();
      console.log("SoyMan слушает", host, typeof bound === "object" ? bound?.port : PORT);
      resolve();
    });
  }).catch(reject);
});

// Промис ждут не всегда (сервер умеет работать и сам по себе, вне Electron):
// без этого его отказ стал бы unhandled rejection и в свежих Node уронил бы
// процесс молча. Причину печатаем — дальше её подхватит журнал.
serverReady.catch((err) => {
  console.error("[server] не удалось начать слушать порт:", err);
});
