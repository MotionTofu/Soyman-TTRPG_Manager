import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { campaignPaths } from "../../data/campaigns";
import { useResource, write, useAction } from "../../data/hooks";
import type { SessionSummary, WorldExplorationKind } from "../../types";
import { sessionLabel } from "../../sessionLabel";
import { formatDateKeyRu } from "../../utils/date";
import { randomUUID } from "../../utils/uuid";
import { stripMentions } from "../../mentions";
import { Modal } from "../Modal";
import { TypeGlyph } from "../TypeGlyph";
import { WORKBOOK_AFFECTS, type WorkbookInstance } from "../workbooks/model";
import { update, type WorkshopBook } from "./workshop";
import { filterJournals, authorId, type Journal, type Party } from "./party";
import type { Editor } from "./PartyEditor";
import type { Line } from "./lines";

const glyph: Record<WorldExplorationKind, string> = {
  being: "being",
  location: "location",
  item: "artifact",
  event: "setting_event",
};
const author = (r: Journal) => (r.player_name || "—") + " · " + (r.character_name || "без персонажа");

export function PartyJournals({
  id,
  doc,
  sessions,
  lines,
  edit,
  story,
  workshop,
}: {
  id: number;
  doc: Party;
  sessions: SessionSummary[];
  lines: Line[];
  edit: (v: Editor) => void;
  story: (n?: number) => void;
  workshop: () => void;
}) {
  const state = useResource<Journal[]>(campaignPaths.playerJournals(id));
  const [who, by] = useState(""),
    [when, at] = useState(""),
    [q, search] = useState("");
  const [note, observe] = useState<Journal>();
  const items = state.data ?? [];
  const authors = new Map(items.map((r) => [authorId(r), author(r)]));
  const label = (n: number) => {
    const s = sessions.find((s) => s.id === n);
    return !n ? "Без сессии" : s ? sessionLabel(s) + " · " + formatDateKeyRu(s.date) : "Сессия недоступна";
  };
  const meetings = [...new Set(items.map((j) => j.session_id ?? 0))];
  const visible = filterJournals(items, who, when, q);
  return (
    <section>
      <div className="wiki-row">
        <h3>Путевые заметки игроков</h3>
        <span className="campaign-readonly d-end">Только чтение</span>
      </div>
      <div className="pc-tools">
        <select aria-label="Автор" value={who} onChange={(e) => by(e.target.value)}>
          <option value="">Все авторы</option>
          {Array.from(authors, ([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Сессия заметки" value={when} onChange={(e) => at(e.target.value)}>
          <option value="">Все сессии</option>
          {meetings.map((n) => (
            <option key={n} value={n}>
              {label(n)}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Поиск по заметкам"
          value={q}
          placeholder="Поиск по тексту…"
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {state.error ? (
        <p role="alert">
          {state.error} <button onClick={state.reload}>Повторить</button>
        </p>
      ) : state.loading ? (
        <p>Загрузка…</p>
      ) : (
        !visible.length && (
          <p>{items.length ? "Ничего не найдено. Измените условия поиска." : "Игроки пока ничего не записали."}</p>
        )
      )}
      {visible.map((r) => {
        const link = doc.journals[r.id],
          line = lines.find((l) => l.id === link);
        return (
          <article className="pc-log" key={r.id}>
            <div>
              <b>{author(r)}</b>
              <small>{label(r.session_id ?? 0)}</small>
              <small>Записано {formatDateKeyRu(r.created_at.slice(0, 10))}</small>
            </div>
            <div>
              <div className="wiki-row">
                {r.kind && <TypeGlyph type={glyph[r.kind]} />}
                <b>{r.name}</b>
              </div>
              <p>{r.description}</p>
              <div className="wiki-row">
                {line ? (
                  <button className="wiki-link" onClick={() => story(line.id)}>
                    {stripMentions(line.title)} ↗
                  </button>
                ) : link ? (
                  <span>Линия недоступна</span>
                ) : null}
                <button
                  className="wiki-link"
                  onClick={() => (lines.length || link ? edit({ kind: "journal", journal: r }) : story())}
                >
                  {link ? "Изменить связь" : lines.length ? "Связать с линией" : "Создать линию в «Сюжете»"}
                </button>
                <button className="d-btn d-btn--sm d-end" onClick={() => observe(r)}>
                  В Мастерскую
                </button>
              </div>
            </div>
          </article>
        );
      })}
      {note && (
        <Observation
          id={id}
          note={note}
          close={() => observe(undefined)}
          workshop={workshop}
          session={sessions.find((s) => s.id === note.session_id)}
        />
      )}
    </section>
  );
}

function Observation({
  id,
  note,
  session,
  close,
  workshop,
}: {
  id: number;
  note: Journal;
  session?: SessionSummary;
  close: () => void;
  workshop: () => void;
}) {
  const path = "/workbooks/instances?project_type=campaign&project_id=" + id;
  const list = useResource<WorkshopBook[]>(path);
  const books = list.data?.filter((b) => b.workshop) ?? [];
  const [selected, choose] = useState<number>();
  const book = books.find((b) => b.id === selected) ?? books[0];
  const target = book ? "/workbooks/instances/" + book.id : null;
  const current = useResource<WorkbookInstance>(target);
  const [body, change] = useState("");
  const [busy, working] = useState(false),
    [error, warn] = useState("");
  const run = useAction(),
    client = useQueryClient();
  const disabled = busy || !body.trim() || !list.data || !!list.error || !!current.error || (!!book && !current.data);
  async function save() {
    if (disabled) return;
    const existing = current.data;
    const answers = update(existing?.answers ?? {}, "notes", {
      _id: randomUUID(),
      title: (note.name || "Путевая заметка") + " · " + author(note),
      body: body.trim(),
      tags: "наблюдение",
      link: session ? "session:" + session.id : "",
    });
    working(true);
    try {
      const result = await run(
        () =>
          existing
            ? write.put<WorkbookInstance>("/workbooks/instances/" + existing.id, {
                answers,
                revision: existing.revision,
              })
            : write.post<WorkbookInstance>("/workbooks/projects/campaign/" + id + "/workshop", { answers }),
        { affects: WORKBOOK_AFFECTS, retry: false },
      );
      if (!result) {
        warn("Запись не сохранилась. Текст остался в форме.");
        return;
      }
      client.setQueryData(dataKeys.resource("/workbooks/instances/" + result.id), result);
      workshop();
    } finally {
      working(false);
    }
  }
  return (
    <Modal
      ariaLabel="Наблюдение Мастера"
      className="wiki-dialog"
      closeOnBackdropClick={false}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form
        className="wiki-form plot-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h2>Наблюдение Мастера</h2>
        <div className="wiki-form-body">
          {books.length > 1 && (
            <label>
              Мастерская
              <select value={book.id} onChange={(e) => choose(Number(e.target.value))}>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>
            {author(note)} · {note.description}
          </p>
          <label>
            Что важно учесть?
            <textarea rows={5} value={body} onChange={(e) => change(e.target.value)} />
          </label>
          <small>В «Мастерской» сохранится ваше наблюдение. Запись игрока останется без изменений.</small>
          {(error || list.error || current.error) && <p role="alert">{error || list.error || current.error}</p>}
        </div>
        <div className="wiki-actions">
          <button type="button" className="d-btn" disabled={busy} onClick={close}>
            Отмена
          </button>
          <button className="d-btn d-btn--primary" disabled={disabled}>
            В Мастерскую
          </button>
        </div>
      </form>
    </Modal>
  );
}
