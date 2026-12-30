import { localProfile } from "../localProfile";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { WorkTabs } from "./WorkTabs";
import "./preparation.css";
import "./desk.css";
import "./foundation.css";
import { CutscenePlayer } from "../components/cutscenes/CutscenePlayer";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { getAuthToken, setAuthToken } from "../api/client";
import { useEntity, useResource, write } from "../data/hooks";
import { readResource } from "../data/imperative";
import { useCurrentUser } from "../api/currentUser";
import { Modal } from "../components/Modal";
import { SearchPanel } from "./SearchPanel";
import { NavWidget } from "./NavWidget";
import { PreviewDock } from "./PreviewDock";
import { MobileQuickAccess, type QuickAccessContextualAction } from "./MobileQuickAccess";
import { NavIcon, type NavIconName } from "../components/NavIcons";
import { useUpdateAvailable } from "../updateAvailable";
import { ParticleField } from "../components/ParticleField";
import { AudioPlayerBar, MiniPlayerBar } from "../audioPlayer";
import { SoundEngineProvider } from "../sound/engine";
import { SoundBarExtras, SoundSetEmpty } from "../sound/SoundBarExtras";
import { useNearestSessionCockpitId } from "../nearestSessionCockpit";
import { openSecondWindow, openExternalLink } from "../electronApi";
import { UnloadTargetsProvider } from "../unloadTargets";
import { UndoDeleteProvider } from "../hooks/useUndoDelete";
import { RehearsalStrip } from "../components/SessionLiveControls";
import { brandMascot } from "../brandLogo";
import { useRailTip } from "./RailTip";
import { panelNarrow, loadSideLayout, SIDE_NARROW_EVENT } from "./sideLayout";
import { ExternalLinkConfirmModal, BOOSTY_URL } from "../components/ExternalLinkConfirmModal";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { useCutsceneCrumbs } from "./useCutsceneCrumbs";
import { useWorkbookCrumbs } from "./useWorkbookCrumbs";
import { NavigationHistoryProvider } from "./NavigationHistory";
import { useConfirm } from "../hooks/useConfirm";
import { sessionLabel } from "../sessionLabel";
import type { CampaignDetail, Character, Player, SessionDetail } from "../types";
import { campaignPaths } from "../data/campaigns";
import { statusOf } from "../characterStatus";
import { workspaceMode } from "./workspaceMode";
import { MapWorkspaceRail, onMapSearchRequest } from "../maps/workspace/MapWorkspace";
import { MapWorkspaceContext, type MapPlacementController } from "../maps/workspace/workspaceContext";

import { MEDIA_ROUTE, MEDIA_TABS, mediaTab } from "../media/routes";

const NowPlayingSheet = lazy(() => import("../pages/NowPlayingPage").then(m => ({ default: m.NowPlayingSheet })));

interface NavItem {
  to?: string;
  label: string;
  icon: NavIconName;
  end?: boolean;
  onClick?: () => void;
}

const GM_NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Главная", icon: "home", end: true },
  { to: "/campaigns", label: "Кампании", icon: "campaigns" },
  { to: "/settings", label: "Сеттинги", icon: "settings" },
  { to: "/systems", label: "Системы", icon: "systems" },
  { to: "/players", label: "Игроки", icon: "players" },
  { to: "/canvas", label: "Холст", icon: "canvas" },
  { to: "/graph/world", label: "Связи миров", icon: "graph" },
  { to: "/graph/adventures", label: "Связи приключений", icon: "graph" },
  { to: "/maps", label: "Редактор карт", icon: "map" },
  { to: "/mastering", label: "Библиотека", icon: "mastering" },
  { to: MEDIA_ROUTE, label: "Медиатека", icon: "image" },
];

// Player role: четыре места (Кабинет игрока, шаг 5) — Главная, Дневники,
// Персонажи, Кабинет. Отдельных Сеттингов и Библиотеки нет: сеттинг виден
// только вкладкой «Мир» внутри дневника. GM-инструментов нет вовсе.
const PLAYER_NAV_ITEMS: NavItem[] = [
  { to: "/", label: "Главная", icon: "home", end: true },
  { to: "/campaigns", label: "Дневники", icon: "campaigns" },
  { to: "/sheets", label: "Персонажи", icon: "card" },
  { to: "/cabinet", label: "Кабинет", icon: "storages" },
];

const GM_NAV_BOTTOM_ITEMS: NavItem[] = [
  { to: "/storages", label: "Настройки", icon: "storages" },
  { to: "/health", label: "Здоровье", icon: "health" },
  { to: "/invitations", label: "Приглашения", icon: "invite" },
  { to: "/archive", label: "Архив", icon: "archive" },
  { to: "/about", label: "Справка", icon: "about" },
];

const PLAYER_NAV_BOTTOM_ITEMS: NavItem[] = [
  { to: "/storages", label: "Настройки", icon: "storages" },
  { to: "/about", label: "Справка", icon: "about" },
];

// Primary destinations promoted to a persistent bottom bar on mobile
// (<860px, same breakpoint as the off-canvas nav), modeled after D&D
// Beyond's app nav per the user's request — the hamburger menu stays for
// everything else (Настройки/Внешний вид/Архив/etc.), this is just the 3-4
// things worth one tap. GM's "Обзор" points at the /library page
// (see LibraryPage.tsx); the player-role slots are Дневники (left) and
// Персонажи (right) — те же четыре места, что в боковой навигации.
// Отдельной страницы «Плеер» больше нет:
// музыкой управляет пульт, а состояние воспроизведения видно в MiniPlayerBar
// (см. AudioPlayerBar/MiniPlayerBar в audioPlayer.tsx).
interface BottomNavItem {
  key: string;
  label: string;
  icon: NavIconName;
  to?: string;
  active?: boolean;
  onClick?: () => void;
}

// Symmetric layout per §7.1/ticket 13: GM gets two flanking slots on each
// side of the raised center button (2 + center + 2 = 5), the player gets one
// on each side (1 + center + 1 = 3). The center button itself is not a nav
// link — it opens the MobileQuickAccess sheet (pins + pin-current +
// contextual action) instead of being a sixth nav destination.
function MobileBottomNav({
  leftItems,
  rightItems,
  onCenterClick,
}: {
  leftItems: BottomNavItem[];
  rightItems: BottomNavItem[];
  onCenterClick: () => void;
}) {
  function renderItem(item: BottomNavItem) {
    return item.to ? (
      <NavLink
        key={item.key}
        to={item.to}
        end={item.to === "/"}
        className={({ isActive }) => (isActive ? "active" : "")}
      >
        <NavIcon name={item.icon} />
        <span>{item.label}</span>
      </NavLink>
    ) : (
      <button
        key={item.key}
        type="button"
        className={item.active ? "active" : ""}
        onClick={item.onClick}
      >
        <NavIcon name={item.icon} />
        <span>{item.label}</span>
      </button>
    );
  }

  return (
    <nav className="mobile-bottom-nav">
      {leftItems.map(renderItem)}
      <div className="mobile-bottom-nav-center-wrap">
        <span className="mobile-bottom-nav-halo" aria-hidden="true" />
        <button
          type="button"
          className="mobile-bottom-nav-center"
          onClick={onCenterClick}
          aria-label="Быстрый доступ"
        >
          <NavIcon name="star" />
        </button>
      </div>
      {rightItems.map(renderItem)}
    </nav>
  );
}

function BackupButton() {
  const [state, setState] = useState<"idle" | "working" | "done" | "error">("idle");
  const [info, setInfo] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [backupPath, setBackupPath] = useState("");
  const [defaultDir, setDefaultDir] = useState<string | null>(null);

  async function openConfirm() {
    setConfirmOpen(true);
    if (defaultDir === null) {
      try {
        const res = await readResource<{ defaultDir: string }>("/backup/info");
        setDefaultDir(res.defaultDir);
      } catch {
        // leave defaultDir null — fallback placeholder will be used
      }
    }
  }

  async function handlePickPath() {
    const electron = window.electronAPI as unknown as { pickSaveFile?: (p: string) => Promise<string | null>; pickFolder?: () => Promise<string | null> } | undefined;
    if (electron?.pickSaveFile) {
      const stamp = new Date().toISOString().replace("T", "_").replaceAll(":", "-");
      const suggestedName = `rpg-backup-${stamp}.zip`;
      let defaultPath: string | undefined;
      const trimmed = backupPath.trim();
      if (trimmed.toLowerCase().endsWith(".zip")) {
        defaultPath = trimmed;
      } else if (trimmed) {
        const sep = trimmed.includes("\\") ? "\\" : "/";
        defaultPath = trimmed.replace(/[\\/]+$/, "") + sep + suggestedName;
      } else if (defaultDir) {
        const sep = defaultDir.includes("\\") ? "\\" : "/";
        defaultPath = defaultDir.replace(/[\\/]+$/, "") + sep + suggestedName;
      } else {
        defaultPath = suggestedName;
      }
      const picked = await electron.pickSaveFile(defaultPath);
      if (picked) setBackupPath(picked);
      return;
    }
    if (electron?.pickFolder) {
      const picked = await electron.pickFolder();
      if (picked) setBackupPath(picked);
      return;
    }
    // Браузер без Electron — ручной ввод через prompt
    const fallback = window.prompt("Укажите путь сохранения (папка или полный путь к .zip):", backupPath || defaultDir || "");
    if (fallback !== null) setBackupPath(fallback.trim());
  }

  async function runBackup() {
    setConfirmOpen(false);
    setState("working");
    try {
      const trimmed = backupPath.trim();
      let body: Record<string, string> | undefined;
      if (trimmed) {
        if (trimmed.toLowerCase().endsWith(".zip")) body = { filePath: trimmed };
        else body = { dir: trimmed };
      }
      // Архив — файл на диске, данные базы не меняются: сигнал другим окнам не нужен.
      // Архив базы с медиатекой собирается минутами: с общими 10 секундами
      // кнопка показывала ошибку, пока сервер продолжал архивировать.
      const res = await write.post<{ path: string; size: number }>("/backup", body ?? {}, { timeoutMs: 30 * 60_000 });
      setInfo(`${res.path} (${(res.size / 1024 / 1024).toFixed(1)} МБ)`);
      setState("done");
    } catch (e) {
      setInfo(String(e));
      setState("error");
    }
  }

  const displayPath = backupPath.trim() || defaultDir || "RPG-Backups (по умолчанию)";

  return (
    <div className="backup-block">
      <button
        className="nav-bottom-button"
        onClick={openConfirm}
        disabled={state === "working"}
      >
        <NavIcon name="backup" />
        {state === "working" ? "Архивирую…" : "Бэкап"}
      </button>
      {state === "done" && <div className="backup-info">Готово: {info}</div>}
      {state === "error" && <div className="backup-info error">Ошибка: {info}</div>}
      {confirmOpen && (
        <Modal onClose={() => setConfirmOpen(false)} closeOnBackdropClick={false}>
          <div className="external-confirm">
            <div className="external-confirm__head" role="heading" aria-level={2}>
              <NavIcon name="backup" />
              <span>Бэкап</span>
            </div>
            <p className="external-confirm__text" style={{ marginBottom: 12 }}>
              Желаете сделать бэкап?
            </p>

            {/* Путь — не инпут, а текст; меняется сразу после «Изменить путь» */}
            <div
              title={displayPath}
              style={{
                marginBottom: 14,
                padding: "8px 10px",
                background: "var(--paper)",
                border: "1px solid var(--line)",
                textAlign: "left",
                // Длинный Windows-путь не должен рвать модалку: режем только внутри слова
                overflowWrap: "anywhere",
                wordBreak: "break-word",
                minWidth: 0,
              }}
            >
              <div
                style={{
                  fontFamily: "var(--font-ui)",
                  fontSize: "var(--fs-micro)",
                  fontWeight: 600,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  color: "var(--muted)",
                  marginBottom: 3,
                }}
              >
                Полная копия без шифрования. Храните ZIP в защищённой папке и не передавайте игрокам.
              </div>
              <div
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: "var(--fs-meta)",
                  lineHeight: 1.35,
                  color: "var(--ink)",
                  overflowWrap: "anywhere",
                  wordBreak: "break-word",
                }}
              >
                {displayPath}
              </div>
            </div>

            <div className="external-confirm__actions">
              <button type="button" className="primary" onClick={runBackup}>
                Да
              </button>
              <button type="button" onClick={handlePickPath}>
                Изменить путь
              </button>
              <button type="button" onClick={() => setConfirmOpen(false)}>
                Нет
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// Второе окно на ту же страницу: окна работают с одной базой, «Мешок» у них
// общий — так сущность берут в одном окне и кладут в другом (перетащить
// напрямую между окнами Chromium не позволяет).
function NewWindowButton() {
  return (
    <button
      className="nav-bottom-button"
      onClick={() => openSecondWindow()}
      title="Открыть эту же страницу вторым окном. Перенести сущность между окнами можно через «Мешок»."
    >
      <NavIcon name="window" />
      Новое окно
    </button>
  );
}

function LogoutButton({ username }: { username?: string }) {
  const [dialog, confirm] = useConfirm();
  if (!getAuthToken()) return null;
  return (
    <>
      {dialog}
      <button
        className="nav-bottom-button"
        onClick={async () => {
          const ok = await confirm({ title: "Выйти?", message: "Вы выйдете из аккаунта и вернётесь к экрану входа.", confirmLabel: "Выйти", cancelLabel: "Отмена", danger: true });
          if (!ok) return;
          try { await write.del("/auth/devices/current"); } catch { /* Выход с устройства доступен и без сети. */ }
          setAuthToken(null);
          window.location.reload();
        }}
      >
        <NavIcon name="logout" />
        {username ? `Выйти (${username})` : "Выйти"}
      </button>
    </>
  );
}

// Подсказка к серому (но кликабельному) пункту навигации — по разделу, а не
// одна на всех. Ключ — путь без ведущего слэша, как его считает navCounts.
const NAV_EMPTY_HINT: Record<string, string> = {
  campaigns: "Кампаний пока нет — заведи первую здесь",
  settings: "Сеттингов пока нет — создай первый мир здесь",
  players: "Игроков пока нет — заведи первого здесь",
  resources: "Ресурсов пока нет — сюда кладут карты, музыку и файлы",
  mastering: "Книг в библиотеке пока нет — загрузи PDF или .md",
};

const CRUMB_LABEL: Record<string, string> = {
  campaigns: "Кампании",
  library: "Обзор",
  settings: "Сеттинги",
  systems: "Системы",
  players: "Игроки",
  cabinet: "Кабинет",
  sheets: "Персонажи",
  mastering: "Библиотека",
  cutscenes: "Катсцены",
  resources: "Другие материалы",
  gallery:"Галерея",
  "audio-library":"Аудиотека",
  workbooks:"Тетради",
  read: "Читалка",
  canvas: "Холст",
  graph: "Связи",
  world: "Миры",
  maps: "Редактор карт",
  storages: "Настройки",
  health: "Здоровье",
  about: "Справка",
  archive: "Архив",
  invitations: "Приглашения",
  sessions: "Сессии",
  characters: "Персонажи",
  locations: "Локации",
  beings: "Существа",
  scenes: "Сцены",
  adventures: "Приключения",
  artifacts: "Артефакты",
  communities: "Сообщества",
  events: "События",
  compendium: "Компендиум",
  live: "Пульт сессии",
};

interface LiveCrumbNames {
  campaignId: number | null;
  campaignName: string | null;
  sessionId: number;
  sessionName: string | null;
}

function buildCrumbs(pathname: string, isPlayer: boolean, live?: LiveCrumbNames | null) {
  if (pathname === "/" || pathname === "") return [{ label: "Главная" }];
  // Пульт сессии: Главная / [имя кампании] / Сессии / [название сессии] / Пульт сессии.
  // Имена подтягивает AppShell (сессия + кампания из кэша слоя данных); пока
  // грузятся — «…» без ссылок, чтобы полоса не прыгала в «live» и номер.
  if (live && /^\/sessions\/\d+\/live$/.test(pathname)) {
    const campaignTo = live.campaignId != null ? `/campaigns/${live.campaignId}` : undefined;
    return [
      { label: "Главная", to: "/" },
      live.campaignName ? { label: live.campaignName, to: campaignTo } : { label: "…" },
      { label: "Сессии", to: campaignTo ? `${campaignTo}?tab=${encodeURIComponent("Сессии")}` : undefined },
      live.sessionName
        ? { label: live.sessionName, to: `/sessions/${live.sessionId}` }
        : { label: "…" },
      { label: "Пульт сессии" },
    ];
  }
  const parts = pathname.split("/").filter(Boolean);
  const crumbs: { label: string; to?: string }[] = [{ label: "Главная", to: "/" }];
  // These profiles have no standalone collection route. While loading, keep
  // a valid exit; their EntityPage supplies the setting and section afterward.
  if (["beings", "communities", "locations", "artifacts", "adventures", "scenes", "events"].includes(parts[0]) && parts.length === 2) {
    return [...crumbs, { label: "Сеттинги", to: "/settings" }, { label: "…" }];
  }
  // Наборы ассетов карт: открытый набор (свой — по id, встроенный — по ключу) — одной крошкой «Набор».
  if (parts[0] === "maps" && parts[1] === "packs") {
    return [...crumbs, { label: "Редактор карт", to: "/maps" }, { label: "Наборы ассетов", to: parts.length > 2 ? "/maps/packs" : undefined }, ...(parts.length > 2 ? [{ label: "Набор" }] : [])];
  }
  let acc = "";
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    acc += `/${seg}`;
    // Keep both the collection and the entity in the path, including its id.
    if (/^\d+$/.test(seg) && i > 0) {
      crumbs.push({ label: "…", to: i === parts.length - 1 ? undefined : parts[0] === "resources" ? "/resources" : acc });
      continue;
    }
    // У игрока /campaigns — это Дневники, а не Кампании мастера.
    const label = seg === "campaigns" && isPlayer ? "Дневники" : (CRUMB_LABEL[seg] ?? seg);
    const isLast = i === parts.length - 1;
    crumbs.push({ label, to: isLast ? undefined : acc });
  }
  return crumbs;
}

export function AppShell() {
  // Role decides which navigation renders: players get four places
  // (Главная/Дневники/Персонажи/Кабинет) and no GM tooling
  // (Мастерение/Ресурсы/Граф связей/Игроки/Бэкап/Приглашения/Архив).
  const { user, loading: userLoading } = useCurrentUser();
  const isPlayer = user?.role === "player";
  const navItems = isPlayer ? PLAYER_NAV_ITEMS : GM_NAV_ITEMS;
  const updateAvailable = useUpdateAvailable();
  // 2.1 — серые пункты на пустой БД (badge 0 + muted + пояснение), но кликабельные:
  // создавать первую запись раздела надо там же, куда ведёт пункт, иначе вход
  // в пустой раздел запрещён и наполнить его неоткуда.
  // Списки — под ключами слоя, теми же, что у страниц разделов: созданное или
  // удалённое в разделе задевает список и сразу меняет счётчик в меню.
  const gm = user?.role === "gm";
  const localStorageAccess = ["127.0.0.1","localhost"].includes(window.location.hostname);
  const storages = useResource<{ activeId: string; storages: { id: string; name: string }[] }>(gm && localStorageAccess ? "/storages" : null).data;
  const activeStorageName = storages?.storages.find((s) => s.id === storages.activeId)?.name ?? null;
  const campaignsList = useResource<unknown[]>(gm ? "/campaigns" : null).data;
  const settingsList = useResource<unknown[]>(gm ? "/settings" : null).data;
  const playersList = useResource<unknown[]>(gm ? "/players" : null).data;
  const resourcesList = useResource<{total:number}>(gm ? "/resources/totals" : null).data;
  // Счётчик — книги именно библиотеки (PDF/Markdown из «Ресурсов», статьи,
  // тетради), а не только старые заметки мастерения: пункт меню ведёт в
  // /mastering, и загруженная туда книга должна его разблокировать.
  const libraryCatalog = useResource<{ total: number }>(gm ? "/book-library/books?limit=1" : null).data;
  const navCounts: Record<string, number | null | undefined> = {
    campaigns: campaignsList?.length,
    settings: settingsList?.length,
    players: playersList?.length,
    resources: resourcesList?.total,
    mastering: libraryCatalog?.total,
  };

  // Нижний список разделов: свои пункты роли плюс Boosty. Пункт уходит за
  // «О программе» и ведёт не в раздел, а в модалку подтверждения — внешняя
  // ссылка без явного согласия не открывается.
  const [boostyOpen, setBoostyOpen] = useState(false);
  const navBottomItems: NavItem[] = [
    ...(isPlayer ? PLAYER_NAV_BOTTOM_ITEMS : GM_NAV_BOTTOM_ITEMS),
    {
      label: "Boosty",
      icon: "boosty",
      onClick: () => setBoostyOpen(true),
    },
  ];

  // Пульт сессии swaps the main nav sidebar for a drag-and-drop preview
  // dock (see PreviewDock) instead — a GM running a live session gets a
  // place to keep creature/location previews visible instead of the app
  // nav they're not using mid-session.
  const { pathname, search, hash } = useLocation();
  const mediaParams = new URLSearchParams(search);
  const legacyPlaying = pathname === MEDIA_ROUTE && mediaParams.get("playing") === "1";
  const [playerOpen, setPlayerOpen] = useState(false);
  const mediaSection = pathname === MEDIA_ROUTE ? MEDIA_TABS.find(tab => tab.id === mediaTab(mediaParams.get("tab"))) : undefined;
  const mediaCrumbs = mediaSection ? [{ label: "Главная", to: "/" }, { label: "Медиатека", to: MEDIA_ROUTE }, { label: mediaSection.label }] : null;
  function closePlayer() {
    setPlayerOpen(false);
    if (legacyPlaying) {
      mediaParams.delete("playing");
      navigate({ pathname, search: mediaParams.toString(), hash }, { replace: true });
    }
  }
  const profileId = gm ? pathname.match(/^\/campaigns\/(\d+)$/)?.[1] : undefined;
  const profileCampaign = useEntity<CampaignDetail>("campaign", profileId ? Number(profileId) : null).data;
  const playerProfileId = profileCampaign?.role === "player" ? profileCampaign.id : null;
  const profileSelf = useResource<Player>(playerProfileId ? campaignPaths.selfPlayer() : null).data;
  const profileCharacters = useResource<Character[]>(playerProfileId ? campaignPaths.characters(playerProfileId) : null).data;
  const profileCharacter = profileCharacters?.find((c) => c.player_id === profileSelf?.id && statusOf(c) === "active");
  const workbookCrumbs = useWorkbookCrumbs(pathname);
  const cutsceneCrumbs = useCutsceneCrumbs(pathname, gm);
  const mode = workspaceMode(pathname, user?.role);
  const tool = gm && (/^\/(graph|workbooks)\//.test(pathname) || (pathname === "/canvas" && !!search));
  // Широкие реестры временно используют боковую панель инструментов.
  // Переход по прямой ссылке не меняет предпочтение для остальных страниц.
  const toolPanel = tool || (/^\/settings\/\d+\/?$/.test(pathname) &&
    ["География", "Хроника", "Население"].includes(new URLSearchParams(search).get("tab") ?? ""));
  const surface = tool || /^(\/maps(?:\/|$)|\/sessions\/\d+\/live)/.test(pathname) ? "tool"
    : /^\/(?:$|(?:settings|locations|campaigns|sessions|beings|adventures|artifacts|communities)\/\d+\/?$)/.test(pathname) ? "folio" : "desk";
  const isPdfReader = !isPlayer && /^\/resources\/[^/]+\/read\/?$/.test(pathname);
  const isMarkdownReader = !isPlayer && /^\/resources\/[^/]+\/markdown-file\/?$/.test(pathname);
  const isLivePult = mode === "session";
  const isMapWorkspace = mode === "maps";
  const [mapRail, setMapRail] = useState<HTMLDivElement | null>(null);
  const [mapPlacement, setMapPlacement] = useState<MapPlacementController | null>(null);
  const returnTo = useRef("/");
  useEffect(() => {
    if (!isMapWorkspace && !pathname.startsWith("/maps")) returnTo.current = pathname + search;
  }, [pathname, search, isMapWorkspace]);
  // Скрытые панели пульта не должны скрывать инструменты нового модуля.
  useEffect(() => {
    if (!isMapWorkspace) return;
    const flags = ["live-hide-dock", "live-hide-search"].filter((flag) => document.body.classList.contains(flag));
    document.body.classList.remove(...flags);
    return () => document.body.classList.add(...flags);
  }, [isMapWorkspace]);

  // Имена для крошек пульта: сессия из кэша слоя (её же читает сам пульт),
  // кампания — по campaign_id сессии. Хуки безусловны: вне пульта id null и
  // запросы просто не идут.
  const liveSessionId = (() => {
    const m = pathname.match(/^\/sessions\/(\d+)\/live$/);
    return m ? Number(m[1]) : null;
  })();
  const liveSession = useEntity<SessionDetail>("session", liveSessionId).data ?? null;
  const liveCampaign = useEntity<CampaignDetail>(
    "campaign",
    liveSession ? liveSession.campaign_id : null
  ).data ?? null;
  const liveCrumbs: LiveCrumbNames | null =
    liveSessionId == null
      ? null
      : {
          campaignId: liveSession?.campaign_id ?? liveCampaign?.id ?? null,
          campaignName:
            liveCampaign?.name ?? liveSession?.campaign_name ?? null,
          sessionId: liveSessionId,
          sessionName: liveSession ? sessionLabel(liveSession) : null,
        };

  // Below the .app-shell CSS breakpoint the nav and search panel become
  // off-canvas drawers (see index.css) instead of permanent grid columns —
  // these two toggle them. Desktop-width layouts ignore this state (no
  // toggle button renders there, and .open has no effect on a static column).
  const drawer = useMediaQuery("(max-width: 860px)");
  const [navOpen, setNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  useEffect(() => { setNavOpen(false); setSearchOpen(false); }, [pathname, search]);
  useEffect(() => isMapWorkspace ? onMapSearchRequest(() => setSearchOpen(true)) : undefined, [isMapWorkspace]);
  useEffect(() => {
    if ((!drawer && !isMapWorkspace) || (!navOpen && !searchOpen)) return;
    const previous = document.activeElement as HTMLElement | null;
    const panel = document.querySelector<HTMLElement>(searchOpen ? "#search-panel" : "#app-nav");
    const frame = requestAnimationFrame(() => {
      const field = panel?.querySelector<HTMLElement>(searchOpen ? ".search-input-wrap input" : "a");
      (field ?? panel?.querySelector<HTMLElement>("button"))?.focus();
    });
    function cycle(e: KeyboardEvent) {
      if (e.key !== "Tab" || !panel || !panel.contains(document.activeElement)) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>("a[href],button:enabled,input:enabled,select:enabled,textarea:enabled,[tabindex='0']"))
        .filter(el => el.getClientRects().length && el.tabIndex >= 0);
      if (document.activeElement === items[e.shiftKey ? 0 : items.length - 1]) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
    }
    document.addEventListener("keydown", cycle);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", cycle);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [drawer, isMapWorkspace, searchOpen, navOpen]);
  useEffect(() => {
    if (!isMapWorkspace && !drawer) return;
    const onKey = (event: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey ||
        active?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active?.tagName ?? "")) return;
      event.preventDefault();
      // Closed: opening focuses the field (effect above); open: focus it now.
      setSearchOpen(true);
      document.querySelector<HTMLInputElement>("#search-panel input")?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isMapWorkspace, drawer]);

  const navigate = useNavigate();
  const cockpitId = useNearestSessionCockpitId();

  // Flanking slots around the raised center button — see MobileBottomNav's
  // comment for the symmetric 2+center+2 / 1+center+1 split. GM's old
  // leftmost slot ("Сессия") is "Главная"; the player's slots are Дневники
  // (left) and Персонажи (right): от приложения до дневника и чарника —
  // один тап, создание — там же. Кабинет остаётся в шторке.
  const bottomNavLeft: BottomNavItem[] = isPlayer
    ? [{ key: "diaries", label: "Дневники", icon: "campaigns", to: "/campaigns" }]
    : [
        { key: "home", label: "Главная", icon: "home", to: "/" },
        { key: "library", label: "Обзор", icon: "library", to: "/library" },
      ];
  const bottomNavRight: BottomNavItem[] = isPlayer
    ? [{ key: "sheets", label: "Персонажи", icon: "card", to: "/sheets" }]
    : [
        { key: "players", label: "Игроки", icon: "players", to: "/players" },
      ];

  // Contextual action offered in the quick-access sheet: for the GM, jump to
  // (or start) the nearest upcoming session's live cockpit — a real one-tap
  // shortcut, not a token action. No equally clear candidate exists for the
  // player role across arbitrary screens, so the sheet just omits this slot
  // there rather than inventing a weak one (per ticket 13's guidance).
  const contextualAction: QuickAccessContextualAction | null =
    !isPlayer && cockpitId
      ? {
          label: "Начать сессию",
          icon: "navCockpit",
          onClick: () => navigate(`/sessions/${cockpitId}/live`),
        }
      : null;

  useEffect(() => {
    if (!navOpen && !searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setNavOpen(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen, searchOpen]);

  const [playerHidden, setPlayerHidden] = useState(() => {
    try { return localStorage.getItem("playerHidden") === "1"; } catch { return false; }
  });
  const [panelsHidden, setPanelsHidden] = useState(false);
  // У Пульта собственные панели. F4 по-прежнему возвращает общие инструменты.
  const [pultMinimal, setPultMinimal] = useState(true);
  useEffect(() => {
    const toggle = () => setPultMinimal(value => !value);
    window.addEventListener("soyman:pult-tools", toggle);
    return () => window.removeEventListener("soyman:pult-tools", toggle);
  }, []);
  // Узкое меню — только значки, подпись язычком (гриллинг 2026-10-23, Q13–Q15).
  // По умолчанию развёрнуто: новичку нужны подписи. Удобство одного места.
  const [rails, setRails] = useState(() => {
    try {
      return {
        desk: localStorage.getItem("soyman:nav:desk:" + localProfile) === "1",
        tool: localStorage.getItem("soyman:nav:tool:" + localProfile) !== "0",
      };
    } catch { return { desk: false, tool: true }; }
  });
  const railKey = tool ? "tool" : "desk";
  const navNarrow = rails[railKey];
  const setLeft = useCallback((value: boolean) => {
    try { localStorage.setItem("soyman:nav:" + railKey + ":" + localProfile, value ? "1" : "0"); } catch { /* только это окно */ }
    setRails(prev => ({ ...prev, [railKey]: value }));
  }, [railKey]);
  const navTip = useRailTip(navNarrow, "right");

  // Глобальные хоткеи — независимы от раскладки (code + key).
  // [ / Х — левая панель, ] / Ъ — правая, Ctrl+\ и F4 — обе. Панели сворачиваются
  // до значков; у Пульта и карт узкого вида нет (Q12′) — там они прячутся целиком.
  useEffect(() => {
    const narrowable = !isLivePult && !isMapWorkspace;

    // Обе разом: если хоть одна развёрнута — свернуть обе, иначе развернуть.
    // Правая хранит флаг сама (sideLayout), её состояние читаем оттуда.
    const toggleBoth = () => {
      const narrow = !(navNarrow && panelNarrow(loadSideLayout(), toolPanel));
      setLeft(narrow);
      window.dispatchEvent(new CustomEvent(SIDE_NARROW_EVENT, { detail: narrow }));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F4" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        if (e.repeat) return;
        if (narrowable) toggleBoth();
        else if (isLivePult) setPultMinimal((hidden) => !hidden);
        else setPanelsHidden((hidden) => !hidden);
        return;
      }
      if (isMapWorkspace) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      const ae = document.activeElement as HTMLElement | null;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ae?.isContentEditable) return;
      const k = e.key.toLowerCase();
      const isLeft = e.code === "BracketLeft" || k === "[" || k === "х";
      const isRight = e.code === "BracketRight" || k === "]" || k === "ъ";
      const isSlash = e.code === "Backslash" || k === "\\" || k === "|" || e.code === "IntlBackslash";
      // Не мешаем системным Ctrl+K, Ctrl+S, Ctrl+Z и т.д. — для скобок требуем без Ctrl/Meta/Alt
      if (isLeft && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (isLivePult) { setPultMinimal(false); document.body.classList.toggle("live-hide-dock"); }
        else setLeft(!navNarrow);
      } else if (isRight && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (isLivePult) { setPultMinimal(false); document.body.classList.toggle("live-hide-search"); }
        else window.dispatchEvent(new CustomEvent(SIDE_NARROW_EVENT));
      } else if (isSlash && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (!isLivePult) return toggleBoth();
        const hide = !(document.body.classList.contains("live-hide-search") && document.body.classList.contains("live-hide-dock"));
        document.body.classList.toggle("live-hide-search", hide);
        document.body.classList.toggle("live-hide-dock", hide);
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true } as any);
  }, [isMapWorkspace, isLivePult, navNarrow, toolPanel, setLeft]);

  // Alt+F1 — на главную, Alt+F2 — показать/скрыть нижний плеер, Alt+F3 — свернуть/развернуть все <details>
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key !== "F1" && e.key !== "F2" && e.key !== "F3") return;
      const ae = document.activeElement as HTMLElement | null;
      const tag = ae?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ae?.isContentEditable) return;
      if (e.key === "F1") {
        e.preventDefault();
        navigate("/");
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        setPlayerHidden((v) => {
          const nv = !v;
          try { localStorage.setItem("playerHidden", nv ? "1" : "0"); } catch {}
          return nv;
        });
        return;
      }
      if (e.key === "F3") {
        e.preventDefault();
        const nodes = document.querySelectorAll<HTMLDetailsElement>(".app-content details");
        if (nodes.length === 0) return;
        const openCount = [...nodes].filter((d) => d.open).length;
        const shouldOpen = openCount < nodes.length / 2;
        nodes.forEach((d) => {
          d.open = shouldOpen;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  return (
    // Движок пульта звука живёт здесь, а не в main.tsx: окно самого пульта
    // рендерится ВНЕ AppShell, и звук в нём заводиться не должен — иначе
    // каналы играли бы в двух окнах сразу (см. sound/engine.tsx).
    <NavigationHistoryProvider>
    <SoundEngineProvider>
    <CutscenePlayer />
    {/* Провайдер обнимает и страницу, и панель поиска с мешком: зоны приёма
        живут на странице, а кнопка «Выгрузить» — в мешке. */}
    <UnloadTargetsProvider>
    {/* Тост «Отменить» живёт здесь, а не на странице: удаление сессии,
        кампании или персонажа уводит с неё, и тост, нарисованный самой
        страницей, уходил вместе с ней. */}
    <UndoDeleteProvider>
    <MapWorkspaceContext.Provider value={isMapWorkspace ? { rail: mapRail, placement: mapPlacement, setPlacement: setMapPlacement } : null}>
    <div className={`app-shell${isPdfReader ? " app-shell-pdf" : ""}${isMarkdownReader ? " app-shell-markdown" : ""}${isLivePult ? " app-shell-live" : ""}${isMapWorkspace ? " app-shell-maps" : ""}${(isLivePult ? pultMinimal : panelsHidden && isMapWorkspace) ? " app-shell-panels-hidden" : ""}`} data-workspace={mode} data-role={user?.role} data-surface={surface}>
      <div className="mobile-topbar">
        <button className="mobile-topbar-button" onClick={() => setNavOpen(true)} aria-label="Меню" aria-expanded={navOpen} aria-controls="app-nav">
          <NavIcon name="menu" />
        </button>
        <img src={brandMascot} alt="SoyMan" className="mobile-topbar-logo" />
        {gm && drawer && !isMapWorkspace && <WorkTabs />}
        {/* Плеер toggle used to live here too — it's now one of the bottom
            nav's own buttons (see bottomNavItems above), so this row is just
            search. */}
        <button className="mobile-topbar-button" onClick={() => setSearchOpen(true)} aria-label="Поиск" aria-expanded={searchOpen} aria-controls="search-panel">
          <NavIcon name="search" />
        </button>
      </div>
      {navOpen && (
        <div
          className="mobile-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
        />
      )}
      {searchOpen && (
        <div
          className="mobile-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setSearchOpen(false)}
        />
      )}
      {isMapWorkspace ? (
        <MapWorkspaceRail returnTo={returnTo.current} setRail={setMapRail} searchOpen={searchOpen} onSearch={() => setSearchOpen((open) => !open)} />
      ) : isLivePult ? (
        <PreviewDock open={navOpen} inert={drawer && !navOpen} />
      ) : userLoading ? (
        <nav id="app-nav" inert={drawer && !navOpen} className={`app-nav${navOpen ? " open" : ""}`} aria-busy="true" aria-label="Загрузка навигации">
          <div className="brand-logo" style={{ height: 48, background: "var(--bg-elevated)", borderRadius: "var(--card-radius)", opacity: 0.5 }} />
          <div className="stack" style={{ gap: 6, marginTop: 12 }}>
            <div className="card" style={{ height: 36, opacity: 0.35 }} />
            <div className="card" style={{ height: 36, opacity: 0.3 }} />
            <div className="card" style={{ height: 36, opacity: 0.25 }} />
            <div className="card" style={{ height: 36, opacity: 0.2 }} />
            <div className="card" style={{ height: 36, opacity: 0.15 }} />
          </div>
        </nav>
      ) : (
        <nav id="app-nav" inert={drawer && !navOpen} className={`app-nav${navOpen ? " open" : ""}${navNarrow ? " is-narrow" : ""}`} {...navTip.handlers}>
          <ParticleField count={2} className="header-particles" />
          <span className="brand-logo work-logo"><img src={brandMascot} alt="" /><span>SoyMan<small>{isPlayer ? "Игрок" : "Мастер"}</small></span></span>
          <img src={brandMascot} alt="SoyMan" className="brand-mascot" />
          {navItems.map((item) => {
            const key = item.to?.replace(/^\//, "") ?? "";
            const cnt = navCounts[key];
            const isEmpty = cnt === 0;
            // Пустой раздел не гасится насмерть: серый пункт остаётся ссылкой.
            // Раньше это был <span>, но тогда в пустую «Библиотеку» нельзя было
            // войти и загрузить первую книгу, в «Игроков» — завести первого
            // игрока: раздел, который наполняют изнутри, сам себя запирал.
            const emptyLabel = isEmpty ? (NAV_EMPTY_HINT[key] ?? "Пока пусто") : undefined;
            return (
              <NavLink
                key={item.to}
                data-group={item.to === "/canvas" || item.to === "/mastering" || undefined}
                to={item.to!}
                end={item.end}
                className={({ isActive }) => [isActive ? "active" : "", isEmpty && !isActive ? "nav-empty" : ""].filter(Boolean).join(" ")}
                onClick={() => setNavOpen(false)}
                title={navNarrow ? undefined : emptyLabel}
                data-tip={emptyLabel ? `${item.label} — ${emptyLabel}` : undefined}
              >
                <NavIcon name={item.icon} />
                {item.label}
                {isEmpty && <span className="badge tag nav-empty-count">0</span>}
              </NavLink>
            );
          })}
          <div className="nav-bottom">
            <ParticleField count={1} className="footer-particles" />
            {navBottomItems.map((item) =>
              item.onClick ? (
                <button
                  key={item.label}
                  type="button"
                  className="nav-bottom-button nav-bottom-external"
                  onClick={item.onClick}
                >
                  <NavIcon name={item.icon} />
                  {item.label}
                </button>
              ) : (
                <NavLink
                  key={item.to}
                  to={item.to!}
                  className={({ isActive }) => (isActive ? "active" : "")}
                  onClick={() => setNavOpen(false)}
                >
                  <NavIcon name={item.icon} />
                  {item.label}
                  {/* Блок «Обновления» ушёл с главной в настройки; точка — всё,
                      что от него осталось снаружи. Появляется, только когда
                      обновление действительно есть. */}
                  {item.to === "/storages" && updateAvailable && (
                    <span className="nav-dot" title="Доступно обновление" aria-label="Доступно обновление" />
                  )}
                </NavLink>
              )
            )}
            {!isPlayer && localStorageAccess && <BackupButton />}
            <NewWindowButton />
            <LogoutButton username={user?.username} />
            <button
              type="button"
              className="nav-bottom-button nav-narrow-toggle"
              onClick={() => setLeft(!navNarrow)}
              aria-pressed={navNarrow}
              data-tip="Развернуть меню"
            >
              <NavIcon name="chevron" />
              Свернуть меню
            </button>
          </div>
          {navTip.node}
        </nav>
      )}
      <main tabIndex={-1} className={`app-content${userLoading ? "" : isPlayer ? "" : " has-player"}`}>
        {!userLoading && !isPlayer && <RehearsalStrip />}
        {!drawer && !isMapWorkspace && !isPdfReader && !isMarkdownReader && (
          <div className="desk-bar">
            {gm && <WorkTabs />}
            <NavWidget />
          </div>
        )}
        {/* У листа персонажа своя полноэкранная полоса, у редактора карты —
            крошки с названием карты. Общие крошки там дублировали бы шапку. */}
        {!userLoading &&
          !isMapWorkspace &&
          !isPdfReader &&
          !isMarkdownReader &&
          !/^\/sessions\/\d+\/live\/panel\/\w+/.test(pathname) &&
          !/^\/characters\/\d+\/sheet$/.test(pathname) &&
          !/^\/maps\/\d+$/.test(pathname) && (
          // На карточке сущности (EntityPage) крошки рисует сама карточка — с
          // именем, а не номером. Строка оболочки там прячется в CSS
          // (`.shell-crumbs`), иначе крошек две (F-50, решение 2026-09-18).
          <div className="shell-crumbs" style={{ marginBottom: pathname === "/" ? 8 : 16, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div className="shell-crumbs__trail">
              <Breadcrumbs items={mediaCrumbs ?? cutsceneCrumbs ?? workbookCrumbs ?? buildCrumbs(pathname, !!isPlayer, liveCrumbs)} />
            </div>
            {!isPlayer && (playerProfileId || activeStorageName) && !isLivePult && (
              <span className="muted shell-crumbs__storage" title={playerProfileId ? "Роль в кампании" : "Активное хранилище"}>
                {playerProfileId ? `я игрок${profileCharacter ? ` · ${profileCharacter.character_name}` : ""}` : activeStorageName}
              </span>
            )}
            {/* «Сбросить раскладку» пульта — в «⋯» его верхней строки (Q11). */}
          </div>
        )}
        {user && <Outlet />}
      </main>
      <div id="search-panel" inert={drawer && !searchOpen && !isMapWorkspace} className={`search-panel-slot${searchOpen ? " open" : ""}`}>
        {drawer && searchOpen && !isMapWorkspace && <button className="work-close" onClick={() => setSearchOpen(false)}>Закрыть поиск</button>}
        {isMapWorkspace && <button type="button" className="map-workspace-search-tab" aria-controls="search-panel" aria-expanded={false} onClick={() => setSearchOpen(true)}>Поиск и мешок</button>}
        {isMapWorkspace && <button type="button" className="map-workspace-search-close" aria-label="Закрыть поиск и мешок" onClick={() => setSearchOpen(false)}><NavIcon name="close" /></button>}
        <SearchPanel tool={toolPanel} revealed={searchOpen} workspace={isMapWorkspace} onNavigate={() => {
          setSearchOpen(false);
          requestAnimationFrame(() => document.querySelector<HTMLElement>("main.app-content")?.focus({ preventScroll: true }));
        }} />
      </div>
      {/* Players never had a reason to control music — only the GM runs the
          session soundtrack. The full bar is desktop-only (hidden on mobile
          via CSS, see index.css); mobile gets MiniPlayerBar below instead —
          a small "now playing" capsule that only exists while something is
          actually playing, tapping it opens the transport sheet. */}
      {!userLoading && !isPlayer && !playerHidden && (
        <div className="audio-player-slot">
          <AudioPlayerBar extras={<SoundBarExtras />} empty={<SoundSetEmpty />} />
        </div>
      )}
      {!userLoading && !isPlayer && !playerHidden && <MiniPlayerBar onOpen={() => setPlayerOpen(true)} />}
      {!userLoading && !isPlayer && (playerOpen || legacyPlaying) && <Suspense fallback={null}><NowPlayingSheet onClose={closePlayer} /></Suspense>}
      {!userLoading && (
        <MobileBottomNav
          leftItems={bottomNavLeft}
          rightItems={bottomNavRight}
          onCenterClick={() => setQuickOpen((open) => !open)}
        />
      )}
      <MobileQuickAccess
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        contextualAction={contextualAction}
        showCharacters={!!isPlayer && !userLoading}
      />
      {boostyOpen && (
        <ExternalLinkConfirmModal
          title="Поддержать проект"
          message="Откроется в вашем браузере. SoyMan продолжит работу в этом окне."
          confirmLabel="Да, конечно"
          cancelLabel="Пожалуй, нет"
          icon="boosty"
          onClose={() => setBoostyOpen(false)}
          onConfirm={() => {
            setBoostyOpen(false);
            openExternalLink(BOOSTY_URL);
          }}
        />
      )}
    </div>
    </MapWorkspaceContext.Provider>
    </UndoDeleteProvider>
    </UnloadTargetsProvider>
    </SoundEngineProvider>
    </NavigationHistoryProvider>
  );
}
