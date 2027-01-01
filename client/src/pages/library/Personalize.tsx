import { useState } from "react";
import { Modal } from "../../components/Modal";
import { names, presets, views, widget } from "./model";
import type { Store } from "./workspace";
import type { LibraryShelf, LibraryDepartment } from "../../components/mastering/libraryTypes";
export function Personalize({
  store,
  close,
  shelves,
  deps,
}: {
  store: Store;
  close: () => void;
  shelves: LibraryShelf[];
  deps: LibraryDepartment[];
}) {
  const [all, set] = useState(() => structuredClone(store.state.layouts)),
    [i, choose] = useState(store.state.layout),
    [drag, start] = useState(-1);
  const l = all[i];
  function update() {
    set([...all]);
  }
  function move(j: number, n: number) {
    if (j < 0 || n < 0 || n >= l.blocks.length) return;
    l.blocks.splice(n, 0, ...l.blocks.splice(j, 1));
    start(-1);
    update();
  }
  return (
    <Modal wide onClose={close} ariaLabel="Настроить обзор">
      <div className="stack ld-form">
        <h2>Настроить обзор</h2>
        <div className="ld-line">
          <select aria-label="Раскладка" value={i} onChange={(e) => choose(+e.target.value)}>
            {all.map((t, j) => (
              <option key={j} value={j}>
                {t.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              choose(all.length);
              set([...all, { ...structuredClone(l), name: l.name + " · копия" }]);
            }}
          >
            Сделать копию
          </button>
          <button
            onClick={() => {
              choose(all.length);
              set([...all, { name: "Моя раскладка", blocks: [] }]);
            }}
          >
            С чистого листа
          </button>
          <button
            onClick={() => {
              all[i] = presets()[i] || { ...l, blocks: [] };
              update();
            }}
          >
            Сбросить
          </button>
        </div>
        <input
          aria-label="Имя раскладки"
          value={l.name}
          onChange={(e) => {
            l.name = e.target.value;
            update();
          }}
        />
        <div className="ld-grid">
          {l.blocks.map((o, j) => {
            const sources =
              o.name === names[10]
                ? shelves
                : o.name === names[25]
                  ? deps
                  : o.name === names[18]
                    ? store.state.sets
                    : o.name === names[19]
                      ? store.state.searches.map((s, k) => ({ ...s, id: k }))
                      : [];
            return (
              <div
                key={j}
                className={"ld-block ld-w" + o.width}
                draggable
                onDragStart={() => start(j)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => move(drag, j)}
              >
                <div className="ld-line">
                  <b>{o.name}</b>
                  <button aria-label="Выше" onClick={() => move(j, j - 1)}>
                    ↑
                  </button>
                  <button aria-label="Ниже" onClick={() => move(j, j + 1)}>
                    ↓
                  </button>
                  <button
                    aria-label="Убрать"
                    onClick={() => {
                      l.blocks.splice(j, 1);
                      update();
                    }}
                  >
                    ×
                  </button>
                </div>
                <details>
                  <summary>Параметры</summary>
                  <label>
                    Заголовок
                    <input
                      value={o.title}
                      onChange={(e) => {
                        o.title = e.target.value;
                        update();
                      }}
                    />
                  </label>
                  <select
                    aria-label="Ширина"
                    value={o.width}
                    onChange={(e) => {
                      o.width = +e.target.value;
                      update();
                    }}
                  >
                    <option value={6}>Вся ширина</option>
                    <option value={4}>Две трети</option>
                    <option value={3}>Половина</option>
                    <option value={2}>Треть</option>
                  </select>
                  {!!sources.length && (
                    <select
                      aria-label="Источник"
                      value={o.source}
                      onChange={(e) => {
                        o.source = e.target.value;
                        update();
                      }}
                    >
                      <option value="">Первый источник</option>
                      {sources.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <label>
                    Количество
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={o.count}
                      onChange={(e) => {
                        o.count = +e.target.value;
                        update();
                      }}
                    />
                  </label>
                  <select
                    aria-label="Отображение"
                    value={o.view}
                    onChange={(e) => {
                      o.view = e.target.value;
                      update();
                    }}
                  >
                    {views.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                  <input
                    placeholder="Текст или #тег"
                    value={o.query}
                    onChange={(e) => {
                      o.query = e.target.value;
                      update();
                    }}
                  />
                </details>
              </div>
            );
          })}
        </div>
        <select
          value=""
          aria-label="Добавить блок"
          onChange={(e) => {
            l.blocks.push(widget(+e.target.value));
            update();
          }}
        >
          <option value="" disabled>
            + Добавить блок
          </option>
          {names.map((n, j) => (
            <option key={n} value={j}>
              {n}
            </option>
          ))}
        </select>
        {store.error}
        <div className="ld-line">
          <button onClick={close}>Отмена</button>
          <button
            className="primary"
            disabled={store.busy || !l.name}
            onClick={async () => {
              if (
                await store.save((d) => {
                  d.layout = i;
                  d.layouts = all;
                })
              )
                close();
            }}
          >
            Сохранить
          </button>
        </div>
      </div>
    </Modal>
  );
}
