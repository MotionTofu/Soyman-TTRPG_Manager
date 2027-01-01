import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { installMapNavigationBridge } from "./maps/workspace/navigationGuardBridge";
import { AppShell } from "./layout/AppShell";
import { LoginGate } from "./components/LoginGate";
import { RealtimeListener } from "./RealtimeListener";
import { ShowEntriesListener } from "./components/ShowEntriesListener";
import { SaveNotices } from "./components/SaveNotices";
import { DataLayerSync } from "./data/DataLayerSync";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useCurrentUser } from "./api/currentUser";
import { EmptyState } from "./components/EmptyState";
import { Loading } from "./components/Loading";
import { Link } from "react-router-dom";
import { PageContextMenu } from "./components/PageContextMenu";
import { MentionPreviewRoot } from "./components/mentions/MentionPreviewRoot";

// Every route below is its own chunk (Vite code-splits on dynamic import)
// instead of one large bundle — mainly matters for the hosted web/server
// deployment's first load; the local Electron app loads from disk either
// way. Each page is a named export, so the lazy() factory re-shapes it to
// the { default } shape React.lazy expects.
const HomeCalendarPage = lazy(() => import("./pages/HomeCalendarPage").then((m) => ({ default: m.HomeCalendarPage })));
const PlayerHomePage = lazy(() => import("./pages/PlayerHomePage").then((m) => ({ default: m.PlayerHomePage })));
const CampaignVesselPage = lazy(() => import("./pages/CampaignVesselPage").then((m) => ({ default: m.CampaignVesselPage })));
const CampaignsListPage = lazy(() => import("./pages/CampaignsListPage").then((m) => ({ default: m.CampaignsListPage })));
const LegacyMediaRoute = lazy(() => import("./pages/MediaLibraryPage").then(m => ({ default: m.LegacyMediaRoute })));
const CutsceneWorkshopPage = lazy(() => import("./pages/CutsceneWorkshopPage").then(m => ({ default: m.CutsceneWorkshopPage })));
const LibraryPage = lazy(() => import("./pages/LibraryPage").then((m) => ({ default: m.LibraryPage })));
const WorkbenchRoute = lazy(() => import("./pages/WorkbenchPage").then((m) => ({ default: m.WorkbenchRoute })));

const CampaignDetailPage = lazy(() => import("./pages/CampaignDetailPage").then((m) => ({ default: m.CampaignDetailPage })));
const SessionDetailPage = lazy(() => import("./pages/SessionDetailPage").then((m) => ({ default: m.SessionDetailPage })));
const SessionLivePage = lazy(() => import("./pages/SessionLivePage").then((m) => ({ default: m.SessionLivePage })));
const SoundConsolePage = lazy(() =>
  import("./pages/SoundConsolePage").then((m) => ({ default: m.SoundConsolePage }))
);
const SessionPanelPopoutPage = lazy(() =>
  import("./pages/SessionPanelPopoutPage").then((m) => ({ default: m.SessionPanelPopoutPage }))
);
const PresentationShowPage = lazy(() =>
  import("./pages/PresentationShowPage").then((m) => ({ default: m.PresentationShowPage }))
);
const PresentationPreviewPage = lazy(() =>
  import("./pages/PresentationPreviewPage").then((m) => ({ default: m.PresentationPreviewPage }))
);
const PlayersListPage = lazy(() => import("./pages/PlayersListPage").then((m) => ({ default: m.PlayersListPage })));
const PlayerDetailPage = lazy(() => import("./pages/PlayerDetailPage").then((m) => ({ default: m.PlayerDetailPage })));
const SettingsListPage = lazy(() => import("./pages/SettingsListPage").then((m) => ({ default: m.SettingsListPage })));
const SettingDetailPage = lazy(() => import("./pages/SettingDetailPage").then((m) => ({ default: m.SettingDetailPage })));
const SystemsListPage = lazy(() => import("./pages/SystemsListPage").then((m) => ({ default: m.SystemsListPage })));
const SystemDetailPage = lazy(() => import("./pages/SystemDetailPage").then((m) => ({ default: m.SystemDetailPage })));
const DndCardProfilePage = lazy(() => import("./pages/DndCardProfilePage").then((m) => ({ default: m.DndCardProfilePage })));

const WorkbookPage = lazy(()=>import("./pages/WorkbookPage").then(m=>({default:m.WorkbookPage})));

const MediaLibraryPage = lazy(() => import("./pages/MediaLibraryPage").then(m => ({ default: m.MediaLibraryPage })));
const PdfReaderPage = lazy(() => import("./pages/PdfReaderPage").then((m) => ({ default: m.PdfReaderPage })));
const PdfMarkdownPage = lazy(() => import("./pages/PdfMarkdownPage").then((m) => ({ default: m.PdfMarkdownPage })));
const MarkdownResourcePage = lazy(() => import("./pages/MarkdownResourcePage").then((m) => ({ default: m.MarkdownResourcePage })));
const ResourceLinkPage = lazy(() => import("./pages/ResourceLinkPage").then((m) => ({ default: m.ResourceLinkPage })));
const MasteringPage = lazy(() => import("./pages/BookLibraryPage").then((m) => ({ default: m.BookLibraryPage })));
const MasteringArticleRedirect = lazy(() => import("./pages/BookLibraryPage").then((m) => ({ default: m.MasteringArticleRedirect })));
const CharacterDetailPage = lazy(() => import("./pages/CharacterDetailPage").then((m) => ({ default: m.CharacterDetailPage })));
const CharacterSheetPage = lazy(() => import("./pages/CharacterSheetPage").then((m) => ({ default: m.CharacterSheetPage })));
const ArchivePage = lazy(() => import("./pages/ArchivePage").then((m) => ({ default: m.ArchivePage })));
const LocationDetailPage = lazy(() => import("./pages/LocationDetailPage").then((m) => ({ default: m.LocationDetailPage })));
const BeingDetailPage = lazy(() => import("./pages/BeingDetailPage").then((m) => ({ default: m.BeingDetailPage })));
const AdventureDetailPage = lazy(() => import("./pages/AdventureDetailPage").then((m) => ({ default: m.AdventureDetailPage })));
const ImportAdventurePage = lazy(() => import("./pages/ImportAdventurePage").then((m) => ({ default: m.ImportAdventurePage })));
const ImportSystemPage = lazy(() => import("./pages/ImportSystemPage").then((m) => ({ default: m.ImportSystemPage })));
const SceneDetailPage = lazy(() => import("./pages/SceneDetailPage").then((m) => ({ default: m.SceneDetailPage })));
const ArtifactDetailPage = lazy(() => import("./pages/ArtifactDetailPage").then((m) => ({ default: m.ArtifactDetailPage })));
const CommunityDetailPage = lazy(() => import("./pages/CommunityDetailPage").then((m) => ({ default: m.CommunityDetailPage })));
const EventDetailPage = lazy(() => import("./pages/EventDetailPage").then((m) => ({ default: m.EventDetailPage })));
const CompendiumEntryRedirectPage = lazy(() =>
  import("./pages/CompendiumEntryRedirectPage").then((m) => ({ default: m.CompendiumEntryRedirectPage }))
);
const GraphPage = lazy(() => import("./pages/GraphPage").then((m) => ({ default: m.GraphPage })));
const MapsListPage = lazy(() => import("./pages/MapsListPage").then((m) => ({ default: m.MapsListPage })));
const MapPacksPage = lazy(() => import("./pages/MapPacksPage").then((m) => ({ default: m.MapPacksPage })));
const MapEditorPage = lazy(() => import("./pages/MapEditorPage").then((m) => ({ default: m.MapEditorPage })));
const MapWorkspacePage = lazy(() => import("./pages/MapWorkspacePage").then((m) => ({ default: m.MapWorkspacePage })));
// Полотно тянет за собой @xyflow/react — единственную тяжёлую внешнюю
// зависимость клиента, и грузить её тем, кто на холст не заходит, незачем.
const CanvasPage = lazy(() => import("./components/canvasStudio/CanvasPage").then((m) => ({ default: m.CanvasPage })));
const StoragesSettingsPage = lazy(() => import("./pages/StoragesSettingsPage").then((m) => ({ default: m.StoragesSettingsPage })));
const HealthPage = lazy(() => import("./pages/HealthPage").then((m) => ({ default: m.HealthPage })));
const AboutPage = lazy(() => import("./pages/AboutPage").then((m) => ({ default: m.AboutPage })));
const InvitationsPage = lazy(() => import("./pages/InvitationsPage").then((m) => ({ default: m.InvitationsPage })));
const PlayerCabinetPage = lazy(() =>
  import("./pages/PlayerCabinetPage").then((m) => ({ default: m.PlayerCabinetPage }))
);
const PlayerSheetsPage = lazy(() =>
  import("./pages/PlayerSheetsPage").then((m) => ({ default: m.PlayerSheetsPage }))
);
const PlayerDiariesPage = lazy(() =>
  import("./pages/PlayerDiariesPage").then((m) => ({ default: m.PlayerDiariesPage }))
);
const PlayerCampaignPage = lazy(() => import("./pages/PlayerCampaignPage").then((m) => ({ default: m.PlayerCampaignPage })));
// Shared read-only character (phase D2.1): capability link, no login —
// deliberately outside LoginGate AND AppShell, like the show windows.
const ShareCharacterPage = lazy(() =>
  import("./pages/ShareCharacterPage").then((m) => ({ default: m.ShareCharacterPage }))
);

// GM tokens see the full CampaignsListPage/CampaignDetailPage (unfiltered
// admin data); player tokens get the read-only "what the GM revealed"
// equivalent instead — /api/campaigns/** is 403 for them (see
// services/playerAccess.ts), so rendering the GM page would just show empty
// error states.
function HomeRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <div className="stack" style={{ padding: 24 }}><div className="card" style={{ height: 260, background: "var(--bg-elevated)" }} /><div className="card" style={{ height: 340, background: "var(--bg-elevated)" }} /></div>;
  return user?.role === "player" ? <PlayerHomePage /> : <HomeCalendarPage />;
}
function CampaignsRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <PlayerDiariesPage /> : <CampaignsListPage />;
}
function CampaignDetailRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <PlayerCampaignPage /> : <CampaignDetailPage />;
}
// Отдельных «Сеттингов» у игрока нет (Кабинет игрока, шаг 5): сеттинг виден
// только вкладкой «Мир» внутри дневника. Старые ссылки ведут в Дневники —
// там каждая кампания со своим Миром.
function SettingsRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <Navigate to="/campaigns" replace /> : <SettingsListPage />;
}
// Импорт книги приключений — инструмент мастера: игроку тут делать нечего.
function ImportRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <Navigate to="/" replace /> : <ImportAdventurePage />;
}
// Импорт книги правил — тоже мастерский инструмент: он правит компендиум системы.
function ImportSystemRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <Navigate to="/" replace /> : <ImportSystemPage />;
}
function SettingDetailRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <Navigate to="/campaigns" replace /> : <SettingDetailPage />;
}
// Отдельной «Библиотеки» у игрока нет (Кабинет игрока, шаг 5): ближайшее —
// Дневники (кампании и их Мир), ближайшие сессии — на Главной.
function LibraryRoute() {
  const { user, loading } = useCurrentUser();
  if (loading) return <Loading full />;
  return user?.role === "player" ? <Navigate to="/campaigns" replace /> : <LibraryPage />;
}

function NotFoundPage() {
  return (
    <div style={{ padding: 24 }}>
      <EmptyState kind="error"
        title="Страница не найдена"
        hint="Такого адреса нет — возможно, ссылка устарела."
        action={<Link to="/" className="primary" style={{ display: "inline-block", padding: "8px 16px", border: "1px solid var(--line)", background: "var(--paper-2)", color: "var(--ink)", textDecoration: "none" }}>На Главную</Link>}
      />
    </div>
  );
}

// Subscribe before BrowserRouter so failed map saves can reverse browser Back.
installMapNavigationBridge();

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/share/character/:token"
          element={
            <ErrorBoundary>
              <Suspense fallback={<Loading full />}>
                <ShareCharacterPage />
              </Suspense>
            </ErrorBoundary>
          }
        />
        <Route
          path="*"
          element={
            <LoginGate>
              <RealtimeListener />
              <ShowEntriesListener />
              <SaveNotices />
              <DataLayerSync />
              <MentionPreviewRoot />
              <PageContextMenu />
              <ErrorBoundary>
                <Suspense fallback={<Loading full />}>
                  <Routes>
                    {/* Outside <AppShell> on purpose — a popped-out panel window
                (see sessionLivePanels.tsx) has no room to spare for the
                sidebar/search/audio-bar chrome that wraps every other route. */}
                    <Route path="/sessions/:id/live/panel/:panelKey" element={<SessionPanelPopoutPage />} />
            {/* Окно показа игрокам — второй монитор: только кадр 16:9 на
                чёрном, без chrome оболочки (см. PresentationShowPage). */}
            <Route path="/sessions/:id/live/show" element={<PresentationShowPage />} />
            <Route path="/player-display" element={<PresentationShowPage />} />
            {/* Предпросмотр черновика из редактора: та же сцена на чёрном,
                но данные едут из окна редактора, а не из show-state. */}
            <Route path="/presentation-preview" element={<PresentationPreviewPage />} />
            {/* Пульт звука — тоже вне <AppShell>: отдельное окно на второй
                монитор, где сайдбар и нижняя панель только отняли бы место.
                Своего звука у него нет — движок живёт в главном окне, см.
                sound/engine.tsx. */}
            <Route path="/sound-console" element={<SoundConsolePage />} />
            <Route path="/workbook-window/:id" element={<WorkbookPage popout />} />
            <Route path="/reading-desk/article" element={<main className="app-content ld-frame"><MasteringPage /></main>} />
            <Route path="/reading-desk/:id/read" element={<main className="app-content ld-frame"><PdfReaderPage /></main>} />
            <Route path="/reading-desk/:id/markdown" element={<main className="app-content ld-frame"><MarkdownResourcePage /></main>} />
            <Route element={<AppShell />}>
              <Route path="/" element={<HomeRoute />} />
              <Route path="/library" element={<LibraryRoute />} />
              <Route path="/workbench" element={<WorkbenchRoute />} />
              <Route path="/now-playing" element={<LegacyMediaRoute nowPlaying />} />
              <Route path="/campaigns" element={<CampaignsRoute />} />
              <Route path="/campaigns/:id" element={<CampaignDetailRoute />} />
              <Route path="/campaigns/:id/vessels/:vesselId" element={<CampaignVesselPage />} />
              <Route path="/sessions/:id" element={<SessionDetailPage />} />
              <Route path="/sessions/:id/live" element={<SessionLivePage />} />
              <Route path="/players" element={<PlayersListPage />} />
              {/* Ticket 13: player character list moved into Кабинет — redirect the
                  old standalone route for any stale links/bookmarks. */}
              <Route path="/my-characters" element={<Navigate to="/cabinet" replace />} />
              <Route path="/cabinet" element={<PlayerCabinetPage />} />
              <Route path="/sheets" element={<PlayerSheetsPage />} />
              <Route path="/players/:id" element={<PlayerDetailPage />} />
              <Route path="/settings" element={<SettingsRoute />} />
              <Route path="/settings/:id" element={<SettingDetailRoute />} />
              <Route path="/import" element={<ImportRoute />} />
              <Route path="/import-system" element={<ImportSystemRoute />} />
              <Route path="/systems" element={<SystemsListPage />} />
              <Route path="/systems/:id" element={<SystemDetailPage />} />
              <Route path="/systems/:id/entries/:entryId" element={<DndCardProfilePage />} />
              <Route path="/resources" element={<Navigate to="/mastering?tab=misc" replace />} />
              <Route path="/media" element={<MediaLibraryPage />} />
              <Route path="/gallery" element={<LegacyMediaRoute tab="gallery" />} />
              <Route path="/audio-library" element={<LegacyMediaRoute tab="sound" />} />
              <Route path="/resources/:id/read" element={<PdfReaderPage />} />
              <Route path="/resources/:id/markdown" element={<PdfMarkdownPage />} />
              <Route path="/resources/:id/markdown-file" element={<MarkdownResourcePage />} />
              <Route path="/resources/link/:uid" element={<ResourceLinkPage />} />
              <Route path="/mastering" element={<MasteringPage />} />
              <Route path="/mastering/cutscenes" element={<LegacyMediaRoute tab="cutscenes" />} />
              <Route path="/mastering/cutscenes/:id" element={<CutsceneWorkshopPage />} />
              <Route path="/mastering/:id" element={<MasteringArticleRedirect />} />
              <Route path="/workbooks" element={<Navigate to="/mastering?tab=workbooks" replace />} />
              <Route path="/workbooks/:id" element={<WorkbookPage />} />
              <Route path="/characters/:id" element={<CharacterDetailPage />} />
              <Route path="/characters/:id/sheet" element={<CharacterSheetPage />} />
              <Route path="/locations/:id" element={<LocationDetailPage />} />
              <Route path="/beings/:id" element={<BeingDetailPage />} />
              <Route path="/scenes/:id" element={<SceneDetailPage />} />
              <Route path="/adventures/:id" element={<AdventureDetailPage />} />
              <Route path="/artifacts/:id" element={<ArtifactDetailPage />} />
              <Route path="/communities/:id" element={<CommunityDetailPage />} />
              <Route path="/events/:id" element={<EventDetailPage />} />
              <Route path="/campaign-events/:campaignEventId" element={<EventDetailPage />} />
              <Route path="/compendium/:id" element={<CompendiumEntryRedirectPage />} />
              <Route path="/canvas" element={<CanvasPage />} />
              <Route path="/graph" element={<Navigate to="/graph/world" replace />} />
              <Route path="/graph/:view" element={<GraphPage />} />
              <Route path="/maps" element={<MapsListPage />} />
              <Route path="/maps/packs" element={<MapPacksPage />} />
              <Route path="/maps/packs/builtin/:builtinId" element={<MapPacksPage />} />
              <Route path="/maps/packs/:packId" element={<MapPacksPage />} />
              <Route path="/maps/:id" element={<MapEditorPage />} />
              <Route path="/maps/:id/workspace" element={<MapWorkspacePage />} />
              <Route path="/storages" element={<StoragesSettingsPage />} />
              <Route path="/appearance" element={<Navigate to="/storages" replace state={{ fromAppearance: true }} />} />
              <Route path="/health" element={<HealthPage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/invitations" element={<InvitationsPage />} />
              <Route path="/archive" element={<ArchivePage />} />
              <Route path="*" element={<NotFoundPage />} />
              </Route>
              </Routes>
            </Suspense>
          </ErrorBoundary>
          </LoginGate>
        }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
