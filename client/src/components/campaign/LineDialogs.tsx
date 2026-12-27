import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Modal } from "../Modal";
import { MentionText } from "../mentions/MentionText";
import type { SessionSummary } from "../../types";
import {
  fields,
  kinds,
  marked,
  patchLine,
  pathLabel,
  states,
  statusChange,
  type Line,
  type Lines,
  type Material,
  type Pool,
} from "./lines";

export type Dialog =
  | { kind: "edit"; line?: Line }
  | { kind: "links" | "note" | "hook"; line: Line; index?: number }
  | { kind: "inspect" | "bind" | "mark"; item: Material };

export function Meeting({
  sessions,
  value,
  change,
}: {
  sessions: SessionSummary[];
  value: number | null;
  change: (v: number | null) => void;
}) {
  return (
    <label>
      Сессия
      <select value={value ?? ""} onChange={(e) => change(Number(e.target.value) || null)}>
        <option value="">Без сессии</option>
        {sessions.map((s) => (
          <option key={s.id} value={s.id}>
            {s.session_number ? "№" + s.session_number + " · " : ""}
            {s.date} {s.title}
          </option>
        ))}
      </select>
    </label>
  );
}
export function State({ value, change }: { value: number; change: (v: number) => void }) {
  return (
    <select
      className={"plot-state" + (value === 0 ? " active" : "")}
      aria-label="Состояние линии"
      value={value}
      onChange={(e) => change(Number(e.target.value))}
    >
      {states.map((s, i) => (
        <option key={s} value={i}>
          {s}
        </option>
      ))}
    </select>
  );
}
export function LineDialog({
  dialog,
  doc,
  lines,
  pool,
  sessions,
  session,
  busy,
  close,
  open,
  pick,
  save,
  toggle,
}: {
  dialog: Dialog;
  doc: Lines;
  lines: Line[];
  pool: Pool;
  sessions: SessionSummary[];
  session: number | null;
  busy: boolean;
  close: () => void;
  open: (d: Dialog) => void;
  pick: (id: number) => void;
  save: (v: Lines, id?: number, link?: boolean) => void;
  toggle: (m: Material, sid: number | null) => void;
}) {
  // Привязываем форму к редакции при открытии. Фоновая загрузка не должна затирать чужие правки.
  const [base] = useState(doc);
  const line = "line" in dialog ? dialog.line : undefined;
  const item = "item" in dialog ? dialog.item : undefined;
  const [title, setTitle] = useState(line?.title ?? "");
  const [now, setNow] = useState(line?.now ?? "");
  const [state, setState] = useState(line?.status ?? 0);
  const [extra, setExtra] = useState(
    () => Object.fromEntries((line?.details ?? []).flatMap((v, i) => (v ? [[i, v]] : []))) as Record<string, string>,
  );
  const [text, setText] = useState(
    dialog.kind === "hook" && dialog.index != null ? (line?.hooks?.[dialog.index] ?? "") : "",
  );
  const [link, setLink] = useState(false);
  const [sid, setSid] = useState(session);
  const [find, setFind] = useState("");
  const [refs, setRefs] = useState(new Set(line?.refs));
  const [related, setRelated] = useState(
    () =>
      new Map(
        base.pairs
          .filter(([a, b]) => line && (a === line.id || b === line.id))
          .map(([a, b, t]) => [a === line?.id ? b : a, t]),
      ),
  );
  const [checked, setChecked] = useState(
    new Set(lines.filter((l) => item && l.refs.includes(item.key)).map((l) => l.id)),
  );
  function shell(name: string, body: ReactNode, action?: () => void, disabled = false, label = "Сохранить") {
    return (
      <Modal
        ariaLabel={name}
        wide
        className="wiki-dialog"
        closeOnBackdropClick={false}
        onClose={() => {
          if (!busy) close();
        }}
      >
        <div className="wiki-form plot-form">
          <h2>{name}</h2>
          <div className="wiki-form-body">{body}</div>
          <div className="wiki-actions">
            <button className="d-btn" disabled={busy} onClick={close}>
              {action ? "Отмена" : "Закрыть"}
            </button>
            {action && (
              <button className="d-btn d-btn--primary" disabled={busy || disabled} onClick={action}>
                {label}
              </button>
            )}
          </div>
        </div>
      </Modal>
    );
  }
  const meeting = <Meeting sessions={sessions} value={sid} change={setSid} />;
  if (dialog.kind === "edit") {
    const add = fields.map((t, i) =>
      extra[i] === undefined ? (
        <option key={t} value={i}>
          {t}
        </option>
      ) : null,
    );
    return shell(
      line ? "Изменить линию" : "Новая сюжетная линия",
      <>
        <label>
          Название
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Например, Пропавшие шахтёры" />
        </label>
        <label>
          Текущее положение
          <textarea
            rows={3}
            value={now}
            placeholder="Что происходит сейчас?"
            onChange={(e) => setNow(e.target.value)}
          />
        </label>
        <label>
          Состояние
          <State value={state} change={setState} />
        </label>
        {line && state !== line.status && meeting}
        {line && line.id > 0 && (
          <p className="d-note">
            Правки останутся в этой кампании. Исходная нить и её показ игрокам управляются отдельно.
          </p>
        )}
        {Object.entries(extra).map(([k, v]) => (
          <label key={k}>
            {fields[+k]}
            <textarea rows={2} value={v} onChange={(e) => setExtra({ ...extra, [k]: e.target.value })} />
          </label>
        ))}
        {add.some(Boolean) && (
          <select
            aria-label="Добавить подробность"
            value=""
            onChange={(e) => setExtra({ ...extra, [e.target.value]: "" })}
          >
            <option value="" disabled>
              + Добавить подробность
            </option>
            {add}
          </select>
        )}
        {!line && (
          <label className="plot-choice">
            <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} />
            Связать материалы после создания
          </label>
        )}
      </>,
      () => {
        const next = structuredClone(base);
        const id = line?.id ?? Math.min(0, ...base.entries.map((l) => l.id)) - 1;
        patchLine(next, {
          id,
          status: state,
          ...(line ? statusChange(line, state, sid) : {}),
          ...(!line || title !== line.title ? { title: title.trim() } : {}),
          ...(!line || now !== line.now ? { now } : {}),
          details: fields.map((_, i) => extra[i] ?? ""),
        });
        save(next, id, link);
      },
      !title.trim(),
      line ? "Сохранить" : "Создать",
    );
  }
  if (line && (dialog.kind === "note" || dialog.kind === "hook")) {
    const note = dialog.kind === "note";
    return shell(
      note ? "Запись в историю" : "Зацепка",
      <>
        <b>{line.title}</b>
        {note && meeting}
        <label>
          {note ? "Что изменилось?" : "Что может побудить героев действовать?"}
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
      </>,
      () => {
        const next = structuredClone(base);
        const hooks = [...(line.hooks ?? [])];
        hooks[dialog.index ?? hooks.length] = text.trim();
        patchLine(next, {
          id: line.id,
          status: line.status,
          ...(note ? { log: [...(line.log ?? []), { session: sid, text: text.trim() }] } : { hooks }),
        });
        save(next);
      },
      !text.trim(),
    );
  }
  if (line && dialog.kind === "links") {
    const matches = (s: string) => s.toLowerCase().includes(find.trim().toLowerCase());
    const others = lines.filter((x) => x.id !== line.id);
    return shell(
      "Связи · " + line.title,
      <>
        <input
          type="search"
          aria-label="Найти материал"
          placeholder="Поиск по названию или типу…"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <div>
          {others
            .filter((l) => matches("Линия " + l.title))
            .map((l) => (
              <div key={l.id}>
                <label className="plot-choice">
                  <input
                    type="checkbox"
                    checked={related.has(l.id)}
                    onChange={(e) => {
                      const next = new Map(related);
                      if (e.target.checked) next.set(l.id, "");
                      else next.delete(l.id);
                      setRelated(next);
                    }}
                  />
                  <span>
                    {l.title}
                    <small>Сюжетная линия</small>
                  </span>
                </label>
                {related.has(l.id) && (
                  <input
                    aria-label="Как связаны линии"
                    placeholder="Как линии влияют друг на друга?"
                    value={related.get(l.id)}
                    onChange={(e) => setRelated(new Map(related).set(l.id, e.target.value))}
                  />
                )}
              </div>
            ))}
          {[...pool.values()].map((m) => {
            const label = [kinds[m.kind], pathLabel(pool, m)].filter(Boolean).join(" · ");
            if (!matches(label + " " + m.title)) return null;
            return (
              <label key={m.key} className="plot-choice">
                <input
                  type="checkbox"
                  checked={refs.has(m.key)}
                  onChange={(e) => {
                    const next = new Set(refs);
                    if (e.target.checked) next.add(m.key);
                    else next.delete(m.key);
                    setRefs(next);
                  }}
                />
                <span>
                  {m.title}
                  <small>{label}</small>
                </span>
              </label>
            );
          })}
          <p className="d-note plot-empty">Нет подходящих материалов.</p>
        </div>
      </>,
      () => {
        const next = structuredClone(base);
        patchLine(next, { id: line.id, status: line.status, refs: [...refs] });
        next.pairs = next.pairs.filter(([a, b]) => a !== line.id && b !== line.id);
        related.forEach((s, id) => next.pairs.push([line.id, id, s]));
        save(next);
      },
    );
  }
  if (!item) return null;
  if (dialog.kind === "bind")
    return shell(
      "Связи · " + item.title,
      <>
        {lines.map((l) => (
          <label key={l.id} className="plot-choice">
            <input
              type="checkbox"
              checked={checked.has(l.id)}
              onChange={(e) => {
                const next = new Set(checked);
                if (e.target.checked) next.add(l.id);
                else next.delete(l.id);
                setChecked(next);
              }}
            />
            {l.title}
          </label>
        ))}
      </>,
      () => {
        const next = structuredClone(base);
        lines.forEach((l) => {
          if (checked.has(l.id) !== l.refs.includes(item.key))
            patchLine(next, {
              id: l.id,
              status: l.status,
              refs: checked.has(l.id) ? [...l.refs, item.key] : l.refs.filter((k) => k !== item.key),
            });
        });
        save(next);
      },
    );
  const action = item.done
    ? "Снять отметку"
    : item.kind === "t"
      ? "Раскрыть"
      : item.kind === "m"
        ? "Отметить достижение"
        : "Отметить находку";
  if (dialog.kind === "mark")
    return shell(
      action,
      <>
        <b>{item.title}</b>
        {!item.done && meeting}
        {item.kind === "t" && !item.done && <p>Раскрытый текст может стать доступен игрокам этой кампании.</p>}
        {item.done && <p>Отметка исчезнет из истории связанных линий.</p>}
      </>,
      () => toggle(item, sid),
      false,
      action,
    );
  const goal = item.goal && pool.get(item.goal);
  const relatedItems = [...pool.values()].filter((x) => x.parent === item.key || x.goal === item.key);
  return shell(
    item.title,
    <>
      <div className="d-mono">{[kinds[item.kind], pathLabel(pool, item)].filter(Boolean).join(" · ")}</div>
      {item.text && <MentionText text={item.text} />}
      {item.href && <Link to={item.href}>Открыть профиль ↗</Link>}
      {goal ? (
        <button className="wiki-link" onClick={() => open({ kind: "inspect", item: goal })}>
          Ведёт к «{goal.title}»
        </button>
      ) : (
        item.target && <p>{item.target}</p>
      )}
      {relatedItems.map((m) => (
        <button key={m.key} className="wiki-link" onClick={() => open({ kind: "inspect", item: m })}>
          {kinds[m.kind]} · {m.title}
        </button>
      ))}
      <div className="wiki-row">
        {lines
          .filter((l) => l.refs.includes(item.key))
          .map((l) => (
            <button key={l.id} className="wiki-link" onClick={() => pick(l.id)}>
              {l.title}
            </button>
          ))}
      </div>
      <div className="wiki-row">
        {!!lines.length && (
          <button className="d-btn" onClick={() => open({ kind: "bind", item })}>
            Связи
          </button>
        )}
        {item.kind in marked && item.kind !== "s" && (
          <button className="d-btn" onClick={() => open({ kind: "mark", item })}>
            {action}
          </button>
        )}
      </div>
    </>,
  );
}
