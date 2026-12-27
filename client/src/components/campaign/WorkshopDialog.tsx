import { useState } from "react";
import { Modal } from "../Modal";
import { sessionLabel } from "../../sessionLabel";
import type { SessionSummary } from "../../types";
import { flag, noteTitle, rules, topics, type MaterialLink, type Row, type Section } from "./workshop";

export type Editing = { section: Section; row: Row; existing: boolean; revision: number; book?: number };
type Props = {
  draft: Editing;
  links: MaterialLink[];
  sessions: SessionSummary[];
  context: string[];
  busy: boolean;
  error?: string;
  notes: Row[];
  tasks: Row[];
  cancel: () => void;
  open: (key: Section, r: Row) => void;
  save: (r: Row, follow?: "tasks" | "reviews") => void;
};
export function WorkshopDialog({
  draft,
  links,
  sessions,
  context,
  busy,
  error,
  notes,
  tasks,
  cancel,
  open,
  save,
}: Props) {
  const { section: key, row, existing } = draft;
  const [v, set] = useState(row);
  const [filter, search] = useState("");
  const [manual, setManual] = useState(!row.session && !!row.due && row.due !== "На потом");
  const put = (field: string, value: string) => set({ ...v, [field]: value });
  const note = key === "notes",
    task = key === "tasks",
    rule = key === "rules";
  const source = task && notes.find((n) => n._id === row.note);
  const children = note ? tasks.filter((t) => t.note === v._id) : [];
  const topicIndex = topics.findIndex((a) => a[0] === v.topic);
  const topic = topics[topicIndex] ?? [v.topic || "Пересмотр", "", "Наблюдения", "Что попробую?", ""];
  const title = note
    ? existing
      ? "Заметка"
      : "Новая заметка"
    : task
      ? existing
        ? "Изменить задачу"
        : "Новая задача"
      : rule
        ? existing
          ? "Договорённость"
          : "Новая договорённость"
        : topic[0];
  const hint = rules.find(([name]) => name === row.title)?.[1];
  const text = (name: string, label: string, lines = 0, placeholder = "") => (
    <label>
      {label}
      {lines ? (
        <textarea
          rows={lines}
          value={v[name] ?? ""}
          onChange={(e) => put(name, e.target.value)}
          placeholder={placeholder}
        />
      ) : (
        <input value={v[name] ?? ""} onChange={(e) => put(name, e.target.value)} placeholder={placeholder} />
      )}
    </label>
  );
  const check = (name: string, label: string) => (
    <label className="ws-check">
      <input
        className="d-check"
        type="checkbox"
        checked={!!v[name]}
        onChange={(e) => put(name, flag(e.target.checked))}
      />
      {label}
    </label>
  );
  const valid = note
    ? !!(v.body?.trim() || v.title?.trim())
    : rule
      ? !!(v.title?.trim() && (existing || v.body?.trim()))
      : task
        ? !!v.title?.trim()
        : !!(v.title?.trim() || v.seen?.trim() || v.action?.trim() || v.result?.trim() || v.due || v.session);
  const disabled =
    busy ||
    !valid ||
    ((task || key === "reviews") && manual && (!Number.isSafeInteger(Number(v.due)) || Number(v.due) < 1));
  const submit = (follow?: "tasks" | "reviews") => {
    if (!disabled) save({ ...v, title: v.title?.trim() || (key === "reviews" ? topic[0] : "") }, follow);
  };
  const filtered = links.filter(
    (l) => l.key === v.link || (l.title + " " + l.kind).toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <Modal
      ariaLabel={title}
      wide
      className="wiki-dialog"
      closeOnBackdropClick={false}
      onClose={() => {
        if (!busy) cancel();
      }}
    >
      <form
        className="wiki-form plot-form ws-editor"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2>{title}</h2>
        <div className="wiki-form-body">
          {note ? (
            <>
              {text("title", "Заголовок", 0, "Можно пропустить")}
              {text("body", "Запись", 5, "Какая мысль пришла в голову?")}
              {text("tags", "Теги через запятую", 0, "идея, наблюдение")}
              {check("pin", "Закрепить")}
            </>
          ) : task ? (
            <>
              {text("title", "Что сделать?")}
              {text("body", "Подробности", 3, "По желанию")}
              {source && <p>Из заметки «{noteTitle(source)}»</p>}
              {check("done", "Выполнено")}
            </>
          ) : rule ? (
            <>
              {hint && <p>{hint}</p>}
              {text("title", "Тема")}
              {text("body", "О чём договорились?", 6, "Запишите в свободной форме")}
            </>
          ) : (
            <>
              {context[topicIndex] && (
                <div className="ws-context">
                  <b>{topic[4]}</b>
                  <p>{context[topicIndex]}</p>
                </div>
              )}
              {text("title", "Короткое название", 0, topic[0])}
              {text("seen", topic[2], 2)}
              {text("action", topic[3], 2)}
            </>
          )}
          {(task || key === "reviews") && (
            <>
              <label>
                {task ? "Срок задачи" : "Вернуться после встречи"}
                <select
                  value={v.session ? "s" + v.session : manual ? "manual" : v.due || ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    const s = sessions.find((x) => "s" + x.id === val);
                    setManual(val === "manual");
                    set({
                      ...v,
                      session: s ? String(s.id) : "",
                      due: s ? String(s.session_number ?? "") : val === "manual" ? "" : val,
                    });
                  }}
                >
                  <option value="">Без срока</option>
                  <option>На потом</option>
                  <option value="manual">Указать номер сессии</option>
                  {v.session && !sessions.some((s) => String(s.id) === v.session) && (
                    <option value={"s" + v.session}>Встреча недоступна</option>
                  )}
                  {sessions.map((s) => (
                    <option key={s.id} value={"s" + s.id}>
                      {s.title && s.session_number ? "№" + s.session_number + " · " : ""}
                      {sessionLabel(s)} · {s.date}
                    </option>
                  ))}
                </select>
              </label>
              {manual && (
                <label>
                  Номер сессии
                  <input
                    type="number"
                    step={1}
                    min={1}
                    required
                    value={v.due ?? ""}
                    onChange={(e) => put("due", e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          {!rule && (
            <div className="ws-bind">
              {links.length > 12 && (
                <input
                  type="search"
                  aria-label="Поиск материала"
                  placeholder="Поиск по материалам…"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.preventDefault();
                  }}
                />
              )}
              <label>
                Связь с кампанией
                <select value={v.link ?? ""} onChange={(e) => put("link", e.target.value)}>
                  <option value="">Без связи</option>
                  {v.link && !filtered.some((x) => x.key === v.link) && (
                    <option value={v.link}>Материал недоступен</option>
                  )}
                  {filtered.map((x) => (
                    <option value={x.key} key={x.key}>
                      {x.kind} · {x.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {key === "reviews" && existing && (
            <>
              {text("result", "Что получилось?", 3)}
              {check("done", "Пересмотр завершён")}
            </>
          )}
          {note && existing && (
            <>
              <div className="wiki-row">
                <button type="button" className="d-btn d-btn--sm" disabled={disabled} onClick={() => submit("tasks")}>
                  + Создать задачу
                </button>
                <button type="button" className="d-btn d-btn--sm" disabled={disabled} onClick={() => submit("reviews")}>
                  К пересмотру
                </button>
                <button
                  type="button"
                  className="wiki-link"
                  disabled={disabled}
                  onClick={() => save({ ...v, archive: flag(!v.archive) })}
                >
                  {v.archive ? "Вернуть из архива" : "В архив"}
                </button>
              </div>
              {children.map((t) => (
                <button
                  type="button"
                  className="wiki-link"
                  key={t._id}
                  disabled={busy || v !== row}
                  onClick={() => open("tasks", t)}
                >
                  {t.done ? "✓ " : ""}
                  {t.title}
                </button>
              ))}
            </>
          )}
        </div>
        <div className="wiki-actions">
          {error && <span role="alert">{error}</span>}
          <button type="button" className="d-btn" disabled={busy} onClick={cancel}>
            Отмена
          </button>
          <button type="submit" className="d-btn d-btn--primary" disabled={disabled}>
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}
