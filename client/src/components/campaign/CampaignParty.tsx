import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useEntity, useResource } from "../../data/hooks";
import { campaignPaths } from "../../data/campaigns";
import { CHARACTER_STATUSES, CHARACTER_STATUS_LABELS, statusOf, useSetCharacterStatus } from "../../characterStatus";
import { stripMentions } from "../../mentions";
import { sessionLabel } from "../../sessionLabel";
import { formatDateKeyRu } from "../../utils/date";
import type {
  CampaignDetail,
  Character,
  CampaignGrouped,
  StorySecret,
  SessionDetail,
  SessionSummary,
  RosterPlayer,
} from "../../types";
import { CharacterDossierModal, CharacterRelationsModal } from "../CharacterDossier";
import { NavIcon } from "../NavIcons";
import { PartyEditor, type Editor } from "./PartyEditor";
import { PartyJournals } from "./PartyJournals";
import { Grounds, Matrix, Portrait, Previous, Records, Relations } from "./PartyGroup";
import { CampaignReminders } from "./CampaignReminders";
import { linePath, readLines, states, type Line, type Lines } from "./lines";
import {
  buckets,
  involved,
  participationPath,
  partyPath,
  type Participation,
  type Party,
  type PartyFocus,
} from "./party";
import "./party.css";

export type PartyNav = {
  campaign: CampaignDetail;
  focus: PartyFocus;
  story: (n?: number) => void;
  workshop: () => void;
};
type Props = PartyNav & {
  sessions: SessionSummary[];
  heroes: Character[];
  header: (openPlayers: () => void) => ReactNode;
  startHero: (player: number) => void;
  footer: ReactNode;
  requests: ReactNode;
  files: (players: RosterPlayer[], pick: (h: Character) => void) => ReactNode;
};
const tabs = ["Состав", "Группа", "Напоминания", "Путевые заметки"];
const icons = ["players", "graph", "document", "book"] as const;
const groupTabs = ["Сведения", "Отношения", "Вовлечённость"];
const sections = ["В игре", "Запасные", "История"];
const nameOf = (h: Character, c: CampaignDetail) =>
  c.roster.find((p) => p.id === h.player_id)?.name || h.player_name || "Вне состава";
export function CampaignParty({
  campaign: c,
  sessions,
  heroes,
  header,
  startHero,
  footer,
  requests,
  files,
  focus,
  story,
  workshop,
}: Props) {
  const store = useResource<Party>(partyPath(c.id));
  const saved = useResource<Lines>(linePath(c.id));
  const secrets = useResource<CampaignGrouped<StorySecret>>(campaignPaths.secrets(c.id));
  const lines = readLines(saved.data, secrets.data);
  const [tab, page] = useState(focus.line ? 1 : 0),
    [mode, view] = useState(focus.line ? 2 : 0);
  const [players, showPlayers] = useState<boolean>();
  const people = players ?? !heroes.length;
  const [query, search] = useState(""),
    [filter, narrow] = useState<number>();
  const [owner, selectOwner] = useState<number>();
  const [meeting, attend] = useState<number>();
  const [line, choose] = useState(focus.line);
  const [selected, pick] = useState(focus.hero);
  const [phone, details] = useState(!!focus.hero);
  const [editor, edit] = useState<Editor>();
  const [relation, relations] = useState<Character>();
  const planned = sessions.filter((s) => s.status === "planned").sort((a, b) => a.date.localeCompare(b.date));
  const target = planned.find((s) => s.id === meeting);
  const session = useEntity<SessionDetail>("session", target?.id);
  const attending = new Set(session.data?.attendance.filter((a) => a.attended).map((a) => a.player_id));
  const allowed = (id: number) => !target || attending.has(id);
  const present = c.roster.filter((p) => allowed(p.id));
  const team = buckets(heroes, present)[0];
  const doc = store.data;
  const q = query.toLowerCase().trim();
  const hit = (...xs: (string | undefined)[]) => xs.join(" ").toLowerCase().includes(q);
  const roster = present.filter((p) =>
    owner ? p.id === owner : hit(p.name, ...heroes.filter((h) => h.player_id === p.id).map((h) => h.character_name)),
  );
  const groups = buckets(
    heroes.filter(
      (h) =>
        (!target || team.includes(h)) &&
        (!filter || (!!doc && involved(doc, h.id, filter))) &&
        hit(h.character_name, nameOf(h, c), doc?.heroes[h.id]?.job),
    ),
    c.roster,
  );
  const hero = groups.flat().find((h) => h.id === selected) ?? groups.flat()[0];
  const switchHero = (h: Character) => {
    if (!groups.flat().includes(h)) {
      search("");
      narrow(undefined);
      attend(undefined);
    }
    page(0);
    showPlayers(false);
    pick(h.id);
    details(true);
  };
  const clear = () => {
    selectOwner(undefined);
    search("");
    narrow(undefined);
    attend(undefined);
    details(false);
  };
  function go(n: number) {
    page(n);
    details(false);
  }
  const error = store.error || saved.error || secrets.error;
  const none = (
    <p>
      Никого не нашли.{" "}
      <button className="wiki-link" onClick={clear}>
        Сбросить фильтры
      </button>
    </p>
  );
  const controls = tab === 0 ? ["Герои", "Игроки"] : groupTabs;
  const playersOf = () => {
    page(0);
    showPlayers(true);
    clear();
  };
  const alert =
    target &&
    (session.error ? (
      <p role="alert">{session.error}</p>
    ) : session.loading ? (
      <p>Загрузка состава…</p>
    ) : (
      <p className="muted">
        {attending.size ? "Участвуют · " + present.map((p) => p.name).join(", ") : "На встрече пока никто не отмечен."}{" "}
        <Link to={"/sessions/" + target.id}>Состав встречи ↗</Link>
      </p>
    ));
  return (
    <div className="pc-party plot">
      <div className="pc-head">
        {header(playersOf)}
        {tab < 2 && !!planned.length && (
          <select
            aria-label="Состав на встречу"
            value={target?.id ?? ""}
            onChange={(e) => {
              attend(Number(e.target.value) || undefined);
              details(false);
            }}
          >
            <option value="">Вся партия</option>
            {planned.map((s) => (
              <option key={s.id} value={s.id}>
                {sessionLabel(s)} · {formatDateKeyRu(s.date)}
              </option>
            ))}
          </select>
        )}
      </div>
      <nav className="plot-tabs" aria-label="Разделы партии">
        {tabs.map((name, i) => (
          <button key={name} aria-pressed={tab === i} onClick={() => go(i)}>
            <NavIcon name={icons[i]} />
            {name}
          </button>
        ))}
      </nav>
      <select className="pc-mobile" aria-label="Раздел партии" value={tab} onChange={(e) => go(Number(e.target.value))}>
        {tabs.map((name, i) => (
          <option value={i} key={name}>
            {name}
          </option>
        ))}
      </select>
      {tab < 2 && (
        <>
          <div className="pc-tools">
            <div className="pc-modes">
              {controls.map((name, i) => (
                <button
                  key={name}
                  aria-pressed={(tab ? mode : Number(people)) === i}
                  onClick={() => {
                    details(false);
                    if (tab) view(i);
                    else {
                      selectOwner(undefined);
                      showPlayers(!!i);
                      narrow(undefined);
                      search("");
                    }
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            {tab === 0 && !people && (
              <select
                aria-label="По сюжетной линии"
                value={filter ?? ""}
                onChange={(e) => {
                  narrow(Number(e.target.value) || undefined);
                  details(false);
                }}
              >
                <option value="">Все линии</option>
                {lines.map((l) => (
                  <option value={l.id} key={l.id}>
                    {stripMentions(l.title)}
                  </option>
                ))}
              </select>
            )}
            {tab === 0 && (
              <input
                type="search"
                aria-label="Найти участника"
                placeholder="Герой или игрок…"
                value={query}
                onChange={(e) => {
                  selectOwner(undefined);
                  search(e.target.value);
                  details(false);
                }}
              />
            )}
          </div>
          {alert}
        </>
      )}
      {tab === 0 && requests}
      {tab !== 2 && error && (
        <p role="alert">
          {error}{" "}
          <button
            className="wiki-link"
            onClick={() => {
              store.reload();
              saved.reload();
              secrets.reload();
            }}
          >
            Повторить
          </button>
        </p>
      )}
      {tab === 0 && people ? (
        !c.roster.length ? (
          <p>Команда ещё не собрана. Добавьте игрока, чтобы создать его первого героя.</p>
        ) : roster.length ? (
          files(roster, switchHero)
        ) : (
          none
        )
      ) : tab === 2 ? (
        <CampaignReminders campaignId={c.id} roster={c.roster} />
      ) : !doc ? (
        !error && <p>Загрузка партии…</p>
      ) : tab === 3 ? (
        <PartyJournals
          id={c.id}
          doc={doc}
          sessions={sessions}
          lines={lines}
          story={story}
          edit={edit}
          workshop={workshop}
        />
      ) : tab === 1 ? (
        <section className="pc-group">
          {mode === 0 ? (
            <Grounds campaign={c} heroes={team} doc={doc} select={switchHero} />
          ) : !team.length ? (
            <p>Для этого раздела нужны активные или временные герои.</p>
          ) : mode === 1 ? (
            <Relations heroes={team} open={relations} />
          ) : (
            <Matrix
              heroes={team}
              lines={lines}
              doc={doc}
              line={line}
              choose={choose}
              edit={edit}
              select={switchHero}
              story={story}
            />
          )}
        </section>
      ) : !heroes.length ? (
        <p>
          Добавьте первого героя в разделе{" "}
          <button className="wiki-link" onClick={playersOf}>
            Игроки
          </button>
          .
        </p>
      ) : !hero ? (
        none
      ) : (
        <div className={"pc-spread" + (phone ? " is-open" : "")}>
          <aside aria-label="Герои партии">
            {groups.map((list, i) => {
              const rows = list.map((h) => (
                <button key={h.id} className="pc-row" aria-pressed={hero.id === h.id} onClick={() => switchHero(h)}>
                  <Portrait hero={h} />
                  <span>
                    <b>{h.character_name}</b>
                    <small>{[doc.heroes[h.id]?.job, nameOf(h, c)].filter(Boolean).join(" · ")}</small>
                  </span>
                  {hero === h && (
                    <span className="pc-arrow" aria-hidden>
                      ›
                    </span>
                  )}
                </button>
              ));
              const title = (
                <span className="d-mono">
                  {sections[i]} · {list.length}
                </span>
              );
              return !list.length ? null : i ? (
                <details key={i} open={list.includes(hero)}>
                  <summary>{title}</summary>
                  {rows}
                </details>
              ) : (
                <div key={i}>
                  {title}
                  {rows}
                </div>
              );
            })}
            <button
              className="wiki-link pc-add"
              onClick={() => {
                playersOf();
                if (c.roster.some((p) => p.id === hero.player_id && p.roster_status !== "left"))
                  startHero(hero.player_id);
              }}
            >
              ＋ Добавить героя
            </button>
          </aside>
          <section className="pc-detail">
            <button className="wiki-link pc-back" onClick={() => details(false)}>
              ‹ К списку героев
            </button>
            <Hero
              key={hero.id}
              h={hero}
              c={c}
              doc={doc}
              sessions={sessions}
              lines={lines}
              edit={edit}
              story={story}
              relations={() => relations(hero)}
              player={() => {
                playersOf();
                selectOwner(hero.player_id);
                search(nameOf(hero, c));
              }}
            />
          </section>
        </div>
      )}
      {tab < 2 && <Previous id={c.id} />}
      {tab === 0 && footer}
      {relation && (
        <CharacterRelationsModal
          character={{ ...relation, campaign_setting_id: c.setting_id }}
          onClose={() => relations(undefined)}
        />
      )}
      {editor && doc && (
        <PartyEditor
          campaign={c.id}
          edit={editor}
          initial={doc}
          lines={lines}
          sessions={sessions}
          close={(patch) => {
            if (patch?.kind === "motive") choose(patch.line);
            edit(undefined);
          }}
        />
      )}
    </div>
  );
}

function Hero({
  h,
  c,
  doc,
  sessions,
  lines,
  edit,
  story,
  relations,
  player,
}: {
  h: Character;
  c: CampaignDetail;
  doc: Party;
  sessions: SessionSummary[];
  lines: Line[];
  edit: (v: Editor) => void;
  story: (n?: number) => void;
  relations: () => void;
  player: () => void;
}) {
  const common = useResource<{ data: Partial<Participation> }>(participationPath(c.id, h.id));
  const [dossier, show] = useState(false);
  const status = useSetCharacterStatus();
  const shared = { why_here: "", stake: "", why_now: "", ...common.data?.data };
  const fields = doc.heroes[h.id],
    moment = doc.moments[h.id];
  const session = sessions.find((s) => s.id === moment?.session);
  const links = lines.filter((l) => involved(doc, h.id, l.id));
  const rows = (pairs: [string, string | undefined][]) =>
    pairs
      .filter(([, v]) => v)
      .map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ));
  const main = rows([
    ["Почему здесь", shared.why_here],
    ["Текущая цель", fields?.goal],
    ["Личная ставка", shared.stake],
  ]);
  const extra = rows([
    ["Почему сейчас", shared.why_now],
    ["К чему стремится", fields?.later],
    ["Чем полезен группе", fields?.help],
    ["Если цель достигнута", fields?.end],
  ]);
  return (
    <>
      <div className="pc-hero">
        <Portrait hero={h} />
        <div>
          <select
            value={statusOf(h)}
            aria-label="Статус героя"
            onChange={(e) => void status(h, e.target.value as (typeof CHARACTER_STATUSES)[number])}
          >
            {CHARACTER_STATUSES.map((k) => (
              <option key={k} value={k}>
                {CHARACTER_STATUS_LABELS[k]}
              </option>
            ))}
          </select>
          <h2>{h.character_name}</h2>
          {fields?.job && fields.job + " · "}
          {c.roster.some((p) => p.id === h.player_id) ? (
            <button className="wiki-link" onClick={player}>
              {nameOf(h, c)}
            </button>
          ) : (
            nameOf(h, c)
          )}
          <div className="wiki-row">
            <Link className="d-btn d-btn--sm" to={"/characters/" + h.id}>
              Лист
            </Link>
            <button className="d-btn d-btn--sm" onClick={() => show(true)}>
              Досье
            </button>
            <button className="d-btn d-btn--sm" onClick={relations}>
              Отношения
            </button>
          </div>
        </div>
      </div>
      <div className="pc-title">
        <h3>Участие в кампании</h3>
        <button
          className="wiki-link"
          disabled={!common.data || !!common.error}
          onClick={() => edit({ kind: "hero", hero: h, shared })}
        >
          Править
        </button>
      </div>
      {common.error ? (
        <p role="alert">
          {common.error} <button onClick={common.reload}>Повторить</button>
        </p>
      ) : common.loading ? (
        <p>Загрузка…</p>
      ) : main.length ? (
        <dl>{main}</dl>
      ) : (
        <p className="muted">Что герой хочет изменить и чем рискует?</p>
      )}
      {!!extra.length && (
        <details className="wiki-details">
          <summary>Подробности</summary>
          <dl>{extra}</dl>
        </details>
      )}
      <div className="pc-split">
        <section>
          <div className="pc-title">
            <h3>Сюжетные линии</h3>
            {links.length < lines.length && (
              <button className="wiki-link" onClick={() => edit({ kind: "motive", hero: h })}>
                ＋ Связать
              </button>
            )}
          </div>
          {!links.length && (
            <p className="muted">
              {lines.length ? (
                "Связей с линиями пока нет."
              ) : (
                <button className="wiki-link" onClick={() => story()}>
                  Открыть сюжет ↗
                </button>
              )}
            </p>
          )}
          {links.map((l) => (
            <div key={l.id} className="pc-link">
              <button className="pc-row" onClick={() => story(l.id)}>
                <span>
                  <b>{stripMentions(l.title)}</b>
                  <small>{doc.motives[h.id][l.id] || states[l.status]}</small>
                </span>
              </button>
              <button
                className="wiki-link"
                aria-label={"Изменить участие · " + stripMentions(l.title)}
                onClick={() => edit({ kind: "motive", hero: h, line: l.id })}
              >
                Править
              </button>
            </div>
          ))}
          <div className="pc-title">
            <h3>В центре внимания</h3>
            <button className="wiki-link" onClick={() => edit({ kind: "moment", hero: h })}>
              Править
            </button>
          </div>
          <p>
            {session && <Link to={"/sessions/" + session.id}>{sessionLabel(session)} · </Link>}
            {moment?.text || "Добавьте запомнившийся момент героя."}
          </p>
        </section>
        <Records campaign={c} hero={h} />
      </div>
      {dossier && <FullDossier id={h.id} close={() => show(false)} />}
    </>
  );
}
function FullDossier({ id, close }: { id: number; close: () => void }) {
  const state = useEntity<Character>("character", id);
  return state.data ? (
    <CharacterDossierModal character={state.data} onClose={close} />
  ) : (
    <p role="status">
      {state.error || "Открываем досье…"} <button onClick={close}>Отмена</button>
    </p>
  );
}
