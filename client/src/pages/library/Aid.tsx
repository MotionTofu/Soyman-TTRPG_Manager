import { useState } from "react";
import type { Block } from "./model";
import type { Game } from "../pult/game";
import { Link } from "react-router-dom";
import type { Material } from "../session/profile";

type Results = Record<string, string>;
function roll(formula: string) {
  const m = /^(\d*)[dд](\d+)([+-]\d+)?$/i.exec(formula.trim());
  if (!m) return "Нужна запись вида 2d6+1";
  const n = Number(m[1] || 1),
    s = Number(m[2]);
  if (n < 1 || n > 100 || s < 1 || s > 100000) return "Проверьте число костей и граней";
  return String(
    Array.from({ length: n }, () => 1 + Math.floor(Math.random() * s)).reduce((a, b) => a + b, Number(m[3] || 0)),
  );
}
export function Aid({ blocks, g, slot = "" }: { blocks: Block[]; g?: Game; slot?: string }) {
  const [local, set] = useState<Results>({});
  const key = "lib." + slot;
  let values = local;
  if (g?.live) {
    try {
      values = JSON.parse(g.doc.marks[key] || "{}");
    } catch {
      values = {};
    }
  }
  function change(next: Results) {
    if (g?.live)
      void g.update((d) => {
        d.marks[key] = JSON.stringify(next);
      });
    else set(next);
  }
  return (
    <div className="stack lib-aid">
      <small>
        {g?.live ? (g.test ? "Прогон · отдельно от игры" : "Состояние встречи") : "Пробный запуск · без записи в игру"}
      </small>
      {blocks.map((b, i) => {
        const { id, kind, label, value } = b,
          v = values[id] || "",
          items = value
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean);
        const prev = blocks[i - 1];
        if (kind === "Условие" || (prev?.kind === "Условие" && !values[blocks[i - 2]?.id]?.includes(prev.value)))
          return null;
        const put = (s: string) => change({ ...values, [id]: s });
        const count = Number(v || (kind === "Счётчик" ? Number(value) || 0 : 0)),
          max = kind === "Часы" ? Math.max(1, Number(value) || 6) : Infinity;
        return (
          <section key={id}>
            <strong>{label}</strong>
            {kind === "Текст" && <p>{value}</p>}
            {kind === "Список дел" &&
              items.map((item, j) => (
                <label className="ld-line" key={j}>
                  <input
                    type="checkbox"
                    checked={values[id + "." + j] === "1"}
                    onChange={(e) => change({ ...values, [id + "." + j]: e.target.checked ? "1" : "0" })}
                  />
                  {item}
                </label>
              ))}
            {kind === "Выбор" && (
              <div className="ld-line">
                {items.map((item, j) => (
                  <button type="button" className={v === item ? "active" : ""} key={j} onClick={() => put(item)}>
                    {item}
                  </button>
                ))}
              </div>
            )}
            {(kind === "Часы" || kind === "Счётчик") && (
              <div className="ld-line">
                <button type="button" onClick={() => put(String(Math.max(kind === "Часы" ? 0 : -Infinity, count - 1)))}>
                  −
                </button>
                <b>
                  {count}
                  {max < Infinity ? " / " + max : ""}
                </b>
                {max < Infinity && <progress value={count} max={max} />}
                <button type="button" onClick={() => put(String(Math.min(max, count + 1)))}>
                  +
                </button>
              </div>
            )}
            {(kind === "Проверка" || kind === "Таблица бросков") && (
              <>
                <div className="ld-line">
                  <button
                    type="button"
                    disabled={!!values[id + ".lock"]}
                    onClick={() => {
                      if (kind === "Проверка") put(roll(value));
                      else {
                        const j = Math.floor(Math.random() * items.length);
                        put(items.length ? j + 1 + " · " + items[j] : "Добавьте исходы");
                      }
                    }}
                  >
                    Бросить {kind === "Проверка" ? value : "d" + items.length}
                  </button>
                  <button
                    type="button"
                    onClick={() => change({ ...values, [id + ".lock"]: values[id + ".lock"] ? "" : "1" })}
                  >
                    {values[id + ".lock"] ? "Отпустить" : "Зафиксировать"}
                  </button>
                </div>
                {kind === "Таблица бросков" && (
                  <details>
                    <summary>Исходы</summary>
                    {items.map((item, j) => (
                      <button type="button" key={j} onClick={() => put(j + 1 + " · " + item)}>
                        {j + 1}. {item}
                      </button>
                    ))}
                  </details>
                )}
                <input
                  key={v}
                  placeholder="Результат вручную"
                  defaultValue={v}
                  onBlur={(e) => {
                    if (e.target.value !== v) put(e.target.value);
                  }}
                />
              </>
            )}
            {g?.live && v && (
              <div className="ld-line">
                <button type="button" onClick={() => void g.log("Памятка", label + " · " + v)}>
                  В ленту
                </button>
                <button type="button" onClick={() => void g.note("Мир", label + " · " + v)}>
                  В черновики мира
                </button>
                <button type="button" onClick={() => void g.note("Сюжет", label + " · " + v)}>
                  В черновики сюжета
                </button>
              </div>
            )}
          </section>
        );
      })}
      <button type="button" onClick={() => change({})}>
        Сбросить запуск
      </button>
    </div>
  );
}
export function MeetingAid({ g, item }: { g: Game; item: Material }) {
  const lib = item.library;
  if (!lib) return null;
  return (
    <div className="stack">
      <Link to={"/mastering?entry=" + encodeURIComponent(lib.key)}>
        Источник в Библиотеке{lib.version ? " · версия " + lib.version : ""}
      </Link>
      {!!lib.blocks?.length && <Aid g={g} slot={lib.key + "." + lib.version} blocks={lib.blocks} />}
    </div>
  );
}
