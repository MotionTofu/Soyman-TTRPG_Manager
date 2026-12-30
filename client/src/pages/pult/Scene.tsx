import { useState } from "react";
import { B, Banner, Dialog } from "./common";
import { localCard, type Game, type Preview } from "./game";
import { write } from "../../data/hooks";
import { useConfirm } from "../../hooks/useConfirm";

function roll(count: number, sides: number, mod = 0) {
  const dice = Array.from({ length: Math.max(1, Math.min(50, count)) }, () => 1 + Math.floor(Math.random() * sides));
  return (
    dice.join(" + ") +
    (mod ? " (" + (mod > 0 ? "+" : "") + mod + ")" : "") +
    " = " +
    (dice.reduce((x, y) => x + y, 0) + mod)
  );
}
export function Dice({ g }: { g: Game }) {
  const [count, n] = useState(1),
    [sides, s] = useState(20),
    [mod, m] = useState(0),
    [result, set] = useState("");
  return (
    <>
      <div className="prow">
        <label>
          Кости
          <input type="number" min={1} max={50} value={count} onChange={(e) => n(+e.target.value)} />
        </label>
        <label>
          Грани
          <select value={sides} onChange={(e) => s(+e.target.value)}>
            {[4, 6, 8, 10, 12, 20, 100].map((x) => (
              <option key={x} value={x}>
                d{x}
              </option>
            ))}
          </select>
        </label>
        <label>
          Модификатор
          <input type="number" value={mod} onChange={(e) => m(+e.target.value)} />
        </label>
      </div>
      <B primary onClick={() => set(roll(count, sides, mod))}>
        Бросить
      </B>
      {result && (
        <>
          <h2>{result}</h2>
          <B
            onClick={() =>
              g.log("Бросок", count + "d" + sides + " · " + result).then((ok) => {
                if (ok) set("");
              })
            }
          >
            В ленту
          </B>
        </>
      )}
    </>
  );
}
type Check = Preview["checks"][number];
function Resolve({ g, check, close }: { g: Game; check: Check; close: () => void }) {
  const [title, name] = useState(check.what),
    [mode, choose] = useState("Проверка"),
    [who, set] = useState<string[]>([]),
    [dice, result] = useState(""),
    [index, pick] = useState(-1),
    [custom, describe] = useState(""),
    [effect, change] = useState(""),
    [clock, tick] = useState(-1),
    [apply, toggle] = useState(false);
  const litm = /litm|легенд|mist/i.test(g.campaign.system_name || "");
  const options = check.options?.length
    ? check.options
    : (mode === "Условие"
        ? ["Да", "Нет", "Неизвестно"]
        : mode === "Выбор"
          ? []
          : litm
            ? ["Успех", "С ценой", "Провал"]
            : ["Успех", "Провал"]
      ).map((label) => ({ label, consequence: "", target_type: "", target_id: 0 }));
  const option = options[index],
    value = option?.label || custom;
  const party = g.characters.map((x) => x.character_name).concat(g.current?.cast.map((x) => x.name) || []);
  async function save() {
    const text = [title || mode, who.join(", "), dice, value, apply && effect].filter(Boolean).join(" · ");
    const ok = await g.update(
      (d) => {
        if (apply && effect) d.cards.push(localCard(effect, "Последствие", "", g.visit));
        if (apply && clock >= 0) {
          const c = d.clocks[clock];
          c.value = Math.min(c.max, c.value + 1);
        }
      },
      mode,
      text,
    );
    if (ok) {
      close();
      g.msg("Исход в ленте");
      if (option?.target_type === "scene") {
        const to = g.scene?.exits.find((x) => x.scene.id === option.target_id);
        if (to) g.peek(to.scene);
      }
    }
  }
  return (
    <Dialog title={check.what || "Разрешить ситуацию"} close={close}>
      {!check.what && <input placeholder="Что происходит?" value={title} onChange={(e) => name(e.target.value)} />}
      <select
        value={mode}
        onChange={(e) => {
          choose(e.target.value);
          pick(-1);
        }}
      >
        {["Проверка", "Групповая проверка", "Противостояние", "Выбор", "Условие"].map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      {check.dc && <strong>Сложность · {check.dc}</strong>}
      <div className="prow">
        {Array.from(new Set(party)).map((p) => (
          <B
            key={p}
            on={who.includes(p)}
            onClick={() => set(who.includes(p) ? who.filter((x) => x !== p) : [...who, p])}
          >
            {p}
          </B>
        ))}
      </div>
      <textarea
        placeholder="Результаты за столом, по участникам или вручную"
        value={dice}
        onChange={(e) => result(e.target.value)}
      />
      <div className="prow">
        {["d20", "2d6", "d100"].map((x) => (
          <B
            key={x}
            onClick={() =>
              result([dice, x + " · " + roll(x === "2d6" ? 2 : 1, Number(x.split("d")[1]))].filter(Boolean).join("\n"))
            }
          >
            {x}
          </B>
        ))}
      </div>
      <strong>Исход выбирает Мастер</strong>
      <div className="prow">
        {options.map((x, i) => (
          <B
            on={index === i}
            key={i}
            onClick={() => {
              pick(i);
              change(x.consequence || "");
              describe("");
            }}
          >
            {x.label || "Исход " + (i + 1)}
          </B>
        ))}
      </div>
      <input
        placeholder="Свой исход"
        value={custom}
        onChange={(e) => {
          describe(e.target.value);
          pick(-1);
        }}
      />
      <textarea placeholder="Последствия для разбора" value={effect} onChange={(e) => change(e.target.value)} />
      {!!g.doc.clocks.length && (
        <select value={clock} onChange={(e) => tick(+e.target.value)}>
          <option value={-1}>Без изменения часов</option>
          {g.doc.clocks.map((c, i) => (
            <option value={i} key={i}>
              {c.name} +1
            </option>
          ))}
        </select>
      )}
      {(clock >= 0 || effect) && (
        <label>
          <input type="checkbox" checked={apply} onChange={(e) => toggle(e.target.checked)} /> Применить на встрече и
          отложить текст к разбору
        </label>
      )}
      <B primary disabled={!value.trim() || g.busy} onClick={save}>
        Записать исход
      </B>
    </Dialog>
  );
}
export function Clocks({ g }: { g: Game }) {
  const [add, set] = useState(false),
    [name, edit] = useState(""),
    [max, size] = useState(6);
  return (
    <>
      <div className="pline">
        <strong>Угрозы и часы</strong>
        <B onClick={() => set(!add)}>＋ Часы</B>
      </div>
      {add && (
        <form
          className="prow"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            if (await g.update((d) => d.clocks.push({ name, max, value: 0 }), "Часы", name)) {
              set(false);
              edit("");
            }
          }}
        >
          <input required placeholder="Угроза" value={name} onChange={(e) => edit(e.target.value)} />
          <input
            aria-label="Деления"
            type="number"
            min={1}
            max={100}
            value={max}
            onChange={(e) => size(+e.target.value)}
          />
          <B type="submit">Добавить</B>
        </form>
      )}
      {g.doc.clocks.map((x, i) => {
        function step(n: number) {
          return g.update(
            (d) => {
              d.clocks[i].value += n;
            },
            "Часы",
            x.name + " · " + (x.value + n) + "/" + x.max,
          );
        }
        return (
          <div key={i}>
            <div className="pline">
              <b>{x.name}</b>
              <span>
                {x.value} / {x.max}
              </span>
            </div>
            <div className="prow">
              <B disabled={!x.value || g.busy} onClick={() => step(-1)}>
                −
              </B>
              <progress max={x.max} value={x.value} />
              <B disabled={x.value >= x.max || g.busy} onClick={() => step(1)}>
                ＋
              </B>
            </div>
          </div>
        );
      })}
    </>
  );
}
export function Investigation({ g }: { g: Game }) {
  const [dialog, confirm] = useConfirm();
  return (
    <>
      {dialog}
      {g.scene?.clues?.map((c) => {
        const key = "clue:" + c.id,
          marked = g.doc.marks[key];
        return (
          <div key={c.id}>
            <b>{c.text}</b>
            <p>{c.how}</p>
            {g.live && !g.preview && (
              <div className="prow">
                {marked ? (
                  <small>{marked}</small>
                ) : (
                  <B
                    onClick={() =>
                      g.update(
                        (d) => {
                          d.marks[key] = "Найдена";
                        },
                        "Улика",
                        c.text,
                      )
                    }
                  >
                    Отметить находку
                  </B>
                )}
                {marked === "Найдена" && !g.test && (
                  <B
                    onClick={async () => {
                      if (await confirm({ title: "Отметить в кампании?", message: c.text, confirmLabel: "Отметить" }))
                        g.run(async () => {
                          await write.put("/story/clues/" + c.id + "/state", {
                            campaign_id: g.campaign.id,
                            session_id: g.sessionId,
                            found: true,
                          });
                          await g.send((d) => {
                            d.marks[key] = "Учтена в кампании";
                          });
                          g.refresh();
                        });
                    }}
                  >
                    В кампанию
                  </B>
                )}
              </div>
            )}
          </div>
        );
      })}
      {g.doc.cards
        .filter((c) => ["Улика", "Тайна", "Зацепка"].includes(c.kind))
        .map((c) => (
          <details key={c.id}>
            <summary>
              {c.kind} · {c.name}
            </summary>
            <p>{c.text}</p>
          </details>
        ))}
    </>
  );
}
export function Scene({ g }: { g: Game }) {
  const [check, set] = useState<Check | null>(null);
  const p = g.scene,
    playing = g.live && !g.preview,
    entry = g.state.events.filter((x) => x.visit === g.visit && x.visit);
  const adhoc = { what: "", dc: "", outcomes: [] };
  return (
    <section className="pcase">
      <Banner g={g} />
      {g.preview && (
        <div className="pbody">
          <div className="prow">
            {g.live && (
              <B primary disabled={g.busy} onClick={() => g.launch(g.preview!)}>
                Запустить сцену
              </B>
            )}
            <B onClick={() => g.peek(null)}>{g.prep ? "К подготовке" : "К текущей сцене"}</B>
          </div>
        </div>
      )}
      {g.sceneError && <p role="alert">{g.sceneError}</p>}
      {p && (
        <div className="pbody">
          {p.entryCondition && <strong>Условие входа · {p.entryCondition}</strong>}
          {p.readAloud && (
            <>
              <small>ПРОЧИТАТЬ ВСЛУХ</small>
              <blockquote>{p.readAloud}</blockquote>
            </>
          )}
          {p.summary && (
            <div className="pprivate">
              <b>Мастеру</b>
              <p>{p.summary}</p>
            </div>
          )}
          {!!g.preview && p.cast.length > 0 && <p>{p.cast.map((x) => x.name).join(" · ")}</p>}
          {p.checks.map((x, i) => (
            <div className="pcheck" key={i}>
              <div className="pline">
                <h3>{x.what || "Проверка"}</h3>
                <small>{x.dc}</small>
              </div>
              <p>{x.outcomes.join(" · ")}</p>
              {playing && (
                <B primary onClick={() => set(x)}>
                  Провести проверку
                </B>
              )}
            </div>
          ))}
          {!!p.clues?.length && (
            <>
              <h3>Тайны и улики</h3>
              <Investigation g={g} />
            </>
          )}
        </div>
      )}
      {g.local && !g.preview && (
        <div className="pbody">
          <p>{g.local.text}</p>
        </div>
      )}
      {playing && (
        <div className="pbody">
          {!g.actual && <p>Играйте без сцены, выберите эпизод из плана или создайте его на ходу.</p>}
          <div className="prow">
            <B onClick={() => set(adhoc)}>Проверка или выбор</B>
            <B onClick={() => g.open("Конфликт")}>Вызов</B>
            <B onClick={() => g.open("Импровизация")}>＋ Импровизация</B>
          </div>
          {entry.length > 0 && (
            <details open>
              <summary>Что произошло · {entry.length}</summary>
              {entry.slice(-5).map((x) => (
                <p key={x.id}>
                  <b>{x.kind}</b> · {x.text}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
      {p && !!p.exits.length && (
        <div className="pbody">
          <h3>Куда дальше</h3>
          {p.exits.map((x) => (
            <B key={x.scene.id} onClick={() => g.peek(x.scene)}>
              {x.label && x.label + " → "}
              {x.scene.name}
            </B>
          ))}
        </div>
      )}
      {check && playing && <Resolve g={g} check={check} close={() => set(null)} />}
    </section>
  );
}
