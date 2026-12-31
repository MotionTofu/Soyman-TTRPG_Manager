import {useProfile} from "../session/profile";
import { useState } from "react";
import { Link } from "react-router-dom";
import { B } from "./common";
import { localCard, type Game } from "./game";
import { useResource, write } from "../../data/hooks";
import { usePrompt } from "../../hooks/useConfirm";
import { useWorldObjects } from "../../components/campaign/worldBoard";
import { WorldFacts } from "../../components/canvasStudio/Materials";
import { Clocks } from "./Scene";

import type { Statblock } from "../../types";
import { normalizeDndCharacter } from "@shared/dnd/normalize";
import { statblockListPath } from "../../data/statblocks";
import { patchCharacterSheet } from "../../combat/sheetWrite";
import { useConfirm } from "../../hooks/useConfirm";

function Vitals({ g, id, name }: { g: Game; id: number; name: string }) {
  const sheet = useResource<Statblock[]>(statblockListPath("character", id)).data?.find(
    (x) => x.format === "dnd_character",
  );
  const [dialog, confirm] = useConfirm();
  const [ask, prompt] = usePrompt();
  if (!sheet) return null;
  let detail;
  try {
    detail = normalizeDndCharacter(JSON.parse(sheet.content));
  } catch {
    return null;
  }
  const max = (Number(detail.hitPointMax) || 0) + (Number(detail.hitPointMaxTemp) || 0);
  if (max <= 0) return null;
  const key = "health:" + id;
  const current = g.test && key in g.doc.marks ? Number(g.doc.marks[key]) : Number(detail.hitPointsCurrent || 0);
  async function adjust() {
    const value = await prompt("Хиты · " + name + " (0–" + max + ")", String(current));
    if (!value?.trim()) return;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > max) {
      g.setError("Проверьте значение хитов");
      return;
    }
    if (n === current) return;
    const text = name + " · " + current + " → " + n;
    if (g.test) {
      await g.update(
        (d) => {
          d.marks[key] = String(n);
        },
        "Хиты",
        text,
      );
      return;
    }
    if (!(await confirm({ title: "Изменить хиты в листе героя?", message: text, confirmLabel: "Применить" }))) return;
    await g.run(async () => {
      let saved = false;
      await patchCharacterSheet(
        id,
        "Хиты · " + name,
        (data) => {
          if (Number(data.hitPointsCurrent || 0) !== current) {
            g.setError("Хиты уже изменились. Проверьте лист.");
            return null;
          }
          return { hitPointsCurrent: String(n) };
        },
        () => {
          saved = true;
        },
      );
      if (saved) await g.send(() => {}, "Хиты", text);
    });
  }
  return (
    <>
      {dialog}
      {ask}
      <B disabled={!g.live} onClick={adjust} title="Текущие хиты">
        {current} / {max}
      </B>
    </>
  );
}
export function Party({ g, edit = false }: { g: Game; edit?: boolean }) {
  const profile=useProfile(g.session);
  const [dialog, prompt] = usePrompt();
  return (
    <>
      {dialog}
      {edit && (
        <>
          <b>Явка за столом</b>
          {g.session.attendance.map((a) => {
            const id = a.player_id,
              key = "player:" + id,
              here = g.test && key in g.doc.marks ? !!g.doc.marks[key] : !!a.attended;
            return (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={here}
                  disabled={g.busy}
                  onChange={() =>
                    g.test
                      ? g.update((d) => {
                          d.marks[key] = here ? "" : "да";
                        })
                      : g.run(async () => {
                          await write.put(g.path + "/attendance", { player_id: id, attended: !here });
                          g.refresh();
                        })
                  }
                />{" "}
                {a.name}
              </label>
            );
          })}
          {profile.doc.guests?.map((x,i)=><label key={i}><input type="checkbox" disabled={profile.busy||g.test} checked={x.attended} onChange={()=>profile.save({guests:profile.doc.guests?.map((v,j)=>j===i?{...v,attended:!v.attended}:v)})}/>{x.name} · {x.hero||'Гость'}</label>)}
          {profile.error&&<p>{profile.error}</p>}
          <b>Герои в сцене</b>
        </>
      )}
      {g.characters.map((x) => {
        const key = "hero:" + x.id,
          out = g.doc.marks[key] === "нет",
          n = x.character_name;
        return (
          <div key={x.id} className="pline">
            <button
              className="ppick"
              onClick={() => {
                g.showCard(n);
                g.open("Карточка");
              }}
            >
              <span>
                {n
                  .split(" ")
                  .slice(0, 2)
                  .map((s) => s[0])
                  .join("")}
              </span>
              <div>
                <b>{n}</b>
                <small>
                  {[
                    x.player_name,
                    out ? "Вне сцены" : "",
                    g.doc.marks["status:" + x.id] || x.current_situation?.slice(0, 70),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
            </button>
            <Vitals g={g} id={x.id} name={n} />
            {edit ? (
              <input
                aria-label={n}
                type="checkbox"
                checked={!out}
                onChange={() =>
                  g.update((d) => {
                    d.marks[key] = out ? "" : "нет";
                  })
                }
              />
            ) : (
              g.live && (
                <B
                  title="В центре внимания"
                  on={g.doc.marks.spot === key}
                  onClick={() =>
                    g.update(
                      (d) => {
                        d.marks.spot = key;
                      },
                      "В центре внимания",
                      n,
                    )
                  }
                >
                  ◎
                </B>
              )
            )}
            {edit && (
              <B
                onClick={async () => {
                  const v = await prompt("Состояние на встрече · " + n, g.doc.marks["status:" + x.id]);
                  if (v !== null)
                    g.update(
                      (d) => {
                        d.marks["status:" + x.id] = v;
                      },
                      "Партия",
                      n + " · " + v,
                    );
                }}
              >
                Статус
              </B>
            )}
          </div>
        );
      })}
      {!g.characters.length && <p className="muted">У партии пока нет активных героев.</p>}
      {!edit && <B onClick={() => g.open("Состав партии")}>Изменить состав</B>}
      {!g.test && <Link to={"/campaigns/" + g.campaign.id + "?tab=Партия"}>Партия кампании ↗</Link>}
    </>
  );
}
export function People({ g }: { g: Game }) {
  const cast = g.local ? [] : g.current?.cast || [];
  const local = g.doc.cards.filter(
    (c) =>
      ["Участник", "Место", "Предмет", "Препятствие", "Группа"].includes(c.kind) &&
      (!c.visit || c.visit === g.visit) &&
      !c.done,
  );
  return (
    <>
      <div className="pline">
        <strong>Участники и окружение</strong>
        <B onClick={() => g.open("Импровизация")}>＋</B>
      </div>
      {cast.map((x, i) => (
        <button className="ppick" key={i} onClick={() => g.showCard(x.name)}>
          <div>
            <b>{x.name}</b>
            <small>
              {x.role} {x.qty}
            </small>
          </div>
        </button>
      ))}
      {local.map((x) => (
        <div className="pline" key={x.id}>
          <button className="ppick" onClick={() => g.showCard(x.name)}>
            <div>
              <b>{x.name}</b>
              <small>
                {x.kind} · {x.visit ? "В сцене" : "На встрече"}
              </small>
            </div>
          </button>
          <B
            title="Убрать из сцены"
            onClick={() =>
              g.update(
                (d) => {
                  d.cards.find((c) => c.id === x.id)!.done = true;
                },
                "Ушли",
                x.name,
              )
            }
          >
            ×
          </B>
        </div>
      ))}
      {!cast.length && !local.length && <p className="muted">Добавьте участника или место по ходу игры.</p>}
      <Clocks g={g} />
      <B onClick={() => g.open("Конфликт")}>Вызовы и конфликты</B>
    </>
  );
}
export function Context({ g, list = false }: { g: Game; list?: boolean }) {
  const [query, search] = useState("");
  const world = useWorldObjects(g.campaign.id, g.campaign.setting_id);
  const x = g.characters.find((c) => c.character_name === g.focus),
    card = g.doc.cards.findLast((c) => c.name === g.focus);
  const found = world.items.filter((w) => (card?.source ? w.key === card.source : w.name === g.focus));
  if (list || !g.focus)
    return (
      <>
        <input placeholder="Найти в мире…" value={query} onChange={(e) => search(e.target.value)} />
        {world.items
          .filter((w) => w.name.toLowerCase().includes(query.toLowerCase()))
          .slice(0, 45)
          .map((w) => (
            <B
              key={w.key}
              onClick={() => {
                g.showCard(w.name);
                g.open("Карточка");
              }}
            >
              {w.name} · {w.tag || w.type}
            </B>
          ))}
        {world.error && <p>{world.error}</p>}
        {!g.test && <Link to={"/campaigns/" + g.campaign.id + "?tab=Мир"}>Мир кампании ↗</Link>}
      </>
    );
  return (
    <>
      <h3>{g.focus}</h3>
      {x && (
        <>
          <p>{x.personal_arc}</p>
          <p>{x.current_situation}</p>
          {!g.test && <Link to={"/characters/" + x.id + "/sheet"}>Лист героя ↗</Link>}
        </>
      )}
      {card && <p>{card.text}</p>}
      {found.map((w) => (
        <div key={w.key}>
          <WorldFacts
            campaign={g.campaign.id}
            setting={g.campaign.setting_id || 0}
            item={{ id: w.key, name: w.name, text: w.description, type: w.type }}
          />
          {!g.test && (
            <Link to={"/graph/world?campaign_id=" + g.campaign.id + "&focus=" + encodeURIComponent(w.key)}>
              Показать в графе ↗
            </Link>
          )}
          {g.live && <B onClick={() => g.improv(localCard(w.name, "Участник", "", g.visit, w.key))}>Ввести в сцену</B>}
        </div>
      ))}
      {!found.length && !card && !x && <p>Участник сцены · {g.actual?.name}</p>}
      {g.state.events
        .filter((e) => e.text.includes(g.focus))
        .slice(-4)
        .map((e) => (
          <p key={e.id}>{e.text}</p>
        ))}
      <B onClick={() => g.open("Мир")}>Справочник мира</B>
    </>
  );
}
export function Improv({ g }: { g: Game }) {
  const [kind, pick] = useState("Сцена"),
    [name, set] = useState(""),
    [text, edit] = useState(""),
    [stay, keep] = useState(!g.visit),
    [enter, go] = useState(true);
  return (
    <>
      <select value={kind} onChange={(e) => pick(e.target.value)}>
        {[
          "Сцена",
          "Участник",
          "Место",
          "Предмет",
          "Группа",
          "Препятствие",
          "Зацепка",
          "Тайна",
          "Улика",
          "Задача",
          "Мир",
          "Сюжет",
          "Партия",
        ].map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      <div className="prow">
        <input value={name} onChange={(e) => set(e.target.value)} placeholder="Название" />
        <B
          onClick={() => {
            const pick = (values: string[]) => values[Math.floor(Math.random() * values.length)];
            const subject =
              pick(g.characters.map((x) => x.character_name).concat(g.current?.cast.map((x) => x.name) || [])) ||
              "Свидетель";
            const item = pick(["ключ", "старый портрет", "свёрток", "сломанный компас", "запечатанное письмо"]);
            if (!name.trim())
              set(
                kind === "Участник"
                  ? pick(["Элли Уэст", "Ян Холл", "Ким Браун", "Рен Мосс"])
                  : pick(["Странная находка", "Забытое обещание", "След из прошлого", "Нежданная помощь"]),
              );
            edit([subject, pick(["ищет", "пытается спрятать", "просит вернуть", "не узнаёт"]), item + "."].join(" "));
          }}
        >
          Предложить идею
        </B>
      </div>
      <textarea value={text} onChange={(e) => edit(e.target.value)} placeholder="Что стоит запомнить?" />
      {kind === "Сцена"
        ? g.live && (
            <label>
              <input type="checkbox" checked={enter} onChange={(e) => go(e.target.checked)} /> Сразу перейти
            </label>
          )
        : g.visit && (
            <label>
              <input type="checkbox" checked={stay} onChange={(e) => keep(e.target.checked)} /> Оставить на всю встречу
            </label>
          )}
      <small>Останется {g.test ? "в пробном прогоне" : "только в этой встрече"}.</small>
      <B
        primary
        disabled={!name.trim() || g.busy}
        onClick={() => g.improv(localCard(name.trim(), kind, text, stay ? "" : g.visit), enter && kind === "Сцена")}
      >
        Добавить
      </B>
      <B onClick={() => g.open("Мир")}>Выбрать из мира</B>
    </>
  );
}
export function Conflicts({ g }: { g: Game }) {
  const [dialog, prompt] = usePrompt(),
    [name, set] = useState("");
  const list = g.doc.conflict;
  const active = list.find((x) => x.active);
  const idx = list.findIndex((x) => x.active);
  return (
    <>
      {dialog}
      {active ? (
        <>
          <h3>
            {active.name} · раунд {active.round}
          </h3>
          {active.rows.map((r, j) => (
            <div className="pline" key={j}>
              <div>
                <b>{r.name}</b>
                <small>{r.state}</small>
              </div>
              <div className="prow">
                <B
                  onClick={() =>
                    g.update(
                      (d) => {
                        d.conflict[idx].rows[j].score--;
                      },
                      "Конфликт",
                      r.name + " −1",
                    )
                  }
                >
                  −
                </B>
                {r.score}
                <B
                  onClick={() =>
                    g.update(
                      (d) => {
                        d.conflict[idx].rows[j].score++;
                      },
                      "Конфликт",
                      r.name + " +1",
                    )
                  }
                >
                  ＋
                </B>
                <B
                  onClick={async () => {
                    const v = await prompt("Состояние · " + r.name, r.state);
                    if (v !== null)
                      g.update(
                        (d) => {
                          d.conflict[idx].rows[j].state = v;
                        },
                        "Конфликт",
                        r.name + " · " + v,
                      );
                  }}
                >
                  Статус
                </B>
              </div>
            </div>
          ))}
          <B
            onClick={async () => {
              const n = await prompt("Имя участника");
              if (n) g.update((d) => d.conflict[idx].rows.push({ name: n, score: 0, state: "" }), "Конфликт", n);
            }}
          >
            ＋ Участник
          </B>
          <B
            primary
            onClick={() =>
              g.update(
                (d) => {
                  d.conflict[idx].round++;
                },
                "Раунд",
                active.name + " · " + (active.round + 1),
              )
            }
          >
            Следующий раунд
          </B>
          <B
            onClick={() =>
              g.update(
                (d) => {
                  d.conflict[idx].active = false;
                },
                "Приостановлен",
                active.name,
              )
            }
          >
            Приостановить
          </B>
          <B
            onClick={async () => {
              const n = await prompt("Чем закончился конфликт?");
              if (n !== null)
                g.update(
                  (d) => {
                    d.conflict.splice(idx, 1);
                  },
                  "Итог конфликта",
                  active.name + " · " + n,
                );
            }}
          >
            Завершить конфликт
          </B>
        </>
      ) : (
        <>
          <input value={name} placeholder="Вызов, погоня или бой" onChange={(e) => set(e.target.value)} />
          <B
            primary
            disabled={!name.trim()}
            onClick={() =>
              g.update(
                (d) =>
                  d.conflict.push({
                    name,
                    round: 1,
                    active: true,
                    carry: false,
                    rows: g.characters
                      .filter((x) => g.doc.marks["hero:" + x.id] !== "нет")
                      .map((x) => ({ name: x.character_name, score: 0, state: g.doc.marks["status:" + x.id] || "" })),
                  }),
                "Конфликт",
                name,
              )
            }
          >
            Начать конфликт
          </B>
          {list.map((x, i) => (
            <B
              key={i}
              onClick={() =>
                g.update(
                  (d) => {
                    d.conflict[i].active = true;
                    d.conflict[i].carry = false;
                  },
                  "Продолжение",
                  x.name,
                )
              }
            >
              Продолжить · {x.name}
            </B>
          ))}
        </>
      )}
    </>
  );
}
