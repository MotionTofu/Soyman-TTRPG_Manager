import { useState } from "react";
import { Link } from "react-router-dom";
import { Modal } from "../Modal";
import { write } from "../../data/hooks";
import { linePath, patchLine } from "../campaign/lines";
import { dependencies, kind, labels, profile, symmetric, type Relation, type Index, type RecordNode } from "./model";

export type Draft = { a: string; b?: string; edge?: Relation };
const cast: Record<string, string> = {
  Место: "location",
  Участник: "plot_characters",
  Препятствие: "obstacles",
  Добыча: "loot",
  Последствие: "consequences",
};
function choices(a: string, b: string, c: number | null) {
  const A = kind(a),
    B = kind(b),
    out: string[] = [];
  if (!a || !b || a === b) return out;
  if (A === "s" && B === "s") out.push("Проход", "Новая улика");
  if (A === "s" && ["a", "t"].includes(B)) out.push("Новая улика");
  if (A === "s" && B === "c") out.push("Источник");
  if (A === "c" && ["a", "s", "t"].includes(B)) out.push("Указывает на");
  if (A === "a" && B === "a") out.push("Переход");
  if (A === "line" && c && /^[ashmct]:/.test(b)) out.push("Материал");
  if (A === "line" && c && B === "line") out.push("Связано");
  if (A === "s" && ["being", "location", "community", "artifact", "character"].includes(B))
    out.push(...(B === "location" ? ["Место"] : []), "Участник", "Препятствие", "Добыча");
  if (A === "s" && ["setting_event", "campaign_event"].includes(B)) out.push("Последствие");
  if ([a, b].every((t) => /^(line|[ashmct]):/.test(t))) out.push(...dependencies);
  return out;
}
export function Selector({
  value,
  label,
  change,
  nodes,
}: {
  value: string;
  label: string;
  change: (k: string) => void;
  nodes: RecordNode[];
}) {
  const [query, search] = useState("");
  const items = nodes.filter((n) => !query || n.name.toLowerCase().includes(query.toLowerCase()) || n.key === value);
  return (
    <label className="stack">
      {label}
      {nodes.length > 18 && (
        <input
          type="search"
          aria-label={"Поиск · " + label}
          value={query}
          onChange={(e) => search(e.target.value)}
          placeholder="Найти по названию…"
        />
      )}
      <select className="d-select" value={value} aria-label={label} onChange={(e) => change(e.target.value)}>
        <option value="">Выберите объект</option>
        {items.map((n) => (
          <option key={n.key} value={n.key}>
            {labels[kind(n.key)]} · {n.name} · №{n.id}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Editor({
  draft,
  g,
  url,
  done,
  close,
}: {
  draft: Draft;
  g: Index;
  url: string;
  done: () => void;
  close: () => void;
}) {
  const { campaign: c, lines } = g.data;
  const old = draft.edge,
    dep = !!old?.revision;
  const [a, setA] = useState(draft.a),
    [b, setB] = useState(draft.b ?? ""),
    [selected, select] = useState(old?.kind ?? ""),
    [note, setNote] = useState(old?.note ?? ""),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [confirm, setConfirm] = useState("");
  const options = choices(a, b, c).filter((k) => !old || (dep ? dependencies.includes(k) : k === old.kind));
  const k = options.includes(selected) ? selected : options[0];
  const A = g.map.get(a),
    B = g.map.get(b);
  const existing = g.at(a).filter((r) => r.b === b || r.a === b);
  const same = existing.some((e) => e.id !== old?.id && (e.a === a || symmetric(k)) && e.kind === k);
  const clue = k === "Источник" ? B : k === "Указывает на" ? A : undefined;
  const sharedTray = !!((clue?.tray && c) || clue?.library);
  const replacement = !!clue;
  const canEdit =
    !old ||
    dep ||
    ["Материал", "Связано", "Указывает на", "Источник"].includes(old.kind) ||
    (old.kind === "Проход" && !A?.library && (!c || A?.own));
  const immutable = !!old && !dep;
  const canDelete = old && canEdit && old.kind !== "Источник" && !sharedTray;
  const removeTitle = old?.inherited || old?.overridden ? "Скрыть в кампании" : "Убрать связь";
  const editable = g.data.nodes.filter((n) => kind(n.key) !== "session");
  const target = {
    target_type: ({ s: "scene", a: "adventure", t: "secret" } as Record<string, string>)[kind(b)],
    target_id: Number(b.split(":")[1]),
  };
  const campaign_id = c ?? undefined;
  async function save(action: string) {
    if (!A || !B || busy) return;
    if (!confirm && (action !== "save" || replacement)) {
      setConfirm(action);
      return;
    }
    setBusy(true);
    fail("");
    try {
      const remove = action === "remove";
      if (dep || dependencies.includes(k)) {
        await write.post(url, {
          action,
          a,
          b,
          kind: k,
          note,
          id: old ? Number(old.id.split(":")[1]) : undefined,
          revision: old?.revision,
        });
      } else if (k === "Проход" && old) {
        const path = "/story/transitions/" + old.id.split(":")[1];
        if (remove) await write.del(path);
        else await write.put(path, { label: note });
      } else if (k === "Проход" || k === "Переход") {
        await write.post(
          "/story/" + (k === "Проход" ? "scenes/" + A.id : "arcs/" + Number(a.split(":")[1])) + "/transitions",
          {
            campaign_id,
            label: note,
            ...(k === "Проход" ? { to_scene_id: B.id } : { to_arc_id: Number(b.split(":")[1]) }),
          },
        );
      } else if (k === "Новая улика") {
        await write.post("/story/scenes/" + A.id + "/clues", { campaign_id, ...target, text, how: note });
      } else if (clue && !sharedTray) {
        await write.put("/story/clues/" + clue.id, {
          campaign_id,
          ...(k === "Источник" ? { scene_id: A.id } : remove ? { target_type: null, target_id: null } : target),
        });
      } else if ((k === "Материал" || k === "Связано") && lines && c) {
        const next = structuredClone(lines);
        if (k === "Материал") {
          const prev = next.entries.find((l) => l.id === A.id);
          const refs = prev?.refs ?? (A.parent ? [A.parent] : []);
          patchLine(next, {
            id: A.id,
            status: prev?.status ?? (A.status === "Завершённая" ? 3 : 0),
            refs: remove ? refs.filter((t) => t !== b) : Array.from(new Set([...refs, b])),
          });
        } else {
          next.pairs = next.pairs.filter(([x, y]) => !((x === A.id && y === B.id) || (y === A.id && x === B.id)));
          if (!remove) next.pairs.push([A.id, B.id, note]);
        }
        await write.put(linePath(c), next);
      } else if (cast[k])
        await write.post("/story/scenes/" + A.id + "/cast", {
          campaign_id,
          to_type: kind(b),
          to_id: B.id,
          role: cast[k],
        });
      else throw Error("Выберите допустимую связь");
      done();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Не удалось сохранить");
      setBusy(false);
      setConfirm("");
    }
  }
  const item = (n?: RecordNode) => n && <strong>{n.name}</strong>;
  const source = clue ?? A;
  return (
    <Modal
      ariaLabel="Связь"
      className="wg-modal"
      wide
      onClose={() => {
        if (!busy) close();
      }}
    >
      <h2>{old ? "Связь · " + old.kind : "Новая связь"}</h2>
      <small>{c ? "В этой кампании" : "Исходное приключение · изменения наследуются кампаниями"}</small>
      <fieldset className="ag-inputs" disabled={busy || !!confirm}>
        {immutable && !["Источник", "Указывает на"].includes(old.kind) ? (
          <div>
            {item(A)} → {item(B)}
          </div>
        ) : (
          <>
            {immutable && old.kind === "Указывает на" ? (
              item(A)
            ) : (
              <Selector value={a} change={setA} label="Откуда" nodes={editable} />
            )}
            {!immutable && (
              <button
                type="button"
                className="d-btn d-btn--sm"
                onClick={() => {
                  setA(b);
                  setB(a);
                }}
              >
                ⇅ Поменять местами
              </button>
            )}
            {immutable && old.kind === "Источник" ? (
              item(B)
            ) : (
              <Selector value={b} change={setB} label="Куда" nodes={editable} />
            )}
          </>
        )}
        {existing.length > 0 && <small>Между объектами · {existing.map((e) => e.kind).join(", ")}</small>}
        {!immutable && options.length > 0 && (
          <label>
            Вид связи
            <select className="d-select" value={k} onChange={(e) => select(e.target.value)}>
              {options.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
        )}
        {k === "Новая улика" && (
          <label>
            Текст улики
            <textarea value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        )}
        {canEdit && ["Новая улика", "Связано", "Проход", "Переход", ...dependencies].includes(k) && (
          <label>
            {k === "Новая улика" ? "Как найти" : k === "Проход" || k === "Переход" ? "Условие" : "Заметка"}
            <textarea value={note} maxLength={8000} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}
        {sharedTray || !canEdit ? (
          <p>
            Изменения доступны в исходном разделе.{" "}
            {source && profile(source, g.data) && <Link to={profile(source, g.data)}>Открыть источник</Link>}
          </p>
        ) : same ? (
          <p>Такая связь уже есть.</p>
        ) : a && b && !k ? (
          <p>Для этой пары нет доступной связи. Проверьте направление.</p>
        ) : null}
        {old?.inherited && <p>Правка создаст замену только в этой кампании.</p>}
      </fieldset>
      {error && <div className="error-banner">{error}</div>}
      {confirm ? (
        <>
          <p>
            {confirm === "save"
              ? "Заменить прежнюю привязку улики? Текст и отметки сохранятся."
              : confirm === "restore"
                ? "Вернуть связь из исходного приключения вместо местного изменения?"
                : removeTitle + "? Обе записи останутся на месте."}
          </p>
          <div className="wg-row">
            <button className="d-btn" disabled={busy} onClick={() => setConfirm("")}>
              Отмена
            </button>
            <button className="d-btn d-btn--primary" disabled={busy} onClick={() => save(confirm)}>
              Подтвердить
            </button>
          </div>
        </>
      ) : (
        <div className="wg-row">
          <button className="d-btn" disabled={busy} onClick={close}>
            Закрыть
          </button>
          {canDelete && !old.hidden && (
            <button className="d-btn" disabled={busy} onClick={() => save("remove")}>
              {removeTitle}
            </button>
          )}
          {old?.overridden && (
            <button className="d-btn" disabled={busy} onClick={() => save("restore")}>
              Вернуть исходную
            </button>
          )}
          {canEdit && !sharedTray && !old?.hidden && (
            <button
              className="d-btn d-btn--primary"
              disabled={busy || !k || same || !a || !b || (k === "Новая улика" && !text.trim())}
              onClick={() => save("save")}
            >
              Сохранить
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
