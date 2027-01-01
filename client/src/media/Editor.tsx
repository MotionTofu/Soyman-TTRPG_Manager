import { useState } from "react";
import { Button, Dialog, Picker, Project, Row, Select } from "./Controls";
import { names, reorder, unique, type Item, type Model, type Kind, type Stored, type NewKind } from "./model";
import { Stage } from "./Stage";
import { projectFrame } from "./projection";

const accepts: Partial<Record<NewKind, Kind[]>> = {
  playlist: ["audio"],
  effects: ["audio"],
  album: ["image", "variant"],
  variant: ["image"],
  composition: ["image", "variant"],
  handout: ["image", "variant", "article"],
  production: [
    "image",
    "variant",
    "composition",
    "handout",
    "cutscene",
    "audio",
    "battle",
    "set",
    "effects",
    "playlist",
  ],
};
export function Editor({
  m,
  original,
  save,
  close,
  busy,
  error,
}: {
  error: string;
  m: Model;
  original: Stored;
  save: (c: Stored) => void;
  close: () => void;
  busy: boolean;
}) {
  const [c, set] = useState(original),
    [pick, choose] = useState(false),
    [state, select] = useState(""),
    [reveal, show] = useState(false),
    [players, see] = useState(false);
  const patch = (p: Partial<Stored>) => set({ ...c, ...p });
  const input = (
    key: "name" | "tags" | "folder" | "note" | "query" | "body" | "secret",
    label: string,
    big = false,
  ) => (
    <label>
      {label}
      {big ? (
        <textarea rows={4} value={c[key]} onChange={(e) => patch({ [key]: e.target.value })} />
      ) : (
        <input value={c[key]} maxLength={300} onChange={(e) => patch({ [key]: e.target.value })} />
      )}
    </label>
  );
  const visual = ["production", "composition", "variant", "handout"].includes(c.kind);
  const update = (i: number, change: Partial<Item>) =>
    patch({ items: c.items.map((x, j) => (i === j ? { ...x, ...change } : x)) });
  const add = (keys: string[]) => {
    const items = keys.map((key, i) => ({
      key,
      ...(c.kind === "composition" && c.items.length + i ? { width: 37, x: 58, y: 12 } : {}),
      ...(state ? { state } : {}),
    }));
    patch({
      items: c.kind === "variant" ? items.slice(0, 1) : c.items.concat(items),
      mode: c.mode === "auto" ? "mixed" : c.mode,
      exclude: c.exclude.filter((x) => !keys.includes(x)),
    });
    choose(false);
  };
  const entries = m.items(c);
  const states = unique(c.states.map((x) => x.trim()).filter(Boolean));
  return (
    <Dialog title={"Редактор · " + names[c.kind]} close={close}>
      {error && <p role="alert">{error}</p>}
      <Row>
        <Button
          active
          disabled={!c.name.trim() || busy || (c.kind === "variant" && !c.items.length)}
          onClick={() => save({ ...c, name: c.name.trim(), states })}
        >
          {busy ? "Сохранение…" : "Сохранить"}
        </Button>
        <Button onClick={() => choose(true)}>+ Добавить материалы</Button>
        {visual && (
          <Button active={players} onClick={() => see(!players)}>
            {players ? "К редактору" : "Глазами игроков"}
          </Button>
        )}
      </Row>
      <div className="mt-editor">
        <div className="stack">
          {visual && (
            <>
              <Stage frame={projectFrame(m, c, state, reveal)} />
              <Row>
                {states.length > 0 && (
                  <Select label="Состояние" value={state} set={select} options={[["", "Общий вид"], ...states]} />
                )}
                {c.secret && (
                  <Button onClick={() => show(!reveal)}>{reveal ? "Скрыть часть" : "Раскрыть часть"}</Button>
                )}
              </Row>
            </>
          )}
          {!players && (
            <>
              <h3>
                {c.kind === "composition" ? "Слои" : "Состав"} · {entries.length}
              </h3>
              {entries.map(({ key, ...item }, i) => {
                const auto = i >= c.items.length || c.mode === "auto";
                return (
                  <section className="mt-item stack" key={key + i}>
                    <Row>
                      <strong>{m.find(key)?.name || "Недоступно · " + key}</strong>
                      {c.kind === "handout" && m.find(key)?.body && (
                        <Button
                          onClick={() => patch({ body: [c.body, m.find(key)?.body].filter(Boolean).join("\n\n") })}
                        >
                          Вставить открытый текст
                        </Button>
                      )}
                      {!auto && (
                        <>
                          <Button disabled={!i} title="Выше" onClick={() => patch({ items: reorder(c.items, i, -1) })}>
                            ↑
                          </Button>
                          <Button
                            disabled={i === c.items.length - 1}
                            title="Ниже"
                            onClick={() => patch({ items: reorder(c.items, i, 1) })}
                          >
                            ↓
                          </Button>
                        </>
                      )}
                      <Button
                        onClick={() =>
                          patch(
                            auto
                              ? { exclude: unique([...c.exclude, key]) }
                              : { items: c.items.filter((_, j) => j !== i) },
                          )
                        }
                      >
                        {auto ? "Исключить" : "Убрать"}
                      </Button>
                    </Row>
                    {!auto && (
                      <>
                        {c.kind === "composition" && (
                          <Row>
                            {(["x", "y", "width", "opacity"] as const).map((field, j) => (
                              <label key={field}>
                                {["Слева", "Сверху", "Ширина", "Видимость"][j]} · {item[field] ?? (j < 2 ? 0 : 100)}%
                                <input
                                  type="range"
                                  min={j === 2 ? 1 : 0}
                                  max={j === 2 ? 200 : 100}
                                  value={item[field] ?? (j < 2 ? 0 : 100)}
                                  onChange={(e) => update(i, { [field]: +e.target.value })}
                                />
                              </label>
                            ))}
                          </Row>
                        )}
                        {["production", "composition"].includes(c.kind) && (
                          <Row>
                            <Select
                              label="Состояние слоя"
                              value={item.state || ""}
                              options={[
                                ["", "Во всех состояниях"],
                                ...unique([...states, ...(item.state ? [item.state] : [])]),
                              ]}
                              set={(state) => update(i, { state })}
                            />
                            <label>
                              <input
                                type="checkbox"
                                checked={!!item.hidden}
                                onChange={(e) => update(i, { hidden: e.target.checked })}
                              />{" "}
                              Скрыть
                            </label>
                          </Row>
                        )}
                        <input
                          aria-label="Комментарий к материалу"
                          placeholder="Комментарий Мастера"
                          value={item.comment || ""}
                          onChange={(e) => update(i, { comment: e.target.value })}
                        />
                      </>
                    )}
                  </section>
                );
              })}
              {c.exclude.length > 0 && (
                <Button onClick={() => patch({ exclude: [] })}>Вернуть исключённые · {c.exclude.length}</Button>
              )}
            </>
          )}
        </div>
        {!players && (
          <div className="stack">
            {input("name", "Название")}
            <Project m={m} value={c.project} set={(project) => patch({ project })} />
            {c.kind === "collection" && (
              <>
                <Select
                  label="Наполнение"
                  value={c.mode}
                  set={(mode) => patch({ mode })}
                  options={[
                    ["", "Ручная"],
                    ["auto", "Автоматическая"],
                    ["mixed", "Смешанная"],
                  ]}
                />
                {c.mode && input("query", "Запрос · #тег -слово тип:аудио")}
              </>
            )}
            {c.kind === "handout" && (
              <>
                <Select
                  label="Оформление"
                  value={c.mode}
                  set={(mode) => patch({ mode })}
                  options={[
                    ["", "Письмо"],
                    ["news", "Газетная статья"],
                    ["type", "Машинопись"],
                  ]}
                />
                {input("body", "Текст", true)}
                {input("secret", "Скрытый фрагмент", true)}
              </>
            )}
            {c.kind === "playlist" && (
              <Row>
                <label>
                  <input type="checkbox" checked={c.loop} onChange={(e) => patch({ loop: e.target.checked })} /> Повтор
                </label>
                <label>
                  <input type="checkbox" checked={c.shuffle} onChange={(e) => patch({ shuffle: e.target.checked })} />{" "}
                  Перемешать
                </label>
              </Row>
            )}
            {c.kind === "variant" && (
              <>
                <Select
                  label="Обработка"
                  options={[
                    ["", "Оригинал"],
                    ["night", "Ночь"],
                    ["old", "Старая бумага"],
                    ["mono", "Монохром"],
                  ]}
                  value={c.filter}
                  set={(filter) => patch({ filter })}
                />
                <label>
                  Масштаб · {c.zoom}%
                  <input
                    type="range"
                    value={c.zoom}
                    min="100"
                    max="300"
                    onChange={(e) => patch({ zoom: +e.target.value })}
                  />
                </label>
              </>
            )}
            {c.kind === "composition" && (
              <>
                {input("body", "Надпись")}
                <Select
                  label="Эффект"
                  value={c.effect}
                  options={[
                    ["", "Без эффекта"],
                    ["fog", "Туман"],
                    ["alert", "Тревожный свет"],
                  ]}
                  set={(effect) => patch({ effect })}
                />
                <label>
                  <input type="checkbox" checked={c.motion} onChange={(e) => patch({ motion: e.target.checked })} />{" "}
                  Медленное приближение
                </label>
              </>
            )}
            {["composition", "production"].includes(c.kind) && (
              <label>
                Состояния через запятую
                <input value={c.states.join(",")} onChange={(e) => patch({ states: e.target.value.split(",") })} />
              </label>
            )}
            {c.kind === "production" && (
              <>
                <Select
                  label="Реакция на часы"
                  value={c.rule}
                  set={(rule) => patch({ rule })}
                  options={[
                    ["", "Вручную"],
                    ["ask", "Предложить следующий этап"],
                    ["auto", "Перейти в прогоне"],
                  ]}
                />
                <label>
                  Порог · {c.threshold} из 6
                  <input
                    type="range"
                    min="1"
                    max="6"
                    value={c.threshold}
                    onChange={(e) => patch({ threshold: +e.target.value })}
                  />
                </label>
              </>
            )}
            {input("tags", "Теги через пробел")}
            {input("folder", "Папка")}
            {input("note", "Заметка Мастера", true)}
          </div>
        )}
      </div>
      {pick && <Picker m={m} exclude={c.key} allowed={accepts[c.kind]} close={() => choose(false)} apply={add} />}
    </Dialog>
  );
}
