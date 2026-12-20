import { WorkStyleSettings } from "../layout/WorkStyleSettings";
import { ProfileAccess } from "../components/ProfileAccess";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAfterWrite, useResource, write } from "../data/hooks";
import { notifyDataChanged } from "../dataSync";
import { useConfirm } from "../hooks/useConfirm";
import { safeGetItem, safeSetItem } from "../utils/safeStorage";
import { ModulesTab } from "../components/ModulesTab";
import { WebCaptureSettings } from "../components/WebCaptureSettings";
import { UpdateChecker } from "../components/UpdateChecker";
import { DatabaseSizeCard } from "../components/DatabaseSizeCard";
import { hasElectronAPI, isPathSafeForExplorer } from "../electronApi";
import { NavIcon } from "../components/NavIcons";
import { SectionHeading } from "../components/SectionHeading";
import { PageFrame } from "../components/PageFrame";
import { EmptyState } from "../components/EmptyState";
import type { AppSettings, StorageProfile } from "../types";
import {
  BUILTIN_THEMES, applyTheme, findTheme, loadThemePrefs,
  saveThemePrefs, DEFAULT_CARD_RADIUS, loadRadiusOverride, saveRadiusOverride,
  loadCardBorders, saveCardBorders,
} from "../themes";
import { IMAGE_ACCEPT, IMAGE_HINT } from "../imageUpload";
import { useImageCrop } from "../hooks/useImageCrop";
import { loadImageTreatment, saveImageTreatment } from "../imagePrefs";
import { loadHideFinance, saveHideFinance } from "../financePrivacy";
import { SEARCH_ENGINES, loadSearchEngine, saveSearchEngine, type SearchEngineId } from "../searchEngine";
import { loadBagSize, saveBagSize, MIN_BAG_SIZE, MAX_BAG_SIZE } from "../bag";
import { loadUseEpithets, saveUseEpithets } from "../initiativeTrackerPrefs";
import { loadPultFinishAction, savePultFinishAction, type PultFinishAction } from "../pultPrefs";
import {
  DND_ABILITY_PRIMARY_OPTIONS, DND_DISTANCE_UNIT_OPTIONS, DND_SKILL_SORT_OPTIONS, DND_WEIGHT_UNIT_OPTIONS,
  loadDndPrefs, saveDndPrefs,
  type DndAbilityPrimary, type DndDistanceUnit, type DndSkillSortMode, type DndWeightUnit,
} from "../dndPrefs";
import { CURSOR_SETS, applyCursorSet, loadCursorSet, type CursorSetId, type CursorSetInfo } from "../cursorSets";

function loadSectionOpen(key: string, fallback: boolean): boolean {
  const v = safeGetItem(`storagesSectionOpen_${key}`);
  return v == null ? fallback : v === "1";
}
function saveSectionOpen(key: string, open: boolean) {
  safeSetItem(`storagesSectionOpen_${key}`, open ? "1" : "0");
}

const NO_STORAGES: StorageProfile[] = [];

export function StoragesSettingsPage() {
  const location = useLocation() as { state?: { fromAppearance?: boolean } };
  const fromAppearance = location.state?.fromAppearance === true;
  const [confirmDialog, confirm] = useConfirm();
  const afterWrite = useAfterWrite();
  const localStorageAccess = ["127.0.0.1","localhost"].includes(window.location.hostname);
  const storagesData = useResource<{ activeId: string; storages: StorageProfile[] }>(localStorageAccess ? "/storages" : null).data;
  const activeId = storagesData?.activeId ?? "";
  const storages = storagesData?.storages ?? NO_STORAGES;
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [toast, setToast] = useState("");

  // Appearance state moved from AppearanceSettingsPage
  const [prefs, setPrefs] = useState(loadThemePrefs());
  const [radius, setRadius] = useState(() => loadRadiusOverride() ?? DEFAULT_CARD_RADIUS);
  const [cardBorders, setCardBorders] = useState(loadCardBorders);
  const [imageTreatment, setImageTreatment] = useState(loadImageTreatment);
  const appSettings = useResource<AppSettings>("/app-settings").data ?? null;
  const [uploadingHomeBg, setUploadingHomeBg] = useState(false);
  const [hideFinance, setHideFinance] = useState(loadHideFinance);
  const [searchEngine, setSearchEngine] = useState(() => loadSearchEngine().id);
  const [bagSize, setBagSize] = useState(loadBagSize);
  const [useEpithets, setUseEpithets] = useState(loadUseEpithets);
  const [dndPrefs, setDndPrefs] = useState(loadDndPrefs());
  const [cursorSet, setCursorSet] = useState<CursorSetId>(loadCursorSet);

  const [fadeDraft, setFadeDraft] = useState("0");
  const fadeSaveRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const errorTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (fadeSaveRef.current) window.clearTimeout(fadeSaveRef.current);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
  }, []);

  // persist open for res-groups
  const [bgOpen, setBgOpen] = useState(() => loadSectionOpen("bg", true));
  const [themesOpen, setThemesOpen] = useState(() => loadSectionOpen("themes", true));
  const [cursorsOpen, setCursorsOpen] = useState(() => loadSectionOpen("cursors", true));
  const [privacyOpen, setPrivacyOpen] = useState(() => loadSectionOpen("privacy", false));
  const [bagOpen, setBagOpen] = useState(() => loadSectionOpen("bag", false));
  const [dndOpen, setDndOpen] = useState(() => loadSectionOpen("dnd", true));
  const [pultOpen, setPultOpen] = useState(() => loadSectionOpen("pult", false));

  const [importDragOver, setImportDragOver] = useState(false);


  // Поле затухания берёт значение с сервера при загрузке и после сохранения.
  const fadeMs = appSettings?.fade_duration_ms;
  useEffect(() => {
    if (fadeMs != null) setFadeDraft(String(Math.round(fadeMs / 1000)));
  }, [fadeMs]);
  // Фон главной, затухание — общие настройки приложения: их читают главная,
  // фон разделов и звук.
  function refreshAppSettings() {
    afterWrite([{ path: "/app-settings" }]);
  }
  useEffect(() => {
    applyTheme(findTheme(prefs.themeId));
  }, [prefs.themeId]);
  function selectTheme(themeId: string) {
    const next = { ...prefs, themeId };
    setPrefs(next);
    saveThemePrefs(next);
  }
  function changeRadius(px: number) {
    setRadius(px);
    saveRadiusOverride(px === DEFAULT_CARD_RADIUS ? null : px);
    applyTheme(findTheme(prefs.themeId));
  }
  function changeCardBorders(on: boolean) {
    setCardBorders(on);
    saveCardBorders(on);
    applyTheme(findTheme(prefs.themeId));
  }
  function changeHideFinance(hide: boolean) {
    setHideFinance(hide);
    saveHideFinance(hide);
  }
  function changeBagSize(size: number) {
    const clamped = Math.min(MAX_BAG_SIZE, Math.max(MIN_BAG_SIZE, size));
    setBagSize(clamped);
    saveBagSize(clamped);
  }
  function changeUseEpithets(use: boolean) {
    setUseEpithets(use);
    saveUseEpithets(use);
  }
  function changeDndAbilityPrimary(mode: DndAbilityPrimary) {
    const next = { ...dndPrefs, abilityPrimary: mode };
    setDndPrefs(next);
    saveDndPrefs(next);
  }
  function changeDndSkillSort(mode: DndSkillSortMode) {
    const next = { ...dndPrefs, skillSortMode: mode };
    setDndPrefs(next);
    saveDndPrefs(next);
  }
  function changeDndDistanceUnit(unit: DndDistanceUnit) {
    const next = { ...dndPrefs, distanceUnit: unit };
    setDndPrefs(next);
    saveDndPrefs(next);
  }
  function changeDndWeightUnit(unit: DndWeightUnit) {
    const next = { ...dndPrefs, weightUnit: unit };
    setDndPrefs(next);
    saveDndPrefs(next);
  }
  function changeCursorSet(id: CursorSetId) {
    setCursorSet(id);
    applyCursorSet(id);
  }
  function renderCursorSetButton(s: CursorSetInfo) {
    const selected = s.id === cursorSet;
    return (
      <button
        key={s.id}
        type="button"
        role="radio"
        aria-checked={selected}
        className={`cursor-set-btn${selected ? " is-selected" : ""}`}
        onClick={() => changeCursorSet(s.id)}
      >
        {s.preview ? (
          <img src={s.preview} alt="" aria-hidden="true" draggable={false} />
        ) : (
          <span className="cursor-set-system-mark" aria-hidden="true">➤</span>
        )}
        <span>{s.label}{selected ? " · выбран" : ""}</span>
      </button>
    );
  }
  async function uploadHomeBackground(file: File | null) {
    if (!file) return;
    setUploadingHomeBg(true);
    try {
      const form = new FormData();
      form.append("file", file);
      await write.post("/app-settings/home-background", form, { timeoutMs: 120_000 });
      refreshAppSettings();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      showError(e instanceof Error ? e.message.slice(0, 200) : "Не удалось загрузить фон");
    } finally {
      setUploadingHomeBg(false);
    }
  }
  const homeBgCrop = useImageCrop("background", uploadHomeBackground);
  async function removeHomeBackground() {
    try {
      await write.del("/app-settings/home-background");
      refreshAppSettings();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      // Раньше отказ пропадал молча.
      showError(e instanceof Error ? e.message.slice(0, 200) : "Не удалось убрать фон");
    }
  }

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(""), 1800);
  }
  function showError(msg: string, ttlMs = 3000) {
    setError(msg);
    if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
    if (ttlMs > 0) errorTimerRef.current = window.setTimeout(() => setError(""), ttlMs);
  }

  function scheduleFadeSave(val: string) {
    const seconds = Math.max(0, Number(val) || 0);
    if (fadeSaveRef.current) window.clearTimeout(fadeSaveRef.current);
    fadeSaveRef.current = window.setTimeout(async () => {
      try {
        await write.put("/app-settings/fade-duration", { fade_duration_ms: seconds * 1000 });
        refreshAppSettings();
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          showError("Не удалось сохранить затухание");
        }
      }
    }, 600);
  }
  async function saveFadeDurationNow(val: string) {
    const seconds = Math.max(0, Number(val) || 0);
    if (fadeSaveRef.current) window.clearTimeout(fadeSaveRef.current);
    try {
      await write.put("/app-settings/fade-duration", { fade_duration_ms: seconds * 1000 });
    } catch {
      // Раньше отказ был молчаливым unhandled rejection.
      showError("Не удалось сохранить затухание");
      return;
    }
    showToast("Сохранено");
    refreshAppSettings();
  }

  const [newName, setNewName] = useState("");
  const [newFolder, setNewFolder] = useState("");
  const [creating, setCreating] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [renamingSaving, setRenamingSaving] = useState(false);

  const [importName, setImportName] = useState("");
  const [importFolder, setImportFolder] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Список хранилищ и размер файла базы (он под тем же путём).
  function refresh() {
    afterWrite([{ path: "/storages" }]);
  }

  async function pickNewFolder() {
    if (!hasElectronAPI()) return;
    const picked = await window.electronAPI!.pickFolder();
    if (picked) setNewFolder(picked);
  }
  async function pickImportFolder() {
    if (!hasElectronAPI()) return;
    const picked = await window.electronAPI!.pickFolder();
    if (picked) setImportFolder(picked);
  }

  async function createStorage() {
    if (creating) return;
    if (!newName.trim() || !newFolder.trim()) {
      showError("Укажи название и путь", 2500);
      return;
    }
    setCreating(true);
    setError("");
    try {
      await write.post("/storages", { name: newName, folderPath: newFolder });
      setNewName("");
      setNewFolder("");
      refresh();
      showToast("Хранилище создано");
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      const msg = e instanceof Error ? e.message : "Не удалось создать хранилище";
      setError(msg.slice(0, 200));
    } finally {
      setCreating(false);
    }
  }

  async function activate(id: string) {
    if (activatingId || removingId || creating || importing) return;
    const target = storages.find((s) => s.id === id);
    const preview = target ? `«${target.name}»\n${target.vaultRoot}` : id;
    const ok = await confirm({
      title: "Переключить хранилище?",
      message: `Активировать ${preview}\n\nПриложение перезагрузится. Потребуется войти в выбранное хранилище. Доступ по LAN отключится. Несохранённые черновики в других вкладках могут потеряться.`,
      confirmLabel: "Переключить",
      cancelLabel: "Отмена",
      danger: true,
    });
    if (!ok) return;
    setActivatingId(id);
    setError("");
    try {
      await write.post(`/storages/${id}/activate`);
      notifyDataChanged();
      window.location.reload();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof Error ? e.message.slice(0, 200) : "Не удалось переключить хранилище");
    } finally {
      setActivatingId(null);
    }
  }

  async function remove(id: string) {
    if (activatingId || removingId || creating || importing) return;
    const ok = await confirm({ title: "Убрать хранилище?", message: "Убрать хранилище из списка? Сами файлы на диске не удаляются.", confirmLabel: "Убрать", cancelLabel: "Отмена" });
    if (!ok) return;
    setRemovingId(id);
    setError("");
    try {
      await write.del(`/storages/${id}`);
      refresh();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof Error ? e.message.slice(0, 200) : "Не удалось убрать хранилище");
    } finally {
      setRemovingId(null);
    }
  }

  async function saveRename() {
    if (renamingSaving) return;
    if (!renamingId || !renameDraft.trim()) {
      showError("Название не может быть пустым", 1500);
      return;
    }
    setRenamingSaving(true);
    try {
      await write.put(`/storages/${renamingId}`, { name: renameDraft.trim() });
      setRenamingId(null);
      setError("");
      refresh();
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      showError(e instanceof Error ? e.message.slice(0, 200) : "Не удалось переименовать", 2500);
    } finally {
      setRenamingSaving(false);
    }
  }

  type Counts = { campaigns: number; sessions: number; players: number; accounts: number };
  type ImportSummary = { current: Counts; restored: Counts; files: number; verified: boolean };
  const [comparison, setComparison] = useState<{ name: string; summary: ImportSummary } | null>(null);
  const describeCounts = (c: Counts) =>
    ["Кампании " + c.campaigns, "Сессии " + c.sessions, "Игроки " + c.players, "Учётные записи " + c.accounts].join(" · ");

  async function importBackup() {
    if (!importFile || !importName.trim() || !importFolder.trim()) {
      showError("Укажи название, папку и zip", 2500);
      return;
    }
    if (!importFile.name.toLowerCase().endsWith(".zip")) {
      showError("Нужен .zip бэкапа (app.db + RPG-Vault)", 2500);
      return;
    }
    setImporting(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", importFile);
      form.append("name", importName);
      form.append("folderPath", importFolder);
      setComparison(null);
      const restored = await write.post<{ name: string; summary: ImportSummary }>("/storages/import-backup", form, { timeoutMs: 600_000 });
      if (restored.summary) setComparison(restored);
      setImportName("");
      setImportFolder("");
      setImportFile(null);
      refresh();
      showToast("Импортировано");
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      showError(e instanceof Error ? e.message.slice(0, 200) : "Не удалось импортировать бэкап");
    } finally {
      setImporting(false);
    }
  }

  function onImportDrop(e: React.DragEvent) {
    e.preventDefault();
    setImportDragOver(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".zip")) {
      showError("Перетащи .zip бэкапа", 2500);
      return;
    }
    setImportFile(file);
  }

  async function openInExplorer(path: string) {
    if (!isPathSafeForExplorer(path)) {
      showToast("Недопустимый путь");
      return;
    }
    if (hasElectronAPI() && window.electronAPI?.showInExplorer) {
      const r = await window.electronAPI.showInExplorer(path);
      if (!r.ok) showToast(r.error ?? "Не удалось открыть папку");
      return;
    }
    if (hasElectronAPI() && window.electronAPI?.openPath) {
      const r = await window.electronAPI.openPath(path);
      if (!r.ok) showToast(r.error ?? "Не удалось открыть");
      return;
    }
    navigator.clipboard.writeText(path).then(() => {
      showToast("Путь скопирован");
    }).catch(() => {
      showToast("Не удалось скопировать");
    });
  }

  const filtered = useMemo(() => storages.filter((s) => {
    if (!q.trim()) return true;
    const qq = q.toLowerCase();
    return s.name.toLowerCase().includes(qq) || s.vaultRoot.toLowerCase().includes(qq);
  }), [storages, q]);
  const hasElectron = useMemo(() => hasElectronAPI(), []);

  // activeTab внизу намеренно: перенос наверх сдвинул бы индексы хуков и
  // сломал бы сохраненное состояние у существующих пользователей до перезагрузки.
  const [activeTab, setActiveTab] = useState(() => {
    const v = safeGetItem("storagesActiveTab") || "interface";
    // "pult" снова живая вкладка — настройки пульта вернулись отдельно от
    // «Интерфейса», где они терялись среди тем и скруглений.
    return v === "links" ? "interface" : v;
  });
  useEffect(() => {
    safeSetItem("storagesActiveTab", activeTab);
  }, [activeTab]);
  const [pultFinish, setPultFinish] = useState<PultFinishAction>(loadPultFinishAction);
  // Фаза 4: перетаскивание zip вне зоны не должно открывать файл в браузере
  useEffect(() => {
    if (activeTab !== "store") return;
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [activeTab]);

  // Предупреждение перед перезагрузкой если есть черновики
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (newName.trim() || newFolder.trim() || renameDraft.trim() || importName.trim() || importFolder.trim() || renamingId) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [newName, newFolder, renameDraft, importName, importFolder, renamingId]);

  return (
    <PageFrame section="storages" title="Настройки" className="storages-page">
      {confirmDialog}
      {fromAppearance && (
        <div className="card" role="status" style={{ borderLeft: "1px solid var(--accent)", background: "var(--paper-2)" }}>
          <span style={{ fontWeight: 600 }}>Внешний вид переехал в Настройки → Интерфейс</span>
          <div className="muted" style={{ marginTop: 4 }}>Старая закладка <code>/appearance</code> теперь здесь. Темы, скругление и обработка изображений — во вкладке «Интерфейс».</div>
        </div>
      )}
      {toast && (
        <div className="settings-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
      {error && <div id="storage-error" className="backup-info error" role="alert">{error}</div>}

      {/* каркас в обход намеренно — страница не карточка сущности: свой вид, каркас для него ещё не построен */}
      <div className="tabs" role="tablist" aria-label="Разделы настроек">
        <button role="tab" aria-selected={activeTab === "interface"} className={activeTab === "interface" ? "active" : ""} onClick={() => setActiveTab("interface")}>
          Интерфейс
        </button>
        <button role="tab" aria-selected={activeTab === "store"} className={activeTab === "store" ? "active" : ""} onClick={() => setActiveTab("store")}>
          Хранилище
        </button>
        <button role="tab" aria-selected={activeTab === "modules"} className={activeTab === "modules" ? "active" : ""} onClick={() => setActiveTab("modules")}>
          Модули
        </button>
        <button role="tab" aria-selected={activeTab === "systems"} className={activeTab === "systems" ? "active" : ""} onClick={() => setActiveTab("systems")}>
          Системы
        </button>
        <button role="tab" aria-selected={activeTab === "player"} className={activeTab === "player" ? "active" : ""} onClick={() => setActiveTab("player")}>
          Плеер
        </button>
        <button role="tab" aria-selected={activeTab === "pult"} className={activeTab === "pult" ? "active" : ""} onClick={() => setActiveTab("pult")}>
          Пульт сессии
        </button>
        <button role="tab" aria-selected={activeTab === "extension"} className={activeTab === "extension" ? "active" : ""} onClick={() => setActiveTab("extension")}>
          Расширение
        </button>
        {hasElectron && (
          <button role="tab" aria-selected={activeTab === "updates"} className={activeTab === "updates" ? "active" : ""} onClick={() => setActiveTab("updates")}>
            Обновления
          </button>
        )}
      </div>

      {activeTab === "pult" && (
        <div className="stack">
          <div className="card stack">
            <SectionHeading level="section" icon="navCockpit">
              После завершения игры
            </SectionHeading>
            <span className="muted" style={{ fontSize: "var(--fs-meta)" }}>
              Пульт закрывают, когда игра только кончилась и все расходятся. Что
              делать дальше — спросить про оплату сразу или отложить до Главной,
              где неразобранные игры собираются в отдельную плашку.
            </span>
            <div role="radiogroup" aria-label="После завершения игры" className="stack">
            <label className="row" style={{ gap: 8, alignItems: "center" }}>
              <input
                type="radio"
                name="pult-finish"
                checked={pultFinish === "banner"}
                onChange={() => { setPultFinish("banner"); savePultFinishAction("banner"); }}
              />
              <span>Отложить — игра попадёт в плашку на Главной</span>
            </label>
            <label className="row" style={{ gap: 8, alignItems: "center" }}>
              <input
                type="radio"
                name="pult-finish"
                checked={pultFinish === "modal"}
                onChange={() => { setPultFinish("modal"); savePultFinishAction("modal"); }}
              />
              <span>Спросить сразу — открыть разбор игры</span>
            </label>
            </div>
          </div>
        </div>
      )}

      {activeTab === "store" && (
        <div className="stack" style={{ gap: 12 }}>
          <ProfileAccess />
          {!localStorageAccess ? <p>Откройте SoyMan на компьютере мастера для работы с хранилищами и резервными копиями.</p> : <>
          {comparison && <section className="card stack" role="status">
            <h3>Копия «{comparison.name}» открыта отдельно</h3>
            <span>Сейчас · {describeCounts(comparison.summary.current)}</span>
            <span>В копии · {describeCounts(comparison.summary.restored)}</span>
            <span>Проверены база и связи. Файлов в архиве — {comparison.summary.files}.
              {comparison.summary.verified ? " Контрольные суммы совпали." : " В старой копии нет контрольных сумм."}</span>
            <p>Проверьте состав. При активации потребуется войти в восстановленный профиль. Вернуться можно через этот же список.</p>
          </section>}
          <p className="muted" style={{ margin: 0, maxWidth: "62ch" }}>
            Хранилище — папка на диске (база + вейлт). Активно одно. Переключение — с перезагрузкой.
          </p>

          <div className="res-toolbar" style={{ marginTop: 4 }}>
            <input className="res-toolbar__search" placeholder="Поиск по имени или пути…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск по хранилищам" />
            <span className="muted" style={{ fontFamily: "var(--font-mono)", fontSize: "var(--fs-micro)" }}>{filtered.length} / {storages.length}</span>
          </div>

          <div className="stack" style={{ gap: 4 }}>
            {filtered.map((s) => (
              <div key={s.id} className={`res-row${s.id === activeId ? " is-active" : ""}`}>
                <div className="res-row__line" style={{ minHeight: 38 }}>
                  <span className="res-row__mark" aria-hidden="true">
                    <NavIcon name={s.id === activeId ? "check" : "storages"} />
                  </span>
                  {renamingId === s.id ? (
                    <span style={{ flex: 1, display: "flex", gap: 6, alignItems: "center" }}>
                      <input value={renameDraft} onChange={(e) => setRenameDraft(e.target.value)} autoFocus disabled={renamingSaving} onKeyDown={(e) => { if (e.key === "Enter") void saveRename(); if (e.key === "Escape") setRenamingId(null); }} style={{ flex: 1 }} aria-label="Новое название хранилища" />
                      <button className="primary" onClick={saveRename} disabled={renamingSaving} style={{ height: 26, padding: "0 8px" }}>
                        {renamingSaving ? "…" : "Сохранить"}
                      </button>
                      <button onClick={() => setRenamingId(null)} disabled={renamingSaving} style={{ height: 26 }}>
                        Отмена
                      </button>
                    </span>
                  ) : (
                    <>
                      <span className="res-row__name" title={s.name} style={{ fontWeight: 600 }}>
                        {s.name} {s.id === activeId && <span className="res-row__tag" style={{ marginLeft: 6, background: s.id === activeId ? "var(--on-surface)" : undefined, color: s.id === activeId ? "var(--surface)" : undefined, borderColor: s.id === activeId ? "var(--on-surface)" : undefined }}>Активно</span>}
                      </span>
                      <span className="res-row__tags" style={{ display: "none" }} />
                    </>
                  )}
                  <span className="res-row__actions">
                    {s.id !== activeId && (
                      <button type="button" className="res-row__act primary" onClick={() => activate(s.id)} disabled={!!activatingId || !!removingId} title="Активировать" aria-label={`Активировать ${s.name}`} style={{ width: "auto", padding: "0 8px", fontSize: "var(--fs-meta)" }}>
                        {activatingId === s.id ? "…" : "Активировать"}
                      </button>
                    )}
                    <button type="button" className="res-row__act" onClick={() => { setRenamingId(s.id); setRenameDraft(s.name); }} disabled={!!activatingId || !!removingId} title="Переименовать" aria-label={`Переименовать ${s.name}`}>
                      <NavIcon name="edit" />
                    </button>
                    {s.id !== activeId && (
                      <button type="button" className="res-row__act" onClick={() => remove(s.id)} disabled={!!activatingId || !!removingId} title="Убрать из списка" aria-label={`Убрать ${s.name}`}>
                        {removingId === s.id ? "…" : <NavIcon name="delete" />}
                      </button>
                    )}
                  </span>
                </div>
                <div className="muted" style={{ padding: "0 12px 4px 44px", fontSize: "var(--fs-meta)", display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 360 }}>{s.vaultRoot}</span>
                  <button type="button" onClick={() => openInExplorer(s.vaultRoot)} style={{ fontSize: "var(--fs-meta)", padding: "2px 6px", height: 36 }}>
                    Открыть
                  </button>
                  <button type="button" onClick={() => { navigator.clipboard.writeText(s.vaultRoot).then(() => showToast("Скопировано")).catch(() => showToast("Не удалось скопировать")); }} style={{ fontSize: "var(--fs-meta)", padding: "2px 6px", height: 36 }}>
                    Копировать
                  </button>
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              storages.length === 0 ? (
                <EmptyState title="Хранилищ нет" hint="Создайте первое — укажите название и путь к папке." />
              ) : (
                <EmptyState kind="search" title="Ничего не найдено" hint={`По «${q}» ничего нет.`} action={<button onClick={() => setQ("")}>Сбросить поиск</button>} />
              )
            )}
          </div>

          <div style={{ padding: 0 }}>
            <DatabaseSizeCard />
          </div>

          <div className="card res-add" style={{ gap: 12, alignItems: "end" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 180px", minWidth: 0 }}>
              <span className="res-toolbar__filter-label">Название</span>
              <input placeholder="Моё хранилище" value={newName} onChange={(e) => setNewName(e.target.value)} style={{ width: "100%" }} required aria-label="Название хранилища" aria-invalid={!!error && !newName.trim() ? "true" : undefined} aria-describedby={error ? "storage-error" : undefined} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 280px", minWidth: 0 }}>
              <span className="res-toolbar__filter-label">Путь к папке</span>
              <div style={{ display: "flex", gap: 6 }}>
                <input placeholder="D:\RPG-Storage-2" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} style={{ flex: 1 }} required aria-label="Путь к папке хранилища" aria-invalid={!!error && !newFolder.trim() ? "true" : undefined} aria-describedby={error ? "storage-error" : undefined} />
                {hasElectron && (
                  <button type="button" onClick={pickNewFolder} title="Обзор" style={{ height: 32 }}>
                    <NavIcon name="folder" /> Обзор
                  </button>
                )}
              </div>
            </label>
            <button className="primary" onClick={createStorage} disabled={creating} style={{ height: 32, whiteSpace: "nowrap" }}>
              {creating ? "Создаю…" : "Создать"}
            </button>
          </div>

          <div
            className={`card res-add import-drop-zone${importDragOver ? " drag-over" : ""}`}
            style={{ gap: 12, alignItems: "end" }}
            onDragOver={(e) => { e.preventDefault(); setImportDragOver(true); }}
            onDragLeave={() => setImportDragOver(false)}
            onDrop={onImportDrop}
          >
            <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 140px", minWidth: 0 }}>
              <span className="res-toolbar__filter-label">Название</span>
              <input placeholder="Из бэкапа" value={importName} onChange={(e) => setImportName(e.target.value)} style={{ width: "100%" }} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "1 1 200px", minWidth: 0 }}>
              <span className="res-toolbar__filter-label">Папка назначения</span>
              <div style={{ display: "flex", gap: 6 }}>
                <input placeholder="D:\Restore" value={importFolder} onChange={(e) => setImportFolder(e.target.value)} style={{ flex: 1 }} />
                {hasElectron && (
                  <button type="button" onClick={pickImportFolder} title="Обзор" style={{ height: 32 }}>
                    <NavIcon name="folder" />
                  </button>
                )}
              </div>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: "0 1 200px", minWidth: 140 }}>
              <span className="res-toolbar__filter-label">Zip бэкапа {importFile ? `· ${importFile.name}` : ""}</span>
              <input type="file" accept=".zip,application/zip" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} aria-label="Файл бэкапа" />
            </label>
            <button className="primary" onClick={importBackup} disabled={importing} style={{ height: 32, whiteSpace: "nowrap" }}>
              {importing ? "Импортирую…" : "Импортировать"}
            </button>
          </div>
          <div className="muted" style={{ fontSize: "var(--fs-meta)", padding: "0 4px" }}>
            {importDragOver ? "Отпусти zip — подхватим" : "Перетащи .zip сюда — бросим в зону. Zip содержит app.db + RPG-Vault."}
          </div>
          <div className="muted" style={{ fontSize: "var(--fs-meta)", padding: "8px 4px", borderTop: "1px solid var(--line)" }}>
            Битые ссылки — в <a href="/health" style={{ color: "var(--accent)" }}>Здоровье → Проверить</a>
          </div>
          </>}
        </div>
      )}

      {activeTab === "interface" && (
        <div className="stack" style={{ gap: 12 }}>
          <details className="card res-group" open={bgOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setBgOpen(o); saveSectionOpen("bg", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">Фон</span>
            </summary>
            <div className="res-group__body" style={{ padding: 12, gap: 8, display: "flex", flexDirection: "column" }}>
              <p className="muted" style={{ margin: 0, maxWidth: "62ch" }}>Показывается на «Главная», приглушённый градиентом.</p>
              {appSettings?.home_background_url && (
                <img src={appSettings.home_background_url} alt="" style={{ maxWidth: 300, display: "block", border: "1px solid var(--line)" }} />
              )}
              <div className="row" style={{ flexWrap: "wrap", alignItems: "center" }}>
                <label style={{ cursor: uploadingHomeBg ? "wait" : "pointer", opacity: uploadingHomeBg ? 0.6 : 1 }}>
                  <span className="row" style={{ gap: 6 }}><NavIcon name="folder" /> {uploadingHomeBg ? "Загрузка…" : "Выбрать изображение"}</span>
                  <input type="file" accept={IMAGE_ACCEPT} disabled={uploadingHomeBg} style={{ display: "none" }} onChange={(e) => homeBgCrop.onSelect(e.target.files?.[0] ?? null)} />
                </label>
                {homeBgCrop.modal}
                {appSettings?.home_background_url && (
                  <button className="danger" onClick={removeHomeBackground} disabled={uploadingHomeBg}>
                    Убрать фон
                  </button>
                )}
                {uploadingHomeBg && <span className="muted" style={{ fontSize: "var(--fs-meta)" }}>Загружаю…</span>}
              </div>
              <span className="muted image-hint" style={{ maxWidth: "62ch" }}>{IMAGE_HINT}</span>
            </div>
          </details>

          <WorkStyleSettings />
          <details className="card res-group" open={themesOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setThemesOpen(o); saveSectionOpen("themes", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">Темы</span>
              <span className="res-group__count">{BUILTIN_THEMES.length}</span>
            </summary>
            <div className="res-group__body" style={{ padding: 12, gap: 12, display: "flex", flexDirection: "column" }}>
              <p className="muted" style={{ margin: 0, maxWidth: "62ch" }}>Тема применяется мгновенно. Скругление, рамки и обработка изображений — общие для всех тем.</p>
              <label className="stack" style={{ maxWidth: 420, gap: 4 }}>
                Скругление внешнего угла карточки: {radius}px
                <input type="range" min={0} max={28} value={radius} onChange={(e) => changeRadius(Number(e.target.value))} />
                <span className="muted" style={{ fontSize: "var(--fs-meta)", maxWidth: "62ch" }}>Действует только на внешний угол карточки; плашки, чипы и бейджи внутри остаются прямоугольными (§4).</span>
              </label>
              <label className="row" style={{ gap: 8, alignItems: "flex-start", maxWidth: 420 }}>
                <input type="checkbox" checked={cardBorders} onChange={(e) => changeCardBorders(e.target.checked)} />
                <span className="stack" style={{ gap: 2 }}>
                  Рамки и обводки
                  <span className="muted" style={{ maxWidth: "62ch" }}>Убирает рамки блоков и разделов, включая двойные, и разделители. Кнопки, поля и вкладки остаются; лист персонажа, статблок и холст не меняются.</span>
                </span>
              </label>
              <label className="row" style={{ gap: 8, alignItems: "flex-start", maxWidth: 420 }}>
                <input type="checkbox" checked={imageTreatment} onChange={(e) => { setImageTreatment(e.target.checked); saveImageTreatment(e.target.checked); }} />
                <span className="stack" style={{ gap: 2 }}>
                  Обработка изображений
                  <span className="muted" style={{ maxWidth: "62ch" }}>Обложки, фоны и портреты на картах приглушаются и получают зерно, чтобы разные по стилистике арты читались одним экраном. Галерея, лайтбокс и карты локаций не трогаются никогда.</span>
                </span>
              </label>
              <div className="grid-cards" style={{ marginTop: 6 }}>
                {BUILTIN_THEMES.map((th) => {
                  const selected = th.id === prefs.themeId;
                  return (
                    <div key={th.id} className={`card theme-card${selected ? " is-selected" : ""}`} onClick={() => selectTheme(th.id)} role="button" aria-pressed={selected} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectTheme(th.id); } }}>
                      <div className="theme-swatches">
                        <span className="theme-swatch" style={{ background: th.vars["--paper"] }} aria-hidden="true" />
                        <span className="theme-swatch" style={{ background: th.vars["--paper-2"] }} aria-hidden="true" />
                        <span className="theme-swatch theme-swatch--accent" style={{ background: th.vars["--acid"] }} aria-hidden="true" />
                        <span className="theme-swatch" style={{ background: th.vars["--ink"] }} aria-hidden="true" />
                      </div>
                      <div style={{ fontFamily: th.vars["--font-display"], fontWeight: 600 }}>{th.name}</div>
                      {selected && <div style={{ fontFamily: "var(--font-ui)", fontSize: "var(--fs-micro)", textTransform: "uppercase", letterSpacing: "0.1em", color: "var(--on-surface)", fontWeight: 600, marginTop: 4 }}>Выбрана</div>}
                    </div>
                  );
                })}
              </div>
            </div>
          </details>

          <details className="card res-group" open={cursorsOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setCursorsOpen(o); saveSectionOpen("cursors", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">Наборы курсоров</span>
              <span className="res-group__count">{CURSOR_SETS.length}</span>
            </summary>
            <div className="res-group__body cursor-set-body">
              <p className="muted cursor-set-note">Набор применяется мгновенно и запоминается в этом браузере. Перетаскивание, ввод текста и ручки ресайза остаются системными осознанно.</p>
              <div role="radiogroup" aria-label="Набор курсоров">
                <div className="cursor-set-system">
                  {CURSOR_SETS.filter((s) => s.id === "system").map(renderCursorSetButton)}
                </div>
                <div className="cursor-set-grid cursor-set-grid--alignments">
                  {CURSOR_SETS.filter((s) => s.id !== "system").map(renderCursorSetButton)}
                </div>
              </div>
            </div>
          </details>

          <details className="card res-group" open={privacyOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setPrivacyOpen(o); saveSectionOpen("privacy", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">Приватность</span>
            </summary>
            <div className="res-group__body" style={{ padding: 12, gap: 8, display: "flex", flexDirection: "column" }}>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={hideFinance} onChange={(e) => changeHideFinance(e.target.checked)} />
                Скрывать коммерческую составляющую
              </label>
              <span className="muted" style={{ maxWidth: "62ch" }}>Прячет суммы заработка и ставки — удобно при демонстрации экрана.</span>
              <label className="row">
                Искать выделенный текст в
                <select
                  value={searchEngine}
                  onChange={(e) => {
                    const id = e.target.value as SearchEngineId;
                    setSearchEngine(id);
                    saveSearchEngine(id);
                  }}
                >
                  {SEARCH_ENGINES.map((engine) => (
                    <option key={engine.id} value={engine.id}>
                      {engine.label}
                    </option>
                  ))}
                </select>
              </label>
              <span className="muted">Пункт «Найти в …» в меню правой кнопки текстового поля. Запрос уходит выбранному поисковику.</span>
            </div>
          </details>

          <details className="card res-group" open={bagOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setBagOpen(o); saveSectionOpen("bag", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">Мешок</span>
            </summary>
            <div className="res-group__body" style={{ padding: 12 }}>
              <p className="muted" style={{ maxWidth: "62ch" }}>Блок в боковой панели для временного хранения сущностей.</p>
              <label className="stack" style={{ maxWidth: 200, gap: 4 }}>
                Количество ячеек
                <input type="number" min={MIN_BAG_SIZE} max={MAX_BAG_SIZE} value={bagSize} onChange={(e) => changeBagSize(Number(e.target.value) || MIN_BAG_SIZE)} />
              </label>
            </div>
          </details>
        </div>
      )}

      {activeTab === "systems" && (
        <div className="stack" style={{ gap: 12 }}>
          <details className="card res-group" open={dndOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setDndOpen(o); saveSectionOpen("dnd", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">ДнД 5.5</span>
            </summary>
            <div className="res-group__body" style={{ padding: 12, gap: 8, display: "flex", flexDirection: "column" }}>

              <fieldset className="wizard-fieldset">
              <legend className="muted" style={{ marginBottom: 4, fontFamily: "var(--font-ui)", fontSize: "var(--fs-micro)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Главное число на кости</legend>
              <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
                {DND_ABILITY_PRIMARY_OPTIONS.map((opt) => (
                  <label key={opt.key} className="row" style={{ gap: 6 }}>
                    <input type="radio" name="dnd-ability-primary" checked={dndPrefs.abilityPrimary === opt.key} onChange={() => changeDndAbilityPrimary(opt.key as DndAbilityPrimary)} />
                    {opt.label}
                  </label>
                ))}
              </div>
              </fieldset>
              <fieldset className="wizard-fieldset">
              <legend className="muted" style={{ marginBottom: 4, marginTop: 8, fontFamily: "var(--font-ui)", fontSize: "var(--fs-micro)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Сортировка навыков</legend>
              <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
                {DND_SKILL_SORT_OPTIONS.map((opt) => (
                  <label key={opt.key} className="row" style={{ gap: 6 }}>
                    <input type="radio" name="dnd-skill-sort" checked={dndPrefs.skillSortMode === opt.key} onChange={() => changeDndSkillSort(opt.key as DndSkillSortMode)} />
                    {opt.label}
                  </label>
                ))}
              </div>
              </fieldset>
              <fieldset className="wizard-fieldset">
              <legend className="muted" style={{ marginBottom: 4, marginTop: 8, fontFamily: "var(--font-ui)", fontSize: "var(--fs-micro)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Расстояния</legend>
              <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
                {DND_DISTANCE_UNIT_OPTIONS.map((opt) => (
                  <label key={opt.key} className="row" style={{ gap: 6 }}>
                    <input type="radio" name="dnd-distance-unit" checked={dndPrefs.distanceUnit === opt.key} onChange={() => changeDndDistanceUnit(opt.key as DndDistanceUnit)} />
                    {opt.label}
                  </label>
                ))}
              </div>
              </fieldset>
              <span className="muted" style={{ maxWidth: "62ch" }}>Только показ: в листах скорость хранится в футах, как в книге.</span>
              <fieldset className="wizard-fieldset">
              <legend className="muted" style={{ marginBottom: 4, marginTop: 8, fontFamily: "var(--font-ui)", fontSize: "var(--fs-micro)", textTransform: "uppercase", letterSpacing: "0.08em" }}>Вес снаряжения</legend>
              <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
                {DND_WEIGHT_UNIT_OPTIONS.map((opt) => (
                  <label key={opt.key} className="row" style={{ gap: 6 }}>
                    <input type="radio" name="dnd-weight-unit" checked={dndPrefs.weightUnit === opt.key} onChange={() => changeDndWeightUnit(opt.key as DndWeightUnit)} />
                    {opt.label}
                  </label>
                ))}
              </div>
              </fieldset>
              <span className="muted" style={{ maxWidth: "62ch" }}>Только показ: вес в листах хранится в фунтах, грузоподъёмность считается СИЛ × 15 фунтов.</span>
            </div>
          </details>

          <details className="card res-group" open={pultOpen} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setPultOpen(o); saveSectionOpen("pult", o); }}>
            <summary className="res-group__band">
              <span className="res-group__title">Пульт</span>
            </summary>
            <div className="res-group__body" style={{ padding: 12 }}>
              <label className="row" style={{ gap: 6 }}>
                <input type="checkbox" checked={useEpithets} onChange={(e) => changeUseEpithets(e.target.checked)} />
                Добавлять эпитеты существам с одним именем?
              </label>
              <span className="muted" style={{ maxWidth: "62ch" }}>Пяти Гоблинам — разные прилагательные (Жадный, Хромой) для различия.</span>
            </div>
          </details>
        </div>
      )}

      {activeTab === "extension" && <WebCaptureSettings />}

      {activeTab === "modules" && (
        <div className="stack" style={{ gap: 12 }}>
          <ModulesTab />
        </div>
      )}

      {activeTab === "player" && (
        <div className="stack" style={{ gap: 12 }}>
          <div className="card res-group" style={{ padding: 0 }}>
            <div className="res-group__band" style={{ cursor: "default" }}>
              <span className="res-group__title">Плеер</span>
            </div>
            <div className="res-group__body" style={{ padding: 12, gap: 8, display: "flex", flexDirection: "column" }}>
              <label className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ fontFamily: "var(--font-ui)", fontSize: "var(--fs-meta)", textTransform: "uppercase", letterSpacing: "0.06em" }}>Затухание между треками</span>
                <input
                  type="range"
                  min={0}
                  max={10}
                  step={0.5}
                  value={fadeDraft}
                  onChange={(e) => {
                    setFadeDraft(e.target.value);
                    scheduleFadeSave(e.target.value);
                  }}
                  style={{ flex: 1, maxWidth: 200 }}
                  aria-label="Затухание ползунком"
                />
                <input
                  type="number"
                  min={0}
                  max={10}
                  step={0.5}
                  style={{ width: 70 }}
                  value={fadeDraft}
                  onChange={(e) => { setFadeDraft(e.target.value); scheduleFadeSave(e.target.value); }}
                  onBlur={(e) => saveFadeDurationNow(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && saveFadeDurationNow((e.target as HTMLInputElement).value)}
                  aria-label="Затухание числом"
                />
                <span className="muted" style={{ fontSize: "var(--fs-meta)" }}>сек</span>
              </label>
              <span className="muted" style={{ maxWidth: "62ch" }}>Текущий трек затихает за это время перед следующим. 0 — резко. Сохраняется автоматически.</span>
            </div>
          </div>
        </div>
      )}

      {hasElectron && activeTab === "updates" && (
        <div className="stack" style={{ gap: 12 }}>
          <UpdateChecker />
        </div>
      )}
    </PageFrame>
  );
}
