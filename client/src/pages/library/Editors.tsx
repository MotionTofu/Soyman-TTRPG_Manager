import { useState } from "react";
import type { WorkbookField, WorkbookTemplate } from "@shared/workbooks";
import { Modal } from "../../components/Modal";
import { useAction, useResource, write } from "../../data/hooks";
import type { TemplateSummary } from "../../components/workbooks/model";
import { WORKBOOK_AFFECTS } from "../../components/workbooks/model";
import { Aid } from "./Aid";
import {
  uid,
  split,
  kindList,
  type Desk,
  type Card,
  type Filter,
  type Collection,
  type Entry,
  type Meta,
} from "./model";
import type { Store } from "./workspace";
import type { LibraryShelf } from "../../components/mastering/libraryTypes";
export type Options = [string, string][];
export function Scope({ options, value, set }: { options: Options; value: string; set: (s: string) => void }) {
  return (
    <select aria-label="Контекст" value={value} onChange={(e) => set(e.target.value)}>
      <option value="">Вся Библиотека</option>
      {options.map(([k, l]) => (
        <option key={k} value={k}>
          {l}
        </option>
      ))}
    </select>
  );
}
export function Filters({ f, set, options }: { f: Filter; set: (f: Filter) => void; options: Options }) {
  return (
    <div className="ld-line">
      <select aria-label="Вид" value={f.kind} onChange={(e) => set({ ...f, kind: e.target.value })}>
        <option value="">Все виды</option>
        {kindList.map((l) => (
          <option key={l}>{l}</option>
        ))}
      </select>
      <input
        aria-label="Теги"
        placeholder="Теги через запятую"
        value={f.tags}
        onChange={(e) => set({ ...f, tags: e.target.value })}
      />
      <select aria-label="Совпадение" value={f.mode} onChange={(e) => set({ ...f, mode: e.target.value })}>
        {["Любой", "Все", "Кроме"].map((l) => (
          <option key={l}>{l}</option>
        ))}
      </select>
      <Scope options={options} value={f.scope || ""} set={(scope) => set({ ...f, scope, only: !!scope })} />
      <label>
        <input type="checkbox" checked={!!f.fav} onChange={(e) => set({ ...f, fav: e.target.checked })} /> Избранное
      </label>
    </div>
  );
}
type FormProps = { store: Store; close: () => void; options: Options };
export function SetEditor({ store, initial, close, options }: FormProps & { initial: Collection }) {
  const [c, set] = useState(initial);
  return (
    <Modal ariaLabel="Подборка" onClose={close}>
      <form
        className="stack ld-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await store.save((d) => {
              const i = d.sets.findIndex((s) => s.id === c.id);
              if (i < 0) d.sets.unshift(c);
              else d.sets[i] = c;
            })
          )
            close();
        }}
      >
        <h2>Подборка</h2>
        <label>
          Название
          <input required maxLength={240} value={c.name} onChange={(e) => set({ ...c, name: e.target.value })} />
        </label>
        <select aria-label="Наполнение" value={c.mode} onChange={(e) => set({ ...c, mode: e.target.value })}>
          {["Ручная", "Автоматическая", "Смешанная"].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <label>
          Разделы через запятую
          <input
            defaultValue={c.sections.join(", ")}
            placeholder="Завязка, Перелом, Развязка"
            onChange={(e) => set({ ...c, sections: split(e.target.value) })}
          />
        </label>
        {c.mode !== "Ручная" && (
          <>
            <label>
              Правило автоподбора
              <input
                value={c.filter.q}
                placeholder="Запрос или #тег"
                onChange={(e) => set({ ...c, filter: { ...c.filter, q: e.target.value } })}
              />
            </label>
            <Filters f={c.filter} options={options} set={(filter) => set({ ...c, filter })} />
          </>
        )}
        <Footer store={store} close={close} />
      </form>
    </Modal>
  );
}
function Footer({ store, close }: { store: Store; close: () => void }) {
  return (
    <>
      {store.error && <p role="alert">{store.error}</p>}
      <div className="ld-line">
        <button type="button" onClick={close}>
          Отмена
        </button>
        <button className="primary" disabled={store.busy}>
          Сохранить
        </button>
      </div>
    </>
  );
}
export function CardEditor({
  store,
  initial,
  keys,
  options,
  shelves,
  close,
  open,
}: FormProps & { initial?: Card; keys: string[]; shelves: LibraryShelf[]; open?: (key: string) => void }) {
  const [card, set] = useState(initial),
    [preview, test] = useState(false);
  const m = store.state.meta[keys[0]] || {};
  const [meta, change] = useState<Meta>(
    keys.length > 1 ? {} : { ...m, scope: m.scope ?? (card?.version === 0 ? store.state.scope : "") },
  );
  const blocks = card?.blocks || [];
  const aid = card?.kind === "Памятка";
  const submit = async () => {
    if (!card && !keys.length) return;
    const ok = await store.save((d: Desk) => {
      for (const key of keys) d.meta[key] = { ...d.meta[key], ...meta };
      if (card) {
        const idx = d.cards.findIndex((c) => c.key === card.key);
        const value = { ...card, name: card.name.trim() || card.text.slice(0, 70) || card.kind };
        if (idx < 0) d.cards.unshift(value);
        else d.cards[idx] = value;
      }
    });
    if (ok) {
      close();
      if (card) open?.(card.key);
    }
  };
  return (
    <Modal wide={aid} ariaLabel="Карточка материала" onClose={close}>
      <form
        className="ld-form stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="ld-line">
          <h2>{aid ? "Конструктор памятки" : card?.kind || "Свойства · " + keys.length}</h2>
          {aid && (
            <button type="button" onClick={() => test(!preview)}>
              {preview ? "Редактор" : "Проверка"}
            </button>
          )}
        </div>
        {preview ? (
          <Aid blocks={blocks} />
        ) : (
          <>
            {card && (
              <>
                <label>
                  Название
                  <input maxLength={240} value={card.name} onChange={(e) => set({ ...card, name: e.target.value })} />
                </label>
                {card.kind === "Ссылка" && (
                  <label>
                    Ссылка или путь
                    <input value={card.url || ""} onChange={(e) => set({ ...card, url: e.target.value })} />
                  </label>
                )}
                <label>
                  {aid ? "Введение" : "Текст"}
                  <textarea
                    rows={aid ? 3 : 6}
                    maxLength={50000}
                    value={card.text}
                    onChange={(e) => set({ ...card, text: e.target.value })}
                  />
                </label>
                {card.source && (
                  <>
                    <label>
                      Комментарий Мастера
                      <textarea
                        value={card.comment || ""}
                        onChange={(e) => set({ ...card, comment: e.target.value })}
                      />
                    </label>
                    <select
                      aria-label="Цвет"
                      value={card.color || ""}
                      onChange={(e) => set({ ...card, color: e.target.value })}
                    >
                      {["", "Важное", "Идея", "Правило", "Вопрос", "Вдохновение"].map((l) => (
                        <option key={l} value={l}>
                          {l || "Без цвета"}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {aid && (
                  <>
                    {blocks.map((b, i) => (
                      <div className="ld-block stack" key={b.id}>
                        <div className="ld-line">
                          <b>{b.kind}</b>
                          <button
                            type="button"
                            disabled={!i}
                            onClick={() => {
                              const list = blocks.slice();
                              list.splice(i - 1, 0, ...list.splice(i, 1));
                              set({ ...card, blocks: list });
                            }}
                          >
                            ↑
                          </button>
                          <button type="button" onClick={() => set({ ...card, blocks: blocks.filter((x) => x !== b) })}>
                            Убрать
                          </button>
                        </div>
                        <input
                          aria-label="Подпись блока"
                          maxLength={240}
                          value={b.label}
                          onChange={(e) =>
                            set({ ...card, blocks: blocks.map((x) => (x === b ? { ...b, label: e.target.value } : x)) })
                          }
                        />
                        <textarea
                          aria-label="Содержание блока"
                          placeholder={
                            b.kind === "Условие"
                              ? "Показать следующий блок, если предыдущий ответ содержит…"
                              : "По одному варианту на строку"
                          }
                          value={b.value}
                          onChange={(e) =>
                            set({ ...card, blocks: blocks.map((x) => (x === b ? { ...b, value: e.target.value } : x)) })
                          }
                        />
                      </div>
                    ))}
                    <div className="ld-line">
                      {[
                        "Текст",
                        "Список дел",
                        "Таблица бросков",
                        "Выбор",
                        "Проверка",
                        "Часы",
                        "Счётчик",
                        "Условие",
                      ].map((kind, i) => (
                        <button
                          type="button"
                          key={kind}
                          onClick={() =>
                            set({
                              ...card,
                              blocks: [
                                ...blocks,
                                {
                                  kind,
                                  label: kind,
                                  id: uid(),
                                  value: ["", "Шаг 1\nШаг 2", "Исход 1\nИсход 2", "Да\nНет", "2d6", "6", "0", ""][i],
                                },
                              ],
                            })
                          }
                        >
                          + {kind}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
            <label>
              Теги через запятую
              <input
                defaultValue={meta.tags?.join(", ")}
                onChange={(e) => change({ ...meta, tags: split(e.target.value) })}
              />
            </label>
            <label>
              Контекст
              <Scope options={options} value={meta.scope || ""} set={(scope) => change({ ...meta, scope })} />
            </label>
            <label>
              Личное размещение
              <select
                value={meta.shelf === undefined ? "" : (meta.shelf ?? "none")}
                onChange={(e) =>
                  change({
                    ...meta,
                    shelf: e.target.value === "none" ? null : e.target.value ? Number(e.target.value) : undefined,
                  })
                }
              >
                <option value="">Исходная полка</option>
                <option value="none">Без полки</option>
                {shelves.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {keys.length === 1 && (
              <label>
                Подпись «Под рукой»
                <input
                  maxLength={240}
                  value={meta.alias || ""}
                  onChange={(e) => change({ ...meta, alias: e.target.value })}
                />
              </label>
            )}
            <Footer store={store} close={close} />
          </>
        )}
      </form>
    </Modal>
  );
}
export function Members({
  c,
  items,
  store,
  close,
}: {
  c: Collection;
  items: Entry[];
  store: Store;
  close: () => void;
}) {
  const [q, set] = useState(""),
    [ids, choose] = useState(c.ids);
  return (
    <Modal ariaLabel="Добавить материалы" onClose={close}>
      <form
        className="stack ld-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await store.save((d) => {
              const target = d.sets.find((v) => v.id === c.id)!;
              target.ids = ids;
              target.exclude = c.exclude.filter((k) => !ids.includes(k));
              if (c.mode === "Автоматическая") target.mode = "Смешанная";
            })
          )
            close();
        }}
      >
        <h2>Вручную · {c.name}</h2>
        <input placeholder="Поиск" value={q} onChange={(e) => set(e.target.value)} />
        <div className="ld-checks">
          {items
            .filter((d) => d.name.toLowerCase().includes(q.toLowerCase()))
            .map((d) => (
              <label key={d.key}>
                <input
                  type="checkbox"
                  checked={ids.includes(d.key)}
                  onChange={(e) => choose(e.target.checked ? [...ids, d.key] : ids.filter((k) => k !== d.key))}
                />
                {d.name} · {d.kind}
              </label>
            ))}
        </div>
        <Footer store={store} close={close} />
      </form>
    </Modal>
  );
}
const choices: [WorkbookField["type"], string][] = [
  ["text", "Вопрос"],
  ["line", "Строка"],
  ["note", "Подсказка"],
  ["heading", "Заголовок"],
  ["choice", "Выбор"],
  ["checklist", "Список дел"],
  ["table", "Таблица"],
  ["group", "Карточки"],
  ["reference", "Источник"],
  ["summary", "Предыдущий ответ"],
];
export function Builder({ id, close }: { id: number; close: () => void }) {
  const data = useResource<WorkbookTemplate>(id ? "/workbooks/templates/" + id : null);
  const versions = useResource<TemplateSummary[]>("/workbooks/templates").data || [];
  const [draft, set] = useState<WorkbookTemplate>({
    key: uid(),
    format: "soyman-workbook",
    schemaVersion: 1,
    version: 1,
    title: "",
    sheets: [{ key: uid(), title: "Первый лист", fields: [] }],
  });
  const [index, turn] = useState(0),
    [check, preview] = useState(false),
    [loaded, load] = useState(!id);
  const run = useAction();
  if (!loaded && data.data) {
    set(structuredClone(data.data));
    load(true);
  }
  const sheet = draft.sheets[index];
  const version = 1 + Math.max(0, ...versions.filter((t) => t.template_key === draft.key).map((t) => t.version));
  function patch(p: Partial<typeof sheet>) {
    set({ ...draft, sheets: draft.sheets.map((s) => (s === sheet ? { ...sheet, ...p } : s)) });
  }
  return (
    <Modal wide ariaLabel="Конструктор тетради" onClose={close}>
      <form
        className="ld-form stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (
            await run(() => write.post<{ id: number }>("/workbooks/templates", { ...draft, version }), {
              affects: WORKBOOK_AFFECTS,
              retry: false,
            })
          )
            close();
        }}
      >
        <h2>Конструктор тетради · версия {version}</h2>
        {!loaded ? (
          <p>{data.error || "Загрузка…"}</p>
        ) : (
          <>
            <label>
              Название
              <input required value={draft.title} onChange={(e) => set({ ...draft, title: e.target.value })} />
            </label>
            <div className="ld-line">
              {draft.sheets.map((s, i) => (
                <button type="button" key={s.key} className={index === i ? "active" : ""} onClick={() => turn(i)}>
                  {s.title}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  set({ ...draft, sheets: [...draft.sheets, { key: uid(), title: "Новый лист", fields: [] }] });
                  turn(draft.sheets.length);
                }}
              >
                + Лист
              </button>
            </div>
            <input required aria-label="Лист" value={sheet.title} onChange={(e) => patch({ title: e.target.value })} />
            {sheet.fields.map((f, i) => {
              function edit(p: Partial<WorkbookField>) {
                patch({ fields: sheet.fields.map((v) => (v === f ? { ...v, ...p } : v)) });
              }
              if (check)
                return (
                  <label key={f.key}>
                    {f.label}
                    {f.options ? (
                      f.options.map((x) => (
                        <span key={x}>
                          <input type="checkbox" />
                          {x}
                        </span>
                      ))
                    ) : (
                      <textarea placeholder={f.hint} />
                    )}
                  </label>
                );
              return (
                <div className="ld-block stack" key={f.key}>
                  <div className="ld-line">
                    <strong>{choices.find((c) => c[0] === f.type)?.[1] || f.type}</strong>
                    <input
                      required
                      aria-label="Поле"
                      value={f.label}
                      onChange={(e) => edit({ label: e.target.value })}
                    />
                    <button
                      type="button"
                      disabled={!i}
                      onClick={() => {
                        const fields = sheet.fields.slice();
                        fields.splice(i - 1, 0, ...fields.splice(i, 1));
                        patch({ fields });
                      }}
                    >
                      ↑
                    </button>
                    <button type="button" onClick={() => patch({ fields: sheet.fields.filter((v) => v !== f) })}>
                      Убрать
                    </button>
                  </div>
                  {f.options && (
                    <input
                      defaultValue={f.options.join(", ")}
                      onChange={(e) => edit({ options: split(e.target.value) })}
                    />
                  )}
                  {f.type === "summary" && (
                    <select value={f.source || ""} onChange={(e) => edit({ source: e.target.value })}>
                      <option value="">Выберите поле</option>
                      {draft.sheets.slice(0, index).flatMap((s) =>
                        s.fields.map((y) => (
                          <option key={s.key + y.key} value={s.key + "/" + y.key}>
                            {s.title} · {y.label}
                          </option>
                        )),
                      )}
                    </select>
                  )}
                  {(f.columns || f.fields)?.map((y) => (
                    <input
                      key={y.key}
                      aria-label="Графа"
                      value={y.label}
                      onChange={(e) =>
                        edit({
                          [f.columns ? "columns" : "fields"]: (f.columns || f.fields)?.map((a) =>
                            a === y ? { ...a, label: e.target.value } : a,
                          ),
                        })
                      }
                    />
                  ))}
                </div>
              );
            })}
            {!check && (
              <div className="ld-line">
                {choices.map(([type, label]) => (
                  <button
                    type="button"
                    key={type}
                    onClick={() => {
                      const f: WorkbookField = { key: uid(), type, label };
                      if (type === "group" || type === "table")
                        f[type === "group" ? "fields" : "columns"] = ["Название", "Описание"].map((label) => ({
                          key: uid(),
                          type: "line",
                          label,
                        }));
                      if (type === "choice" || type === "checklist") f.options = ["Да", "Нет"];
                      patch({ fields: [...sheet.fields, f] });
                    }}
                  >
                    + {label}
                  </button>
                ))}
              </div>
            )}
            <small>Новая версия не меняет заполненные тетради. Обновить экземпляр можно в его редакторе.</small>
            <div className="ld-line">
              <button type="button" onClick={close}>
                Отмена
              </button>
              <button type="button" onClick={() => preview(!check)}>
                {check ? "Редактор" : "Проверка"}
              </button>
              <button className="primary">Сохранить версию</button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
