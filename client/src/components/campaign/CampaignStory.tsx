import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { useAction, useResource, write } from "../../data/hooks";
import { campaignPaths, milestoneAffects, secretAffects } from "../../data/campaigns";
import { clueAffects } from "../../data/canvas";
import { stripMentions } from "../../mentions";
import { MentionText } from "../mentions/MentionText";
import { LoadErrorCard } from "../Loadable";
import { CampaignMilestones } from "../CampaignMilestones";
import { CampaignSecrets } from "../CampaignSecrets";
import { CampaignRevealList } from "../RevealList";
import type { CampaignAdventureTree, CampaignGrouped, StorySecret, StoryMilestone, SessionSummary } from "../../types";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { isSafeImageUrl } from "../../utils/safeUrl";
import { LineDialog, Meeting, State, type Dialog } from "./LineDialogs";
import {
  cluePath,
  linePath,
  flat,
  readLines,
  materials,
  selection,
  treeRows,
  historyOf,
  patchLine,
  reorder,
  groups,
  fields,
  statusChange,
  kinds,
  parents,
  pathLabel,
  type Kind,
  type Line,
  type Lines,
  type Material,
  type Clue,
} from "./lines";
import { LineWorld } from "./CampaignWorldView";
import type { WorldFocus } from "./worldBoard";
import {LineParty} from "./PartyGroup";
import "./campaign-story.css";

const tabs = {
  lines: "Сюжетные линии",
  chapters: "Приключения",
  milestones: "Вехи",
  secrets: "Тайны и улики",
  reveals: "Выводы",
};
const count = (rows: Material[]) => rows.filter((x) => x.done).length + " / " + rows.length;
type Props = {
  id: number;
  cover?: string | null;
  settingId: number | null;
  sessions: SessionSummary[];
  section: string;
  select: (s: string) => void;
  focus?: number;
  openWorld: (focus: WorldFocus) => void;
  openParty:(line:number,hero?:number)=>void;
  children: ReactNode;
};

export function CampaignStory({ id, cover, settingId, sessions, section, select, focus, openWorld, openParty, children }: Props) {
  const thumb = cover && isSafeImageUrl(cover) ? cover : null;
  const authThumb = useAuthenticatedFileUrl(thumb?.startsWith("/files/") ? thumb : null);
  const image = thumb?.startsWith("/files/") ? authThumb : thumb;
  const store = useResource<Lines>(linePath(id));
  const tree = useResource<CampaignAdventureTree[]>(campaignPaths.tree(id));
  const secrets = useResource<CampaignGrouped<StorySecret>>(campaignPaths.secrets(id));
  const milestones = useResource<CampaignGrouped<StoryMilestone>>(campaignPaths.milestones(id));
  const clues = useResource<Clue[]>(cluePath(id));
  const pool = useMemo(
    () => materials(id, tree.data ?? [], flat(milestones.data), flat(secrets.data), clues.data ?? []),
    [id, tree.data, milestones.data, secrets.data, clues.data],
  );
  const lines = useMemo(() => readLines(store.data, secrets.data), [store.data, secrets.data]);
  const [dialog, open] = useState<Dialog | null>(null);
  const [chosen, setChosen] = useState(focus);
  const [phone, setPhone] = useState(!!focus);
  const [filter, setFilter] = useState<number>();
  const [search, query] = useState("");
  const [session, setSession] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useAction();
  const client = useQueryClient();
  const resources = [store, tree, secrets, milestones, clues];
  const failed = resources.find((r) => r.error && !r.data);
  if (failed?.error) return <LoadErrorCard message={failed.error} onRetry={failed.reload} />;
  if (!store.data || resources.some((r) => !r.data)) return <p role="status">Загрузка сюжета…</p>;
  const doc = store.data;
  const scope = lines.find((l) => l.id === filter);
  const q = search.trim().toLowerCase();
  const filtered = !!scope || !!q;
  const list = lines.filter(
    (l) =>
      (!scope || l === scope) &&
      (!q || [l.title, l.now, ...(l.details ?? []), ...(l.hooks ?? [])].join(" ").toLowerCase().includes(q)),
  );
  const current = list.find((l) => l.id === chosen) ?? list.slice().sort((a, b) => a.status - b.status)[0];
  const rows = selection(pool, scope, q);
  const meeting = sessions.find((s) => s.id === session)?.id ?? null;
  const close = () => open(null);
  function changeFilter(n?: number) {
    setFilter(n);
    query("");
    setPhone(!!n);
    if (n) setChosen(n);
  }
  function pick(n: number) {
    close();
    setChosen(n);
    setPhone(true);
    query("");
    if (scope) setFilter(n);
    select("lines");
  }
  function go(s: string, only?: number) {
    select(s);
    query("");
    if (only) changeFilter(only);
  }
  async function save(next: Lines, selectId?: number, link = false) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await run(() => write.put<Lines>(linePath(id), next), {
        affects: [{ path: linePath(id) }],
        retry: false,
      });
      if (!result) {
        store.reload();
        return;
      }
      client.setQueryData(dataKeys.resource(linePath(id)), result);
      close();
      if (selectId) {
        pick(selectId);
        setFilter(undefined);
        const line = readLines(result, secrets.data).find((l) => l.id === selectId);
        if (link && line) open({ kind: "links", line });
      }
    } finally {
      setBusy(false);
    }
  }
  async function mark(x: Material, sid: number | null) {
    if (busy) return;
    const [route, flag, affects] =
      x.kind === "t"
        ? (["secrets", "revealed", secretAffects(id)] as const)
        : x.kind === "m"
          ? (["milestones", "achieved", milestoneAffects(id)] as const)
          : (["clues", "found", [...clueAffects(), { path: cluePath(id) }]] as const);
    setBusy(true);
    try {
      const ok = await run(
        () =>
          write
            .put(`/story/${route}/${x.id}/state`, {
              campaign_id: id,
              [flag]: !x.done,
              session_id: x.done ? null : sid,
            })
            .then(() => true),
        { affects: [...affects], retry: false },
      );
      if (ok) close();
    } finally {
      setBusy(false);
    }
  }
  function row(m: Material, sub = "", indent = false) {
    const checked = m.done;
    const sid = m.sessions?.at(-1);
    const s = sessions.find((x) => x.id === sid);
    const marker = s?.session_number ? "№" + s.session_number : s?.date;
    return (
      <div key={m.key} className={"plot-row" + (indent ? " indent-" + parents(pool, m).length : "")}>
        {"mtc".includes(m.kind) && (
          <input
            type="checkbox"
            className="d-check"
            checked={!!checked}
            disabled={busy}
            aria-label={"Отметка · " + m.title}
            onChange={() => open({ kind: "mark", item: m })}
          />
        )}
        <button className="plot-record" onClick={() => open({ kind: "inspect", item: m })}>
          <span>
            {stripMentions(m.title)}
            {sub && <small>{sub}</small>}
          </span>
          {checked && <small>{marker || "✓"}</small>}
          <span aria-hidden>›</span>
        </button>
      </div>
    );
  }
  function block(name: string, content: ReactNode, more?: ReactNode) {
    return (
      <section className="plot-block">
        <div className="d-gh">
          <h3>{name}</h3>
          {more}
        </div>
        {content}
      </section>
    );
  }
  function history(l: Line, xs: Material[]) {
    const logs = historyOf(l, xs);
    const known = sessions
      .filter((s) => logs.some((n) => n.session === s.id))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    const missing = logs.filter((n) => !known.some((s) => s.id === n.session));
    return block(
      "История",
      <>
        {!logs.length && <p className="d-note">Здесь появятся записи по встречам и отметки связанных материалов.</p>}
        {known.map((s) => (
          <div className="plot-log" key={s.id}>
            <Link to={`/sessions/${s.id}?tab=Итоги`}>
              {s.session_number ? "№" + s.session_number + " · " : ""}
              {s.date} {s.title}
            </Link>
            {logs
              .filter((e) => e.session === s.id)
              .map((e, i) => (
                <p key={i}>{stripMentions(e.text)}</p>
              ))}
          </div>
        ))}
        {!!missing.length && (
          <div className="plot-log">
            <b>Без сессии</b>
            {missing.map((e, i) => (
              <p key={i}>{stripMentions(e.text)}</p>
            ))}
          </div>
        )}
      </>,
    );
  }
  function detail(l: Line) {
    const xs = selection(pool, l),
      direct = new Set(l.refs);
    const treeList = treeRows(pool, xs);
    const active = lines.filter((x) => x.status === 0);
    const i = active.indexOf(l);
    const linked = doc.pairs
      .filter(([a, b]) => a === l.id || b === l.id)
      .flatMap(([a, b, t]) => {
        const other = lines.find((x) => x.id === (a === l.id ? b : a));
        return other
          ? [
              <button className="plot-record" key={other.id} onClick={() => pick(other.id)}>
                <span>
                  {other.title}
                  <small>{t}</small>
                </span>
                ›
              </button>,
            ]
          : [];
      });
    function update(mut: (next: Lines) => void) {
      const next = structuredClone(doc);
      mut(next);
      void save(next);
    }
    const more = (s: string) => (
      <button className="wiki-link" onClick={() => go(s, l.id)}>
        Открыть ↗
      </button>
    );
    function part(k: Kind, label: string) {
      const arr = xs.filter((x) => x.kind === k);
      return arr.length
        ? block(
            label + " · " + count(arr),
            arr.map((x) => row(x)),
            more(k === "m" ? "milestones" : "secrets"),
          )
        : null;
    }
    return (
      <div className="plot-detail">
        <button className="wiki-link plot-back" onClick={() => changeFilter()}>
          ‹ К списку линий
        </button>
        <div className="plot-mast">
          <div>
            <div className="wiki-row">
              <State
                value={l.status}
                change={(status) =>
                  update((next) => patchLine(next, { id: l.id, ...statusChange(l, status, meeting), status }))
                }
              />
              <button className="wiki-link" onClick={() => open({ kind: "edit", line: l })}>
                Править
              </button>
              {i > 0 && (
                <button className="wiki-link" onClick={() => update((n) => reorder(n, lines, l.id, -1))}>
                  ↑ Выше
                </button>
              )}
              {i >= 0 && i < active.length - 1 && (
                <button className="wiki-link" onClick={() => update((n) => reorder(n, lines, l.id, 1))}>
                  ↓ Ниже
                </button>
              )}
            </div>
            <h2>{l.title}</h2>
            <Link to={`/graph/adventures?campaign_id=${id}&focus=line:${l.id}`}>Показать в графе</Link>
          </div>
          {image && <img src={image} alt="" />}
        </div>
        {l.now && (
          <div className="plot-now">
            <MentionText text={l.now} />
          </div>
        )}
        {l.details?.some(Boolean) && (
          <details>
            <summary>Подробности · {l.details.filter(Boolean).length}</summary>
            {l.details.map(
              (d, i) =>
                d && (
                  <div key={i}>
                    <b>{fields[i]}</b>
                    <p>{d}</p>
                  </div>
                ),
            )}
          </details>
        )}
        <div className="wiki-row plot-actions">
          <button className="d-btn d-btn--sm" onClick={() => open({ kind: "links", line: l })}>
            Связать материал
          </button>
          <button className="d-btn d-btn--sm" onClick={() => open({ kind: "hook", line: l })}>
            + Зацепка
          </button>
          <button className="d-btn d-btn--sm" onClick={() => open({ kind: "note", line: l })}>
            + Запись в историю
          </button>
          <button className="wiki-link" onClick={() => changeFilter(scope ? undefined : l.id)}>
            {scope ? "Все линии" : "Только эта линия"}
          </button>
        </div>
        {!!l.hooks?.length &&
          block(
            "Зацепки",
            l.hooks.map((t, index) => (
              <button key={index} className="plot-record" onClick={() => open({ kind: "hook", line: l, index })}>
                {t}
              </button>
            )),
          )}
        {!!xs.length && (
          <div className="plot-grid">
            <div>
              {part("m", "Вехи")}
              {!!treeList.length &&
                block(
                  "Приключения и сцены",
                  treeList.map((x) => row(x, direct.has(x.key) ? "" : kinds[x.kind], true)),
                  more("chapters"),
                )}
            </div>
            <div>
              {part("t", "Тайны")}
              {part("c", "Улики")}
            </div>
          </div>
        )}
        {!!linked.length && block("Связанные линии", linked)}
        <LineWorld id={id} setting={settingId} line={l.id} open={openWorld} />
        <LineParty id={id} line={l.id} open={openParty}/>
        {history(l, xs)}
      </div>
    );
  }
  function directory() {
    return current ? (
      <div className={"plot-spread" + (phone ? " phone-open" : "")}>
        <div className="plot-list">
          {groups.map((g, i) => {
            const part = list.filter((l) => l.status === i);
            return (
              !!part.length && (
                <div key={g}>
                  <div className="d-mono">
                    {g} · {part.length}
                  </div>
                  {part.map((l) => (
                    <button key={l.id} aria-pressed={current === l} onClick={() => pick(l.id)}>
                      <b>{l.title}</b>
                      {l.now && <small>{stripMentions(l.now)}</small>}
                    </button>
                  ))}
                </div>
              )
            );
          })}
        </div>
        {detail(current)}
      </div>
    ) : (
      <p>
        {lines.length
          ? "Подходящих линий нет."
          : "Для первой линии хватит названия. Подробности и материалы можно добавить по ходу игры."}
      </p>
    );
  }
  function catalog() {
    const clueRows = rows.filter((m) => m.kind === "c");
    const noRows = <p className="d-note">Нет подходящих материалов.</p>;
    function listOf(kind: Kind) {
      const arr = rows.filter((m) => m.kind === kind);
      return arr.length
        ? arr.map((m) =>
            row(
              m,
              [
                m.legacy ? "Прежняя зацепка" : "",
                pathLabel(pool, m),
                m.goal ? "→ " + (pool.get(m.goal)?.title || m.target || "Цель недоступна") : "",
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          )
        : noRows;
    }
    if (section === "chapters") {
      if (!filtered) return children;
      const treeList = treeRows(pool, rows);
      return treeList.length
        ? treeList.map((m) => row(m, kinds[m.kind] + (rows.includes(m) ? "" : " · для навигации"), true))
        : noRows;
    }
    if (section === "milestones")
      return (
        <>
          <details className="plot-original">
            <summary>Создание и управление вехами · вся кампания</summary>
            <CampaignMilestones campaignId={id} settingId={settingId} groupId={null} />
          </details>
          <div className="plot-grid">
            {[false, true].map((done) => {
              const arr = rows.filter((m) => m.kind === "m" && !!m.done === done);
              return (
                <div key={String(done)}>
                  {block(
                    done ? "Достигнуты" : "Впереди",
                    arr.length ? arr.map((m) => row(m, pathLabel(pool, m))) : noRows,
                  )}
                </div>
              );
            })}
          </div>
        </>
      );
    if (section === "secrets")
      return (
        <>
          <details className="plot-original">
            <summary>Создание тайн и прежние отметки раскрытия · вся кампания</summary>
            <p>
              Здесь собраны и исходные нити. Раскрытый текст может быть виден игрокам. Состояние сюжетной линии меняется
              отдельно.
            </p>
            <CampaignSecrets campaignId={id} settingId={settingId} groupId={null} />
          </details>
          <div className="plot-grid">
            {block("Тайны", listOf("t"))}
            {block("Улики", listOf("c"))}
          </div>
        </>
      );
    const goals = new Map<string, Material[]>();
    for (const c of clueRows) {
      const key = c.goal || "";
      const arr = goals.get(key) ?? [];
      arr.push(c);
      goals.set(key, arr);
    }
    return (
      <>
        {!filtered && (
          <details className="plot-original">
            <summary>Переходы между приключениями</summary>
            <CampaignRevealList campaignId={id} />
          </details>
        )}
        {!goals.size && noRows}
        {[...goals].map(([key, arr]) => {
          const target = pool.get(key);
          const reached =
            target?.done ||
            (target?.kind === "a" &&
              [...pool.values()].some((m) => m.kind === "s" && m.done && parents(pool, m).includes(target)));
          return (
            <div className="plot-goal" key={key}>
              <div>
                {target ? (
                  <>
                    <span className="d-mono">
                      {kinds[target.kind]} ·{" "}
                      {reached
                        ? target.kind === "a"
                          ? "Начато"
                          : target.kind === "s"
                            ? "Посещена"
                            : "Раскрыта"
                        : arr.some((x) => x.done)
                          ? "Есть след"
                          : "Нет найденных улик"}
                    </span>
                    <button className="plot-record" onClick={() => open({ kind: "inspect", item: target })}>
                      <b>{target.title}</b>
                    </button>
                  </>
                ) : (
                  <p>{arr[0].target || (key ? "Цель недоступна" : "Без цели")}</p>
                )}
                <span className="d-note">Найдено {count(arr)}</span>
              </div>
              <div>{arr.map((m) => row(m, pathLabel(pool, m)))}</div>
            </div>
          );
        })}
      </>
    );
  }
  return (
    <section className="plot">
      <div className="plot-tools wiki-row">
        <h2>Сюжет</h2>
        <select
          aria-label="Фильтр по линии"
          value={scope?.id ?? ""}
          onChange={(e) => changeFilter(Number(e.target.value) || undefined)}
        >
          <option value="">Все линии</option>
          {lines.map((l) => (
            <option key={l.id} value={l.id}>
              {l.title}
            </option>
          ))}
        </select>
        {scope && (
          <button className="wiki-link" onClick={() => changeFilter()}>
            Сбросить фильтр
          </button>
        )}
        <input
          type="search"
          value={search}
          aria-label="Поиск в разделе"
          placeholder="Поиск в разделе…"
          onChange={(e) => {
            query(e.target.value);
            setPhone(false);
          }}
        />
        <button className="d-btn d-btn--primary" onClick={() => open({ kind: "edit" })}>
          + Линия
        </button>
      </div>
      <div className="plot-tabs">
        {Object.entries(tabs).map(([k, t]) => (
          <button key={k} aria-pressed={k === section} onClick={() => go(k)}>
            {t}
          </button>
        ))}
      </div>
      <select className="plot-phone" aria-label="Раздел сюжета" value={section} onChange={(e) => go(e.target.value)}>
        {Object.entries(tabs).map(([k, t]) => (
          <option key={k} value={k}>
            {t}
          </option>
        ))}
      </select>
      <div className="plot-meeting">
        <span className="d-note">Для новых отметок и изменений состояния</span>
        <Meeting sessions={sessions} value={meeting} change={setSession} />
      </div>
      {section === "lines" ? directory() : catalog()}
      {dialog && (
        <LineDialog
          key={dialog.kind + ("item" in dialog ? dialog.item.key : "")}
          dialog={dialog}
          doc={doc}
          lines={lines}
          pool={pool}
          sessions={sessions}
          session={meeting}
          busy={busy}
          close={close}
          open={open}
          pick={pick}
          save={save}
          toggle={mark}
        />
      )}
    </section>
  );
}
