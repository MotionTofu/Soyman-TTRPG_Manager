import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAfterWrite, useResource, write } from "../../data/hooks";
import { sessionPaths, launchAffects } from "../../data/sessions";
import { useSoundEngineOptional } from "../../sound/engine";
import { useConfirm } from "../../hooks/useConfirm";
import type { Data } from "../adventureGraph/model";
import type { ScenePreview, SessionStage } from "../../types";
import { Dialog, Tabs } from "./Controls";
import {
  canonical,
  empty,
  exits,
  place,
  planDiff,
  toggle,
  wire,
  newCard,
  type Board,
  type Connection,
  type Item,
  type Meeting,
  type SceneMap,
  type Sheet,
} from "./model";
import type { Edit } from "./useSheet";

type Step = { id: string; label: string; effect: string };
export function Run({ view, start, focus }: { view: SceneMap; start: string; focus: (id: string) => void }) {
  const [steps, set] = useState<Step[]>(start ? [{ id: start, label: "Старт", effect: "" }] : []),
    [branches, keep] = useState<Step[][]>([]),
    [compare, show] = useState(false);
  const id = steps.at(-1)?.id || "",
    c = view.cards.get(id);
  function go(next: Step[]) {
    set(next);
    focus(next.at(-1)?.id || "");
    show(false);
  }
  function branch(e: Connection) {
    const item = view.cards.get(e.b)!;
    go([
      ...steps,
      {
        id: e.b,
        label: e.kind,
        effect: e.effect || (item.type === "effect" || item.type === "outcome" ? item.text : ""),
      },
    ]);
  }
  return (
    <>
      <small>Пробный маршрут. План, журнал и экран игроков не изменятся.</small>
      <select
        aria-label="Начать с карточки"
        value={id}
        onChange={(e) => go([{ id: e.target.value, label: "Старт", effect: "" }])}
      >
        {Array.from(view.visible).map((k) => (
          <option key={k} value={k}>
            {view.cards.get(k)?.name}
          </option>
        ))}
      </select>
      {c && (
        <>
          <h2>{c.name}</h2>
          <p>{c.text}</p>
          {Array.from(view.visible)
            .map((k) => view.cards.get(k)!)
            .filter((x) => x.value != null)
            .map((x) => (
              <small key={x.id}>
                {x.name} · {Math.min(x.max || 6, (x.value || 0) + steps.filter((s) => s.id === x.id).length)} / {x.max}
              </small>
            ))}
          {steps.at(-1)?.effect && <p className="cs-block">{steps.at(-1)?.effect}</p>}
          {exits(view, id).map((e) => (
            <button key={e.id} className="cs-option" onClick={() => branch(e)}>
              {e.kind} · {view.cards.get(e.b)?.name}
              <small>{e.note}</small>
            </button>
          ))}
          {!exits(view, id).length && <p>Конец ветви</p>}
          <div className="cs-row">
            <button
              className="d-btn"
              disabled={steps.length < 2}
              onClick={() => {
                keep([...branches, steps]);
                go(steps.slice(0, -1));
              }}
            >
              Шаг назад
            </button>
            <button className="d-btn" onClick={() => show(!compare)}>
              Ветви · {branches.length + 1}
            </button>
          </div>
          {compare
            ? [...branches, steps].map((s, i) => (
                <button className="cs-block" key={i} onClick={() => go(s)}>
                  {s.map((k) => view.cards.get(k.id)?.name).join(" → ")}
                  <small>
                    {s
                      .map((x) => x.effect)
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </button>
              ))
            : steps.map((s, i) => (
                <button className="cs-option" key={i} onClick={() => go(steps.slice(0, i + 1))}>
                  {i + 1}. {view.cards.get(s.id)?.name}
                  <small>{s.label}</small>
                </button>
              ))}
          <button onClick={() => go(steps.slice(0, 1))}>Начать заново</button>
        </>
      )}
    </>
  );
}

type Props = {
  autoPlace: (next: Sheet, ids: string[]) => void;
  preview: Item | null;
  peek: (c: Item | null) => void;
  board: Board;
  meetings: Meeting[];
  view: SceneMap;
  mode: string;
  d: Sheet;
  edit: Edit;
  refresh: () => void;
  display: (s: string) => void;
  center: (id: string) => void;
  copy: (doc: Sheet, name: string) => void;
  reveal: (ids: string[]) => void;
  graph?: Data;
  busy: boolean;
};
export function SessionPanel(props: Props) {
  const { d, meetings, board, edit, mode, busy } = props;
  const m = meetings.find((x) => x.id === d.session);
  return (
    <>
      {board.player && <small>Личный черновик. В этой кампании вы участвуете как игрок.</small>}
      {!board.campaign && (
        <small>
          План останется черновиком. Для выбора встречи привяжите свободную доску к кампании через «Действия».
        </small>
      )}
      {!board.player && board.campaign > 0 && mode !== "live" && (
        <label>
          Встреча
          <select
            value={d.session || 0}
            disabled={busy}
            onChange={(e) =>
              edit((n) => {
                n.session = Number(e.target.value) || null;
              }, false)
            }
          >
            <option value={0}>Без даты · черновик</option>
            {meetings
              .filter((x) => x.status === "planned" || x.status === "held" || x.id === d.session)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  №{x.number} · {x.date} {x.title} {x.live_mode ? "· идёт" : x.status === "held" ? "· сыграна" : ""}
                </option>
              ))}
          </select>
        </label>
      )}
      <MeetingPanel {...props} key={m?.id || 0} meeting={m} />
    </>
  );
}
function MeetingPanel({
  meeting: m,
  autoPlace,
  preview,
  peek,
  board,
  view,
  d,
  mode,
  edit,
  display,
  refresh,
  center,
  copy,
  reveal,
  graph,
  busy,
}: Props & { meeting?: Meeting }) {
  const id = m?.id || 0,
    base = "/sessions/" + id,
    studio = "/canvas/studio/meeting/" + id,
    live = mode === "live";
  const stage = useResource<SessionStage>(id ? sessionPaths.stage(id) : null, { pollMs: live ? 5000 : undefined });
  const clock = useResource<{ paused_at?: number;document:{marks?:Record<string,string>} }>(id ? base + "/pult" : null, {pollMs:live?8000:undefined});
  const plan = useResource<{ ids: number[] }>(id ? sessionPaths.planned(id) : null);
  const snapshot = useResource<{ snapshot: { id: number; name: string }[] | null }>(
    id && mode === "results" ? studio : null,
  );
  const feed = useResource<{ notes: { id: number; text: string }[] }>(
    id && mode !== "plan" ? sessionPaths.notes(id) : null,
    { pollMs: live ? 6000 : undefined },
  );
  const navigate=useNavigate();
  const [dialog, confirm] = useConfirm(),
    notify = useAfterWrite(),
    sound = useSoundEngineOptional();
  const [waiting, wait] = useState(false),
    [error, fail] = useState(""),
    [ignore, skip] = useState<string[]>([]),
    [note, setNote] = useState(""),
    [improv, setImprov] = useState(""),
    [tab, show] = useState("Сравнение"),
    [branch, go] = useState(""),
    [effects, collect] = useState<string[]>([]),
    [apply, tick] = useState(true);
  const previewData = useResource<ScenePreview>(preview?.ref ? sessionPaths.preview(id, preview.ref) : null);
  const actual = stage.data?.journal || [];
  const key = (n: number) => canonical("scene:" + n, graph);
  const now = stage.data?.current;
  const current = branch || (now ? key(now.id) : "");
  const scene = view.cards.get(current);
  const check = planDiff(d, view, plan.data?.ids || []);
  const selected = check.filter((x) => !ignore.includes(x.id));
  const missed = (plan.data?.ids || []).map(key).filter((x) => !d.plan.includes(x));
  const baseline = snapshot.data?.snapshot ?? stage.data?.planned ?? [];
  const played = new Set(actual.map((x) => key(x.scene_id)));
  const left = baseline.filter((x) => !played.has(key(x.id)));
  const running = m?.live_mode === "live" && !clock.data?.paused_at;
  async function commit(action: () => Promise<void>) {
    if (waiting) return;
    wait(true);
    fail("");
    try {
      await action();
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
      refresh();
      notify([
        ...launchAffects(id),
        { path: base },
        { path: "/sessions/live" },
        { path: studio },
        { path: "/canvas/studio/next" },
        { path: "/entity-relations/adventure-graph" },
        { path: "/campaigns/" + board.campaign + "/records" },
      ]);
    }
  }
  async function draft(text: string) {
    await write.post("/campaigns/" + board.campaign + "/records/quick", { text, session_id: id });
  }
  function finish() {
    navigate(base+"/live?finish=1")
  }
  function choose(c: Item) {
    if (c.type === "s" && c.ref) {
      peek(c);
      tick(true);
    } else {
      go(c.id);
      center(c.id);
    }
  }
  async function launch() {
    if (!preview?.ref) return;
    await commit(async () => {
      const n = preview.ref!;
      const result = await write.post<{
        soundSetId: number | null;
        soundSetName: string | null;
        scene: { name: string };
      }>(studio + "/launch", { scene_id: n });
      peek(null);
      go("");
      center(preview.id);
      if (result.soundSetId != null && clock.data?.document.marks?.autoSound)
        sound?.sceneSet(result.soundSetId, result.scene.name, result.soundSetName || "Набор сцены");
      const changes = effects.filter(Boolean);
      collect([]);
      if (changes.length && apply) {
        try {
          await draft(changes.join("\n"));
        } catch (e) {
          setNote(changes.join("\n"));
          throw Error("Сцена запущена. Последствия остались в поле записи. " + String(e));
        }
      }
    });
  }
  function route(next: boolean) {
    const sheet = empty(next ? "Подготовка сессии" : "Прохождение");
    const ids = next ? left.map((s) => key(s.id)) : actual.map((s) => key(s.scene_id));
    if (next) sheet.plan = ids;
    else sheet.session = id;
    const routeIds: string[] = [];
    ids.forEach((k, i) => {
      if (!next && routeIds.includes(k)) {
        const card = newCard("bookmark", i + 1 + ". " + actual[i].name, "Повторный вход");
        sheet.cards.push(card);
        routeIds.push(card.id);
      } else routeIds.push(k);
    });
    place(sheet, routeIds, {});
    if (!next) routeIds.slice(1).forEach((x, i) => sheet.edges.push(wire(routeIds[i], x, "Шаг " + (i + 2))));
    if (next)
      for (const item of d.cards.filter((c) => ["todo", "effect", "note"].includes(c.type))) {
        sheet.cards.push(item);
        place(sheet, [item.id], {});
      }
    copy(sheet, (next ? "Подготовка · после №" : "Маршрут · №") + m?.number);
  }
  const message = error || (clock.data?.paused_at ? "Встреча на паузе. Продолжите игру в Пульте." : "") || stage.error || plan.error || snapshot.error || feed.error;
  const extras = Array.from(view.cards.values()).filter((c) => c.type === "s" && c.ref);
  return (
    <>
      {message && <div className="error-banner">{message}</div>}
      {mode === "plan" && (
        <>
          <h3>Черновик · {d.plan.length}</h3>
          {d.plan.map((k) => (
            <div key={k} className="cs-row">
              <button className="cs-option" onClick={() => center(k)}>
                {view.cards.get(k)?.name || k}
                <small>
                  {!view.cards.get(k)?.ref
                    ? "Нужна сцена сценария"
                    : check.some((c) => c.id === k)
                      ? "В черновике"
                      : "В плане"}
                </small>
              </button>
              <button
                aria-label="Убрать из черновика"
                onClick={() =>
                  edit((n) => {
                    n.plan = toggle(n.plan, k);
                  })
                }
              >
                ×
              </button>
            </div>
          ))}
          <select
            aria-label="Добавить сцену в черновик"
            value=""
            onChange={(e) => {
              const k = e.target.value;
              edit((n) => {
                n.plan.push(k);
                autoPlace(n, [k]);
              });
            }}
          >
            <option value="" disabled>
              ＋ Добавить сцену
            </option>
            {Array.from(view.cards.values())
              .filter((c) => c.type === "s" && !d.plan.includes(c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          {m && plan.data && (
            <>
              <h3>В плане встречи · {plan.data.ids.length}</h3>
              {missed.map((k) => (
                <small key={k}>{view.cards.get(k)?.name || k} · останется</small>
              ))}
              {!!missed.length && (
                <button
                  onClick={() =>
                    edit((n) => {
                      n.plan.push(...missed);
                      autoPlace(n, missed);
                    })
                  }
                >
                  Добавить из плана на доску
                </button>
              )}
              {m.status === "planned" && (
                <>
                  {!!check.length && (
                    <>
                      <h3>Добавить к плану</h3>
                      {check.map((c) => (
                        <label key={c.id}>
                          <input
                            type="checkbox"
                            checked={!ignore.includes(c.id)}
                            onChange={() => skip(toggle(ignore, c.id))}
                          />
                          {c.name}
                        </label>
                      ))}
                      <button
                        className="d-btn"
                        disabled={busy || waiting || !selected.length}
                        onClick={() =>
                          commit(async () => {
                            await write.post(base + "/planned", { scene_ids: selected.map((c) => c.ref), on: true });
                            plan.reload();
                          })
                        }
                      >
                        Добавить выбранные · {selected.length}
                      </button>
                    </>
                  )}
                  {!m.live_mode && !clock.data?.paused_at && (
                    <button
                      className="d-btn d-btn--primary"
                      disabled={busy || waiting}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: "Начать сессию №" + m.number,
                            message:
                              "Запустится реальная игра. Снимок сохранит текущий план встречи. " +
                              (check.length ? "Не добавленные сцены останутся в черновике." : ""),
                            confirmLabel: "Начать игру",
                          })
                        )
                          await commit(async () => {
                            await write.post(base + "/live", { mode: "live" });
                            display("live");
                          });
                      }}
                    >
                      Начать игру
                    </button>
                  )}
                </>
              )}
              {running && <button onClick={() => display("live")}>Продолжить ведение</button>}
              <Link to={base}>План в профиле сессии ↗</Link>
              <button onClick={() => display("results")}>Итоги встречи</button>
            </>
          )}
        </>
      )}
      {live && m && (
        <>
          <Link className="d-btn" to={base + "/live"}>
            Открыть «Пульт» ↗
          </Link>
          <small>
            Сессия №{m.number} · запущено сцен {actual.length}
          </small>
          <h2>{scene?.name || now?.name || "Выберите первую сцену"}</h2>
          <p>{scene?.text}</p>
          {d.notes[current] && <p className="cs-block">{d.notes[current]}</p>}
          {effects.map((x, i) => (
            <small key={i}>{x}</small>
          ))}
          {!!effects.length && (
            <button
              className="d-btn"
              disabled={!running || waiting}
              onClick={async () => {
                if (await confirm("Отправить выбранные последствия в черновики встречи?"))
                  await commit(async () => {
                    await draft(effects.join("\n"));
                    collect([]);
                  });
              }}
            >
              В черновики встречи
            </button>
          )}
          {branch && (
            <button
              onClick={() => {
                go("");
                collect([]);
              }}
            >
              Сбросить выбор ветви
            </button>
          )}
          {scene?.value != null && (
            <button
              className="d-btn"
              disabled={busy || !running}
              onClick={async () => {
                if (await confirm("Продвинуть «" + scene.name + "» на одно деление на этой доске?"))
                  edit((n) => {
                    const x = n.cards.find((c) => c.id === scene.id);
                    if (x) x.value = Math.min(x.max || 6, (x.value || 0) + 1);
                  }, false);
              }}
            >
              Продвинуть · {scene.value}/{scene.max}
            </button>
          )}
          {running && (
            <>
              {exits(view, current).map((e) => {
                const target = view.cards.get(e.b)!;
                return (
                  <button
                    className="cs-option"
                    key={e.id}
                    onClick={() => {
                      const effect =
                        e.effect || (target.type === "effect" || target.type === "outcome" ? target.text : "");
                      if (effect) collect([...effects, effect]);
                      choose(target);
                    }}
                  >
                    {e.kind} → {target.name}
                    <small>{e.note}</small>
                  </button>
                );
              })}
              {!branch &&
                stage.data?.exits
                  .filter((x) => !exits(view, current).some((e) => e.b === key(x.scene.id)))
                  .map((x) => (
                    <button
                      key={x.scene.id}
                      className="cs-option"
                      onClick={() =>
                        choose(
                          view.cards.get(key(x.scene.id)) || {
                            id: key(x.scene.id),
                            ref: x.scene.id,
                            name: x.scene.name,
                            type: "s",
                            text: "",
                          },
                        )
                      }
                    >
                      {x.label || "Переход"} · {x.scene.name}
                    </button>
                  ))}
              <h3>План</h3>
              {stage.data?.planned.map((x) => (
                <button
                  className="cs-option"
                  key={x.id}
                  onClick={() =>
                    choose(view.cards.get(key(x.id)) || { id: key(x.id), ref: x.id, name: x.name, text: "", type: "s" })
                  }
                >
                  {x.name}
                  <small>{x.played ? "Сыграна" : "Запуск"}</small>
                </button>
              ))}
              <label>
                Импровизация
                <input
                  type="search"
                  value={improv}
                  onChange={(e) => setImprov(e.target.value)}
                  placeholder="Найти вне плана"
                />
              </label>
              {improv &&
                extras
                  .filter((x) => x.name.toLowerCase().includes(improv.toLowerCase()))
                  .slice(0, 15)
                  .map((c) => (
                    <button key={c.id} onClick={() => choose(c)}>
                      {c.name}
                    </button>
                  ))}
              <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Что произошло?" />
              <div className="cs-row">
                {["В журнал", "В черновики"].map((x, i) => (
                  <button
                    key={x}
                    className="d-btn"
                    disabled={!note.trim() || waiting}
                    onClick={() =>
                      commit(async () => {
                        if (i) await draft(note);
                        else await write.post(base + "/notes", { text: note });
                        setNote("");
                      })
                    }
                  >
                    {x}
                  </button>
                ))}
              </div>
              {now && (
                <>
                  <button
                    className="d-btn"
                    disabled={waiting}
                    onClick={async () => {
                      if (await confirm("Показать игрокам представление сцены «" + now.name + "»?"))
                        await commit(async () => {
                          await write.put(base + "/show-state", {
                            mode: "scene",
                            scene_id: now.id,
                            shown: true,
                            visible_layer_ids: [],
                          });
                        });
                    }}
                  >
                    Показать сцену игрокам
                  </button>
                  <button
                    disabled={waiting}
                    onClick={() =>
                      commit(async () => {
                        await write.put(base + "/show-state", { shown: false });
                      })
                    }
                  >
                    Скрыть показ
                  </button>
                </>
              )}
              <button className="d-btn" disabled={waiting} onClick={finish}>
                Завершить сессию
              </button>
            </>
          )}
        </>
      )}
      {mode === "results" &&
        (!id ? (
          <p>Выберите встречу для сравнения с планом.</p>
        ) : (
          <>
            <Tabs value={tab} change={show} values={["Подготовлено", "Произошло", "Сравнение"]} />
            {snapshot.data?.snapshot === null && <small>Снимка старта нет. Используется текущий план.</small>}
            <b>
              По плану {baseline.length - left.length} / {baseline.length} · вне плана{" "}
              {actual.filter((x) => !baseline.some((y) => key(y.id) === key(x.scene_id))).length}
            </b>
            {tab !== "Произошло" &&
              baseline.map((x) => (
                <button key={x.id} className="cs-option" onClick={() => center(key(x.id))}>
                  {x.name}
                  <small>{played.has(key(x.id)) ? "Сыграна" : "Осталась в плане"}</small>
                </button>
              ))}
            {tab !== "Подготовлено" &&
              actual.map((x, i) => (
                <button className="cs-option" key={x.id} onClick={() => center(key(x.scene_id))}>
                  {i + 1}. {x.name}
                  <small>{baseline.some((y) => key(y.id) === key(x.scene_id)) ? "По плану" : "Импровизация"}</small>
                </button>
              ))}
            {!!actual.length && (
              <>
                <button className="d-btn" onClick={() => reveal(Array.from(played))}>
                  Показать сцены на доске
                </button>
                <button onClick={() => route(false)}>Создать доску маршрута</button>
              </>
            )}
            <Link to={base}>Разобрать черновики в итогах ↗</Link>
            <button className="d-btn d-btn--primary" onClick={() => route(true)}>
              Подготовить следующую · {left.length}
            </button>
          </>
        ))}
      {feed.data?.notes
        .slice(-8)
        .reverse()
        .map((n) => (
          <p className="cs-block" key={n.id}>
            {n.text}
          </p>
        ))}
      {preview && (
        <Dialog
          title="Предпросмотр сцены"
          close={() => {
            if (!waiting) peek(null);
          }}
        >
          <h2>{preview.name}</h2>
          <p>{previewData.data?.summary || preview.text}</p>
          <p>{previewData.data?.entryCondition}</p>
          <p>{previewData.data?.readAloud}</p>
          {previewData.data?.cast.map((x, i) => (
            <small key={i}>
              {x.name} {x.qty}
            </small>
          ))}
          {!!effects.length && (
            <label>
              <input type="checkbox" checked={apply} onChange={() => tick(!apply)} />В черновики встречи ·{" "}
              {effects.join(" · ")}
            </label>
          )}
          <small>Запуск пополнит журнал. Экран игроков останется без изменений.</small>
          {(error || previewData.error) && <p className="error-banner">{error || previewData.error}</p>}
          <footer className="cs-row">
            <button
              disabled={waiting}
              onClick={() => {
                peek(null);
                collect([]);
              }}
            >
              Отмена
            </button>
            <button
              className="d-btn d-btn--primary"
              disabled={waiting || !previewData.data || !running}
              onClick={launch}
            >
              Запустить сцену
            </button>
          </footer>
        </Dialog>
      )}
      {dialog}
    </>
  );
}
