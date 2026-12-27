import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { settingPaths } from "../../data/settingEntities";
import { resourceQuery, useResource } from "../../data/hooks";
import type { CampaignDetail, Character, EntityRelationsResponse } from "../../types";
import { RELATION_TONE_LABELS } from "../../relations";
import { RECORD_ASPECTS } from "../../entityRecords";
import { isSafeImageUrl } from "../../utils/safeUrl";
import { stripMentions } from "../../mentions";
import { MentionText } from "../mentions/MentionText";
import { CampaignRecords } from "./CampaignProfileParts";
import { useOwnerRecords } from "./campaignProfile";
import { type WorkbookInstance } from "../workbooks/model";
import type { WorkshopBook } from "./workshop";
import { answersOf, isPartySheet, involved, partyPath, type Party } from "./party";
import type { Line } from "./lines";
import { campaignPaths } from "../../data/campaigns";
import type { Editor } from "./PartyEditor";

export function Portrait({ hero }: { hero: Character }) {
  const url = hero.thumbnail_image_url || hero.avatar_image_url;
  return (
    <span className="pc-face" aria-hidden>
      {url && isSafeImageUrl(url) ? <img src={url} alt="" loading="lazy" /> : hero.character_name.trim().slice(0, 1)}
    </span>
  );
}

function OldSheet({ book }: { book: WorkshopBook }) {
  const state = useResource<WorkbookInstance>("/workbooks/instances/" + book.id);
  const sheets = state.data?.template.sheets.filter(isPartySheet) ?? [];
  return (
    <div className="pc-old">
      {state.error && <p role="alert">{state.error}</p>}
      {!state.data && !state.error && <p>Открываем тетрадь…</p>}
      {sheets.length === 0 ? (
        <Link to={"/workbooks/" + book.id}>{book.title} ↗</Link>
      ) : (
        sheets.map((s) => {
          const entries = answersOf(s.fields, state.data?.answers[s.key] ?? {});
          return (
            <div key={s.key}>
              <Link to={"/workbooks/" + book.id + "?sheet=" + encodeURIComponent(s.key)}>
                {book.title} · {s.title} ↗
              </Link>
              {entries.length > 0 && (
                <dl>
                  {entries.map(([key, value], i) => (
                    <div key={i}>
                      <dt>{key}</dt>
                      <dd>
                        <MentionText text={value} />
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
export function Previous({ id }: { id: number }) {
  const books = useResource<WorkshopBook[]>("/workbooks/instances?project_type=campaign&project_id=" + id);
  const old = books.data?.filter((b) => !b.workshop);
  const [open, toggle] = useState(false);
  if (books.error) return <p role="alert">{books.error}</p>;
  if (!old?.length) return null;
  return (
    <details className="wiki-details pc-previous" onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>Из прежних тетрадей · {old.length}</summary>
      <p className="muted">Ответы всей группы по версиям. Для правки откройте исходный лист.</p>
      {open && old.map((b) => <OldSheet key={b.id} book={b} />)}
    </details>
  );
}
export function Records({ campaign, hero }: { campaign: CampaignDetail; hero?: Character }) {
  const type = hero ? "character" : "campaign",
    id = hero?.id ?? campaign.id;
  const records = useOwnerRecords(campaign.id, type, id);
  const aspects = hero
    ? RECORD_ASPECTS.character.map((a) => a.key)
    : ["group_ties", "open_goals", "intentions", "disputes", "goal_conflict", "resources", "needs_agreement"];
  return (
    <CampaignRecords
      title={hero ? "Записи Мастера" : "Сведения о группе"}
      ownerType={type}
      ownerId={id}
      campaignId={campaign.id}
      settingId={campaign.setting_id}
      chains={records}
      aspects={aspects}
      empty={
        hero
          ? "Отметьте интерес игрока, важную зацепку или наблюдение."
          : "Что объединяет героев? Начните с цели или намерения группы."
      }
    />
  );
}
type GroupProps = { heroes: Character[]; doc: Party; edit: (v: Editor) => void };
export function Grounds({
  campaign,
  heroes,
  doc,
  select,
}: { campaign: CampaignDetail; select: (h: Character) => void } & Omit<GroupProps, "edit">) {
  return (
    <div className="pc-split">
      <Records campaign={campaign} />
      <section>
        <h3>Чем полезен каждый</h3>
        {heroes.map((h) => (
          <button key={h.id} className="pc-row" onClick={() => select(h)}>
            <Portrait hero={h} />
            <span>
              <b>{h.character_name}</b>
              <small>{doc.heroes[h.id]?.help || "Дополнить участие"}</small>
            </span>
          </button>
        ))}
      </section>
    </div>
  );
}

export function Relations({ heroes, open }: { heroes: Character[]; open: (h: Character) => void }) {
  const queries = useQueries({
    queries: heroes.map((h) => resourceQuery<EntityRelationsResponse>(settingPaths.relations("character", h.id))),
  });
  const links = queries
    .flatMap((q) => q.data?.outgoing ?? [])
    .filter((r) => r.to_type === "character" && heroes.some((h) => h.id === r.to_id));
  const coords = heroes.map((h, i) => {
    const a = (2 * Math.PI * i) / heroes.length;
    return { h, x: 50 + Math.sin(a) * 35, y: 50 - Math.cos(a) * 35 };
  });
  const point = (id: number) => coords.find((p) => p.h.id === id)!;
  const loading = queries.some((q) => q.isPending);
  return (
    <div className="pc-split">
      <section>
        <h3>Отношения внутри партии</h3>
        <p className="muted">
          Откройте героя, чтобы добавить или изменить отношение. Действуют настройки видимости из досье.
        </p>
        {queries.some((q) => q.isError) && <p role="alert">Часть отношений не загрузилась.</p>}
        {loading ? <p>Загрузка…</p> : !links.length && <p>Между этими героями пока нет связей.</p>}
        {links.map((r, i) => (
          <button className="pc-row" key={r.id} onClick={() => open(point(r.from_id).h)}>
            <span>
              <b>
                {i + 1}. {point(r.from_id).h.character_name} → {point(r.to_id).h.character_name}
              </b>
              <small>{r.label || RELATION_TONE_LABELS[r.tone]}</small>
              {stripMentions(r.description ?? "")}
            </span>
          </button>
        ))}
      </section>
      <div className={heroes.length <= 8 ? "pc-map" : "pc-reasons"}>
        {heroes.length <= 8 && (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {links.map((r) => {
              const a = point(r.from_id),
                b = point(r.to_id);
              return <line key={r.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
            })}
          </svg>
        )}
        {coords.map(({ h, x, y }) => (
          <button
            className="pc-node"
            style={{ left: x + "%", top: y + "%" }}
            key={h.id}
            onClick={() => open(h)}
            title={h.character_name}
          >
            <Portrait hero={h} />
            {h.character_name.split(" ")[0]}
          </button>
        ))}
        {heroes.length <= 8 &&
          links.map((r, i) => {
            const a = point(r.from_id),
              b = point(r.to_id);
            return (
              <button
                key={r.id}
                className="pc-pin"
                aria-label={a.h.character_name + " → " + b.h.character_name}
                style={{ left: a.x * 0.66 + b.x * 0.34 + "%", top: a.y * 0.66 + b.y * 0.34 + "%" }}
                onClick={() => open(a.h)}
              >
                {i + 1}
              </button>
            );
          })}
      </div>
    </div>
  );
}
export function Matrix({
  heroes,
  lines,
  doc,
  edit,
  line,
  choose,
  story,
  select,
}: GroupProps & {
  lines: Line[];
  line?: number;
  choose: (n: number) => void;
  story: (n?: number) => void;
  select: (h: Character) => void;
}) {
  const current = lines.find((l) => l.id === line) ?? lines[0];
  if (!current)
    return (
      <p>
        Пока нет сюжетных линий.{" "}
        <button className="wiki-link" onClick={() => story()}>
          Открыть сюжет ↗
        </button>
      </p>
    );
  return (
    <>
      <div className="wiki-row">
        <h3>Участие в линиях</h3>
        <button className="wiki-link d-end" onClick={() => story(current.id)}>
          В сюжет ↗
        </button>
      </div>
      <p className="muted">Выберите строку, чтобы сравнить мотивы героев. Нажмите на ячейку, чтобы изменить связь.</p>
      <div className="pc-scroll">
        <table>
          <thead>
            <tr>
              <th>Сюжетная линия</th>
              {heroes.map((h) => (
                <th key={h.id}>
                  <button className="pc-node" onClick={() => select(h)} title={h.character_name}>
                    <Portrait hero={h} />
                    {h.character_name.split(" ")[0]}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className={l === current ? "is-current" : ""}>
                <th scope="row">
                  <button onClick={() => choose(l.id)}>{stripMentions(l.title)}</button>
                </th>
                {heroes.map((h) => {
                  const linked = involved(doc, h.id, l.id);
                  return (
                    <td key={h.id}>
                      <button
                        aria-pressed={linked}
                        aria-label={h.character_name + " · " + stripMentions(l.title)}
                        onClick={() => edit({ kind: "motive", hero: h, line: l.id })}
                      >
                        {linked ? "✓" : "+"}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>{stripMentions(current.title)} · причины участвовать</h3>
      <div className="pc-reasons">
        {heroes.map((h) => (
          <button className="pc-row" key={h.id} onClick={() => edit({ kind: "motive", hero: h, line: current.id })}>
            <Portrait hero={h} />
            <span>
              <b>{h.character_name}</b>
              <small>
                {doc.motives[h.id]?.[current.id] ||
                  (involved(doc, h.id, current.id) ? "Уточнить причину" : "Связать с линией")}
              </small>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
export function LineParty({
  id,
  line,
  open,
}: {
  id: number;
  line: number;
  open: (line: number, hero?: number) => void;
}) {
  const data = useResource<Party>(partyPath(id));
  const chars = useResource<Character[]>(campaignPaths.characters(id));
  const group = chars.data?.filter((h) => data.data && involved(data.data, h.id, line));
  return (
    <div className="pc-story">
      <div className="wiki-row">
        <h3>Герои партии</h3>
        <button className="wiki-link d-end" onClick={() => open(line)}>
          Вовлечённость ↗
        </button>
      </div>
      {data.error || chars.error ? (
        <p role="alert">{data.error || chars.error}</p>
      ) : data.data && group && !group.length ? (
        <p className="muted">Пока нет связей с героями.</p>
      ) : (
        group?.map((h) => (
          <button key={h.id} className="pc-row" onClick={() => open(line, h.id)}>
            <Portrait hero={h} />
            <span>
              {h.character_name}
              <small>{data.data?.motives[h.id]?.[line]}</small>
            </span>
          </button>
        ))
      )}
    </div>
  );
}
