import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAction, write, useResource } from "../../data/hooks";
import { campaignPaths } from "../../data/campaigns";
import {
  aspectLabel,
  knownToLabel,
  ownerLabel,
  ownerPath,
  type EntityRecord,
  type RecordChain,
} from "../../entityRecords";
import { stripMentions } from "../../mentions";
import { sessionLabel } from "../../sessionLabel";
import { formatDateKeyRu } from "../../utils/date";
import { isSafeImageUrl } from "../../utils/safeUrl";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import type { SessionSummary, CampaignGrouped, StorySecret } from "../../types";
import { NavIcon } from "../NavIcons";
import { TypeGlyph } from "../TypeGlyph";
import { MentionText } from "../mentions/MentionText";
import { EntityRecordItem } from "../records/EntityRecordItem";
import { DraftRow } from "../records/SessionRecordsReview";
import { linePath, readLines, type Lines } from "./lines";
import { WorldBoardDialog, type Panel } from "./WorldBoardDialog";
import {
  boardPath,
  useWorldObjects,
  indexWorld,
  criteria,
  testRecord,
  kinds,
  fact,
  includesText,
  toKey,
  stateName,
  options,
  type Item,
  type WorldFocus,
} from "./worldBoard";
import "./world-board.css";

type Props = {
  id: number;
  setting: number | null;
  sessions: SessionSummary[];
  focus: WorldFocus;
  story: (n?: number) => void;
  cover?: string | null;
};
const tabs = ["Сейчас", "Объекты", "Изменения"];
const icons = ["star", "library", "document"] as const;
const blank = { q: "", type: "", line: "", status: "", meeting: "", pinned: false };
const label = (o: Item) => stripMentions(o.name);
const group = (o: Item) => kinds.find((k) => k.type === o.type)!;
const typeLabel = (o: Item) => [group(o).kind, o.tag].filter(Boolean).join(" · ");
const title = (name: string, action?: ReactNode) => (
  <div className="cw-heading">
    <h3>{name}</h3>
    {action}
  </div>
);
const sessionName = (s: SessionSummary) => sessionLabel(s) + " · " + formatDateKeyRu(s.date);
function Picture({ url, children }: { url?: string | null; children?: ReactNode }) {
  const safe = url && isSafeImageUrl(url) ? url : null;
  const auth = useAuthenticatedFileUrl(safe?.startsWith("/files/") ? safe : null);
  const src = safe?.startsWith("/files/") ? auth : safe;
  const [failed, fail] = useState<string>();
  return src && failed !== src ? <img src={src} alt="" onError={() => fail(src)} /> : children;
}
function Glyph({ item }: { item: Item }) {
  return (
    <span className="cw-glyph" aria-hidden>
      <Picture url={item.native?.image}>
        {item.type === "entry" ? <NavIcon name="book" /> : <TypeGlyph type={item.type} />}
      </Picture>
    </span>
  );
}
export function LineWorld({
  id,
  setting,
  line,
  open,
}: Pick<Props, "id" | "setting"> & { line: number; open: (focus: WorldFocus) => void }) {
  const { items, board, error, ready } = useWorldObjects(id, setting);
  const involved = items.filter((o) => board?.links[o.key]?.includes(line));
  return (
    <section className="cw-story">
      {title(
        "Мир кампании",
        <button className="wiki-link" onClick={() => open({ line })}>
          В мире ↗
        </button>,
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !ready ? (
        <p>Загрузка…</p>
      ) : involved.length ? (
        involved.map((o) => (
          <button key={o.key} className="cw-row" onClick={() => open({ key: o.key })}>
            <Glyph item={o} />
            <span>
              <b>{label(o)}</b>
              <small>{typeLabel(o)}</small>
            </span>
            ›
          </button>
        ))
      ) : (
        <p className="muted">С линией пока не связаны объекты мира.</p>
      )}
    </section>
  );
}
export function CampaignWorldView({ id, setting, sessions, focus, story, cover }: Props) {
  const run = useAction();
  const [pinning, setPinning] = useState(false);
  const { items, board, articles, error, ready, reload } = useWorldObjects(id, setting);
  const log = useResource<{ records: EntityRecord[] }>(campaignPaths.records(id));
  const saved = useResource<Lines>(linePath(id));
  const secrets = useResource<CampaignGrouped<StorySecret>>(campaignPaths.secrets(id));
  const lines = readLines(saved.data, secrets.data);
  const [page, go] = useState<number | undefined>(focus.key || focus.line ? 1 : undefined);
  const [selected, pick] = useState(focus.key);
  const [opened, detail] = useState(!!focus.key);
  const [filter, narrow] = useState({ ...blank, line: focus.line ? String(focus.line) : "" });
  const [dialog, open] = useState<{ panel: Panel; item?: Item }>();
  const problem = error || log.error || saved.error || secrets.error;
  if (problem)
    return (
      <p role="alert">
        {problem}{" "}
        <button
          onClick={() => {
            reload();
            log.reload();
            saved.reload();
            secrets.reload();
          }}
        >
          Повторить
        </button>
      </p>
    );
  if (!ready || !board || !log.data || !saved.data || !secrets.data) return <p>Открываем мир кампании…</p>;
  const { chains, rows, current } = indexWorld(log.data.records);
  const tab = page ?? (items.length || chains.length ? 0 : 1);
  const byKey = new Map(items.map((o) => [o.key, o]));
  const pinned = board.pins.flatMap((k) => byKey.get(k) ?? []);
  const togglePin = async (o: Item) => {
    const pins = pinned.filter((x) => !x.missing && x.key !== o.key).map((x) => x.key);
    if (!pinned.includes(o)) pins.push(o.key);
    const path = boardPath(id);
    setPinning(true);
    const result = await run(() => write.put(path, { revision: board.revision, change: { kind: "pins", pins } }), {
      affects: [{ path }],
      retry: false,
    });
    setPinning(false);
    if (!result) reload();
    else if (filter.pinned && !pins.includes(o.key)) narrow({ ...filter, pinned: false });
  };
  const meetings = new Map(sessions.map((s) => [s.id, s]));
  const menu = (panel: Panel, item?: Item) => open({ panel, item });
  const button = (name: string, onClick: () => void, cls = "wiki-link") => (
    <button type="button" className={cls} onClick={onClick}>
      {name}
    </button>
  );
  const change = (p: number, apply: Partial<typeof blank> = {}) => {
    go(p);
    narrow({ ...blank, ...apply });
    detail(false);
  };
  const adjust = (apply: Partial<typeof blank>) => {
    narrow({ ...filter, ...apply });
    detail(false);
  };
  const show = (o: Item) => {
    if (tab !== 1) change(1);
    pick(o.key);
    detail(true);
  };
  const match = (o?: Item) =>
    (!filter.type || o?.type === filter.type) &&
    (!filter.line || (!!o && board.links[o.key]?.includes(+filter.line))) &&
    (!filter.pinned || (!!o && pinned.includes(o)));
  const visible = items
    .filter(
      (o) =>
        match(o) &&
        (!filter.status || rows(o).some((c) => testRecord(c.record, filter.status))) &&
        includesText(
          filter.q,
          o.name,
          o.tag,
          o.description,
          ...rows(o)
            .filter((c) => testRecord(c.record, filter.status))
            .map((c) => c.record.text),
        ),
    )
    .sort((a, b) => Number(pinned.includes(b)) - Number(pinned.includes(a)));
  const active = visible.find((o) => o.key === selected) ?? visible[0];
  const recap = (o: Item) =>
    stripMentions(
      current(o)?.text ||
        (o.description ? (o.localId ? "" : "Из сеттинга · ") + o.description : "Установленных сведений пока нет."),
    );
  const none = (
    <p className="cw-blank">По этим условиям ничего нет. {button("Сбросить фильтры", () => adjust(blank), "d-btn d-btn--quiet")}</p>
  );
  const add = button("＋ Добавить объект", () => menu(setting ? "add" : "local"), "d-btn d-btn--primary");
  const quick = button("＋ Запись", () => menu("choose"), "d-btn");
  const settingLink = setting ? <Link to={"/settings/" + setting + "?tab=Мир"}>Мир сеттинга ↗</Link> : null;
  const empty = (
    <div className="cw-blank">
      <h3>Что появится в первой сцене?</h3>
      <p>
        {setting
          ? "Добавьте место, существо, сообщество, артефакт или запись мира."
          : "Создайте первый объект. Подключить сеттинг можно на «Обзоре»."}
      </p>
      {add}
    </div>
  );
  const last = sessions
    .filter((s) => s.status === "held" || s.live_mode === "live")
    .sort(
      (a, b) =>
        Number(b.live_mode === "live") - Number(a.live_mode === "live") || b.date.localeCompare(a.date) || b.id - a.id,
    )[0];
  const recent = last
    ? chains.filter((c) => c.record.session_id === last.id && fact(c.record) && byKey.has(toKey(c.record)))
    : [];
  const queue = criteria
    .slice(1)
    .map(([key, name]) => ({ key, name, count: chains.filter((c) => testRecord(c.record, key)).length }))
    .filter((c) => c.count);
  function now() {
    const sides = items.filter((o) => o.type === "community" && o.state !== "dissolved");
    return (
      <div className="cw-now">
        <section>
          {title("В фокусе", items.length ? button("Выбрать объекты", () => menu("pins")) : null)}
          {pinned.length ? (
            pinned.map((o) => (
              <button className="cw-row" key={o.key} onClick={() => show(o)}>
                <Glyph item={o} />
                <span>
                  <b>{label(o)}</b>{" "}
                  <span className={"cw-state" + (o.state !== options(o.type)[0].key ? " changed" : "")}>
                    {stateName(o)}
                  </span>
                  <small>{recap(o)}</small>
                </span>
                ›
              </button>
            ))
          ) : items.length ? (
            <p className="muted">Закрепите важные объекты для следующей игры.</p>
          ) : (
            empty
          )}
          {!!sides.length && (
            <>
              {title(
                "Действующие стороны",
                button("Все сообщества ↗", () => change(1, { type: "community" })),
              )}
              {sides.map((o) => (
                <button className="cw-row cw-side" key={o.key} onClick={() => show(o)}>
                  <b>{label(o)}</b>
                  <span>{recap(o)}</span>
                  <NavIcon name="chevron" />
                </button>
              ))}
            </>
          )}
        </section>
        <aside>
          <Picture url={cover} />
          {last && (
            <>
              {title(
                (last.live_mode === "live" ? "Идёт · " : "После встречи · ") + sessionLabel(last),
                button("Все записи ↗", () => change(2, { meeting: String(last.id) })),
              )}
              {recent.length ? (
                recent.slice(0, 4).map(({ record: r }) => {
                  const o = byKey.get(toKey(r))!;
                  return (
                    <button key={r.id} className="cw-row" onClick={() => show(o)}>
                      <Glyph item={o} />
                      <span>
                        <b>{label(o)}</b>
                        <small>{stripMentions(r.text)}</small>
                      </span>
                      ›
                    </button>
                  );
                })
              ) : (
                <p className="muted">За эту встречу ещё нет установленных изменений объектов.</p>
              )}
            </>
          )}
          {title("На разбор")}
          {queue.length ? (
            queue.map((c) => (
              <button className="cw-row" key={c.key} onClick={() => change(2, { status: c.key })}>
                <span>{c.name}</span>
                <b>{c.count}</b> ›
              </button>
            ))
          ) : (
            <p className="muted">Нет записей для разбора.</p>
          )}
        </aside>
      </div>
    );
  }
  function record(c: RecordChain, all = false) {
    const r = c.record,
      o = byKey.get(toKey(r)),
      path = ownerPath(r),
      s = meetings.get(r.session_id ?? 0);
    const aspect = r.aspect.startsWith("world-state:")
      ? "Состояние"
      : r.aspect.startsWith("world:")
        ? "Запись"
        : aspectLabel(r.owner_type, r.aspect);
    return (
      <div className="cw-record" key={r.id}>
        <div>
          {all ? (
            o ? (
              button(label(o), () => show(o))
            ) : path ? (
              <Link to={path}>{ownerLabel(r)}</Link>
            ) : (
              ownerLabel(r)
            )
          ) : s ? (
            <Link to={"/sessions/" + s.id}>{sessionLabel(s)}</Link>
          ) : (
            "Без сессии"
          )}
          <small>{aspect}</small>
        </div>
        {r.status === "draft" ? (
          <div className="session-review">
            <details>
              <summary>Разобрать черновик · {stripMentions(r.text)}</summary>
              <ul className="session-review__drafts">
                <DraftRow record={r} settingId={setting} />
              </ul>
            </details>
          </div>
        ) : (
          <EntityRecordItem chain={c} settingId={setting} was />
        )}
      </div>
    );
  }
  function history() {
    const groups = new Map<number, RecordChain[]>();
    for (const c of chains) {
      const r = c.record,
        o = byKey.get(toKey(r)),
        n = r.session_id ?? 0;
      if (
        !match(o) ||
        !testRecord(r, filter.status) ||
        (filter.meeting && filter.meeting !== String(n)) ||
        !includesText(filter.q, r.text, o?.name ?? ownerLabel(r), r.basis)
      )
        continue;
      if (!groups.has(n)) groups.set(n, []);
      groups.get(n)!.push(c);
    }
    return (
      <div className="cw-log">
        {groups.size ? (
          [...groups]
            .sort(([a], [b]) =>
              !a ? 1 : !b ? -1 : (meetings.get(b)?.date ?? "").localeCompare(meetings.get(a)?.date ?? "") || b - a,
            )
            .map(([n, group]) => {
              const s = meetings.get(n);
              return (
                <section key={n}>
                  {title(
                    s ? sessionName(s) : n ? "Встреча №" + n : "Без сессии",
                    s ? <Link to={"/sessions/" + s.id + "?tab=Итоги"}>Итоги встречи ↗</Link> : null,
                  )}
                  {group.map((c) => record(c, true))}
                </section>
              );
            })
        ) : chains.length ? (
          none
        ) : (
          <p>Здесь появятся записи и изменения состояний.</p>
        )}
      </div>
    );
  }
  function dossier(o: Item) {
    const r = current(o),
      links = lines.filter((l) => board?.links[o.key]?.includes(l.id)),
      own = rows(o).filter((c) => testRecord(c.record, filter.status));
    const url = o.native ? group(o).path + "/" + o.native.entity_id : undefined;
    return (
      <section className="cw-sheet">
        {button("‹ К списку объектов", () => detail(false), "wiki-link cw-back")}
        <div className="cw-header">
          <Glyph item={o} />
          <div>
            <small>{typeLabel(o)}</small>
            <h2>{label(o)}</h2>
          </div>
          {!o.missing && (
            <button
              className="d-btn d-btn--sm"
              disabled={pinning}
              aria-pressed={pinned.includes(o)}
              onClick={() => void togglePin(o)}
            >
              {pinned.includes(o) ? "★ В фокусе" : "☆ Закрепить"}
            </button>
          )}
        </div>
        {title("Сейчас", !o.missing && button(stateName(o) + " ▾", () => menu("state", o), "d-btn d-btn--sm"))}
        {r ? (
          <div className="cw-present">
            <MentionText text={r.text} />
            <small>
              {r.session_id
                ? sessionLabel(meetings.get(r.session_id) ?? { title: "Встреча недоступна" })
                : "Без сессии"}{" "}
              · знает {knownToLabel(r)}
            </small>
          </div>
        ) : (
          <p className="muted">Установленных сведений пока нет.</p>
        )}
        <details key={o.key} className="wiki-details cw-base" open={!r}>
          <summary>{o.localId ? "Описание в кампании" : "Основа из сеттинга"}</summary>
          <p>
            <MentionText text={o.description || "Описание не заполнено."} />
          </p>
          {o.localId ? (
            button("Править карточку", () => menu("local", o))
          ) : url ? (
            <Link to={url + "?campaign=base"}>Открыть основу ↗</Link>
          ) : o.entry ? (
            <Link to={"/settings/" + setting + "?tab=Мир&entry=" + o.entry.id}>Открыть запись ↗</Link>
          ) : null}
        </details>
        {url && (
          <div className="wiki-row">
            <Link to={url + "?campaign=" + id}>Профиль в кампании ↗</Link>
            {o.native?.can_remove &&
              !links.length &&
              !pinned.includes(o) &&
              button("Убрать из кампании", () => menu("remove", o))}
          </div>
        )}
        {title(
          "Сюжетные линии",
          !o.missing &&
            (lines.length ? button("Связать", () => menu("links", o)) : button("Открыть сюжет ↗", () => story())),
        )}
        {links.length ? (
          links.map((l) => (
            <button className="cw-row" key={l.id} onClick={() => story(l.id)}>
              <span>{stripMentions(l.title)}</span>↗
            </button>
          ))
        ) : (
          <p className="muted">Нет связанных линий.</p>
        )}
        {title("Записи об объекте", !o.missing && button("＋ Запись", () => menu("record", o)))}
        {own.length ? own.map((c) => record(c)) : <p className="muted">Нет записей по этим условиям.</p>}
      </section>
    );
  }
  return (
    <div className="cw-world plot">
      <header className="cw-header">
        <h2>Мир</h2>
        {settingLink}
        <div className="wiki-row">
          {items.length > 0 && quick}
          {add}
        </div>
      </header>
      <nav className="plot-tabs" aria-label="Разделы мира">
        {tabs.map((name, i) => (
          <button key={i} aria-pressed={tab === i} onClick={() => change(i)}>
            <NavIcon name={icons[i]} />
            {name}
            {i === 1 ? " · " + items.length : ""}
          </button>
        ))}
      </nav>
      {tab !== 0 && (items.length > 0 || tab === 2) && (
        <div className="cw-tools">
          <input
            type="search"
            aria-label="Поиск в мире кампании"
            placeholder="Название или текст…"
            value={filter.q}
            onChange={(e) => adjust({ q: e.target.value })}
          />
          <select aria-label="Вид объекта" value={filter.type} onChange={(e) => adjust({ type: e.target.value })}>
            <option value="">Все виды</option>
            {kinds.map((k) => (
              <option key={k.type} value={k.type}>
                {k.label}
              </option>
            ))}
          </select>
          <select aria-label="Сюжетная линия" value={filter.line} onChange={(e) => adjust({ line: e.target.value })}>
            <option value="">Все линии</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {stripMentions(l.title)}
              </option>
            ))}
          </select>
          {tab === 2 && (
            <select aria-label="Встреча" value={filter.meeting} onChange={(e) => adjust({ meeting: e.target.value })}>
              <option value="">Все встречи</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {sessionName(s)}
                </option>
              ))}
              <option value="0">Без сессии</option>
            </select>
          )}
          <select aria-label="Сведения" value={filter.status} onChange={(e) => adjust({ status: e.target.value })}>
            <option value="">Все сведения</option>
            {criteria.map(([k, t]) => (
              <option key={k} value={k}>
                {t}
              </option>
            ))}
          </select>
          {tab === 1 && (
            <button
              className="d-btn d-btn--sm"
              aria-pressed={filter.pinned}
              onClick={() => adjust({ pinned: !filter.pinned })}
            >
              ☆ В фокусе
            </button>
          )}
          {button("Сбросить", () => adjust(blank), "d-btn d-btn--quiet")}
        </div>
      )}
      {tab === 0 ? (
        now()
      ) : tab === 2 ? (
        history()
      ) : !items.length ? (
        empty
      ) : !active ? (
        none
      ) : (
        <div className={"cw-catalog" + (opened ? " is-open" : "")}>
          <aside>
            <small>Объекты · {visible.length}</small>
            {visible.map((o) => (
              <button key={o.key} className="cw-row" aria-pressed={active.key === o.key} onClick={() => show(o)}>
                <Glyph item={o} />
                <span>
                  <b>{label(o)}</b>
                  <small>{typeLabel(o)}</small>
                </span>
                {pinned.includes(o) && <NavIcon name="star" />}
              </button>
            ))}
          </aside>
          {dossier(active)}
        </div>
      )}
      {dialog && (
        <WorldBoardDialog
          {...dialog}
          id={id}
          board={board}
          items={items}
          articles={articles}
          lines={lines}
          sessions={sessions}
          setting={setting}
          close={(key) => {
            open(undefined);
            if (key !== undefined) {
              change(1);
              pick(key);
              detail(!!key);
            }
          }}
        />
      )}
    </div>
  );
}
