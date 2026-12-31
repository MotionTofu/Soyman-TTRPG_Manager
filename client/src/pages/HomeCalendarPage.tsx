import { NewMeeting } from "./session/NewMeeting";
import { useMeetingCommand } from "../data/useMeetingCommand";
import { calendarDay } from "@shared/firstMeeting";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useAction, useAfterWrite, useEntity, useResource, write } from "../data/hooks";
import { invalidateAffects, type Affect } from "../data/entities";
import { labelled } from "../data/notices";
import { sessionMoneyAffects } from "../data/sessions";
import { MiniCalendar, type MiniEvent } from "../components/MiniCalendar";
import { ContextMenu, type ContextMenuItem } from "../components/ContextMenu";
import { Modal } from "../components/Modal";
import { SessionOutcomeModal } from "../components/SessionOutcomeModal";
import { copySessionPrep } from "../sessionCopy";
import { CampaignCoverTile } from "../components/CampaignCoverTile";
import { CreateCampaignTile } from "../components/CreateCampaignTile";
import { OnboardingHero } from "../components/OnboardingHero";
import { HomeArticleCard } from "../components/HomeArticleCard";
import { HomeHero, HomeHeroEmpty } from "../components/HomeHero";
import { loadHideFinance } from "../financePrivacy";
import { formatNearestDate } from "../nearestDate";
import { sessionLabel } from "../sessionLabel";
import { EarningsSummary, type CurrencyTotal } from "../components/EarningsSummary";
import { parseDateKey, toLocalDateKey } from "../utils/date";
import { safeBackgroundImage } from "../utils/safeUrl";
import { useAuthenticatedFileUrl } from "../utils/fileUrl";
import { LocalClock } from "../components/LocalClock";
import { LoadErrorCard } from "../components/Loadable";
import type { AppSettings, Campaign, Player, SessionSummary, Setting, System } from "../types";

interface FinanceSummary {
  earnedByCurrency?: CurrencyTotal[];
  heldSessions: number;
  playedSessions: number;
  campaigns: number;
}

const NO_SESSIONS: SessionSummary[] = [];
const NO_CAMPAIGNS: Campaign[] = [];
const NO_SYSTEMS: System[] = [];
const NO_SETTINGS: Setting[] = [];
const NO_PLAYERS: Player[] = [];

/**
 * Сессия изменилась с главной: сама сессия, её кампания, календарь и сводка
 * денег. Календарь и деньги задевает и общее правило сессии (data/entities.ts);
 * здесь они названы явно — главная показывает именно их.
 */
function homeSessionAffects(sessionId: number, campaignId: number): Affect[] {
  return [...sessionMoneyAffects(sessionId, campaignId), { path: "/calendar" }, { path: "/finance" }];
}

export function HomeCalendarPage() {
  const meeting = useMeetingCommand();
  const client = useQueryClient();
  const run = useAction();
  const afterWrite = useAfterWrite();
  const calendar = useResource<SessionSummary[]>("/calendar");
  const sessions = calendar.data ?? NO_SESSIONS;
  const campaignsState = useResource<Campaign[]>("/campaigns");
  const campaigns = campaignsState.data ?? NO_CAMPAIGNS;
  const systemsState = useResource<System[]>("/systems");
  const systems = systemsState.data ?? NO_SYSTEMS;
  const settingsState = useResource<Setting[]>("/settings");
  const settings = settingsState.data ?? NO_SETTINGS;
  const playersState = useResource<Player[]>("/players");
  const players = playersState.data ?? NO_PLAYERS;
  // 3.2 — Сводка и фон лениво, после того как герой уже отрисован.
  const [lazyReady, setLazyReady] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setLazyReady(true), 400);
    return () => window.clearTimeout(id);
  }, []);
  const finance = useResource<FinanceSummary>(lazyReady ? "/finance/summary" : null).data ?? null;
  const homeBgUrl = useResource<AppSettings>(lazyReady ? "/app-settings" : null).data?.home_background_url ?? null;
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    title?: string;
    items: ContextMenuItem[];
  } | null>(null);
  const [createModal, setCreateModal] = useState<{
    date: string;
    campaignId: string;
    startTime: string;
    copyFromSessionId: string;
  } | null>(null);
  const [financeSessionId, setFinanceSessionId] = useState<number | null>(null);
  // Герой и онбординг решают по всем пяти спискам — до их прихода скелет.
  const initialLoad = ![calendar, campaignsState, systemsState, settingsState, playersState].some((q) => q.loading);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const navigate = useNavigate();

  const miniEvents: MiniEvent[] = sessions.map((s) => ({
    id: s.id,
    date: s.date,
    status: s.status,
    campaignId: s.campaign_id,
    campaignName: s.campaign_name,
    startTime: s.start_time,
    campaignRole: s.campaign_role,
  }));

  const calendarError = calendar.error;
  const campaignsError = campaignsState.error;

  function retryLoad() {
    calendar.reload();
    campaignsState.reload();
  }

  const authHomeBgBlob = useAuthenticatedFileUrl(homeBgUrl);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let id: number | undefined;
    const start = () => { id = window.setInterval(() => setNow(new Date()), 60000); };
    const stop = () => { if (id !== undefined) { clearInterval(id); id = undefined; } };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        setNow(new Date());
        if (id === undefined) start();
      } else {
        stop();
      }
    };
    if (document.visibilityState === "visible") start();
    document.addEventListener("visibilitychange", onVis);
    return () => { stop(); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  const today = toLocalDateKey(now);
  const nearestSession = (() => {
    const planned = sessions
      .filter((s) => s.status === "planned")
      .map((s) => {
        const d = parseDateKey(s.date);
        const [h, m] = (s.start_time ?? "00:00").split(":").map(Number);
        d.setHours(h, m, 0, 0);
        return { s, dt: d };
      })
      .sort((a, b) => a.dt.getTime() - b.dt.getTime());
    // Текущая сегодня (последняя с dt <= now) как в кокпите, иначе ближайшая будущая
    let current: SessionSummary | null = null;
    for (const { s, dt } of planned) {
      if (s.date === today && dt.getTime() <= now.getTime()) current = s;
    }
    if (current) return current;
    return planned.find(({ dt }) => dt.getTime() > now.getTime())?.s ?? null;
  })();
  const showSessionEmptyState = !nearestSession && !calendarError && !campaignsError;
  const showOnboarding = showSessionEmptyState && campaigns.length === 0;

  // Прошедшие, но не разобранные игры: статус всё ещё «запланирована», а время
  // начала уже позади. Такая сессия проваливалась в тишину — в героя она не
  // попадает (он смотрит вперёд), в «заработано» тоже (оно считает только
  // held), и напомнить о ней было некому. Учитывается именно время начала:
  // вечерняя игра сегодня в 19:00 не просрочена в 15:00.
  const overdueSessions = sessions
    .filter((s) => s.status === "planned")
    .map((s) => {
      const d = parseDateKey(s.date);
      const [h, m] = (s.start_time ?? "00:00").split(":").map(Number);
      d.setHours(h, m, 0, 0);
      return { s, dt: d };
    })
    .filter(({ dt }) => dt.getTime() < now.getTime())
    .sort((a, b) => a.dt.getTime() - b.dt.getTime())
    .map(({ s }) => s);

  // Кнопка «Состоялась» на герое появляется, только когда время игры уже
  // наступило: на игре, до которой шесть дней, она была бы приглашением к
  // ошибке в один клик.
  const heroStarted = (() => {
    if (!nearestSession) return false;
    const d = parseDateKey(nearestSession.date);
    const [h, m] = (nearestSession.start_time ?? "00:00").split(":").map(Number);
    d.setHours(h, m, 0, 0);
    return d.getTime() <= now.getTime();
  })();

  function bgStyle(url: string | null, blob: string | null): string | undefined {
    if (!url) return undefined;
    if (url.startsWith("/files/")) return blob ? `url("${blob}")` : undefined;
    return safeBackgroundImage(url);
  }

  // Обложка кампании ближайшей игры: из списка, а если кампании в нём нет
  // (игра в чужой кампании) — её карточкой. Широкий фон загрузить больше
  // негде (с досье кампании осталась одна «Обложка» — thumbnail), поэтому
  // у новых кампаний герой берёт её; старый фон, где он есть, в приоритете.
  const nearestInList = nearestSession ? campaigns.find((c) => c.id === nearestSession.campaign_id) : undefined;
  const nearestCard = useEntity<Campaign>("campaign", nearestSession && !nearestInList ? nearestSession.campaign_id : null).data;
  const nearestCampaign = nearestInList ?? nearestCard;
  const bgUrl = nearestSession ? (nearestCampaign?.background_image_url ?? nearestCampaign?.thumbnail_image_url ?? null) : null;
  const authBgBlob = useAuthenticatedFileUrl(bgUrl);

  function openCreateModal(date: string) {
    setCreateError(null);
    setCreating(false);
    setCreateModal({
      date,
      campaignId: campaigns[0] ? String(campaigns[0].id) : "",
      startTime: "",
      copyFromSessionId: "",
    });
  }

  const selectedCampaign = createModal
    ? campaigns.find((c) => c.id === Number(createModal.campaignId))
    : undefined;

  const oneshotSessions =
    useResource<SessionSummary[]>(
      createModal?.campaignId && selectedCampaign?.type === "oneshot" ? `/campaigns/${createModal.campaignId}/sessions` : null
    ).data ?? NO_SESSIONS;

  function setStatus(event: MiniEvent, status: SessionSummary["status"]) {
    return run(labelled("Статус сессии", () => write.put(`/sessions/${event.id}`, { status })), {
      affects: homeSessionAffects(event.id, event.campaignId),
    });
  }

  function eventMenuItems(event: MiniEvent): ContextMenuItem[] {
    return [
      {
        label: "Перейти в пульт управления сессией",
        onClick: () => navigate(`/sessions/${event.id}/live`),
      },
      {
            label: "Статус",
            children: [
              {
                label: "Запланировано",
                onClick: async () => {
                  await setStatus(event, "planned");
                },
              },
              {
                label: "Состоялась",
                onClick: async () => {
                  if(event.campaignRole==="gm")setFinanceSessionId(event.id);else await setStatus(event,"held");
                },
              },
              // «Отменена» здесь была, чтобы помнить срывы, но такая сессия
              // пропадала отовсюду живой записью. Отмена теперь одна — в архив,
              // и срывы помнит «Архив» (гриллинг «Сессий» 2026-10-23, Q7).
            ],
          },
      ...(event.campaignRole === "gm" ? [{
        label: "Разобрать игру",
        onClick: () => setFinanceSessionId(event.id),
      }] : []),
      {
        label: "Архивировать",
        danger: true,
        onClick: async () => {
          await run(labelled("Сессия не удалена", () => write.del(`/sessions/${event.id}`)), {
            affects: [...homeSessionAffects(event.id, event.campaignId), { path: "/archive" }],
          });
        },
      },
      {
        label: "+ Добавить сессию",
        onClick: () => openCreateModal(event.date),
      },
    ];
  }

  if (!initialLoad) return <div className="stack" style={{ padding: 24 }}><div className="card" style={{ height: 260, background: "var(--bg-elevated)" }} /><div className="card" style={{ height: 340, background: "var(--bg-elevated)" }} /></div>;

  async function createSessionFromModal() {
    if (!createModal || !createModal.campaignId || creating) return;
    if (!calendarDay(createModal.date)) {
      setCreateError("Неверная дата — такого дня не существует");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const campaignId = Number(createModal.campaignId);
      const created = await meeting.submit({
        campaign_id: Number(createModal.campaignId),
        date: createModal.date,
        start_time: createModal.startTime || null,
      });
      if (createModal.copyFromSessionId) {
        try {
          await copySessionPrep(Number(createModal.copyFromSessionId), created.id);
        } catch (e) {
          setCreateError(`Сессия создана, но копирование подготовки не удалось: ${String(e)}`);
          afterWrite(homeSessionAffects(created.id, campaignId));
          return;
        }
      }
      meeting.complete();
      setCreateModal(null);
      afterWrite(homeSessionAffects(created.id, campaignId));
    } catch (e) {
      setCreateError(String(e));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="stack" style={{ position: "relative" }}>
      {/* Фоновый слой — только если владелец задал СВОЙ фон главной. Раньше,
          когда своего фона не было, сюда подставлялась обложка ближайшей
          кампании — та же самая картинка, что и на герое, призраком на 15 %
          позади всей страницы: один арт работал дважды.

          Заголовка «Главная» здесь больше нет: имя экрана на экране по
          умолчанию — служебная надпись, а представляет страницу герой. */}
      {bgStyle(homeBgUrl, authHomeBgBlob) && (
        <div className="campaign-bg-layer cover-photo">
          <div className="cover-art-image" style={{ backgroundImage: bgStyle(homeBgUrl, authHomeBgBlob) }} />
        </div>
      )}

      {(calendarError || campaignsError) && (
        <LoadErrorCard
          message={<>Не удалось загрузить: {[calendarError, campaignsError].filter(Boolean).join(" · ")}</>}
          onRetry={retryLoad}
        />
      )}

      {/* P1 D-02: дубль EmptyState «Начни с хранилища» убран — единый OnboardingHero покрывает §1.11 */}
      {showOnboarding && sessionStorage.getItem("justCreated") && (
        <div className="card" style={{ background: "var(--paper)", border: "1px solid var(--line)", padding: "10px 12px", borderLeft: "3px solid var(--accent)" }}>
          <span style={{ fontFamily: "var(--font-ui)", fontSize: "var(--fs-micro)", textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 600 }}>Добро пожаловать, Мастер!</span>
          <span className="muted" style={{ marginLeft: 8, fontSize: "var(--fs-meta)" }}>Создайте кампанию. Мир можно добавить позже.</span>
        </div>
      )}
      {/* Герой — ближайшая игра во всю ширину над колонками (макет «Д»). */}
      {nearestSession && (
        // Ведёт в карточку сессии, а не в пульт: с главной ныряют
        // ГОТОВИТЬ ближайшую игру; кнопка в пульт есть в навигационном
        // виджете из любой точки приложения (подробнее — HomeHero).
        <HomeHero
          session={nearestSession}
          campaign={nearestCampaign}
          cover={bgStyle(bgUrl, authBgBlob)}
          started={heroStarted}
          onHeld={() => setFinanceSessionId(nearestSession.id)}
        />
      )}
      {showSessionEmptyState && !showOnboarding && (
        <HomeHeroEmpty onSchedule={() => openCreateModal(today)} />
      )}
      {showOnboarding && (
        <OnboardingHero
          systems={systems}
          settings={settings}
          campaigns={campaigns}
          players={players}
          sessionsCount={sessions.length}
          onRefresh={() =>
            void invalidateAffects(client, [
              { path: "/calendar" },
              { kind: "campaign", card: true },
              { kind: "system", card: true },
              { kind: "setting", card: true },
              { kind: "player" },
            ])
          }
        />
      )}

      <div className="home-layout">
        <div className="home-main">
          {/* Неразобранные игры. Стоит под героем, а не над ним: ближайшая игра
              важнее — за ней сюда и приходят, — а бухгалтерия не должна вставать
              между Мастером и подготовкой. Список строками, а не одной строкой
              со счётчиком: это разные кампании и разные вечера, и Мастер сам
              решает, с какой начать и где бросить. */}
          {overdueSessions.length > 0 && (
            <div className="d-block stack home-overdue" style={{ gap: 8 }}>
              <h2 className="d-plate">Игры прошли, но не отмечены</h2>
              {overdueSessions.map((s) => (
                <div key={s.id} className="row home-overdue-row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                    <Link to={`/sessions/${s.id}`}>
                      <strong>{s.campaign_name ?? "Кампания"}</strong>
                    </Link>
                    <span className="muted" style={{ fontFamily: "var(--font-mono)", fontSize: "var(--fs-meta)" }}>
                      {sessionLabel(s)} · {formatNearestDate(s.date)}
                      {s.start_time ? ` · ${s.start_time}` : ""}
                    </span>
                  </div>
                  {/* Не кислота: кислота на экране одна — у «Готовить» в герое. */}
                  <button type="button" className="d-btn d-btn--sm" onClick={() => setFinanceSessionId(s.id)}>
                    Разобрать
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Tiles — quick campaign row. */}
          {/* Пустое состояние: вместо скрытия entire блока показываем
              плитку создания — она служит и CTA, и объяснением, что тут будет. */}
          <div className="d-block home-section home-section-campaigns">
            <div className="d-plate-row">
              <h2 className="d-plate">Кампании</h2>
              {finance && <span className="d-note">Активных у мастера: {finance.campaigns}</span>}
              <Link className="d-end home-more" to="/campaigns">Все кампании ›</Link>
            </div>
            <div className="home-tiles">
              {campaigns.slice(0, 3).map((c) => (
                <CampaignCoverTile key={c.id} campaign={c} />
              ))}
              <CreateCampaignTile />
            </div>
          </div>

          {/* Случайная статья из справочника — «Напомню!». Сама не
              отрисуется, пока справочники пусты. */}
          <div className="home-section-article">
            <HomeArticleCard />
          </div>
        </div>

        {/* Рельс. Дизайн-ревизия вынесла отсюда два блока.

            «Обновления» — обслуживание приложения, а не владения мастера:
            переехали в «О программе», в навигации осталась точка.

            «Ближайшие сессии» — дубль героя дословно: виджет выводил до трёх
            сессий, каждую подписывал «Ближайшая сессия:», и первой строкой
            всегда шло то, что уже стоит героем во всю ширину. */}
        <div className="home-rail">
          {/* 2.2 §1.11: на пустой БД «Сводка» — кладбище нулей — не показываем */}
          {finance && campaigns.length > 0 && (
            <div className="d-block stack home-rail-stats">
              <h2 className="d-plate">Сводка</h2>
              {/* Плашки, а не кости: на главной силуэт кости выбивался из
                  ряда прямоугольных блоков вокруг. Кость осталась там, где
                  она значит бросок, — в характеристиках существ. */}
              <div className="finance-summary-card">
                {!loadHideFinance() && <EarningsSummary totals={finance.earnedByCurrency} />}
                <div className="finance-summary-row">
                  <div className="stat-plate">
                    <span className="stat-plate-value">{finance.heldSessions}</span>
                    <span className="stat-plate-label">Сессий провёл как мастер</span>
                  </div>
                  <div className="stat-plate">
                    <span className="stat-plate-value">{finance.playedSessions}</span>
                    <span className="stat-plate-label">Сессий сыграл как игрок</span>
                  </div>
                  <div className="stat-plate">
                    <span className="stat-plate-value">{finance.campaigns}</span>
                    <span className="stat-plate-label">Активных кампаний мастера</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2.2 календарь до первой кампании не нужен — сессии некуда вязать */}
          {campaigns.length > 0 && (
            <div className="d-block stack home-rail-calendar">
              <div className="d-plate-row">
                <h2 className="d-plate">Календарь</h2>
                <span className="d-end d-note"><LocalClock /></span>
              </div>
              <MiniCalendar
                events={miniEvents}
                onDayClick={(date) => openCreateModal(date)}
                // Клетка календаря показывает только число, поэтому меню
                // само называет игру, к которой относятся его пункты: иначе
                // «Не состоялась — в архив» в дне с игрой — действие вслепую.
                onEventContextMenu={(event, x, y) =>
                  setMenu({ x, y, title: event.campaignName ?? "Сессия", items: eventMenuItems(event) })
                }
                onDayContextMenu={(date, x, y) =>
                  setMenu({ x, y, items: [{ label: "+ Добавить сессию", onClick: () => openCreateModal(date) }] })
                }
              />
            </div>
          )}
         </div>
       </div>

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} title={menu.title} items={menu.items} onClose={() => setMenu(null)} />
      )}

      {createModal && selectedCampaign?.role === "gm" ? (
        <NewMeeting
          campaigns={campaigns}
          campaign={selectedCampaign}
          sessions={sessions}
          initialDate={createModal.date}
          initialTime={createModal.startTime}
          onPlayerCampaign={(campaignId, date, startTime) =>
            setCreateModal({ campaignId: String(campaignId), date, startTime, copyFromSessionId: "" })
          }
          close={() => setCreateModal(null)}
        />
      ) : createModal && (
        <Modal
          onClose={() => setCreateModal(null)}
          closeOnBackdropClick={false}
          className="home-session-modal"
          ariaLabel="Новая сессия"
        >
          <h3>Новая сессия</h3>
          <div className="stack">
            <label className="home-session-modal__field">
              <span>Кампания</span>
              <select
                value={createModal.campaignId}
                onChange={(e) => setCreateModal({ ...createModal, campaignId: e.target.value })}
                aria-describedby={campaigns.length === 0 ? "home-session-campaign-hint" : undefined}
              >
                <option value="">—</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {campaigns.length === 0 && (
              <span id="home-session-campaign-hint" className="home-session-modal__hint muted">
                Сначала создайте кампанию в разделе «Кампании»
              </span>
            )}
            <div className="home-session-modal__schedule">
              <label className="home-session-modal__field">
                <span>Дата</span>
                <input
                  type="date"
                  value={createModal.date}
                  onChange={(e) => setCreateModal({ ...createModal, date: e.target.value })}
                />
              </label>
              <label className="home-session-modal__field">
                <span>Время начала <span className="muted">(необязательно)</span></span>
                <input
                  type="time"
                  value={createModal.startTime}
                  onChange={(e) => setCreateModal({ ...createModal, startTime: e.target.value })}
                />
              </label>
            </div>
            {selectedCampaign?.type === "oneshot" && oneshotSessions.length > 0 && (
              <label className="home-session-modal__field">
                <span>Скопировать подготовку из прогона <span className="muted">(необязательно)</span></span>
                <select
                  value={createModal.copyFromSessionId}
                  onChange={(e) => setCreateModal({ ...createModal, copyFromSessionId: e.target.value })}
                >
                  <option value="">Не копировать</option>
                  {oneshotSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.date}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {createError && <LoadErrorCard message={createError} />}
            <div className="row modal-footer home-session-modal__actions">
              <button className="d-btn" onClick={() => setCreateModal(null)} disabled={creating}>Отмена</button>
              <button className="primary" onClick={createSessionFromModal} disabled={!createModal.campaignId || creating}>
                {creating ? "Создаю…" : "Создать"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {financeSessionId && (
        <SessionOutcomeModal
          sessionId={financeSessionId}
          onClose={() => setFinanceSessionId(null)}
          onSaved={() => afterWrite([{ path: "/calendar" }, { path: "/finance" }])}
        />
      )}
    </div>
  );
}
