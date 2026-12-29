import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  linkId,
  linkKind,
  linkPeer,
  type LinkRow,
  type LinkTarget,
  type LinkTone,
  type LinkWorkspace,
} from "@shared/relations";
import { useAction, useResource, write } from "../data/hooks";
import { useSearch } from "../data/search";
import { SEARCH_DRAG_MIME } from "./LinkDropZone";
import { MentionText } from "./mentions/MentionText";
import { RELATION_TONES, RELATION_TONE_COLORS, RELATION_TONE_LABELS } from "../relations";
import { DETAIL_ROUTES } from "../entityTypes";
import { useConfirm } from "../hooks/useConfirm";
import { Modal } from "./Modal";
import { RelationGlyph } from "./RelationGlyph";
import { GraphNeighbourhoodLink } from "./GraphNeighbourhoodLink";
import { RelationEditor } from "./RelationEditor";
import { categories, direction, droppedTarget, groupLinks, origins, typeName, visibility, workspacePath } from "./relationModel";
import "./relations.css";

type Props = {
  self: string;
  campaign?: number | null;
  onClose: () => void;
  initialTarget?: LinkTarget;
  initialEdit?: LinkRow;
  fromGraph?: boolean;
  onSaved?: () => void;
  initialPeer?: string;
  tools?: ReactNode;
};
type View = "list" | "detail" | "pick" | "form" | "tools";
const toneSigns = { positive: "+", negative: "−", mixed: "±", neutral: "·" };
function Tone({ tone }: { tone: LinkTone | null }) {
  return tone ? (
    <span
      className="rl-tone"
      style={{ background: RELATION_TONE_COLORS[tone] }}
      aria-label={RELATION_TONE_LABELS[tone]}
      title={RELATION_TONE_LABELS[tone]}
    >
      {toneSigns[tone]}
    </span>
  ) : null;
}
function Portrait({ target }: { target: LinkTarget }) {
  return (
    <span className="rl-pic">
      {target.avatar ? <img src={target.avatar} alt="" /> : <RelationGlyph type={target.type} name={target.name} />}
    </span>
  );
}
function Picker({
  data,
  initial,
  choose,
  cancel,
}: {
  data: LinkWorkspace;
  initial: LinkTarget[];
  choose: (items: LinkTarget[]) => void;
  cancel: () => void;
}) {
  const [text, search] = useState("");
  const [multiple, multi] = useState(initial.length > 1);
  const [picks, pick] = useState(initial);
  const [type, filter] = useState("");
  const [limit, more] = useState(40);
  const q = text.trim().toLowerCase();
  const found = useSearch(q ? "/search?types=compendium_entry&q=" + encodeURIComponent(q) : null);
  const extra = found.results
    .filter((t) => t.type === "compendium_entry")
    .map((t) => ({ key: t.type + ":" + t.id, name: t.title, type: t.type }));
  const possible = [
    ...data.targets.filter((t) => !t.missing && t.key !== data.self.key),
    ...extra.filter((t) => !data.targets.some((x) => x.key === t.key)),
  ];
  const matches = possible.filter(
    (t) => (!type || t.type === type) && [t.name, typeName(t)].join(" ").toLowerCase().includes(q),
  );
  const linked = new Set(data.rows.map((r) => linkPeer(r, data.self.key)));
  function select(t: LinkTarget) {
    if (!multiple) return choose([t]);
    pick(picks.some((p) => p.key === t.key) ? picks.filter((p) => p.key !== t.key) : [...picks, t]);
  }
  return (
    <>
      <div className="rl-row rl-spread">
        <h3>Новая связь</h3>
        <button className="d-btn d-btn--ghost" onClick={cancel}>
          Отмена
        </button>
      </div>
      <label>
        С кем или с чем связать «{data.self.name}»?
        <input
          autoFocus
          type="search"
          placeholder="Имя или название"
          value={text}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="rl-row rl-spread">
        <select aria-label="Тип объекта" value={type} onChange={(e) => filter(e.target.value)}>
          <option value="">Все типы</option>
          {[...new Set(possible.map((t) => t.type))].map((k) => (
            <option key={k} value={k}>
              {categories[k] ?? k}
            </option>
          ))}
        </select>
        <label className="rl-check">
          <input
            type="checkbox"
            checked={multiple}
            onChange={(e) => {
              multi(e.target.checked);
              pick([]);
            }}
          />
          Выбрать несколько
        </label>
      </div>
      {multiple && (
        <div className="rl-row">
          {picks.map((t) => (
            <button className="d-btn d-btn--sm" key={t.key} onClick={() => select(t)}>
              {t.name} ×
            </button>
          ))}
          <button className="d-btn d-btn--primary" disabled={!picks.length} onClick={() => choose(picks)}>
            Далее · {picks.length}
          </button>
          {!!picks.length && <small>Выберите объекты одного типа.</small>}
        </div>
      )}
      <div>
        {matches.slice(0, limit).map((t) => (
          <button
            key={t.key}
            className="rl-person"
            disabled={multiple && !!picks.length && t.type !== picks[0].type}
            onClick={() => select(t)}
          >
            <Portrait target={t} />
            <span>
              <strong>{t.name}</strong>
              <small>
                {typeName(t)}
                {linked.has(t.key) ? " · Уже есть связи" : ""}
              </small>
            </span>
            {picks.some((p) => p.key === t.key) && multiple ? "✓" : "›"}
          </button>
        ))}
        {!matches.length && <p>Ничего не найдено</p>}
        {limit < matches.length && (
          <button className="d-btn" onClick={() => more(limit + 40)}>
            Показать ещё
          </button>
        )}
      </div>
    </>
  );
}

export function RelationsTab({ self, campaign, onClose, initialTarget, initialPeer, tools, initialEdit, fromGraph, onSaved }: Props) {
  const { data, error, reload } = useResource<LinkWorkspace>(workspacePath(self, campaign));
  const [view, changeView] = useState<View>(initialTarget ? "form" : initialPeer ? "detail" : fromGraph ? "pick" : "list");
  const [selected, select] = useState(initialPeer ?? "");
  const [picks, choose] = useState<LinkTarget[]>(initialTarget ? [initialTarget] : []);
  const [edit, editing] = useState<LinkRow | undefined>(initialEdit);
  const [filter, toggle] = useState(false),
    [query, search] = useState(""),
    [category, chooseCategory] = useState("");
  const [dir, chooseDir] = useState(""),
    [tone, chooseTone] = useState(""),
    [sort, sortBy] = useState("type");
  const [feedback, note] = useState("");
  const [busy, lock] = useState(false);
  const [menu, actions] = useState(""),
    [compared, compare] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const run = useAction();
  const [dialog, confirm] = useConfirm();
  const lookup = useMemo(() => new Map(data?.targets.map((t) => [t.key, t])), [data]);
  const groups = useMemo(
    () => groupLinks(data?.rows ?? [], self, lookup, query, category, dir, sort, tone),
    [data, self, lookup, query, category, dir, sort, tone],
  );
  const key = groups.some(([k]) => k === selected) ? selected : groups[0]?.[0];
  const peer = lookup.get(key);
  const full = view === "detail";
  const creating = view === "pick" || view === "form";
  const current = data?.rows.filter((r) => linkPeer(r, self) === key) ?? [];
  const modalTitle = "Связи";
  function go(next: View) {
    changeView(next);
    actions("");
    compare("");
    note("");
    if (body.current) body.current.scrollTop = 0;
  }
  function begin(items: LinkTarget[], r?: LinkRow) {
    editing(r);
    choose(items);
    go(items.length ? "form" : "pick");
  }
  function reset() {
    chooseTone("");
    chooseCategory("");
    chooseDir("");
    search("");
  }
  function cancel() {
    go(selected ? "detail" : "list");
  }
  function escape() {
    if (busy) return;
    if (menu) actions("");
    else if (creating || view === "tools") cancel();
    else if (full) go("list");
    else onClose();
  }
  async function save(change: unknown) {
    if (busy) return;
    lock(true);
    const result = await run(
      () => write.post<{ changed: number; skipped: number }>("/entity-relations/workspace", { self, campaign, change }),
      { affects: [], retry: false },
    );
    lock(false);
    if (!result) return;
    onSaved?.();
    if (creating) {
      reset();
      select(picks[0].key);
    }
    go("detail");
    note(result.skipped ? "Создано · " + result.changed + " · Уже есть · " + result.skipped : "Сохранено");
  }
  async function act(r: LinkRow, action: string) {
    if (
      ["delete", "revert", "end"].includes(action) &&
      !(await confirm({
        title:
          action === "delete" ? "Удалить связь?" : action === "end" ? "Завершить связь?" : "Вернуть связь из сеттинга?",
        message: [lookup.get(r.from)?.name, r.label || "Без названия", lookup.get(r.to)?.name].join(
          r.mutual ? " ↔ " : " → ",
        ),
        confirmLabel: action === "delete" ? "Удалить" : action === "end" ? "Завершить" : "Вернуть",
        danger: action !== "end",
      }))
    )
      return;
    await save({ action, key: r.key, version: r.version });
  }
  function row(r: LinkRow) {
    const native = r.key.startsWith("s:") && (!data?.campaign || r.structure === "line");
    const deletable = !r.key.startsWith("s:") && (!data?.campaign || r.key.startsWith("n:"));
    const from = lookup.get(r.from)?.name,
      to = lookup.get(r.to)?.name;
    return (
      <div key={r.key} className="rl-entry">
        {r.ended && (
          <small>
            {from} {r.mutual ? "↔" : "→"} {to}
          </small>
        )}
        <div className="rl-title">
          <Tone tone={r.tone} />
          <strong>{r.label || "Без названия"}</strong>
          <span className={r.base ? "rl-stamp" : "rl-meta"}>{r.ended ? "Завершено" : origins[r.origin]}</span>
          <button
            className="d-btn d-btn--ghost"
            aria-label={"Действия · " + (r.label || "Без названия")}
            aria-expanded={menu === r.key}
            onClick={() => actions(menu === r.key ? "" : r.key)}
          >
            •••
          </button>
        </div>
        <div className={"rl-stack" + (r.tone ? " rl-indent" : "")}>
          {r.description && (
            <div className="rl-prose">
              <MentionText text={r.description} />
            </div>
          )}
          {full && (
            <small>
              {r.visibility === -1 ? "Как прежде · по доступу к участникам" : visibility[r.visibility]}
              {[r.event, r.line].map(
                (ref) => ref && <span key={ref}> · {lookup.get(ref)?.name ?? "Прежняя привязка"}</span>,
              )}
            </small>
          )}
          {r.base &&
            (compared === r.key || full ? (
              <div className="rl-inset">
                <small>В сеттинге</small>
                <div className="rl-row">
                  <Tone tone={r.base.tone} />
                  <b>{r.base.label || "Без названия"}</b>
                </div>
                <MentionText text={r.base.description} />
              </div>
            ) : (
              <button className="d-btn d-btn--ghost d-btn--sm" onClick={() => compare(r.key)}>
                Как было в сеттинге
              </button>
            ))}
          {menu === r.key && (
            <div className="rl-inset rl-row">
              {!r.ended && peer && !peer.missing && (
                <button className="d-btn d-btn--sm" onClick={() => begin([peer], r)}>
                  {data?.campaign && r.origin === "setting" ? "Изменить в кампании" : "Изменить"}
                </button>
              )}
              {!native && (
                <button className="d-btn d-btn--sm" disabled={busy} onClick={() => act(r, r.ended ? "restore" : "end")}>
                  {r.ended ? "Восстановить" : data?.campaign ? "Завершить в кампании" : "Завершить"}
                </button>
              )}
              {r.base && (
                <button className="d-btn d-btn--sm" disabled={busy} onClick={() => act(r, "revert")}>
                  Вернуть из сеттинга
                </button>
              )}
              {deletable && (
                <button className="d-btn d-btn--sm danger" disabled={busy} onClick={() => act(r, "delete")}>
                  Удалить
                </button>
              )}
              {native && <small>Состав связи меняется в исходном разделе.</small>}
            </div>
          )}
        </div>
      </div>
    );
  }
  function details() {
    if (!data || !peer)
      return (
        <p>
          {data?.rows.length ? "Нет подходящих связей." : "Связей пока нет. Выберите «+ Связь», чтобы добавить первую."}
        </p>
      );
    const route = !peer.missing && DETAIL_ROUTES[linkKind(peer.key)];
    const titles: Record<string, string> = {
      out: data.self.name + " → " + peer.name,
      in: peer.name + " → " + data.self.name,
      both: "Взаимные",
      end: "Завершённые",
    };
    return (
      <>
        <div className="rl-row rl-intro">
          <Portrait target={peer} />
          <div>
            <h3>{peer.name}</h3>
            <small>{typeName(peer)}</small>
          </div>
        </div>
        {Object.entries(titles).map(([d, title]) => {
          const group = current.filter((r) => direction(r, self) === d);
          return group.length ? (
            <div key={d}>
              <div className="rl-caption">{title}</div>
              {group.map(row)}
            </div>
          ) : null;
        })}
        <div className="rl-row rl-spread rl-bottom">
          {!peer.missing && (
            <button className="d-btn" onClick={() => begin([peer])}>
              + Ещё связь
            </button>
          )}
          {route && (
            <Link
              to={
                route +
                "/" +
                linkId(peer.key) +
                (["being", "community", "location", "artifact"].includes(peer.type)
                  ? "?campaign=" + (data.campaign ?? "base")
                  : "")
              }
              onClick={onClose}
            >
              Открыть профиль
            </Link>
          )}
          <button className="d-btn d-btn--ghost rl-desktop" onClick={() => go(full ? "list" : "detail")}>
            {full ? "Свернуть" : "Подробнее ›"}
          </button>
        </div>
      </>
    );
  }

  function list() {
    const types = [...new Set(groups.map(([k]) => (sort === "type" ? lookup.get(k)!.type : "")))];
    return (
      <aside className="rl-list">
        <div className="rl-row rl-find">
          <input
            type="search"
            aria-label="Поиск связей"
            placeholder="Поиск связей"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <button
            className="d-btn"
            aria-label="Фильтры и сортировка"
            aria-pressed={!!(category || tone || dir || filter || sort !== "type")}
            onClick={() => toggle(!filter)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 7h3m5 0h10M3 17h10m5 0h3M6 4h5v6H6zM13 14h5v6h-5z" />
            </svg>
          </button>
        </div>
        {filter && (
          <div className="rl-stack rl-filters">
            <label>
              Категория
              <select value={category} onChange={(e) => chooseCategory(e.target.value)}>
                <option value="">Все категории</option>
                {[...new Set(data?.rows.map((r) => lookup.get(linkPeer(r, self))!.type))].map((k) => (
                  <option key={k} value={k}>
                    {categories[k] ?? k}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Направление и статус
              <select value={dir} onChange={(e) => chooseDir(e.target.value)}>
                <option value="">Все связи</option>
                <option value="out">Исходящие</option>
                <option value="in">Входящие</option>
                <option value="both">Взаимные</option>
                <option value="end">Завершённые</option>
              </select>
            </label>
            <label>
              Тональность
              <select value={tone} onChange={(e) => chooseTone(e.target.value)}>
                <option value="">Все</option>
                {RELATION_TONES.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Сортировка
              <select value={sort} onChange={(e) => sortBy(e.target.value)}>
                <option value="type">По типу объекта</option>
                <option value="alpha">По алфавиту</option>
                <option value="tone">По тональности</option>
                <option value="label">По названию связи</option>
              </select>
            </label>
            <button
              className="d-btn d-btn--sm"
              onClick={() => {
                reset();
                sortBy("type");
              }}
            >
              Сбросить
            </button>
          </div>
        )}
        {!types.length && (
          <p className="rl-filters">{data?.rows.length ? "Нет подходящих связей" : "Связей пока нет"}</p>
        )}
        {types.map((k) => {
          const items = groups.filter(([id]) => !k || lookup.get(id)?.type === k);
          return (
            <div key={k}>
              <div className="d-plate rl-row rl-spread">
                {k ? (categories[k] ?? k) : "Все связи"}
                <span>{items.length}</span>
              </div>
              {items.map(([id, rs]) => {
                const target = lookup.get(id)!;
                const first = rs.find((r) => !r.ended) ?? rs[0];
                return (
                  <button
                    key={id}
                    className="rl-person"
                    aria-current={key === id}
                    disabled={busy || view === "form"}
                    onClick={() => {
                      select(id);
                      go("detail");
                    }}
                  >
                    <Portrait target={target} />
                    <span>
                      <strong>{target.name}</strong>
                      <small>
                        {first.ended
                          ? "Завершено"
                          : (first.mutual ? "↔ " : first.to === self ? "← " : "") + (first.label || "Без названия")}
                        {rs.length > 1 ? " и ещё " + (rs.length - 1) : ""}
                      </small>
                    </span>
                    {key === id ? "›" : ""}
                  </button>
                );
              })}
            </div>
          );
        })}
      </aside>
    );
  }
  return (
    <Modal
      wide
      className="rl-modal"
      ariaLabel={modalTitle}
      onClose={() => {
        if (!busy) onClose();
      }}
      onEscape={escape}
      closeOnBackdropClick={!creating}
      autoFocus={false}
    >
      {dialog}
      {!data ? (
        error ? (
          <div className="rl-header">
            {error}
            <button className="d-btn" onClick={reload}>
              Повторить
            </button>
          </div>
        ) : (
          <p className="rl-header">Загрузка связей…</p>
        )
      ) : (
        <>
          <div className="rl-header rl-row">
            <Portrait target={data.self} />
            <div className="rl-heading">
              <h2>Связи · {data.self.name}</h2>
              <small className="rl-meta">
                {data.campaign ? "Кампания" : data.setting ? "Сеттинг" : "Герой без кампании"}
                {data.context ? " · " + data.context : ""}
              </small>
            </div>
            {!creating && (
              <div className="rl-row rl-commands">
                {!fromGraph && <GraphNeighbourhoodLink type={data.self.type} id={linkId(self)} campaign={data.campaign} />}
                {tools && !data.campaign && (
                  <button className="d-btn d-btn--sm" onClick={() => go(view === "tools" ? "list" : "tools")}>
                    {view === "tools" ? "Все связи" : "В профиле"}
                  </button>
                )}
                <button className="d-btn d-btn--primary" disabled={busy} onClick={() => begin([])}>
                  + Связь
                </button>
              </div>
            )}
          </div>
          <div
            className={"rl-layout rl-" + view + "-view"}
            onDragOver={(e) => {
              if (!creating && e.dataTransfer.types.includes(SEARCH_DRAG_MIME)) e.preventDefault();
            }}
            onDrop={(e) => {
              const raw = e.dataTransfer.getData(SEARCH_DRAG_MIME);
              if (!raw || e.defaultPrevented || creating) return;
              e.preventDefault();
              e.stopPropagation();
              try {
                const target = droppedTarget(lookup, JSON.parse(raw), self);
                if (target) begin([target]);
                else note("Объект недоступен в этом профиле.");
              } catch {
                note("Не удалось прочитать объект.");
              }
            }}
          >
            {list()}
            <div className="rl-body" ref={body}>
              {!creating && view !== "list" && (
                <button className="d-btn d-btn--ghost rl-mobile" onClick={() => go("list")}>
                  ← Все связи
                </button>
              )}
              {feedback && (
                <div className="rl-inset" role="status">
                  {feedback}
                </div>
              )}
              {view === "tools" ? (
                tools
              ) : view === "pick" ? (
                <Picker data={data} initial={picks} cancel={cancel} choose={(items) => begin(items)} />
              ) : view === "form" ? (
                <RelationEditor
                  data={data}
                  peers={picks}
                  edit={edit}
                  busy={busy}
                  onPick={() => go("pick")}
                  onSave={save}
                  onCancel={cancel}
                />
              ) : (
                details()
              )}
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}
