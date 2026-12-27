import { Link, useNavigate } from "react-router-dom";
import { useAction, useAfterWrite, useEntity, useResource, write } from "../../data/hooks";
import { labelled } from "../../data/notices";
import { campaignFieldsAffects, campaignPaths } from "../../data/campaigns";
import type { Affect } from "../../data/entities";
import { useUndoDelete } from "../../hooks/useUndoDelete";
import { plural } from "../../sceneKinds";
import { sessionLabel } from "../../sessionLabel";
import { formatDateKeyRu } from "../../utils/date";
import { SESSION_OUTCOME_FIELDS, SESSION_PASSPORT_FIELDS } from "../sessionPaperFields";
import { NavIcon } from "../NavIcons";
import { stripMentions } from "../../mentions";
import { FirstMeeting } from "./ProfileBook";
import { currentAdventureId } from "./overview";
import { linePath, readLines, type Lines } from "./lines";
import { isAtTable } from "../../characterStatus";
import type { Character, CampaignAdventureTree, CampaignDetail, CampaignGrouped, StorySecret, CampaignDebt, SessionDetail, SessionSummary } from "../../types";

export function CampaignProgress({ campaign, next, last, onStory, onParty }: {
  campaign: CampaignDetail;
  next?: SessionSummary;
  last?: SessionSummary;
  onStory: (section: string, id?: number) => void;
  onParty: (hero?:number) => void;
}) {
  const planned = useEntity<SessionDetail>("session", next?.id ?? null).data;
  const played = useEntity<SessionDetail>("session", last?.id ?? null).data;
  const tree = useResource<CampaignAdventureTree[]>(campaignPaths.tree(campaign.id)).data ?? [];
  const current = currentAdventureId(tree);
  const adventure = tree.find(a => a.id === current && !a.is_default);
  const story = useResource<CampaignGrouped<StorySecret>>(campaignPaths.secrets(campaign.id));
  const document = useResource<Lines>(linePath(campaign.id));
  const active = readLines(document.data,story.data).filter(l=>l.status===0);
  const characters = useResource<Character[]>(campaignPaths.characters(campaign.id)).data ?? [];
  const party = campaign.roster.filter(r => r.roster_status !== "left");
  const plan: Record<string,string> = { ...planned?.passport, idea_notes: planned?.idea_notes ?? "" };
  const oneshot = campaign.type === "oneshot";
  const date = (s:SessionSummary) => [s.title && s.session_number ? `Сессия №${s.session_number}` : "", formatDateKeyRu(s.date), s.start_time].filter(Boolean).join(" · ");
  return <>
    <section className={last ? "co-block d-focal" : "co-block d-block"}>
      <div className="d-gh"><h3 className="d-plate">{last ? "Сейчас в кампании" : "К первой встрече"}</h3>
        {adventure && <button className="wiki-link d-end" onClick={() => onStory("chapters",adventure.id)}>{adventure.name} ↗</button>}</div>
      {last && <div className="co-session">
        <span className="d-mono">{date(last)}</span><h3>{sessionLabel(last)}</h3>
        {SESSION_OUTCOME_FIELDS.filter(f => played?.outcomes?.[f.key]?.trim()).map(f =>
          <p key={f.key} className="co-summary"><strong>{f.label}</strong> · {stripMentions(played!.outcomes![f.key])}</p>)}
        <Link className="wiki-link" to={`/sessions/${last.id}?tab=Итоги`}>Итоги встречи ›</Link>
      </div>}
      {next && <div className="co-session co-next">
        <span className="d-mono">{date(next)}</span><h3>{sessionLabel(next)}</h3>
        {SESSION_PASSPORT_FIELDS.filter(f => plan[f.key]?.trim()).map(f =>
          <p key={f.key} className="co-summary"><strong>{f.label}</strong> · {stripMentions(plan[f.key])}</p>)}
        <Link className="d-btn d-btn--primary" to={`/sessions/${next.id}`}>
          {oneshot ? "Готовить прогон" : `Готовить сессию${next.session_number ? " №"+next.session_number : ""}`}
        </Link>
      </div>}
      <FirstMeeting campaign={campaign} played={!!last} />
    </section>
    {!!active.length && <section className="co-block d-block">
      <div className="d-gh"><h3 className="d-plate">Активные линии</h3>
        <button className="wiki-link d-end" onClick={() => onStory("lines")}>В сюжет ›</button></div>
      {active.map(s => <button className="co-item" key={s.id} onClick={() => onStory("lines",s.id)}>
        <span><b>{s.title}</b>{s.now && <small className="co-summary">{stripMentions(s.now)}</small>}</span>›</button>)}
    </section>}
    <section className="co-block d-block">
      <div className="d-gh"><h3 className="d-plate">Партия</h3>
        <button className="wiki-link d-end" onClick={()=>onParty()}>{party.length ? `${party.length} ${plural(party.length,"игрок","игрока","игроков")}` : "Собрать партию"} ›</button></div>
      {party.map(p => <div className="wiki-row" key={p.id}>
        <Link className="wiki-link" to={`/players/${p.id}`}>{p.name}</Link>
        {characters.filter(c => c.player_id === p.id && isAtTable(c)).map(c =>
          <button className="wiki-link" key={c.id} onClick={()=>onParty(c.id)}>{c.character_name}</button>)}
      </div>)}
    </section>
  </>;
}

/**
 * «Оплатил»: весь долг игрока полной ставкой — без окна подтверждения, но с
 * «Отменить» в тосте: окно на каждый расчёт — лишний щелчок, а промах
 * исправляется тем же тостом. Им же гасят долг из дела на вкладке «Партия».
 */
export function useSettleDebt(campaignId: number) {
  const run = useAction();
  const touched = useAfterWrite();
  const { offerUndo } = useUndoDelete();
  const navigate=useNavigate();
  return async function settle(d: CampaignDebt) {
    if (d.currency!==undefined) { navigate(`/campaigns/${campaignId}?tab=Оплата`); return; }
    const path = `/campaigns/${campaignId}/debts/${d.player_id}`;
    // Сессии, чьи суммы поменялись, известны только из ответа.
    const affects = (before: { session_id: number }[]): Affect[] => [
      ...campaignFieldsAffects(campaignId),
      { path: `/players/${d.player_id}/unpaid` },
      ...before.map((b): Affect => ({ kind: "session", id: b.session_id })),
    ];
    const res = await run(labelled("Оплата", () => write.post<{ before: { session_id: number; amount_paid: number }[] }>(`${path}/settle`, {})), {
      affects: campaignFieldsAffects(campaignId),
    });
    if (!res) return;
    touched(affects(res.before));
    offerUndo({
      entityName: d.player_name,
      message: `${d.player_name}: долг закрыт`,
      restoreFn: async () => {
        await write.post(`${path}/restore`, res);
        touched(affects(res.before));
      },
    });
  };
}

/** «Должники»: только когда долги есть. */
export function CampaignDebtors({ campaignId, currency }: { campaignId: number; currency: string }) {
  const debts = useResource<CampaignDebt[]>(campaignPaths.debts(campaignId)).data;
  const settle = useSettleDebt(campaignId);
  if (!debts?.length) return null;

  return (
    <section className="campaign-debtors d-block" aria-label="Должники">
      <h3 className="d-plate">Должники</h3>
      <ul>
        {debts.map((d) => (
          <li key={JSON.stringify([d.player_id,d.currency])}>
            <Link to={`/players/${d.player_id}`}>{d.player_name}</Link>
            <span className="campaign-debtors__sum">
              {d.owed} {d.currency ?? currency} · {d.sessions} {plural(d.sessions, "игра", "игры", "игр")}
            </span>
            {d.currency!==undefined ? <Link to={`/campaigns/${campaignId}?tab=Оплата`}>К расчётам</Link> : <button type="button" className="campaign-debtors__paid" onClick={() => void settle(d)}>
              <NavIcon name="check" />
              Оплатил
            </button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
