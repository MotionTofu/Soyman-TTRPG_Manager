import { useState } from "react";
import { Link } from "react-router-dom";
import { FileCard, WorldFacts, Preparation, SoundCard, Knowledge } from "./Materials";
import { Dialog, Tabs } from "./Controls";
import {
  names,
  section,
  type Board,
  sections,
  newCard,
  wire,
  type Card,
  type Item,
  type Wire,
  type Connection,
  type Sheet,
  type SceneMap,
} from "./model";
import type { Edit } from "./useSheet";

export function CardForm({
  draft,
  save,
  close,
  canCreate,
}: {
  draft: Card;
  save: (c: Card, source: boolean) => Promise<void>;
  close: () => void;
  canCreate: boolean;
}) {
  const [card, set] = useState(draft),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [publish, change] = useState(false);
  const patch = (delta: Partial<Card>) => set({ ...card, ...delta });
  async function upload(f: File) {
    wait(true);
    try {
      const img = await createImageBitmap(f),
        ratio = Math.min(1, 1152 / Math.max(img.width, img.height)),
        el = document.createElement("canvas");
      el.width = img.width * ratio;
      el.height = img.height * ratio;
      el.getContext("2d")?.drawImage(img, 0, 0, el.width, el.height);
      img.close();
      patch({ image: el.toDataURL("image/webp", 0.74), name: card.name === names.image ? f.name : card.name });
    } catch {
      fail("Не удалось прочитать изображение");
    } finally {
      wait(false);
    }
  }
  return (
    <Dialog
      title="Карточка"
      close={() => {
        if (!busy) close();
      }}
    >
      <label>
        Вид
        <select
          value={card.type}
          onChange={(e) => {
            const t = e.target.value;
            change(false);
            set({
              ...newCard(t, card.name === names[card.type] ? names[t] : card.name, card.text),
              id: card.id,
              image: card.image,
            });
          }}
        >
          {Object.entries(sections).map(([l, types]) => (
            <optgroup key={l} label={l}>
              {types
                .filter((t) => t !== "draw")
                .map((t) => (
                  <option key={t} value={t}>
                    {names[t]}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label>
        Название
        <input autoFocus maxLength={512} value={card.name} onChange={(e) => patch({ name: e.target.value })} />
      </label>
      <label>
        {card.type === "todo"
          ? "Задачи, каждая с новой строки"
          : card.type === "table"
            ? "Строки таблицы, ячейки через |"
            : card.type === "check"
              ? "Условие и сложность"
              : "Текст"}
        <textarea rows={5} value={card.text} onChange={(e) => patch({ text: e.target.value })} />
      </label>
      {card.type === "image" && (
        <label>
          Изображение
          <input
            type="file"
            accept="image/png,image/webp,image/jpeg"
            onChange={(e) => {
              if (e.target.files?.[0]) void upload(e.target.files[0]);
            }}
          />
        </label>
      )}
      {card.value != null && (
        <div className="cs-row">
          <label>
            Значение
            <input type="number" value={card.value} onChange={(e) => patch({ value: Number(e.target.value) })} />
          </label>
          <label>
            Делений
            <input
              type="number"
              min={1}
              value={card.max}
              onChange={(e) => patch({ max: Math.max(1, Math.floor(Number(e.target.value))) })}
            />
          </label>
        </div>
      )}
      {canCreate && card.type === "s" && (
        <label>
          <input type="checkbox" checked={publish} onChange={(e) => change(e.target.checked)} />
          Создать сцену в исходном приключении
        </label>
      )}
      {!publish && <small>Только на этой доске. Исходные материалы останутся без изменений.</small>}
      {error && <p className="error-banner">{error}</p>}
      <footer className="cs-row">
        <button disabled={busy} className="d-btn" onClick={close}>
          Отмена
        </button>
        <button
          className="d-btn d-btn--primary"
          disabled={busy || !card.name.trim()}
          onClick={async () => {
            wait(true);
            try {
              await save(card, publish);
            } catch (e) {
              fail(String(e));
              wait(false);
            }
          }}
        >
          Сохранить
        </button>
      </footer>
    </Dialog>
  );
}

export function WireForm({
  a,
  b,
  old,
  save,
  remove,
  close,
  source,
  scope,
}: {
  a: Item;
  b: Item;
  old?: Connection;
  save: (w: Wire) => void;
  remove: () => void;
  close: () => void;
  source?: (flip: boolean) => void;
  scope: string;
}) {
  const kinds = [
    "Нить",
    "Связано",
    "Подтверждает",
    "Противоречит",
    "Указывает на",
    "Открывает",
    "Требует",
    "Исключает",
    "Материал",
    "Источник",
    "Последствие",
    "Переход",
    "Проверка",
    "Успех",
    "Провал",
    "Выбор",
    "Условие",
    "Участник",
    "Препятствие",
    "Место действия",
    "Находка",
  ];
  const type =
    a.type === "s" && b.type === "s"
      ? "Переход"
      : b.type === "check"
        ? "Проверка"
        : a.type === "check"
          ? "Успех"
          : a.type === "c"
            ? "Указывает на"
            : b.type === "c"
              ? "Источник"
              : "Нить";
  const [r, set] = useState<Wire>(old || wire(a.id, b.id, type)),
    [flip, swap] = useState(false);
  return (
    <Dialog title={old ? "Связь · " + (old.origin || "На доске") : "Новая связь"} close={close}>
      <div className="cs-row">
        <b>
          {flip ? b.name : a.name} → {flip ? a.name : b.name}
        </b>
        {!old?.origin && <button onClick={() => swap(!flip)}>Развернуть</button>}
      </div>
      {old?.origin ? (
        <>
          <p>
            {old.kind} {old.note}
          </p>
          <small>Связь из источника. Убрать карточку с доски можно без изменения связи.</small>
        </>
      ) : (
        <>
          <label>
            Вид связи
            <select value={r.kind} onChange={(e) => set({ ...r, kind: e.target.value })}>
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Условие или подпись
            <input value={r.note} onChange={(e) => set({ ...r, note: e.target.value })} />
          </label>
          <label>
            Последствие
            <textarea value={r.effect || ""} onChange={(e) => set({ ...r, effect: e.target.value })} />
          </label>
          <label>
            Форма
            <select value={r.shape} onChange={(e) => set({ ...r, shape: e.target.value as Wire["shape"] })}>
              <option value="default">Кривые</option>
              <option value="straight">Прямые</option>
              <option value="step">Ломаные</option>
            </select>
          </label>
          <small>Нить остаётся на доске. Переход участвует в прогоне.</small>
          <footer className="cs-row">
            {old && <button onClick={remove}>Убрать связь</button>}
            <button className="d-btn d-btn--primary" onClick={() => save(flip ? { ...r, a: r.b, b: r.a } : r)}>
              Сохранить на доске
            </button>
          </footer>
        </>
      )}
      {source && (
        <button className="d-btn" onClick={() => source(flip)}>
          {old?.relation ? "Открыть связь" : "Создать связь"} · {scope}
        </button>
      )}
    </Dialog>
  );
}
export function Inspector({
  item: c,
  d,
  view,
  edit,
  modify,
  begin,
  remove,
  locate,
  expand,
  open,
  pair,
  togglePlan,
  task,
  readonly,
  wireClick,
  board,
  run,
  bind,
  related,
  focusGroup,
}: {
  item: Item;
  d: Sheet;
  view: SceneMap;
  edit: Edit;
  modify: (card: Card) => void;
  begin: () => void;
  remove: () => void;
  locate: (k: string) => void;
  expand: (ids: string[]) => void;
  open: () => void;
  pair: (a: string, b: string) => void;
  togglePlan: () => void;
  task: (text: string) => void;
  readonly: boolean;
  wireClick: (w: Connection) => void;
  board: Board;
  run: () => void;
  bind: (key: string) => void;
  related: Connection[];
  focusGroup: (keys: string[]) => void;
}) {
  const [tab, show] = useState("Карточка"),
    [rolled, roll] = useState(""),
    [search, query] = useState("");
  const id = c.id,
    connections = view.wires.filter((r) => r.a === id || r.b === id);
  const children = Array.from(view.cards.values()).filter((x) => x.parent === id || d.groups[x.id] === id);
  const nearby = Array.from(new Set(related.map((e) => (e.a === id ? e.b : e.a)))).filter((k) => view.cards.has(k));
  const alternatives = Array.from(view.cards.values()).filter(
    (x) => x.type === c.type && x.ref && x.origin && !view.pos[x.id],
  );
  function counter(n: number) {
    edit((next) => {
      const x = next.cards.find((k) => k.id === id);
      if (x) x.value = Math.max(0, Math.min(x.max || 6, n));
    });
  }
  return (
    <>
      <small>
        {names[c.type] || c.type} · {c.origin || "Только на доске"}
      </small>
      <h2>{c.name}</h2>
      <Tabs values={["Карточка", "Связи", "Подготовка"]} value={tab} change={show} />
      {tab === "Подготовка" && (
        <>
          <label>
            Роль и заметки на этой доске
            <textarea
              key={id + d.notes[id]}
              rows={3}
              defaultValue={d.notes[id] || ""}
              onBlur={(e) => {
                if (e.target.value !== (d.notes[id] || ""))
                  edit((n) => {
                    n.notes[id] = e.target.value;
                  });
              }}
            />
          </label>
          <button onClick={() => task("Подготовить · " + c.name)}>Добавить задачу</button>

          {!board.player && board.campaign > 0 && (
            <Preparation campaign={board.campaign} session={d.session} title={c.name} />
          )}
        </>
      )}
      {tab === "Карточка" && (
        <>
          {c.status && <strong>{c.status}</strong>}
          {(c.image || (c.ref && ["resource", "map"].includes(c.type))) && <FileCard item={c} />}
          {c.type === "sound_set" && c.ref && <SoundCard item={c} />}
          {c.type === "todo" ? (
            c.text.split("\n").map((s, i) => (
              <label key={i}>
                <input
                  type="checkbox"
                  disabled={readonly}
                  checked={s.startsWith("[x] ")}
                  onChange={() =>
                    edit((next) => {
                      const x = next.cards.find((v) => v.id === id);
                      if (x)
                        x.text = x.text
                          .split("\n")
                          .map((v, j) => (j !== i ? v : v.startsWith("[x] ") ? v.slice(4) : "[x] " + v))
                          .join("\n");
                    })
                  }
                />
                {s.replace(/^\[x\] /, "")}
              </label>
            ))
          ) : c.type === "table" ? (
            <table>
              <tbody>
                {c.text.split("\n").map((s, i) => (
                  <tr key={i}>
                    {s.split("|").map((v, j) => (
                      <td key={j}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : board.campaign > 0 && c.origin && section(c.type) === "Мир" && c.type !== "character" ? (
            <WorldFacts item={c} campaign={board.campaign} setting={board.setting} />
          ) : (
            <p>{c.text}</p>
          )}
          {c.type === "table" && c.text.trim() && (
            <>
              <button
                className="d-btn"
                onClick={() => {
                  const lines = c.text.split("\n").filter((x) => x.trim());
                  const i = Math.floor(Math.random() * lines.length);
                  roll(i + 1 + " · " + lines[i]);
                }}
              >
                Выбрать случайную строку
              </button>
              {rolled && <strong>{rolled}</strong>}
            </>
          )}
          {["s", "choice", "check", "condition"].includes(c.type) && (
            <button className="d-btn" onClick={run}>
              Начать прогон
            </button>
          )}
          {c.value != null && (
            <div className="cs-row">
              <button disabled={readonly} onClick={() => counter(c.value! - 1)}>
                −
              </button>
              <b>
                {c.value} / {c.max}
              </b>
              <button disabled={readonly} onClick={() => counter(c.value! + 1)}>
                ＋
              </button>
            </div>
          )}
          {c.url && c.type !== "resource" && (
            <Link className="d-btn" to={c.url}>
              Открыть источник ↗
            </Link>
          )}
          {["a", "h"].includes(c.type) && c.ref && (
            <button className="d-btn" onClick={open}>
              Войти в {c.type === "a" ? "приключение" : "главу"}
            </button>
          )}
          {!readonly && (
            <>
              {!board.player && c.origin && board.campaign > 0 && ["c", "t"].includes(c.type) && !!c.ref && (
                <Knowledge item={c} campaign={board.campaign} session={d.session} />
              )}
              {!c.origin && !c.missing && alternatives.length > 0 && (
                <details>
                  <summary>Связать с источником</summary>
                  <small>Положение, связи и текст наброска сохранятся на доске.</small>
                  <input
                    type="search"
                    placeholder="Поиск источника"
                    value={search}
                    onChange={(e) => query(e.target.value)}
                  />
                  {alternatives
                    .filter((x) => x.name.toLowerCase().includes(search.toLowerCase()))
                    .slice(0, 40)
                    .map((x) => (
                      <button key={x.id} className="cs-option" onClick={() => bind(x.id)}>
                        {x.name}
                      </button>
                    ))}
                </details>
              )}
              {!c.origin && !c.missing && c.type !== "draw" && (
                <button className="d-btn" onClick={() => modify(c)}>
                  Изменить карточку
                </button>
              )}
              <div className="cs-row">
                <button className="d-btn" onClick={begin}>
                  Связать
                </button>
                {c.type === "s" && (
                  <button className="d-btn" onClick={togglePlan}>
                    {d.plan.includes(id) ? "Из черновика" : "В план"}
                  </button>
                )}
                {c.type === "frame" && (
                  <button
                    onClick={() =>
                      edit((n) => {
                        n.folded = n.folded.includes(id) ? n.folded.filter((k) => k !== id) : [...n.folded, id];
                      })
                    }
                  >
                    {d.folded.includes(id) ? "Развернуть" : "Свернуть"}
                  </button>
                )}
              </div>
              {["c", "t", "lead", "deduction"].includes(c.type) && (
                <button
                  className="d-btn"
                  onClick={() =>
                    edit((n) => {
                      n.found = n.found.includes(id) ? n.found.filter((k) => k !== id) : [...n.found, id];
                    })
                  }
                >
                  {d.found.includes(id)
                    ? "Снять отметку"
                    : c.type === "t" || c.type === "deduction"
                      ? "Партия разгадала"
                      : "Найдена"}{" "}
                  · на доске
                </button>
              )}
              <label>
                Размер
                <select
                  value={d.sizes[id] || ""}
                  onChange={(e) =>
                    edit((n) => {
                      if (e.target.value) n.sizes[id] = e.target.value as Sheet["sizes"][string];
                      else delete n.sizes[id];
                    })
                  }
                >
                  <option value="">Как на доске</option>
                  <option value="small">Обзорный</option>
                  <option value="normal">Обычный</option>
                  <option value="large">Расширенный</option>
                </select>
              </label>
            </>
          )}
          {children.length > 0 && (
            <>
              <h3>Внутри · {children.length}</h3>
              {!readonly && (
                <button className="d-btn" onClick={() => expand(children.map((x) => x.id))}>
                  Развернуть на доске
                </button>
              )}
              {children.map((x) => (
                <button className="cs-option" key={x.id} onClick={() => locate(x.id)}>
                  {x.name}
                  <small>{names[x.type]}</small>
                </button>
              ))}
            </>
          )}
          {nearby.some((k) => !view.visible.has(k)) && (
            <details open={["s", "line"].includes(c.type)}>
              <summary>Связанные материалы</summary>
              {nearby
                .filter((k) => !view.visible.has(k))
                .map((k) => (
                  <button key={k} className="cs-option" onClick={() => locate(k)}>
                    ＋ {view.cards.get(k)?.name}
                  </button>
                ))}
            </details>
          )}
        </>
      )}
      {tab === "Связи" && (
        <>
          <h3>Связи · {connections.length}</h3>
          {nearby.length > 0 && (
            <button className="d-btn" onClick={() => focusGroup([id, ...nearby])}>
              Показать окружение
            </button>
          )}
          <button className="d-btn" onClick={begin}>
            Создать связь
          </button>
          {connections.map((e) => {
            const key = e.a === id ? e.b : e.a;
            return (
              <div className="cs-row" key={e.id}>
                <button className="cs-option" onClick={() => locate(key)}>
                  {e.a === id ? "→ " : "← "}
                  {view.cards.get(key)?.name}
                  <small>
                    {e.kind} {e.note}
                  </small>
                </button>
                {!readonly && <button onClick={() => wireClick(e)}>···</button>}
              </div>
            );
          })}
          {!readonly && (
            <>
              <select aria-label="Связать с карточкой" value="" onChange={(e) => pair(id, e.target.value)}>
                <option value="" disabled>
                  Связать с…
                </option>
                {Array.from(view.visible)
                  .filter((k) => k !== id)
                  .map((k) => (
                    <option key={k} value={k}>
                      {view.cards.get(k)?.name}
                    </option>
                  ))}
              </select>
            </>
          )}
        </>
      )}
      <button className="d-btn" onClick={remove}>
        {c.origin ? "Скрыть с доски" : "Убрать с доски"}
      </button>
    </>
  );
}
