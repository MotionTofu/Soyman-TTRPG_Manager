import { calendarDay } from "@shared/firstMeeting";
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { PAYMENT_TYPE_LABELS, PAYMENT_TYPE_OPTIONS } from "../paymentTypes";
import { SessionLiveControls } from "../components/SessionLiveControls";
import { SessionResults } from "../components/SessionResults";
import { PrepSheetLink } from "../components/workbooks/WorkbookCampaignViews";
import { EntityPage } from "../components/EntityPage";
import { NavIcon } from "../components/NavIcons";
import { SectionDropZone } from "../components/SectionDropZone";
import { ResourcesSection } from "../components/ResourcesSection";
import { CheatSheetsSection } from "../components/CheatSheetsSection";
import { Modal } from "../components/Modal";
import { CutsceneBindings } from "../components/cutscenes/CutsceneBindings";
import { SessionSceneTree } from "../components/SessionSceneTree";
import { MentionText } from "../components/mentions/MentionText";
import { dataKeys } from "../data/entities";
import { useFieldDraft } from "../data/fieldDraft";
import { errorText, useAction, useAfterWrite, useEntity, useResource, useSaveEntity, write } from "../data/hooks";
import { showSaveError } from "../data/notices";
import { attendanceBody, secretStateAffects, sessionMoneyAffects, sessionPaths } from "../data/sessions";
import { useSettingCalendar } from "../hooks/useSettingCalendar";
import { useTabState } from "../hooks/useTabState";
import { useUndoDelete } from "../hooks/useUndoDelete";
import { elapsedDays, formatInworldDate, formatInworldRange } from "../inworldCalendar";
import { loadHideFinance } from "../financePrivacy";
import type {
  AttendanceRow,
  Campaign,
  Character,
  CampaignGrouped,
  PaymentType,
  Playlist,
  StorySecret,
  SessionDetail,
  SessionReport,
  SessionStatus,
  SessionSummary,
} from "../types";
import "../session.css";
import { SessionBattles } from "../components/SessionBattles";
import { sessionBattlesPath, type BattleSummary } from "../combat/battleLog";
import { sessionLabel } from "../sessionLabel";
import { SessionOutcomeModal } from "../components/SessionOutcomeModal";
import { SessionPassportCard } from "../components/SessionPaperCards";
import { SESSION_PASSPORT_FIELDS } from "../components/sessionPaperFields";
import { isAtTable } from "../characterStatus";

// Module-level so SectionDropZone (React.memo'd) sees a stable reference —
// an inline array literal in the JSX below would be a new object every
// render, defeating the memo on every unrelated keystroke on this page.

// Пустое — постоянными ссылками: иначе useMemo ниже пересчитывался бы на
// каждой отрисовке.
const NO_SESSIONS: SessionSummary[] = [];
const NO_PLAYLISTS: Playlist[] = [];
const NO_SECRETS: CampaignGrouped<StorySecret> = { groups: [], own: [] };

// «Хроника» переименована в «Резюме»: в ней теперь не летопись, а итог
// вечера — сколько прошло дней в мире, что раскрылось, кто пришёл и заплатил.
// «Резюме» стало «Итогами» (спека campaign-paper, Q45): ось «Что изменилось»
// рядом с лентой. Старые ссылки на «Резюме» открывают «Итоги».
const SESSION_TABS = ["Обзор", "Подготовка", "Итоги", "Ресурсы"] as const;
const SESSION_TAB_ALIASES = { Резюме: "Итоги" } as const;
type SessionTab = (typeof SESSION_TABS)[number];

const STATUS_LABELS: Record<string, string> = {
  planned: "Запланирована",
  held: "Состоялась",
  cancelled: "Отменена",
};

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function numberText(value: number | null): string {
  return value != null ? String(value) : "";
}

const NO_FIGHTS: BattleSummary[] = [];
// Игроку на подготовке — только эти две группы (Q17).
const PLOT_CHARACTER_TYPES = ["being", "character"];
const LOCATION_TYPES = ["location"];
const NO_CHARACTERS: Character[] = [];

export function SessionDetailPage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const navigate = useNavigate();
  const [tab, selectTab] = useTabState<SessionTab>(SESSION_TABS, "Обзор", SESSION_TAB_ALIASES);
  const [outcomeOpen, setOutcomeOpen] = useState(false);

  // Всё — из кэша слоя данных (docs/adr/0001): пульт в соседнем окне, игроки и
  // вынесенные панели обновляют задетое здесь сами, без перезагрузки страницы.
  const sessionState = useEntity<SessionDetail>("session", sessionId);
  const session = sessionState.data ?? null;
  const campaignId = session?.campaign_id ?? null;
  const campaign = useEntity<Campaign>("campaign", campaignId).data ?? null;
  const campaignSessions =
    useResource<SessionSummary[]>(campaignId != null ? sessionPaths.campaignSessions(campaignId) : null).data ??
    NO_SESSIONS;
  const battles = useResource<Playlist[]>(sessionPaths.playlists()).data ?? NO_PLAYLISTS;
  // Ответ хранится как есть, разложенным по приключениям: за столом
  // нераскрытая тайна почти всегда вспоминается вместе с приключением, из
  // которого тянется, и плоский список на семь десятков строк не давал
  // понять, где какая ветка.
  const secretsPath = campaignId != null ? sessionPaths.campaignSecrets(campaignId) : null;
  const secretData = useResource<CampaignGrouped<StorySecret>>(secretsPath).data ?? NO_SECRETS;
  const report = useResource<SessionReport>(sessionPaths.summary(sessionId)).data ?? null;
  // «Бои вечера» (шаг 4): плитка «Боёв» у проведённой, карточка — в «Итогах».
  const fights = useResource<BattleSummary[]>(sessionBattlesPath(sessionId)).data ?? NO_FIGHTS;
  // «За столом» в полосе у запланированной — партия стола (Q3 рестайла).
  const tableCharacters =
    useResource<Character[]>(campaign && campaign.role !== "player" ? sessionPaths.campaignCharacters(campaign.id) : null).data ??
    NO_CHARACTERS;

  // Поля статуса, оплаты и ставки задевают деньги кампании, остальные — только
  // сессию и список сессий кампании (data/sessions.ts).
  const { save } = useSaveEntity<SessionDetail>("session", sessionId, {
    affects: campaignId != null ? [{ path: sessionPaths.campaignSessions(campaignId) }] : [],
  });
  const { save: saveMoney } = useSaveEntity<SessionDetail>("session", sessionId, {
    affects: campaignId != null ? [{ kind: "campaign", id: campaignId }] : [],
  });
  const run = useAction();
  const afterWrite = useAfterWrite();
  const client = useQueryClient();

  // Поля, которые сохраняются по уходу из них. Пока Мастер в поле, значение,
  // пришедшее из другого окна, набранное не затирает (data/fieldDraft.ts).
  const dateField = useFieldDraft(session?.date ?? "");
  const startTimeField = useFieldDraft(session?.start_time ?? "");
  const stakeField = useFieldDraft(numberText(session?.stake_override ?? null));

  // Название и дата в мире правятся формой: черновик заводится при входе в
  // правку, а вне правки показывается то, что в сессии.
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [inworldYearDraft, setInworldYearDraft] = useState("");
  const [inworldMonthDraft, setInworldMonthDraft] = useState("");
  const [inworldDayDraft, setInworldDayDraft] = useState("");
  const [inworldYearEndDraft, setInworldYearEndDraft] = useState("");
  const [inworldMonthEndDraft, setInworldMonthEndDraft] = useState("");
  const [inworldDayEndDraft, setInworldDayEndDraft] = useState("");
  const [showEndDate, setShowEndDate] = useState(false);
  const [editingInworldDate, setEditingInworldDate] = useState(false);
  // Свёрнуто по умолчанию: нераскрытых тайн к середине кампании набирается
  // несколько десятков, и развёрнутый список закрывал собой весь «Обзор».
  // Открывают одно приключение — то, по которому сегодня играют.
  const [openSecretGroups, setOpenSecretGroups] = useState<string[]>([]);
  const calendar = useSettingCalendar(campaign?.setting_id);
  const { deleteWithUndo } = useUndoDelete();

  // Общее число тайн кампании — только для счётчиков «столько-то из
  // стольких-то»; сам список берётся из групп.
  const secretsTotal = useMemo(
    () => secretData.own.length + secretData.groups.reduce((n, g) => n + g.items.length, 0),
    [secretData]
  );

  // Нераскрытое, разложенное по приключениям. Пустые группы не показываются:
  // приключение, в котором всё раскрыто, на этом экране уже не долг.
  const unrevealedGroups = useMemo(() => {
    const open = (items: StorySecret[]) => items.filter((x) => x.state?.revealed !== 1);
    const out: { key: string; title: string; items: StorySecret[] }[] = [];
    const own = open(secretData.own);
    // Собственные тайны кампании идут первыми — тем же порядком, что в разделе
    // «Тайны и зацепки» профиля кампании.
    if (own.length > 0) out.push({ key: "own", title: "Тайны кампании", items: own });
    for (const g of secretData.groups) {
      const items = open(g.items);
      if (items.length > 0) out.push({ key: `arc-${g.arc.id}`, title: g.arc.name, items });
    }
    return out;
  }, [secretData]);

  // Плоский список того же самого — для шпаргалок, которым группировка ни к
  // чему, и для счётчика в шапке карточки.
  const unrevealedSecrets = useMemo(
    () => unrevealedGroups.flatMap((g) => g.items),
    [unrevealedGroups]
  );

  function toggleSecretGroup(key: string) {
    setOpenSecretGroups((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  const [cheatsOpen, setCheatsOpen] = useState(false);
  const [pendingReveal, setPendingReveal] = useState<StorySecret | null>(null);
  const [justRevealed, setJustRevealed] = useState<StorySecret | null>(null);

  // Отметка встаёт сразу — правкой кэша, без ожидания сервера. Списки, которых
  // она не касается, сохраняют ссылку, и React перерисовывает одну группу;
  // отказ сервера перечитывает тайны обратно.
  function patchSecretState(secretId: number, revealed: 0 | 1) {
    if (!secretsPath) return;
    const patch = (list: StorySecret[]) => {
      const i = list.findIndex((x) => x.id === secretId);
      if (i === -1) return list;
      const next = list.slice();
      next[i] = { ...list[i], state: { revealed, note: list[i].state?.note ?? "" } };
      return next;
    };
    client.setQueryData<CampaignGrouped<StorySecret>>(dataKeys.resource(secretsPath), (prev) =>
      prev
        ? {
            own: patch(prev.own),
            groups: prev.groups.map((g) => {
              const items = patch(g.items);
              return items === g.items ? g : { ...g, items };
            }),
          }
        : prev
    );
  }

  async function markSecretRevealed(secretId: number) {
    if (!session) return;
    const campaignOfSession = session.campaign_id;
    const secret = [...secretData.own, ...secretData.groups.flatMap((g) => g.items)].find((x) => x.id === secretId) ?? null;
    patchSecretState(secretId, 1);
    // Сессия уезжает вместе с отметкой: «Раскрылось в этот вечер» в резюме
    // строится по ней, а не по дате правки.
    const done = await run(
      async () => {
        await write.put(`/story/secrets/${secretId}/state`, {
          campaign_id: campaignOfSession,
          revealed: true,
          session_id: sessionId,
        });
        return true;
      },
      { affects: secretStateAffects(campaignOfSession, sessionId) }
    );
    if (done && secret) {
      setJustRevealed(secret);
      setTimeout(() => setJustRevealed((cur) => (cur?.id === secretId ? null : cur)), 5000);
    }
  }

  async function undoReveal(secretId: number) {
    if (!session) return;
    const campaignOfSession = session.campaign_id;
    setJustRevealed(null);
    patchSecretState(secretId, 0);
    await run(
      async () => {
        await write.put(`/story/secrets/${secretId}/state`, { campaign_id: campaignOfSession, revealed: false });
        return true;
      },
      { affects: secretStateAffects(campaignOfSession, sessionId) }
    );
  }

  // useMemo (not a plain filter) so ResourcesSection's React.memo sees a
  // stable array reference across renders that don't actually touch
  // session.resources — otherwise a new array every render defeats the memo.
  // Must run before the early return below (Rules of Hooks), hence the
  // null-guard here instead of relying on the guard to have already fired.
  const linkResources = useMemo(
    () => session?.resources.filter((r) => r.type === "link") ?? [],
    [session]
  );

  // Recommendation #4: the summary badge should reflect what's currently
  // typed in the date fields, not just what's already saved — so it updates
  // live as the GM fills the date in, before hitting "Сохранить дату". Вне
  // правки черновика нет, и сводка показывает то, что в сессии.
  const parseDraft = (v: string) => (v ? Number(v) : null);
  const draftYear = editingInworldDate ? parseDraft(inworldYearDraft) : session?.inworld_year ?? null;
  const draftMonth = editingInworldDate ? parseDraft(inworldMonthDraft) : session?.inworld_month ?? null;
  const draftDay = editingInworldDate ? parseDraft(inworldDayDraft) : session?.inworld_day ?? null;
  const draftYearEnd = editingInworldDate ? parseDraft(inworldYearEndDraft) : session?.inworld_year_end ?? null;
  const draftMonthEnd = editingInworldDate ? parseDraft(inworldMonthEndDraft) : session?.inworld_month_end ?? null;
  const draftDayEnd = editingInworldDate ? parseDraft(inworldDayEndDraft) : session?.inworld_day_end ?? null;
  const showEnd = editingInworldDate ? showEndDate : session?.inworld_year_end != null;
  const inworldBadge = calendar
    ? formatInworldDate(draftYear, draftMonth, draftDay, calendar.months, calendar.era)
    : null;
  const inworldBadgeEnd =
    calendar && showEnd
      ? formatInworldDate(draftYearEnd, draftMonthEnd, draftDayEnd, calendar.months, calendar.era)
      : null;

  if (!session || !campaign) {
    return (
      <p className="muted">
        {!session && sessionState.error != null ? `Сессия не открылась: ${sessionState.error}` : "Загрузка…"}
      </p>
    );
  }

  function setStatus(status: SessionStatus) {
    void saveMoney({ status });
  }

  function setBattlePlaylist(id: number | null) {
    void save({ battle_playlist_id: id });
  }

  function startTitleEdit() {
    setTitleDraft(session!.title || "");
    setEditingTitle(true);
  }

  function saveTitle() {
    setEditingTitle(false);
    void save({ title: titleDraft || null });
  }

  function setPaymentOverride(value: "" | PaymentType) {
    void saveMoney({ payment_override: value || null });
  }

  function saveStake() {
    stakeField.release();
    const next = stakeField.draft ? Number(stakeField.draft) : null;
    if (next === session!.stake_override) return;
    void saveMoney({ stake_override: next });
  }

  function saveStartTime() {
    startTimeField.release();
    const next = startTimeField.draft || null;
    if (next === (session!.start_time || null)) return;
    void save({ start_time: next });
  }

  function parseDraftInt(v: string): number | null {
    if (!v.trim()) return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    return Math.trunc(n);
  }

  function validateInworldDraft(): string | null {
    const y = parseDraftInt(inworldYearDraft);
    const m = parseDraftInt(inworldMonthDraft);
    const d = parseDraftInt(inworldDayDraft);
    // Если указана часть даты — проверяем диапазоны
    if (m !== null && (m < 1 || (calendar && calendar.months.length > 0 && m > calendar.months.length))) return "Месяц вне диапазона";
    if (d !== null) {
      if (d < 1 || d > 31) return "День должен быть 1–31";
      if (m !== null && calendar) {
        const month = calendar.months.find((x) => x.position === m);
        if (month && d > month.days) return `В месяце «${month.name}» только ${month.days} дней`;
      }
    }
    if (showEndDate) {
      const ye = parseDraftInt(inworldYearEndDraft);
      const me = parseDraftInt(inworldMonthEndDraft);
      const de = parseDraftInt(inworldDayEndDraft);
      if (me !== null && (me < 1 || (calendar && calendar.months.length > 0 && me > calendar.months.length))) return "Месяц окончания вне диапазона";
      if (de !== null) {
        if (de < 1 || de > 31) return "День окончания должен быть 1–31";
        if (me !== null && calendar) {
          const month = calendar.months.find((x) => x.position === me);
          if (month && de > month.days) return `В месяце «${month.name}» только ${month.days} дней`;
        }
      }
      // Конец не раньше начала (если оба заданы)
      if (y !== null && m !== null && d !== null && ye !== null && me !== null && de !== null && calendar) {
        try {
          const a = elapsedDays(y, m, d, calendar.months);
          const b = elapsedDays(ye, me, de, calendar.months);
          if (b < a) return "Дата окончания раньше начала";
        } catch {}
      }
      void ye; void me; void de;
    }
    void y;
    return null;
  }

  const inworldValidationError = editingInworldDate ? validateInworldDraft() : null;

  // Черновик даты в мире заводится из сессии при входе в правку.
  function startInworldEdit() {
    const s = session!;
    setInworldYearDraft(numberText(s.inworld_year));
    setInworldMonthDraft(numberText(s.inworld_month));
    setInworldDayDraft(numberText(s.inworld_day));
    setInworldYearEndDraft(numberText(s.inworld_year_end));
    setInworldMonthEndDraft(numberText(s.inworld_month_end));
    setInworldDayEndDraft(numberText(s.inworld_day_end));
    setShowEndDate(s.inworld_year_end != null);
    setEditingInworldDate(true);
  }

  function saveInworldDate() {
    if (validateInworldDraft()) return;
    const y = parseDraftInt(inworldYearDraft);
    const m = parseDraftInt(inworldMonthDraft);
    const d = parseDraftInt(inworldDayDraft);
    const ye = showEndDate ? parseDraftInt(inworldYearEndDraft) : null;
    const me = showEndDate ? parseDraftInt(inworldMonthEndDraft) : null;
    const de = showEndDate ? parseDraftInt(inworldDayEndDraft) : null;
    setEditingInworldDate(false);
    void save({
      inworld_year: y,
      inworld_month: m,
      inworld_day: d,
      inworld_year_end: ye,
      inworld_month_end: me,
      inworld_day_end: de,
    });
  }

  async function archiveSession() {
    const s = session!;
    const date = s.date || "Без даты";
    const affects = sessionMoneyAffects(sessionId, s.campaign_id);
    // Без catch падение молчало, а `navigate` ниже не срабатывал.
    try {
      await deleteWithUndo({
        entityName: `Сессия ${date}`,
        deleteFn: async () => {
          await write.del(`/sessions/${sessionId}`);
          afterWrite(affects);
        },
        restoreFn: async () => {
          await write.put(`/sessions/${sessionId}/restore`);
          afterWrite(affects);
        },
      });
    } catch (e) {
      showSaveError(`Не удалось архивировать сессию: ${errorText(e)}`);
      return;
    }
    navigate(`/campaigns/${s.campaign_id}`);
  }

  // Отметка встаёт сразу — правкой строки сессии в кэше; отказ сервера её
  // перечитывает обратно. Прощённое уходит в каждой отметке: без него сервер
  // стирал списанное Мастером (data/sessions.ts, attendanceBody).
  async function writeAttendance(next: AttendanceRow[]) {
    const campaignOfSession = session!.campaign_id;
    client.setQueryData<SessionDetail>(dataKeys.entity("session", sessionId), (prev) =>
      prev ? { ...prev, attendance: next } : prev
    );
    await run(
      async () => {
        await write.put(`/sessions/${sessionId}/attendance`, { attendance: attendanceBody(next) });
        return true;
      },
      { affects: sessionMoneyAffects(sessionId, campaignOfSession) }
    );
  }

  function updateAttendance(
    playerId: number,
    field: "attended" | "amount_paid" | "amount_forgiven",
    value: number
  ) {
    void writeAttendance(
      session!.attendance.map((a) => (a.player_id === playerId ? { ...a, [field]: value } : a))
    );
  }

  // Header checkbox column acts as a select-all/none toggle: if everyone is
  // already checked, clicking it clears everyone; otherwise it checks
  // everyone (mirrors a typical table "select all" header).
  function toggleAllAttendance() {
    const allChecked = session!.attendance.every((a) => !!a.attended);
    const nextValue = allChecked ? 0 : 1;
    void writeAttendance(session!.attendance.map((a) => ({ ...a, attended: nextValue })));
  }

  // Honors the campaign's payment_frequency × rate_split terms: "per_table"
  // splits the configured rate across attendees, "per_month" divides it
  // across however many sessions this campaign already has in that same
  // calendar month. A manual stake_override always wins outright.
  function defaultStake(): number {
    if (session!.stake_override != null) return session!.stake_override;
    let amount = campaign!.session_rate ?? 0;
    if (campaign!.rate_split === "per_table") {
      const attended = session!.attendance.filter((a) => a.attended).length;
      const attendeeCount = attended > 0 ? attended : session!.attendance.length || 1;
      amount = amount / attendeeCount;
    }
    if (campaign!.payment_frequency === "per_month") {
      const monthPrefix = session!.date.slice(0, 7);
      const sessionsThisMonth =
        campaignSessions.filter((s) => s.date.slice(0, 7) === monthPrefix).length || 1;
      amount = amount / sessionsThisMonth;
    }
    return Math.round(amount * 100) / 100;
  }

  // Mirrors toggleAllAttendance: pays everyone the currently-computed
  // default stake in one call, instead of clicking each row's own button.
  function payAllDefault() {
    const amount = defaultStake();
    void writeAttendance(session!.attendance.map((a) => ({ ...a, amount_paid: amount })));
  }

  // Перенос сессии — это правка её даты, а не заведение новой. Прежняя
  // кнопка «Перенести» создавала пустой дубль и помечала старую сессию
  // rescheduled: название, задумка, состав и подготовка оставались на
  // брошенной записи. Номер сессии считается по порядку дат, так что после
  // правки он пересчитается сам.
  function saveDate() {
    dateField.release();
    const next = dateField.draft;
    if (!next || next === session!.date) return;
    void save({ date: next });
  }

  const sortedSessions = [...campaignSessions].sort((a, b) => (a.date < b.date ? -1 : 1));
  const currentIndex = sortedSessions.findIndex((s) => s.id === sessionId);
  const prevSession = currentIndex > 0 ? sortedSessions[currentIndex - 1] : null;
  const nextSession =
    currentIndex >= 0 && currentIndex < sortedSessions.length - 1
      ? sortedSessions[currentIndex + 1]
      : null;

  const isPaidEffective = session.effective_payment_type === "paid";
  const isPlayer = campaign.role === "player";
  const hideFinance = loadHideFinance();
  const held = session.status === "held";

  const whenLabel = [
    new Date(`${session.date}T00:00:00`).toLocaleDateString("ru-RU", {
      day: "numeric",
      month: "long",
    }),
    session.start_time || null,
  ]
    .filter(Boolean)
    .join(", ");

  // «В мире» в шапке — промежуток одной строкой и БЕЗ эры: шапку читают
  // мельком, а «Летоисчисление Долин» дважды в строке — это половина её длины
  // на то, что и так известно. Полная запись с эрой осталась в «Обзоре».
  const worldLabel =
    (calendar
      ? formatInworldRange(
          { year: draftYear, month: draftMonth, day: draftDay },
          showEnd ? { year: draftYearEnd, month: draftMonthEnd, day: draftDayEnd } : null,
          calendar.months,
          ""
        )
      : null) ?? "не указана";

  // Сколько прошло внутриигровых дней. Считается тем же способом, что и
  // полоса времени на пульте, иначе они разошлись бы.
  const daysPassed =
    calendar &&
    session.inworld_year != null &&
    session.inworld_month != null &&
    session.inworld_day != null &&
    session.inworld_year_end != null &&
    session.inworld_month_end != null &&
    session.inworld_day_end != null
      ? elapsedDays(
          session.inworld_year_end,
          session.inworld_month_end,
          session.inworld_day_end,
          calendar.months
        ) -
        elapsedDays(
          session.inworld_year,
          session.inworld_month,
          session.inworld_day,
          calendar.months
        )
      : null;

  // Сводка паспорта на подготовке: заполненные поля первой строкой (Q5).
  const passportFilled = SESSION_PASSPORT_FIELDS.map((f) => ({
    key: f.key,
    label: f.label,
    text: ((f.key === "idea_notes" ? session.idea_notes : session.passport?.[f.key]) ?? "").trim().split("\n")[0],
  })).filter((f) => f.text);

  const tableCount = held
    ? session.attendance.filter((a) => !!a.attended).length
    : tableCharacters.filter(isAtTable).length;

  const allAttended = session.attendance.length > 0 && session.attendance.every((a) => !!a.attended);

  const titleEditor = (
    <div className="row">
      <input
        autoFocus
        placeholder={`Сессия №${session.session_number ?? ""}`}
        value={titleDraft}
        onChange={(e) => setTitleDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") saveTitle();
          if (e.key === "Escape") setEditingTitle(false);
        }}
      />
      <button className="primary" onClick={saveTitle}>
        Сохранить
      </button>
      <button onClick={() => setEditingTitle(false)}>Отмена</button>
    </div>
  );

  return (
    <EntityPage
      crumbs={[
        { label: "Кампании", to: "/campaigns" },
        { label: campaign.name, to: `/campaigns/${campaign.id}` },
        { label: sessionLabel(session) },
      ]}
      entityType="session"
      title={sessionLabel(session)}
      badges={
        <>
          {/* Переход к соседней сессии кампании. */}
          <button
            type="button"
            className="comp-mini"
            disabled={!prevSession}
            title={prevSession ? `${sessionLabel(prevSession)} — ${prevSession.date}` : "Это первая сессия кампании"}
            onClick={() => prevSession && navigate(`/sessions/${prevSession.id}`)}
          >
            ←
          </button>
          <button
            type="button"
            className="comp-mini"
            disabled={!nextSession}
            title={nextSession ? `${sessionLabel(nextSession)} — ${nextSession.date}` : "Это последняя сессия кампании"}
            onClick={() => nextSession && navigate(`/sessions/${nextSession.id}`)}
          >
            →
          </button>
          {/* Статус — штампом вместо плашки (макет Roll-Prep, Q1); ставка
              переехала в полосу. */}
          <span className="d-stamp sp-stamp">{STATUS_LABELS[session.status] ?? session.status}</span>
        </>
      }
      meta={
        // Шапка одной строкой на всех вкладках, только чтение: «когда», «в
        // мире» и номер — это то, что переспрашивают на любой вкладке, а
        // править их есть где (Обзор).
        <div className="sp-strip">
          <div className="sp-strip__cell">
            <span className="sp-label">Когда</span>
            <span className="sp-value">{whenLabel}</span>
          </div>
          {campaign.setting_id && (
            <div className="sp-strip__cell">
              <span className="sp-label">В мире</span>
              {worldLabel === "не указана" && !editingInworldDate ? (
                <button className="sp-value sp-value--cta" onClick={() => { selectTab("Обзор"); startInworldEdit(); }}>указать →</button>
              ) : (
                <span className="sp-value">{worldLabel}</span>
              )}
            </div>
          )}
          {/* Номер — в названии; вместо него ставка и сколько за столом (Q3). */}
          {!isPlayer && !hideFinance && isPaidEffective && (
            <div className="sp-strip__cell">
              <span className="sp-label">Ставка</span>
              <span className="sp-value">
                {session.stake_override ?? campaign.session_rate} {campaign.currency}
              </span>
            </div>
          )}
          {tableCount > 0 && (
            <div className="sp-strip__cell">
              <span className="sp-label">За столом</span>
              <span className="sp-value">
                {tableCount} {plural(tableCount, "игрок", "игрока", "игроков")}
              </span>
            </div>
          )}
        </div>
      }
      // Главная кнопка — по состоянию (Q2): запланированную начинают, к идущей
      // приходят за пультом, у проведённой главной нет.
      primaryAction={
        !isPlayer ? (
          <SessionLiveControls
            session={session}
            pult={
              <button
                className={session.live_mode === "live" ? "d-btn d-btn--primary" : "d-btn d-btn--sm"}
                onClick={() => navigate(`/sessions/${sessionId}/live`)}
              >
                <NavIcon name="die" /> Пульт сессии
              </button>
            }
          />
        ) : undefined
      }
      actions={[
        { label: "Переименовать сессию", onClick: startTitleEdit },
        { label: "Архивировать", danger: true, onClick: archiveSession },
      ]}
      // Бумага (спека campaign-paper, доски 46–47).
      paper
      titleAbove
      tabs={SESSION_TABS}
      tab={tab}
      onTab={(t) => selectTab(t as SessionTab)}
    >
      {editingTitle && <div className="card">{titleEditor}</div>}


      {tab === "Обзор" && (
        // Досье (спека campaign-paper, Q43; доска 46): слева — когда, в мире,
        // статус и ставка; справа — паспорт вечера и тайны к раскрытию.
        <div className="dossier session-overview">
          <aside className="dossier__aside">
          {/* Решения о вечере — подписаны капсом над значением (макет
              владельца, 2026-08-21). */}
          {!isPlayer && (
            <div className="sp-deal">
                  <label className="sp-deal__cell">
                    <span className="sp-deal__label">Статус</span>
                    <span className="sp-deal__body">
                      <select
                        value={session.status}
                        title={STATUS_LABELS[session.status] ?? session.status}
                        onChange={(e) => setStatus(e.target.value as SessionStatus)}
                      >
                        {/* Подписи берутся из того же словаря, что и значок в
                        шапке: раньше список говорил «Отмена», а значок —
                        «Отменена». */}
                        {Object.entries(STATUS_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <i className="sp-deal__caret" />
                    </span>
                  </label>
                  {!hideFinance && isPaidEffective && (
                    <label className="sp-deal__cell">
                      <span className="sp-deal__label">Ставка</span>
                      <span className="sp-deal__body">
                        <input
                          value={stakeField.draft}
                          placeholder={String(campaign.session_rate)}
                          onFocus={stakeField.hold}
                          onChange={(e) => stakeField.setDraft(e.target.value)}
                          onBlur={saveStake}
                        />
                        <span className="sp-deal__unit">{campaign.currency}</span>
                      </span>
                    </label>
                  )}
                </div>
          )}

          {/* Два времени, а не одно поле на четыре значения: слева когда
              садимся за стол, справа какое число в мире. Это разные вопросы,
              и слепленные в ряд они читались как один невнятный список. */}
          <div className="card sp-time">
            <div className="sp-time__side">
              <div className="sp-time__head">
                <NavIcon name="calendar" /> За столом
              </div>
              <div className="sp-time__body">
                {/* Дата правится и в кампаниях, где владелец играет, а не
                    ведёт (решение владельца, 2026-08-20): статус, оплата и
                    пульт там скрыты как чужая епархия, а дата — то, что
                    переносят всей группой. */}
                <label className="sp-field">
                  <span className="sp-label">Дата</span>
                  {!calendarDay(session.date) && <span role="alert">Уточните дату {session.date}</span>}
                  <input
                    type="date"
                    value={dateField.draft}
                    onFocus={dateField.hold}
                    onChange={(e) => dateField.setDraft(e.target.value)}
                    onBlur={saveDate}
                  />
                </label>
                <label className="sp-field">
                  <span className="sp-label">Начало</span>
                  <input
                    type="time"
                    value={startTimeField.draft}
                    onFocus={startTimeField.hold}
                    onChange={(e) => startTimeField.setDraft(e.target.value)}
                    onBlur={saveStartTime}
                  />
                </label>
              </div>
            </div>

            <div className="sp-time__split" />

            <div className="sp-time__side">
              <div className="sp-time__head">
                <NavIcon name="globe" /> В мире
              </div>
              <div className="sp-time__body">
                {!campaign.setting_id || !calendar ? (
                  <span className="muted">
                    У кампании нет сеттинга — внутриигровой даты не из чего собрать.
                  </span>
                ) : !editingInworldDate ? (
                  <>
                    <div className="sp-field">
                      <span className="sp-label">Начало</span>
                      <button className="sp-inworld" onClick={startInworldEdit}>
                        {inworldBadge ?? "указать дату"}
                      </button>
                    </div>
                    <div className="sp-field">
                      <span className="sp-label">Конец</span>
                      <button
                        className={`sp-inworld${inworldBadgeEnd ? "" : " is-empty"}`}
                        onClick={startInworldEdit}
                      >
                        {inworldBadgeEnd ?? "не указан"}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="sp-inworld-edit">
                    <div className="sp-inworld-edit__grid">
                      <span className="sp-inworld-edit__label">Год</span>
                      <div className="sp-inworld-edit__field">
                        <input
                          type="number"
                          value={inworldYearDraft}
                          onChange={(e) => setInworldYearDraft(e.target.value)}
                          placeholder="—"
                        />
                      </div>
                      <span className="sp-inworld-edit__label">Месяц</span>
                      <div className="sp-inworld-edit__field">
                        <select
                          value={inworldMonthDraft}
                          onChange={(e) => setInworldMonthDraft(e.target.value)}
                          disabled={calendar.months.length === 0}
                        >
                          <option value="">—</option>
                          {calendar.months.map((m) => (
                            <option key={m.id} value={m.position}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <span className="sp-inworld-edit__label">День</span>
                      <div className="sp-inworld-edit__field">
                        <input
                          type="number"
                          value={inworldDayDraft}
                          onChange={(e) => setInworldDayDraft(e.target.value)}
                          placeholder="—"
                        />
                      </div>
                    </div>
                    <label className="sp-inworld-edit__check">
                      <input
                        type="checkbox"
                        checked={showEndDate}
                        onChange={(e) => setShowEndDate(e.target.checked)}
                      />
                      указать дату окончания
                    </label>
                    {showEndDate && (
                      <div className="sp-inworld-edit__grid">
                        <span className="sp-inworld-edit__label">Конец — год</span>
                        <div className="sp-inworld-edit__field">
                          <input
                            type="number"
                            value={inworldYearEndDraft}
                            onChange={(e) => setInworldYearEndDraft(e.target.value)}
                            placeholder="—"
                          />
                        </div>
                        <span className="sp-inworld-edit__label">Конец — месяц</span>
                        <div className="sp-inworld-edit__field">
                          <select
                            value={inworldMonthEndDraft}
                            onChange={(e) => setInworldMonthEndDraft(e.target.value)}
                            disabled={calendar.months.length === 0}
                          >
                            <option value="">—</option>
                            {calendar.months.map((m) => (
                              <option key={m.id} value={m.position}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <span className="sp-inworld-edit__label">Конец — день</span>
                        <div className="sp-inworld-edit__field">
                          <input
                            type="number"
                            value={inworldDayEndDraft}
                            onChange={(e) => setInworldDayEndDraft(e.target.value)}
                            placeholder="—"
                          />
                        </div>
                      </div>
                    )}
                    {showEndDate && !inworldValidationError && draftYear !== null && draftMonth !== null && draftDay !== null && draftYearEnd !== null && draftMonthEnd !== null && draftDayEnd !== null && calendar && (() => { try { const d = elapsedDays(draftYearEnd, draftMonthEnd, draftDayEnd, calendar.months) - elapsedDays(draftYear, draftMonth, draftDay, calendar.months); return d >= 0 ? <span className="sp-inworld-edit__hint">Пройдёт {d} {plural(d, "день", "дня", "дней")}</span> : null; } catch { return null; } })()}
                    {inworldValidationError && (
                      <span className="sp-inworld-edit__error">{inworldValidationError}</span>
                    )}
                    <div className="sp-inworld-edit__actions">
                      <button className="primary" onClick={saveInworldDate} disabled={!!inworldValidationError}>
                        Сохранить дату
                      </button>
                      <button onClick={() => setEditingInworldDate(false)}>Отмена</button>
                    </div>
                    {calendar.months.length === 0 && (
                      <span className="muted sp-inworld-edit__hint">
                        Настройте месяцы в{" "}
                        <Link to={`/settings/${campaign.setting_id}`}>календаре сеттинга</Link>,
                        чтобы выбирать месяц из списка.
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          </aside>
          <div className="dossier__main">
          {!isPlayer && <SessionPassportCard session={session} settingId={campaign.setting_id} />}
          {/* Нераскрытые тайны переехали сюда из «Хроники»: это долг,
              перенесённый с прошлых вечеров, и смотреть на него надо, когда
              вечер только назначают, а не когда он кончился. */}
          {!isPlayer && unrevealedSecrets.length > 0 && (
            <div className="card sp-secrets">
              <div className="sp-secrets__head">
                <span className="sp-title">Нераскрытые тайны и зацепки</span>
                <span className="sp-count">
                  {unrevealedSecrets.length} из {secretsTotal}
                </span>
                <span style={{ flex: 1 }} />
                <span className="muted sp-note">перенесены с прошлых сессий кампании</span>
              </div>
              <div className="sp-secrets__body">
                {unrevealedGroups.map((g) => {
                  const open = openSecretGroups.includes(g.key);
                  return (
                    <div key={g.key} className={`sp-secrets__group${open ? " is-open" : ""}`}>
                      <button
                        className="sp-secrets__group-head"
                        onClick={() => toggleSecretGroup(g.key)}
                      >
                        <i className={`sp-turn is-small${open ? " is-open" : ""}`} />
                        <span className="sp-secrets__group-name">{g.title}</span>
                        <span className="sp-count">{g.items.length}</span>
                      </button>
                      {open &&
                        g.items.map((s) => (
                          <label key={s.id} className="sp-secret">
                            <input type="checkbox" onChange={() => setPendingReveal(s)} />
                            <span style={{ minWidth: 0 }}>
                              <span className="sp-secret__title">{s.title}</span>
                              {s.content && (
                                <div className="sp-secret__content">
                                  <MentionText text={s.content} />
                                </div>
                              )}
                            </span>
                          </label>
                        ))}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {justRevealed && (
            <div className="sp-reveal-toast">
              <span>«{justRevealed.title}» — отмечена раскрытой</span>
              <button onClick={() => undoReveal(justRevealed.id)}>Отменить</button>
              <button className="sp-reveal-toast__close" onClick={() => setJustRevealed(null)}>✕</button>
            </div>
          )}
          {pendingReveal && (
            <Modal onClose={() => setPendingReveal(null)}>
              <div className="stack">
                <h3 style={{ margin: 0 }}>Раскрыть тайну?</h3>
                <p className="muted" style={{ margin: 0 }}>
                  «{pendingReveal.title}» отметится как раскрытая в этой сессии и попадёт в «Раскрылось в этот вечер». Отменить можно в течение 5 секунд.
                </p>
                <div className="row">
                  <button
                    className="primary"
                    onClick={() => {
                      const id = pendingReveal.id;
                      setPendingReveal(null);
                      markSecretRevealed(id);
                    }}
                  >
                    Раскрыть
                  </button>
                  <button onClick={() => setPendingReveal(null)}>Отмена</button>
                </div>
              </div>
            </Modal>
          )}
          </div>
        </div>
      )}

      {tab === "Подготовка" && (
        // Макет Roll-Prep (Q4–Q7, Q17): главный блок — сцены на вечер с
        // колонкой «Кого они приведут», под ним план катсцен и боевая тема;
        // справа сводки паспорта и тайн (правят их на «Обзоре») и шпаргалки.
        <div className={isPlayer ? "stack" : "sp-prep"}>
          <div className="stack sp-prep__main">
            {campaignId != null && <PrepSheetLink campaignId={campaignId} />}
            {isPlayer ? (
              // Игроку — только то, что Мастер положил рукой, без дерева и
              // состава сцен: иначе подготовка выдала бы, кого ждать (Q17).
              <section className="d-block sp-union sp-union--player">
                <span className="sp-union__label">Сюжетные персонажи</span>
                <SectionDropZone
                  entityType="session"
                  entityId={sessionId}
                  section="plot_characters"
                  acceptTypes={PLOT_CHARACTER_TYPES}
                  placeholder="Пока никого"
                  pills
                />
                <span className="sp-union__label">Локации</span>
                <SectionDropZone
                  entityType="session"
                  entityId={sessionId}
                  section="locations"
                  acceptTypes={LOCATION_TYPES}
                  placeholder="Пока нигде"
                  pills
                />
              </section>
            ) : (
              <SessionSceneTree sessionId={sessionId} ideaNotes={session.idea_notes} />
            )}
            {!isPlayer && (
              <div className="sp-prep__pair">
                <section className="d-block">
                  <CutsceneBindings context={{ kind: "session", sessionId, campaignId }} brief />
                </section>
                <section className="d-block sp-prep__battle">
                  <h2 className="d-plate">Боевая тема</h2>
                  <select
                    aria-label="Боевая тема"
                    value={session.battle_playlist_id ?? ""}
                    onChange={(e) => setBattlePlaylist(e.target.value ? Number(e.target.value) : null)}
                  >
                    <option value="">— из набора —</option>
                    {battles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </section>
              </div>
            )}
          </div>

          {!isPlayer && (
            <aside className="stack sp-prep__side">
              <section className="d-block">
                <h2 className="d-plate">Паспорт вечера</h2>
                {passportFilled.length === 0 ? (
                  <p className="sp-prep__empty">Пусто: что вечер обещает, какие вопросы решаются.</p>
                ) : (
                  passportFilled.map((f) => (
                    <div key={f.key} className="sp-prep__pass">
                      <span className="d-note">{f.label}</span>
                      <span className="sp-prep__pass-text">{f.text}</span>
                    </div>
                  ))
                )}
                <button type="button" className="sp-more" onClick={() => selectTab("Обзор")}>
                  {passportFilled.length === 0 ? "Заполнить ›" : "Править ›"}
                </button>
              </section>
              <section className="d-block">
                <div className="d-plate-row">
                  <h2 className="d-plate">Тайны</h2>
                  <span className="d-note">
                    {unrevealedSecrets.length} ИЗ {secretsTotal}
                  </span>
                </div>
                {unrevealedGroups.length === 0 ? (
                  <p className="sp-prep__empty">Нераскрытых тайн нет.</p>
                ) : (
                  unrevealedGroups.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      className="sp-prep__group"
                      title="Открыть на «Обзоре»"
                      onClick={() => {
                        setOpenSecretGroups((prev) => (prev.includes(g.key) ? prev : [...prev, g.key]));
                        selectTab("Обзор");
                      }}
                    >
                      <span>{g.title}</span>
                      <span className="sp-prep__num">{g.items.length}</span>
                    </button>
                  ))
                )}
                <p className="d-mono sp-prep__foot">Перенесены с прошлых сессий</p>
              </section>
              <section className="d-block">
                <h2 className="d-plate">Шпаргалки</h2>
                <button type="button" className="sp-more" onClick={() => setCheatsOpen(true)}>
                  Сессия, персонажи, бой ›
                </button>
              </section>
            </aside>
          )}
          {cheatsOpen && (
            <Modal wide onClose={() => setCheatsOpen(false)} ariaLabel="Шпаргалки">
              <CheatSheetsSection
                sessionId={sessionId}
                campaignId={session.campaign_id}
                ideaNotes={session.idea_notes}
                cheatsheetData={session.cheatsheet_data}
                unrevealedSecrets={unrevealedSecrets}
              />
            </Modal>
          )}
        </div>
      )}

      {tab === "Итоги" && (
        <div className="stack">
          {/* Числа вечера появляются только у проведённой сессии: «прошло 0
              дней, раскрыто 0 тайн» на ещё не сыгранной выглядит как
              сломанный подсчёт, а не как «ещё не время». */}
          {held && report && (
            <div className="sp-stats">
              {daysPassed != null && (
                <div className="sp-stat is-lead">
                  <span className="sp-label">Прошло в мире</span>
                  <span className="sp-stat__value">
                    {daysPassed} {plural(daysPassed, "день", "дня", "дней")}
                  </span>
                  <span className="sp-stat__note">{worldLabel}</span>
                </div>
              )}
              <div className="sp-stat">
                <span className="sp-label">Сыграно сцен</span>
                <span className="sp-stat__value">{report.played}</span>
                <span className="sp-stat__note">
                  из {report.planned} {plural(report.planned, "заготовленной", "заготовленных", "заготовленных")}
                </span>
              </div>
              <div className="sp-stat">
                <span className="sp-label">Раскрыто тайн</span>
                <span className="sp-stat__value">{report.revealed.length}</span>
                <span className="sp-stat__note">из {secretsTotal} по кампании</span>
              </div>
              <div className="sp-stat">
                <span className="sp-label">Боёв</span>
                <span className="sp-stat__value">{fights.length}</span>
                {fights.some((b) => b.carried_to != null || b.carry_pending) && (
                  <span className="sp-stat__note">один продолжится</span>
                )}
              </div>
            </div>
          )}

          <SessionBattles sessionId={session.id} isPlayer={isPlayer} />

          <SessionResults session={session} campaignId={campaign.id} settingId={campaign.setting_id} isPlayer={isPlayer} />

          {held && report && (
            <div className="card sp-revealed">
              <div className="sp-secrets__head">
                <span className="sp-title">Раскрылось в этот вечер</span>
              </div>
              <div className="stack sp-secrets__body">
                {report.revealed.map((r) => (
                  <div key={r.id} className="row" style={{ gap: 8, alignItems: "baseline" }}>
                    <NavIcon name="check" />
                    <span>{r.title}</span>
                  </div>
                ))}
                {report.revealed.length === 0 && (
                  <span className="muted">Ни одной — партия ходила кругами.</span>
                )}
              </div>
            </div>
          )}

          {!held && (
            <div className="sp-pending">
              <NavIcon name="clock" />
              <span>
                Остальное соберётся, когда отметите сессию проведённой: сколько прошло
                внутриигровых дней и какие тайны раскрылись.
              </span>
            </div>
          )}

          {/* Игроки переехали сюда из «Обзора»: состав кампании из сессии в
              сессию один и тот же, а «кто пришёл» и «кто заплатил» отмечают
              ПОСЛЕ вечера, вместе с остальным итогом. */}
          <details className="paper-fold" open>
            <summary>{!isPlayer && !hideFinance ? "Игроки и оплата" : "Игроки"}</summary>
            {!isPlayer && (
              <div className="sp-deal sp-deal--fold">
                  {!hideFinance && (
                    <label className="sp-deal__cell">
                      <span className="sp-deal__label">Оплата</span>
                      <span className="sp-deal__body">
                        <select
                          value={session.payment_override ?? ""}
                          title={session.payment_override ? PAYMENT_TYPE_LABELS[session.payment_override as PaymentType] ?? "" : `Как в кампании (${PAYMENT_TYPE_LABELS[campaignPaymentLabel(session, campaign)]})`}
                          onChange={(e) => setPaymentOverride(e.target.value as "" | PaymentType)}
                        >
                          <option value="">
                            Как в кампании (
                            {PAYMENT_TYPE_LABELS[campaignPaymentLabel(session, campaign)]})
                          </option>
                          {PAYMENT_TYPE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        <i className="sp-deal__caret" />
                      </span>
                    </label>
                  )}
              </div>
            )}
            <div className="session-attendance-table-wrap">
              <table className="session-attendance-table">
                <thead>
                  <tr>
                    <th>Игрок</th>
                    <th>
                      <label className="sp-check-head" title="Отметить/снять всех">
                        <input type="checkbox" checked={allAttended} onChange={toggleAllAttendance} />
                        Пришёл
                      </label>
                    </th>
                    {!isPlayer && !hideFinance && (
                      <th>
                        {isPaidEffective ? (
                          <button type="button" className="sp-head-btn" title="Оплатить всем по умолчанию" onClick={payAllDefault}>
                            Оплачено · всем
                          </button>
                        ) : (
                          "Оплачено"
                        )}
                      </th>
                    )}
                    {!isPlayer && !hideFinance && isPaidEffective && <th></th>}
                    {!isPlayer && !hideFinance && isPaidEffective && <th title="Списанное Мастером — долг закрывает, в «заработано» не идёт">Прощено</th>}
                  </tr>
                </thead>
                <tbody>
                  {session.attendance.map((a) => (
                    <tr key={a.player_id}>
                      <td data-label="Игрок">{a.name}</td>
                      <td data-label="Пришёл">
                        <input
                          type="checkbox"
                          checked={!!a.attended}
                          onChange={(e) =>
                            updateAttendance(a.player_id, "attended", e.target.checked ? 1 : 0)
                          }
                        />
                      </td>
                      {!isPlayer && !hideFinance && (
                        <td data-label="Оплачено">
                          <input
                            type="number"
                            style={{ width: 90 }}
                            value={a.amount_paid || ""}
                            placeholder="0"
                            disabled={session.effective_payment_type === "free"}
                            onChange={(e) =>
                              updateAttendance(a.player_id, "amount_paid", Number(e.target.value) || 0)
                            }
                          />
                        </td>
                      )}
                      {!isPlayer && !hideFinance && isPaidEffective && (
                        <td>
                          <button onClick={() => updateAttendance(a.player_id, "amount_paid", defaultStake())}>
                            Ставка ({defaultStake()})
                          </button>
                        </td>
                      )}
                      {!isPlayer && !hideFinance && isPaidEffective && (
                        <td data-label="Прощено">
                          <input
                            type="number"
                            style={{ width: 90 }}
                            value={a.amount_forgiven || ""}
                            placeholder="0"
                            onChange={(e) =>
                              updateAttendance(a.player_id, "amount_forgiven", Number(e.target.value) || 0)
                            }
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                  {session.attendance.length === 0 && (
                    <tr>
                      <td colSpan={isPlayer || hideFinance ? 2 : 4} className="muted">
                        В составе кампании нет игроков.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </details>

          {/* Раньше кнопка просто ставила held, и деньги оставались невнесёнными:
              статус проставлен, напоминать больше нечему, а сводка занижена.
              Теперь оба вопроса задаёт одно окно, и его можно закрыть, ничего
              не заполнив. */}
          {!isPlayer && !held && (
            <button className="primary sp-finish" onClick={() => setOutcomeOpen(true)}>
              Отметить сессию проведённой
            </button>
          )}
          {!isPlayer && outcomeOpen && (
            <SessionOutcomeModal sessionId={sessionId} onClose={() => setOutcomeOpen(false)} />
          )}
        </div>
      )}

      {tab === "Ресурсы" && (
        <ResourcesSection
          scope="session"
          entityId={sessionId}
          resources={linkResources}
          settingId={campaign?.setting_id ?? null}
        />
      )}
    </EntityPage>
  );
}

function campaignPaymentLabel(session: SessionDetail, campaign: Campaign): PaymentType {
  return session.campaign_payment_type ?? campaign.payment_type;
}
