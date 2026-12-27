import { useRef, useState } from "react";
import { stripMentions } from "../../mentions";
import type { SettingEntry } from "../../types";
import { randomUUID } from "../../utils/uuid";
import { Modal } from "../Modal";
import { titleOf } from "./encyclopedia";
import type { ListTool, Row } from "./development";

const labels = {
  pair: ["Сопоставить записи", "Что стоит проверить?", "Добавить к проверке"],
  solve: ["Решение", "Как это устроено в вашем мире?", "Сохранить решение"],
  hook: ["Игровая ситуация", "Перед каким выбором окажутся герои?", "Сохранить в тетради"],
  log: ["Журнал правок", "Что изменилось и почему?", "Добавить"],
  excerpt: ["Фрагмент из «Мира»", "Текст для игроков", "Вставить во вводную"],
};
export type Task = { kind: keyof typeof labels; row?: Row };

export function DevelopmentDialog({ task, articles, save, insert, busy, close }: {
  task: Task; articles: SettingEntry[]; save: (sheet: ListTool, row: Row) => Promise<unknown>;
  insert: (piece: string) => void; busy: boolean; close: () => void;
}) {
  const { kind, row } = task;
  const [title, label, action] = labels[kind];
  const [first, setFirst] = useState(row?.sourceId ?? String(articles[0]?.id ?? ""));
  const [second, setSecond] = useState(String(articles[1]?.id ?? ""));
  const ref = useRef<HTMLTextAreaElement>(null);
  const a = articles.find(e => String(e.id) === first);
  const b = articles.find(e => String(e.id) === second);
  const [text, setText] = useState(kind === "excerpt" ? stripMentions(a?.content ?? "") : row?.solution ?? row?.text ?? "");
  const invalid = busy || !text.trim() || (kind === "pair" && (!a || !b || a.id === b.id));
  function submit() {
    if (invalid) return;
    const _id = row?._id ?? randomUUID();
    switch (kind) {
      case "pair":
        if (a && b) void save("checks", { _id, firstId: first, first: titleOf(a), secondId: second, second: titleOf(b), question: text });
        break;
      case "solve":
        void save("checks", { _id, solution: text });
        break;
      case "hook":
        void save("hooks", { _id, text, sourceId: first, source: a ? titleOf(a) : first ? row?.source ?? "" : "" });
        break;
      case "log":
        void save("review", { _id, date: new Date().toLocaleDateString("ru-RU"), text });
        break;
      case "excerpt": {
        const area = ref.current;
        const segment = area && area.selectionStart !== area.selectionEnd ? text.slice(area.selectionStart,area.selectionEnd) : text;
        if (segment.trim()) insert(segment.trim());
        break;
      }
    }
  }
  function picker(name: string, right = false) {
    return <label>{name}
      <select value={right ? second : first} onChange={e => {
        const id = e.target.value;
        if (right) setSecond(id);
        else setFirst(id);
        if (kind === "excerpt") setText(stripMentions(articles.find(entry => String(entry.id) === id)?.content ?? ""));
      }}>
        {kind === "hook" && <option value="">Весь мир</option>}
        {!right && first && !a && <option value={first}>{row?.source || "Запись недоступна"}</option>}
        {articles.map(entry => <option key={entry.id} value={entry.id}>{stripMentions(titleOf(entry))}</option>)}
      </select>
    </label>;
  }
  return <Modal wide className="wiki-dialog" ariaLabel={title} closeOnBackdropClick={false} onClose={close}>
    <div className="wiki-form">
      <h2>{title}</h2>
      <div className="wiki-form-body">
        {kind === "pair" && <>
          <div className="wiki-row">{picker("Первая запись")}{picker("Вторая запись",true)}</div>
          {first === second ? <p role="alert">Выберите разные записи.</p> :
            <div className="dev-pair">{[a,b].map((e,i) => <p key={i} className="dev-extract">{stripMentions(e?.content || "Нет текста")}</p>)}</div>}
        </>}
        {kind === "solve" && <p className="wiki-prose">{row?.question}</p>}
        {kind === "hook" && <>{picker("Основа из мира")}{a && <p className="dev-extract">{stripMentions(a.content)}</p>}</>}
        {kind === "excerpt" && <>
          {picker("Запись мира")}
          <p>Проверьте текст на спойлеры. Вставится выделенный фрагмент или весь текст ниже.</p>
        </>}
        <label>{label}<textarea ref={ref} value={text} disabled={busy} rows={6} onChange={e => setText(e.target.value)} /></label>
      </div>
      <div className="wiki-actions">
        <button className="d-btn" onClick={close}>Отмена</button>
        <button className="d-btn d-btn--primary" disabled={invalid} onClick={submit}>{action}</button>
      </div>
    </div>
  </Modal>;
}
