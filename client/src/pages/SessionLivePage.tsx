import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { EditableTextCard } from "../components/EditableTextCard";
import { SessionOutcomeModal } from "../components/SessionOutcomeModal";
import { useEntity, useResource, useSaveEntity } from "../data/hooks";
import { loadPultFinishAction } from "../pultPrefs";
import { sessionPaths } from "../data/sessions";
import { isAtTable } from "../characterStatus";
import type { CampaignDetail, Character, SessionDetail, SessionUnionRow } from "../types";
import "../session.css";
import "../cockpit.css";
import { Pult } from "./pult/Pult";

const NO_CHARACTERS: Character[] = [];
const NO_UNION: SessionUnionRow[] = [];

export function SessionLivePage() {
  const { id } = useParams();
  const sessionId = Number(id);
  const [outcomeOpen, setOutcomeOpen] = useState(false);

  // Всё — из кэша слоя данных (docs/adr/0001). Запуск сцены, правка в другом
  // окне и заявка игрока обновляют задетое сами: счётчик запусков, который
  // раньше тянулся через полстраницы к панелям, больше не нужен.
  const sessionState = useEntity<SessionDetail>("session", sessionId);
  const session = sessionState.data ?? null;

  const campaignState = useEntity<CampaignDetail>("campaign", session?.campaign_id);
  const campaign = campaignState.data ?? null;
  const allCharacters =
    useResource<Character[]>(session ? sessionPaths.campaignCharacters(session.campaign_id) : null).data ??
    NO_CHARACTERS;
  // Партия стола — без запасных, погибших и ушедших (гриллинг «Партия», Q26).
  const characters = useMemo(() => allCharacters.filter(isAtTable), [allCharacters]);
  // Объединение зависит и от отметок приключений, и от того, какая сцена идёт
  // (пометка «в сцене»): запуск задевает сессию, и оно перечитывается само.
  const union = useResource<SessionUnionRow[]>(sessionPaths.castUnion(sessionId)).data ?? NO_UNION;

  const { save } = useSaveEntity<SessionDetail>("session", sessionId, {
    affects: session ? [{ path: sessionPaths.campaignSessions(session.campaign_id) }] : [],
  });

  // Текст из карточки: не сохранилось — карточка остаётся в правке с набранным,
  // а плашка предлагает повтор.
  async function saveText(patch: Partial<SessionDetail>) {
    if (!(await save(patch))) throw new Error("Не сохранилось");
  }

  // «Завершить» (SessionLiveControls) делает сессию проведённой. Про оплату
  // здесь по умолчанию НЕ спрашиваем: пульт закрывают, когда игра только
  // кончилась и все расходятся. Игра уйдёт в плашку неразобранных на Главной
  // и там дождётся. Кому удобнее считать сразу — включает окно во вкладке
  // настроек «Пульт сессии».
  function onFinished() {
    if (loadPultFinishAction() === "modal") setOutcomeOpen(true);
  }

  function reload() {
    sessionState.reload();
    campaignState.reload();
  }

  // Немой `return null` оставлял пустую страницу навсегда — и при неверном id,
  // и при упавшем сервере: за столом это белый экран без единого слова.
  let loadError: string | null = null;
  if (!session && sessionState.error != null) {
    loadError = sessionState.error || "Сессия не найдена или сервер не отвечает.";
  } else if (session && !campaign && campaignState.error != null) {
    loadError = campaignState.error || "Кампания сессии не читается.";
  }

  if (loadError) {
    return (
      <div className="stack session-live">
        <div className="card stack" role="alert">
          <strong>Пульт не открылся</strong>
          <span className="muted">{loadError}</span>
          <div className="row" style={{ gap: 8 }}>
            <button className="primary" onClick={reload}>
              Попробовать снова
            </button>
            <Link to={`/sessions/${sessionId}`}>К странице сессии</Link>
          </div>
        </div>
      </div>
    );
  }

  if (!session || !campaign) return <span className="muted">Открываем пульт…</span>;

  const panelProps = { sessionId, session, campaign, characters, union };

  if (campaign.role === "player") return <Link to={"/sessions/" + sessionId}>К встрече</Link>;
  return (
    <>
      <Pult
        key={sessionId}
        input={panelProps}
        onFinished={onFinished}
        idea={
          <EditableTextCard
            key={`idea-${session.id}`}
            title="Задумка на сессию"
            draftKey={`session-idea-${sessionId}`}
            value={session.idea_notes}
            onSave={(value) => saveText({ idea_notes: value })}
            entityType="session"
            entityId={sessionId}
            serverSyncsMentions
            collapsible
            defaultOpen
            summaryClassName="pult-drag-handle"
          />
        }
      />
      {outcomeOpen && <SessionOutcomeModal sessionId={sessionId} onClose={() => setOutcomeOpen(false)} />}
    </>
  );
}
