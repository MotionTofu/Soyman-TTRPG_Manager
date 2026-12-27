import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { useAction, write } from "../../data/hooks";
import type { Character, SessionSummary } from "../../types";
import { Modal } from "../Modal";
import { stripMentions } from "../../mentions";
import { Meeting } from "./LineDialogs";
import {
  partyPath,
  participationPath,
  involved,
  type Party,
  type PartyPatch,
  type Participation,
  type Journal,
} from "./party";
import type { Line } from "./lines";

export type Editor =
  | { kind: "hero"; hero: Character; shared: Participation }
  | { kind: "moment"; hero: Character }
  | { kind: "motive"; hero: Character; line?: number }
  | { kind: "journal"; journal: Journal };

export function PartyEditor({
  campaign,
  initial,
  lines,
  sessions,
  edit,
  close,
}: {
  campaign: number;
  initial: Party;
  lines: Line[];
  sessions: SessionSummary[];
  edit: Editor;
  close: (patch?: PartyPatch) => void;
}) {
  const [doc] = useState(initial);
  const h = "hero" in edit ? edit.hero.id : 0;
  const [fields, setFields] = useState(doc.heroes[h] ?? { goal: "", job: "", help: "", later: "", end: "" });
  const [shared, setShared] = useState(edit.kind === "hero" ? edit.shared : { why_here: "", stake: "", why_now: "" });
  const [moment, setMoment] = useState(doc.moments[h] ?? { session: null, text: "" });
  const choices = edit.kind === "motive" && !edit.line ? lines.filter((l) => !involved(doc, h, l.id)) : lines;
  const [line, select] = useState<number | undefined>(
    edit.kind === "journal"
      ? doc.journals[edit.journal.id]
      : edit.kind === "motive"
        ? (edit.line ?? choices[0]?.id)
        : undefined,
  );
  const [reason, describe] = useState(line ? (doc.motives[h]?.[line] ?? "") : "");
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const run = useAction(),
    client = useQueryClient();
  const title =
    edit.kind === "journal"
      ? "Связь путевой заметки"
      : (edit.kind === "hero" ? "Участие" : edit.kind === "moment" ? "В центре внимания" : "Сюжетная линия") +
        " · " +
        edit.hero.character_name;
  const path = partyPath(campaign);
  const common = participationPath(campaign, h);
  async function commit(remove = false) {
    if (busy) return;
    let change: PartyPatch;
    switch (edit.kind) {
      case "hero":
        change = { kind: "hero", hero: h, before: edit.shared, participation: shared, fields };
        break;
      case "moment":
        change = { kind: "moment", hero: h, moment };
        break;
      case "motive":
        if (!line) return;
        change = { kind: "motive", hero: h, line, reason: remove ? null : reason };
        break;
      case "journal":
        change = { kind: "journal", journal: edit.journal.id, line: line ?? null };
        break;
    }
    working(true);
    try {
      const saved = await run(() => write.put<Party>(path, { revision: doc.revision, change }), {
        affects: edit.kind === "hero" ? [{ path }, { path: common }] : [{ path }],
        retry: false,
      });
      if (!saved) {
        void client.invalidateQueries({ queryKey: dataKeys.resource(path) });
        if (edit.kind === "hero") void client.invalidateQueries({ queryKey: dataKeys.resource(common) });
        warn(
          "Не удалось сохранить. Если данные изменились в другом окне, скопируйте свой текст и откройте форму заново.",
        );
        return;
      }
      client.setQueryData(dataKeys.resource(path), saved);
      close(change);
    } finally {
      working(false);
    }
  }
  const input = (key: keyof typeof fields, title: string) => (
    <label>
      {title}
      <textarea rows={2} value={fields[key]} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />
    </label>
  );
  const original = (key: keyof Participation, title: string) => (
    <label>
      {title}
      <textarea
        rows={2}
        maxLength={600}
        value={shared[key]}
        onChange={(e) => setShared({ ...shared, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <Modal
      ariaLabel={title}
      wide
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
          void commit();
        }}
      >
        <h2>{title}</h2>
        <div className="wiki-form-body">
          {edit.kind === "hero" && (
            <>
              {original("why_here", "Почему здесь")}
              {input("goal", "Текущая цель")}
              {original("stake", "Личная ставка")}
              <details className="wiki-details">
                <summary>Подробности</summary>
                {original("why_now", "Почему сейчас")}
                {input("later", "К чему стремится")}
                {input("help", "Чем полезен группе")}
                {input("end", "Если цель достигнута")}
                {input("job", "Занятие")}
              </details>
            </>
          )}
          {edit.kind === "moment" && (
            <>
              <Meeting
                sessions={sessions}
                value={moment.session}
                change={(session) => setMoment({ ...moment, session })}
              />
              <label>
                Что запомнилось?
                <textarea
                  rows={5}
                  value={moment.text}
                  onChange={(e) => setMoment({ ...moment, text: e.target.value })}
                />
              </label>
            </>
          )}
          {edit.kind === "journal" && <p>{edit.journal.name || edit.journal.description}</p>}
          {(edit.kind === "journal" || edit.kind === "motive") && (
            <label>
              Сюжетная линия
              <select
                value={line ?? ""}
                disabled={edit.kind === "motive" && !!edit.line}
                onChange={(e) => select(Number(e.target.value) || undefined)}
              >
                {edit.kind === "journal" && <option value="">Без связи</option>}
                {line && !choices.some((l) => l.id === line) && <option value={line}>Линия недоступна</option>}
                {choices.map((l) => (
                  <option key={l.id} value={l.id}>
                    {stripMentions(l.title)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {edit.kind === "motive" && (
            <label>
              Почему герой участвует?
              <textarea
                rows={4}
                value={reason}
                onChange={(e) => describe(e.target.value)}
                placeholder="Можно оставить пустым"
              />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="wiki-actions">
          {edit.kind === "motive" && line && involved(doc, h, line) && (
            <button type="button" className="wiki-link" disabled={busy} onClick={() => void commit(true)}>
              Убрать связь
            </button>
          )}
          <button type="button" className="d-btn" disabled={busy} onClick={() => close()}>
            Отмена
          </button>
          <button className="d-btn d-btn--primary" disabled={busy || (edit.kind === "motive" && !line)}>
            Сохранить
          </button>
        </div>
      </form>
    </Modal>
  );
}
