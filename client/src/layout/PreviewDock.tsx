import { useEffect, useState, type DragEvent } from "react";
import { useLocation } from "react-router-dom";
import { SEARCH_DRAG_MIME } from "../components/LinkDropZone";
import { EntityPreviewContent } from "../components/EntityPreviewModal";
import { PlaceCard } from "../components/PlaceCard";
import {
  PREVIEW_DOCK_EXPAND_EVENT,
  addPreviewDockCard,
  openPreviewDockCard,
  removePreviewDockCard,
  usePreviewDockCards,
} from "../previewDockStore";
import { NavIcon } from "../components/NavIcons";
import { setWidgetFloatMode, useWidgetFloatModes, type PultWidgetId } from "../widgetFloatStore";
import { SESSION_PANEL_TITLES } from "../pages/sessionLivePanels";
import { useResource } from "../data/hooks";
import { sessionPaths } from "../data/sessions";
import type { SearchResult, SessionStage } from "../types";

const LIVE_SESSION_PATH = /^\/sessions\/(\d+)\/live$/;

// Same types EntityPreviewContent knows how to render — anything else
// dropped here is silently ignored, same as the other search-drop targets.
// Exported so SearchPanel's touch "add" button can apply the same filter.
export const ACCEPT_TYPES = ["being", "character", "location", "artifact", "resource", "compendium_entry"];

// Replaces the main nav sidebar while on /sessions/:id/live (see AppShell) —
// a GM running a session can drag creatures/locations/etc. out of search and
// keep their statblock/description visible in a column instead of popping a
// modal every time. Состав дока переживает перезагрузку (previewDockStore
// хранит его в localStorage): Мастер набирает участников боя один раз.
//
// `open` mirrors AppShell's navOpen state and toggles the same mobile
// off-canvas ".open" class the regular <nav class="app-nav"> gets — without
// it, this nav's own hamburger button on mobile is a dead button (the drawer
// stays translated off-screen since nothing ever adds "open" to it).
export function PreviewDock({ open, inert }: { open?: boolean; inert?: boolean }) {
  const cards = usePreviewDockCards();
  const [dragOver, setDragOver] = useState(false);
  // Свёрнутые карточки. Колонка одна, а карточек Мастер держит несколько:
  // свёрнутая оставляет плашку с именем и обе кнопки — этого хватает, чтобы
  // держать в доке пятерых участников боя и разворачивать того, чей ход.
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const keyOf = (type: string, id: number) => `${type}-${id}`;
  const toggleCollapsed = (key: string) =>
    setCollapsed((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const allCollapsed = cards.length > 0 && cards.every((c) => collapsed.includes(keyOf(c.type, c.id)));
  // Сессия пульта: карточке места нужна для «Мы здесь» и истории кампании.
  const { pathname } = useLocation();
  const liveMatch = pathname.match(LIVE_SESSION_PATH);
  const sessionId = liveMatch ? Number(liveMatch[1]) : null;
  // Блоки пульта, убранные в док-станцию: внизу висят плашки, клик
  // разворачивает окно. Сцены — с текущей, остальные — одним названием.
  // Имена — из тех же источников, что у пульта (заголовки панелей полю
  // SESSION_PANEL_TITLES, сцена — из кэша стейджа).
  const floatModes = useWidgetFloatModes();
  const stage = useResource<SessionStage>(sessionId != null ? sessionPaths.stage(sessionId) : null).data ?? null;
  const dockedPanels: { id: PultWidgetId; title: string; subtitle?: string }[] = ([
    ...(floatModes.scenes === "dock"
      ? [{ id: "scenes" as PultWidgetId, title: "Сцены", subtitle: stage?.current?.name ?? "—" }]
      : []),
    { id: "presentation", title: "Экран игроков" },
    { id: "idea", title: "Задумка" },
    { id: "plot", title: SESSION_PANEL_TITLES.plotCharacters },
    { id: "locations", title: SESSION_PANEL_TITLES.locations },
    { id: "obstacles", title: SESSION_PANEL_TITLES.obstacles },
    { id: "loot", title: SESSION_PANEL_TITLES.loot },
    { id: "reminders", title: SESSION_PANEL_TITLES.reminders },
    { id: "compendium", title: SESSION_PANEL_TITLES.compendium },
    { id: "roster", title: SESSION_PANEL_TITLES.roster },
    { id: "secrets", title: SESSION_PANEL_TITLES.secrets },
  ] satisfies { id: PultWidgetId; title: string; subtitle?: string }[]).filter(
    (w) => w.id === "scenes" || floatModes[w.id] === "dock",
  );

  // «Открыть в доке» с пульта разворачивает карточку, даже свёрнутую раньше.
  useEffect(() => {
    const onExpand = (e: Event) => {
      const key = (e as CustomEvent<string>).detail;
      setCollapsed((prev) => prev.filter((k) => k !== key));
    };
    window.addEventListener(PREVIEW_DOCK_EXPAND_EVENT, onExpand);
    return () => window.removeEventListener(PREVIEW_DOCK_EXPAND_EVENT, onExpand);
  }, []);

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const raw = e.dataTransfer.getData(SEARCH_DRAG_MIME);
    if (!raw) return;
    try {
      const result = JSON.parse(raw) as SearchResult;
      if (!result || typeof result.type !== "string" || typeof result.id !== "number" || !Number.isFinite(result.id)) return;
      if (!ACCEPT_TYPES.includes(result.type)) return;
      addPreviewDockCard({ type: result.type, id: result.id });
    } catch {}
  }

  return (
    <nav id="app-nav" inert={inert} tabIndex={-1}
      className={`app-nav preview-dock${open ? " open" : ""}${dragOver ? " drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        // relatedTarget null = ушли за окно, содержит = ушли на ребёнка — не гасим
        const rt = e.relatedTarget as Node | null;
        if (rt && e.currentTarget.contains(rt)) return;
        setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      <div className="preview-dock-header">
        <span>Докстанция превью</span>
        {/* Одна кнопка, а не две: когда всё свёрнуто, она разворачивает
            обратно. Отдельная «Развернуть всё» рядом половину времени была бы
            бесполезной, а орган управления, которому нечего делать, система
            не показывает. Нет карточек — нет и кнопки. */}
        {cards.length > 0 && (
          <button
            type="button"
            className="comp-mini"
            onClick={() => setCollapsed(allCollapsed ? [] : cards.map((c) => keyOf(c.type, c.id)))}
          >
            {allCollapsed ? "Развернуть всё" : "Свернуть всё"}
          </button>
        )}
      </div>
      {cards.length === 0 && (
        <span className="muted preview-dock-placeholder">
          Перетащите сюда существо, персонажа или локацию из поиска — либо нажмите «+» на
          результате поиска.
        </span>
      )}
      <div className="stack preview-dock-list">
        {cards.map((c) => (
          <div key={`${c.type}-${c.id}`} className="card preview-dock-card">
            {c.type === "location" ? (
              // Место — карточкой места (решения 2026-09-11, §2): та же
              // раскладка, что в Географии, в плашечном виде.
              <PlaceCard
                variant="dock"
                locationId={c.id}
                sessionId={sessionId}
                collapsed={collapsed.includes(keyOf(c.type, c.id))}
                onToggleCollapse={() => toggleCollapsed(keyOf(c.type, c.id))}
                onClose={() => removePreviewDockCard(c.type, c.id)}
                onPick={(id) => openPreviewDockCard({ type: "location", id })}
              />
            ) : (
              <EntityPreviewContent
                type={c.type}
                id={c.id}
                // Уход в профиль сбрасывает док вместе с живой сессией —
                // поэтому отсюда профиль открывается новым окном (шаг 4).
                profileInNewWindow
                collapsed={collapsed.includes(keyOf(c.type, c.id))}
                onToggleCollapse={() => toggleCollapsed(keyOf(c.type, c.id))}
                onClose={() => removePreviewDockCard(c.type, c.id)}
              />
            )}
          </div>
        ))}
      </div>
      {sessionId != null && dockedPanels.length > 0 && (
        <div className="preview-dock-floats">
          {dockedPanels.map((w) => (
            <div key={w.id} className="preview-dock-scenes">
              <button
                type="button"
                className="preview-dock-scenes__open"
                onClick={() => setWidgetFloatMode(w.id, "float")}
                title="Развернуть в отдельное окно"
              >
                <span className="sw-label">{w.title}</span>
                {w.subtitle != null && (
                  <span className="preview-dock-scenes__name">{w.subtitle}</span>
                )}
              </button>
              <button
                type="button"
                className="preview-dock-scenes__grid"
                onClick={() => setWidgetFloatMode(w.id, "grid")}
                title="Вернуть блок в сетку пульта"
                aria-label={`Вернуть «${w.title}» в сетку пульта`}
              >
                <NavIcon name="arrowRight" />
              </button>
            </div>
          ))}
        </div>
      )}
    </nav>
  );
}
