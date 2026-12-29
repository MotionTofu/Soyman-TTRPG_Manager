import { useState } from "react";
import {
  structureChoices,
  structureLabels,
  type LinkFields,
  type LinkRow,
  type LinkTarget,
  type LinkTone,
  type LinkWorkspace,
} from "@shared/relations";
import { MentionTextarea } from "./mentions/MentionTextarea";
import { RelationLabelInput } from "./RelationLabelInput";
import { RELATION_TONES } from "../relations";
import { emptyFields, fieldsOf, sourceText, visibility } from "./relationModel";

const opinions: Record<string, LinkTone> = {
  Доверяет: "positive",
  Подозревает: "negative",
  Боится: "negative",
  Уважает: "positive",
  Защищает: "positive",
  "Зависит от": "mixed",
  Манипулирует: "negative",
  "Испытывает вину": "mixed",
};
const reciprocal: Record<string, LinkTone> = {
  Дружат: "positive",
  Союзники: "positive",
  Враждуют: "negative",
  Соперничают: "mixed",
  Знакомы: "neutral",
};
type FieldProps = { data: LinkWorkspace; value: LinkFields; set: (v: LinkFields) => void; reply?: boolean };
function Opinion({ data, value, set, reply }: FieldProps) {
  const [expanded, expand] = useState(false);
  const presets = value.mutual ? reciprocal : opinions;
  const words = [...new Set([...Object.keys(presets).slice(0, 2), ...data.suggestions, ...Object.keys(presets)])].slice(
    0,
    12,
  );
  return (
    <div className="rl-fields">
      <label>
        {reply ? "Ответное отношение" : value.mutual ? "Взаимное отношение" : "Характер отношения"}
        <RelationLabelInput
          placeholder="Свой вариант"
          value={value.label}
          onChange={(label) => set({ ...value, label })}
        />
      </label>
      <label>
        Тональность
        <select value={value.tone ?? "neutral"} onChange={(e) => set({ ...value, tone: e.target.value as LinkTone })}>
          {RELATION_TONES.map((t, i) => (
            <option key={t.key} value={t.key}>
              {["+", "−", "·", "±"][i]} {t.label}
            </option>
          ))}
        </select>
      </label>
      <div className="rl-row rl-words">
        {words.slice(0, expanded ? 12 : 3).map((word) => (
          <button
            type="button"
            className="d-btn d-btn--sm"
            key={word}
            aria-pressed={word === value.label}
            onClick={() =>
              set({
                ...value,
                label: word,
                tone: presets[word] ?? data.rows.find((r) => r.label === word)?.tone ?? "neutral",
              })
            }
          >
            {word}
          </button>
        ))}
        {words.length > 3 && (
          <button type="button" className="d-btn d-btn--ghost d-btn--sm" onClick={() => expand(!expanded)}>
            {expanded ? "Свернуть" : "Ещё"}
          </button>
        )}
      </div>
    </div>
  );
}

function Details({ data, value, set, reply, batch, code }: FieldProps & { batch?: boolean; code?: string }) {
  const related = (key: "line" | "event", title: string) => {
    const list = data.targets.filter(
      (t) => !t.missing && (key === "line" ? t.type === "line" : t.type.endsWith("_event")),
    );
    if (!list.length && !value[key]) return null;
    return (
      <label>
        {title}
        <select value={value[key] ?? ""} onChange={(e) => set({ ...value, [key]: e.target.value || undefined })}>
          <option value="">Не выбрано</option>
          {value[key] && !list.some((t) => t.key === value[key]) && (
            <option value={value[key]}>Прежняя привязка</option>
          )}
          {list.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
    );
  };
  return (
    <div className="rl-stack">
      {!batch && (
        <label>
          {reply
            ? "Пояснение к ответу"
            : code === "line" && data.self.type === "character"
              ? "Почему герой вовлечён"
              : "Описание"}
          <MentionTextarea
            value={value.description}
            onChange={(description) => set({ ...value, description })}
            defaultSettingId={data.setting ?? undefined}
            rows={3}
          />
        </label>
      )}
      <label>
        {reply ? "Кто видит ответ" : "Видимость"}
        <select
          value={value.visibility}
          onChange={(e) => set({ ...value, visibility: Number(e.target.value) as LinkFields["visibility"] })}
        >
          {value.visibility === -1 && <option value={-1}>Как прежде · по доступу к участникам</option>}
          {visibility.map((v, i) => (
            <option key={v} value={i}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <small>Игрок видит только связи своего героя с доступными ему объектами.</small>
      {code !== "event" && related("event", "Событие")}
      {code !== "line" && related("line", "Сюжетная линия")}
    </div>
  );
}

type Props = {
  data: LinkWorkspace;
  peers: LinkTarget[];
  edit?: LinkRow;
  busy: boolean;
  onPick: () => void;
  onCancel: () => void;
  onSave: (change: unknown) => void;
};
export function RelationEditor({ data, peers, edit, busy, onPick, onCancel, onSave }: Props) {
  const self = data.self,
    peer = peers[0];
  const choices = (p: LinkTarget) =>
    structureChoices(self, p).filter((c) => data.campaign || !["inside", "parent"].includes(c.code));
  const options = choices(peer);
  const [fact, setFact] = useState(edit ? !!edit.structure : !!options.length);
  const [index, choose] = useState(0);
  const [reverse, flip] = useState(edit?.to === self.key);
  const [answer, setAnswer] = useState(false);
  const [value, set] = useState(edit ? fieldsOf(edit) : emptyFields);
  const [reply, setReply] = useState(emptyFields);
  const [confirmed, confirm] = useState(false);
  const choice = options[index];
  const code = fact ? (edit?.structure ?? choice?.code) : undefined;
  const incoming = fact && !edit ? choice.from !== self.key : reverse;
  const names = peers.map((p) => p.name).join(", ");
  const [a, b] = incoming ? [names, self.name] : [self.name, names];
  const structure = code
    ? {
        ...value,
        structure: code,
        tone: null,
        label: edit?.label ?? structureLabels[code],
        mutual: edit?.mutual ?? false,
      }
    : null;
  const fields = structure
    ? {
        ...structure,
        event: code === "event" ? undefined : value.event,
        line: code === "line" ? undefined : value.line,
      }
    : value;
  const prior =
    !edit && (code === "owner" || code === "place") && self.type === "artifact"
      ? data.rows.filter((r) => !r.ended && r.structure === code && r.from !== peer.key && r.to !== peer.key)
      : [];
  const singleOnly = self.type === "artifact" && (code === "owner" || code === "place") && peers.length > 1;
  const ready =
    (fields.label.trim() || (edit && !edit.label.trim())) &&
    (!answer || reply.label.trim()) &&
    (!prior.length || confirmed) &&
    !singleOnly;
  const connect = (p: LinkTarget) => {
    const from = incoming ? p.key : self.key,
      to = incoming ? self.key : p.key;
    const items = [{ from, to, fields }];
    if (answer) items.push({ from: to, to: from, fields: reply });
    return items;
  };
  function changeMode(mutual: boolean, back: boolean) {
    if (value.mutual !== mutual) set({ ...value, label: "", tone: "neutral", mutual });
    setAnswer(back);
  }
  const direction = fields.mutual ? "↔" : "→";
  return (
    <form
      className="rl-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && ready)
          onSave(
            edit
              ? { action: "edit", key: edit.key, version: edit.version, fields }
              : { action: "add", items: peers.flatMap(connect), replace: prior.map((r) => r.version) },
          );
      }}
    >
      <div className="rl-row rl-spread">
        <h3>{edit ? "Изменить связь" : "Новая связь"}</h3>
        {!edit && (
          <button type="button" className="d-btn d-btn--ghost d-btn--sm" onClick={onPick}>
            Сменить выбор
          </button>
        )}
      </div>
      <div className="rl-pair">
        <strong>{a}</strong>
        {!edit && !fact && !value.mutual ? (
          <button type="button" className="d-btn" aria-label="Поменять направление" onClick={() => flip(!reverse)}>
            ⇄
          </button>
        ) : (
          direction
        )}
        <strong>{b}</strong>
      </div>
      {!edit && options.length > 0 && (
        <div className="rl-row">
          <button
            type="button"
            className="d-btn d-btn--sm"
            aria-pressed={fact}
            onClick={() => {
              setFact(true);
              setAnswer(false);
            }}
          >
            Связь с объектом
          </button>
          <button type="button" className="d-btn d-btn--sm" aria-pressed={!fact} onClick={() => setFact(false)}>
            Своё отношение
          </button>
        </div>
      )}
      {fact ? (
        edit ? (
          <b>{fields.label}</b>
        ) : (
          <label>
            Вид связи
            <select
              value={index}
              onChange={(e) => {
                choose(+e.target.value);
                confirm(false);
              }}
            >
              {options.map((opt, i) => (
                <option key={i} value={i}>
                  {structureLabels[opt.code]}
                  {peer.type === self.type
                    ? " · " +
                      (opt.from === self.key ? self.name : peer.name) +
                      " → " +
                      (opt.from === self.key ? peer.name : self.name)
                    : ""}
                </option>
              ))}
            </select>
          </label>
        )
      ) : (
        <>
          {!edit && (
            <div className="rl-row">
              <button
                type="button"
                className="d-btn d-btn--sm"
                aria-pressed={!value.mutual && !answer}
                onClick={() => changeMode(false, false)}
              >
                В одну сторону
              </button>
              <button
                type="button"
                className="d-btn d-btn--sm"
                aria-pressed={value.mutual}
                onClick={() => changeMode(true, false)}
              >
                Взаимное
              </button>
              {peers.length === 1 && (
                <button
                  type="button"
                  className="d-btn d-btn--sm"
                  aria-pressed={answer}
                  onClick={() => changeMode(false, true)}
                >
                  С ответом
                </button>
              )}
            </div>
          )}
          <Opinion data={data} value={value} set={set} />
          {answer && (
            <div className="rl-stack rl-inset">
              <b>
                {b} → {a}
              </b>
              <Opinion data={data} value={reply} set={setReply} reply />
            </div>
          )}
        </>
      )}
      <div className="rl-inset rl-stack" aria-live="polite">
        <strong>
          {a} {direction} {fields.label || "…"} {direction} {b}
        </strong>
        {answer && (
          <div>
            {b} → {reply.label || "…"} → {a}
          </div>
        )}
        {code && <small>{sourceText(code, data, edit?.from ?? choice.from)}</small>}
        {singleOnly && <p>Для этой связи выберите один объект.</p>}
        {prior.length > 0 && !singleOnly && (
          <label className="rl-check">
            <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
            Заменить «{data.targets.find((t) => t.key === (code === "owner" ? prior[0].from : prior[0].to))?.name}» на «
            {peer.name}»{data.campaign ? " только в кампании" : ""}
          </label>
        )}
      </div>
      <details className="rl-details" open={!!edit}>
        <summary>Подробности</summary>
        <Details data={data} value={value} set={set} code={code} batch={peers.length > 1} />
        {answer && <Details data={data} value={reply} set={setReply} reply />}
      </details>
      {peers.length > 1 && <small>Одинаковые связи будут пропущены. Пояснения можно добавить по отдельности.</small>}
      <div className="rl-row rl-actions">
        <button type="button" className="d-btn" onClick={onCancel} disabled={busy}>
          Отмена
        </button>
        <button type="submit" className="d-btn d-btn--primary primary" disabled={!ready || busy}>
          {edit ? "Сохранить" : answer || peers.length > 1 ? "Создать связи" : "Создать связь"}
        </button>
      </div>
    </form>
  );
}
