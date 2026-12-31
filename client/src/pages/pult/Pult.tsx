import { layout, rows as meetingRows, type Envelope } from "../session/profile";
import { useResource } from "../../data/hooks";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CombatMode } from "../../combat/CombatMode";
import { setCombatModeOpen, useCombatModeOpen } from "../../combat/combatModeStore";
import { LitmConflictMode, LitmRibbonTarget } from "../../components/litm/pult/LitmConflictMode";
import { useSessionSystemCode } from "../../components/litm/pult/useLitmRibbon";
import { SessionTimeStrip } from "../../components/SessionTimeStrip";
import { SessionLiveControls } from "../../components/SessionLiveControls";
import { SessionResults } from "../../components/SessionResults";
import { B, Banner, Box, Feed, Plan, Previous, Dialog, Changes } from "./common";
import { Party, People, Context } from "./People";
import { Scene } from "./Scene";
import { Panels, Board, Note, Widget } from "./Panels";
import { useGame, elapsed, type Game, type Inputs } from "./game";
import "./pult.css";

function Headcount({g}:{g:Game}) {
  const guests=useResource<Envelope>(g.base+"/profile").data?.document.guests??[];
  const party=[...g.session.attendance,...guests];
  return <>{party.filter(x=>x.attended).length} из {party.length}</>
}
function Timer({ g }: { g: Game }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = Math.floor(elapsed(g.start, now, g.state) / 1000);
  return (
    <b className="ptime">
      {[Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map((n) => String(n).padStart(2, "0"))
        .join(":")}
    </b>
  );
}
function Prep({ g, idea }: { g: Game; idea: ReactNode }) {
  return (
    <div className="pcolumns">
      <div className="pv">
        <section className="pcase">
          <Banner g={g} prep />
          <Previous g={g} />
        </section>
        <div className="ppair">
          <Box
            title="Партия"
            action={
              <span>
                <Headcount g={g}/>
              </span>
            }
          >
            <Party g={g} />
          </Box>
          <Box title="Подготовка" action={<B onClick={() => g.open("Импровизация")}>＋</B>}>
            <Widget name="Подготовка" g={g} idea={idea} />
          </Box>
        </div>
      </div>
      <div className="pv">
        <Box title="План встречи" action={meetingRows(g).filter(x=>!x.reserve).length}>
          <Plan g={g} />
        </Box>
        <Box title="Перед игрой">
          {["Экран игроков", "Звук", "Расследование", "Сюжет", "Мешок"].map((t) => (
            <button key={t} className="ppick" onClick={() => g.open(t)}>
              {t} <b>›</b>
            </button>
          ))}
          <Link to={g.base}>Карточка встречи ↗</Link>
        </Box>
      </div>
    </div>
  );
}
function Desk({ g }: { g: Game }) {
  const [left, show] = useState(true),
    [right, side] = useState(true);
  const desk = useRef<HTMLDivElement>(null);
  function openLeft() {
    if ((desk.current?.clientWidth ?? 1200) < 1060) g.open("План");
    else show(!left);
  }
  function openRight() {
    if ((desk.current?.clientWidth ?? 1200) < 740) g.open("В сцене");
    else side(!right);
  }
  return (
    <>
      <div className="prail">
        <B aria-label="План и материалы" on={left} onClick={openLeft}>
          ☰
        </B>
        <div>
          {g.stage.planned.map((x) => (
            <B key={x.id} on={g.shown?.id === x.id} onClick={() => g.peek(g.actual?.id === x.id ? null : x)}>
              {g.actual?.id === x.id ? "▶ " : ""}
              {x.name}
            </B>
          ))}
          <B onClick={() => g.open("Изменить план")}>＋ Сцена</B>
        </div>
        <B aria-label="Боковая панель" on={right} onClick={openRight}>
          ◫
        </B>
      </div>
      <div ref={desk} className={"pdesk" + (left ? "" : " noleft") + (right ? "" : " noright")}>
        {left && (
          <aside>
            <Box title="План и материалы">
              <Plan g={g} />
              {["Сюжет", "Мир", "Расследование", "Подготовка", "Мешок", "Справочник"].map((t) => (
                <button key={t} className="ppick" onClick={() => g.open(t)}>
                  {t} <b>›</b>
                </button>
              ))}
            </Box>
          </aside>
        )}
        <div className="pcenter">
          <Scene key={g.visit} g={g} />
        </div>
        {right && (
          <aside>
            <Box title={g.right}>
              <div className="prow">
                {["В сцене", "Партия", "Карточка", "Лента"].map((t) => (
                  <B on={t === g.right} key={t} onClick={() => g.side(t)}>
                    {t}
                  </B>
                ))}
              </div>
              {g.right === "В сцене" ? (
                <People g={g} />
              ) : g.right === "Партия" ? (
                <Party g={g} />
              ) : g.right === "Карточка" ? (
                <Context g={g} />
              ) : (
                <Feed g={g} />
              )}
            </Box>
          </aside>
        )}
      </div>
    </>
  );
}
type SessionDetailWithHistory = Game["session"] & { main_events?: string };
function Results({ g }: { g: Game }) {
  const [tab, pick] = useState("Сводка"),
    [recap, set] = useState(g.doc.recap),
    [next, edit] = useState(g.doc.next);
  const rows = g.state.original ?? g.stage.planned,
    missed = rows.filter((x) => !g.stage.journal.some((j) => j.scene_id === x.id));
  const notes = g.notes.filter((n) => g.doc.stars.includes("n" + n.id)).map((n) => n.text);
  const selected = g.state.events.filter((e) => g.doc.stars.includes("e" + e.id)).map((e) => e.text);
  const played = [
    ...g.stage.journal.map((j) => ({ name: j.name, time: Date.parse((j.launched_at || "").replace(" ", "T") + "Z") })),
    ...g.state.events.filter((x) => x.kind === "Сцена").map((x) => ({ name: x.text, time: x.created_at })),
  ]
    .sort((a, b) => a.time - b.time)
    .map((x) => x.name);
  return (
    <>
      <div className="prow">
        {["Сводка", "Ход игры", "Изменения", "Дальше"].map((t) => (
          <B key={t} on={tab === t} onClick={() => pick(t)}>
            {t}
          </B>
        ))}
        {!g.correction ? (
          <B primary onClick={() => g.correct(true)}>
            Исправить итоги
          </B>
        ) : (
          <B
            primary
            onClick={async () => {
              if (
                await g.update((d) => {
                  d.recap = recap;
                  d.next = next;
                })
              )
                g.correct(false);
            }}
          >
            Сохранить итоги
          </B>
        )}
      </div>
      <div className="pcolumns">
        <div className="pv">
          {tab === "Сводка" && (
            <>
              <Box title="Итоги встречи">
                <h2>{g.session.title || g.campaign.name}</h2>
                <p>
                  Посещения · {played.length} / Осталось в плане · {missed.length}
                </p>
                {g.correction ? (
                  <>
                    <textarea
                      rows={7}
                      placeholder="Краткий пересказ"
                      value={recap}
                      onChange={(e) => set(e.target.value)}
                    />
                    <B onClick={() => set([recap, ...played, ...notes, ...selected].filter(Boolean).join("\n"))}>
                      Добавить сцены и важные записи
                    </B>
                    <small>Черновик Мастера. Игроки его не видят.</small>
                  </>
                ) : (
                  <p>
                    {g.doc.recap ||
                      (g.session as SessionDetailWithHistory).main_events ||
                      played.join(" → ") ||
                      g.session.notes_text ||
                      "Пересказ пока не составлен"}
                  </p>
                )}
                {Object.values(g.session.outcomes || {})
                  .filter(Boolean)
                  .map((v, i) => (
                    <p key={i}>{v}</p>
                  ))}
              </Box>
              <Box title="На следующую встречу">
                <p>{g.doc.next || "Нет заметок"}</p>
              </Box>
            </>
          )}
          {tab === "Ход игры" && (
            <Box title="Лента">
              <Feed g={g} all />
            </Box>
          )}
          {tab === "Изменения" && (
            <Box title="К разбору">
              <Changes g={g} />
            </Box>
          )}
          {tab === "Дальше" && (
            <Box title="На следующую встречу">
              {g.correction ? (
                <textarea value={next} rows={6} onChange={(e) => edit(e.target.value)} />
              ) : (
                <p>{g.doc.next || "Нет заметок"}</p>
              )}
              {missed.map((x) => (
                <label key={x.id}>
                  <input
                    disabled={!g.correction}
                    type="checkbox"
                    checked={g.doc.carry.includes(x.id)}
                    onChange={() =>
                      g.update((d) => {
                        d.carry = d.carry.includes(x.id) ? d.carry.filter((n) => n !== x.id) : [...d.carry, x.id];
                      })
                    }
                  />{" "}
                  Предложить в следующей встрече · {x.name}
                </label>
              ))}
              {g.doc.conflict.map((x, i) => (
                <label key={i}>
                  <input
                    disabled={!g.correction}
                    type="checkbox"
                    checked={x.carry}
                    onChange={() =>
                      g.update((d) => {
                        d.conflict[i].carry = !x.carry;
                      })
                    }
                  />{" "}
                  Продолжить · {x.name}
                </label>
              ))}
            </Box>
          )}
        </div>
        <div className="pv">
          <Box title={g.state.original ? "План на старте" : "План встречи"}>
            {rows.map((x) => (
              <div key={x.id}>
                {missed.includes(x) ? "○" : "✓"} {x.name}
              </div>
            ))}
            <Link to={g.base}>Карточка, явка и оплата ↗</Link>
          </Box>
          <Box title="Материалы встречи">
            {g.doc.cards
              .filter((x) => x.kind !== "Эпизод")
              .map((x) => (
                <details key={x.id}>
                  <summary>
                    {x.kind} · {x.name}
                  </summary>
                  <p>{x.text}</p>
                </details>
              ))}
            <p>{g.session.idea_notes}</p>
          </Box>
        </div>
      </div>
      {g.correction && (
        <div className="pv">
          <h3>Лента и разбор кампании</h3>
          <SessionResults session={g.session} campaignId={g.campaign.id} settingId={g.campaign.setting_id} />
        </div>
      )}
    </>
  );
}
function BreakTimer({ g }: { g: Game }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const start = g.state.paused_at || now;
  const key = "break:" + start;
  const end = Number(g.doc.marks[key]) || 0;
  const left = Math.round(((end || now) - now) / 1000);
  const duration = Math.max(0, Math.floor((now - start) / 1000));
  function format(seconds: number) {
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }
  return (
    <>
      <h3>
        {end
          ? left > 0
            ? "До продолжения · " + format(left)
            : "Время перерыва вышло"
          : "Перерыв · " + format(duration)}
      </h3>
      <div className="prow">
        {[5, 10, 15].map((n) => (
          <B
            key={n}
            onClick={() =>
              g.update((d) => {
                d.marks[key] = String(Math.max(now, end) + 60000 * n);
              })
            }
          >
            ＋ {n} мин
          </B>
        ))}
        {end > 0 && (
          <B
            onClick={() =>
              g.update((d) => {
                delete d.marks[key];
              })
            }
          >
            Без таймера
          </B>
        )}
      </div>
    </>
  );
}
function Start({ g, close }: { g: Game; close: () => void }) {
  const choices=meetingRows(g).filter(x=>x.scene || x.kind==="Свободный эпизод");
  const [id,pick]=useState(g.preview?.id ? "s"+g.preview.id : layout(g.doc.marks.planLayout).first??"");
  return (
    <>
      <p>
        В плане · {meetingRows(g).filter(x=>!x.reserve).length} / За столом · <Headcount g={g}/>
      </p>
      <label>
        Начать с эпизода
        <select value={id} onChange={(e) => pick(e.target.value)}>
          <option value="">Без сцены</option>
          {choices.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      <p>Сохраним исходный план. Показ игрокам включается отдельно.</p>
      <SessionLiveControls
        startOnly
        session={g.session}
        onStarted={() => {
          const selected=choices.find(x=>x.id===id);
          g.first(selected?.scene??selected?.id??0);
          close();
        }}
      />
    </>
  );
}
function TestEnd({ g }: { g: Game }) {
  const [ids, pick] = useState<number[]>([]);
  return (
    <>
      <p>Все изменения прогона будут отброшены. Выберите записи для подготовки, если хотите их сохранить.</p>
      {g.state.events.map((x) => (
        <label key={x.id}>
          <input
            type="checkbox"
            checked={ids.includes(x.id)}
            onChange={() => pick(ids.includes(x.id) ? ids.filter((i) => i !== x.id) : [...ids, x.id])}
          />{" "}
          {x.text}
        </label>
      ))}
      <B
        primary
        onClick={async () => {
          const tasks = g.state.events.filter((e) => ids.includes(e.id)).map((x) => x.text);
          if (!tasks.length) {
            g.exit();
            return;
          }
          await g.exportTasks(tasks);
        }}
      >
        Закончить прогон
      </B>
    </>
  );
}
export function Pult({ input, idea, onFinished }: { input: Inputs; idea: ReactNode; onFinished: () => void }) {
  const g = useGame(input),
    s = g.session;
  const [param, params] = useSearchParams();
  const { ready, live, test, prep, open } = g;
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key !== "/" ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        !ready ||
        g.tool ||
        g.paused ||
        g.held ||
        document.querySelector("[role=dialog]") ||
        (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input,textarea,select")))
      )
        return;
      e.preventDefault();
      open("Мир");
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [open, ready, g.paused, g.tool, g.held]);

  const code = useSessionSystemCode(s.id),
    litm = code === "litm",
    combat = useCombatModeOpen(s.id, !!s.combat_active);
  const battle = g.live && !g.test && combat;
  const close = () => g.open("");
  useEffect(() => {
    if (!ready) return;
    if (param.has("trial") || param.has("finish") || param.has("start")) {
      if(param.has("start")&&prep)open("Перед началом");
      if (param.has("trial") && prep) open("Пробный прогон");
      if (param.has("finish") && live && !test) open("Завершение");
      const p = new URLSearchParams(param);
      p.delete("start");
      p.delete("trial");
      p.delete("finish");
      params(p, { replace: true });
    }
  }, [param, params, ready, live, test, prep, open]);
  if (g.loadError && !g.ready) return <p role="alert">{g.loadError}</p>;
  if (!g.ready) return <p>Открываем пульт…</p>;
  if (s.live_mode === "rehearsal")
    return (
      <div className="card">
        Остался незавершённый прогон прежней версии. Восстановите снимок перед началом нового.
        <SessionLiveControls session={s} />
      </div>
    );
  const finish = (
    <SessionLiveControls
      session={s}
      onFinished={() => {
        close();
        setCombatModeOpen(s.id, false);
        onFinished();
      }}
    />
  );
  const tool = g.tool,
    paused = g.paused,
    header = g.test
      ? "Прогон"
      : g.held
        ? "Итоги"
        : paused
          ? g.state.suspended
            ? "Отложена"
            : "Перерыв"
          : g.live
            ? "Игра идёт"
            : "Подготовка";
  const err = g.error && (
    <div role="alert" className="error-banner">
      {g.error} <B onClick={() => g.setError("")}>Закрыть</B>
    </div>
  );
  return (
    <div className="pwork proot">
      <nav className="ptabs">
        <Link to={g.base}>Пульт · {s.session_number ? "№" + s.session_number : s.date}</Link>
        {!g.held &&
          !paused &&
          ["Ведение", "Холст", "Панели"].map((t) => (
            <button
              key={t}
              aria-pressed={g.tab === t && !battle}
              onClick={() => {
                if (battle) setCombatModeOpen(s.id, false);
                g.view(t);
              }}
            >
              {t}
            </button>
          ))}
        {!g.held && !paused && (
          <B title="Инструменты" onClick={() => g.open("Инструменты")}>
            •••
          </B>
        )}
      </nav>
      <div className="pbar">
        <strong>● {header}</strong>
        {g.start > 0 && !g.prep && <Timer g={g} />}
        {!g.test && !g.held && !paused ? (
          <SessionTimeStrip session={s} settingId={g.campaign.setting_id} campaignId={g.campaign.id} />
        ) : null}
        <span>
          {g.campaign.name} · {g.campaign.system_name || s.date}
        </span>
        {g.prep && (
          <>
            <B onClick={() => g.open("Пробный прогон")}>Прогон</B>
            <B primary onClick={() => g.open("Перед началом")}>
              Начать игру
            </B>
          </>
        )}
        {g.live && (
          <>
            {g.test ? (
              <>
                <B onClick={g.savePoint}>Сохранить точку</B>
                <B disabled={!g.canRestore} onClick={g.restore}>
                  Восстановить
                </B>
                <B onClick={() => g.open("Конфликт")}>Вызовы</B>
              </>
            ) : (
              <B on={battle} onClick={() => setCombatModeOpen(s.id, !combat)}>
                {battle ? "Свернуть" : litm ? "Вызовы" : "Бой"}
              </B>
            )}
            <B onClick={() => g.clock("pause")}>Перерыв</B>
            <B primary onClick={() => g.open(g.test ? "Конец прогона" : "Завершение")}>
              {g.test ? "Закончить прогон" : "Завершить"}
            </B>
          </>
        )}
      </div>
      {!tool && err}
      {litm && g.live && !g.test && <LitmRibbonTarget sessionId={s.id} />}
      {g.held ? (
        <Results g={g} />
      ) : paused ? (
        <Box title={header}>
          {!g.state.suspended && <BreakTimer g={g} />}
          <h2>{g.actual?.name || g.campaign.name}</h2>
          <p>Время игры остановлено. План, текущая сцена и участники сохранены.</p>
          <B primary onClick={() => g.clock("resume")}>
            Продолжить игру
          </B>
          {!g.test && !g.state.suspended && <B onClick={() => g.clock("suspend")}>Отложить до следующего раза</B>}
          <Feed g={g} />
        </Box>
      ) : battle ? (
        litm ? (
          <LitmConflictMode
            sessionId={s.id}
            systemId={g.campaign.system_id}
            settingId={g.campaign.setting_id}
            characters={g.characters}
            union={g.union}
          />
        ) : (
          <CombatMode sessionId={s.id} />
        )
      ) : g.tab === "Холст" ? (
        <Board g={g} />
      ) : g.tab === "Панели" ? (
        <Panels g={g} idea={idea} />
      ) : g.prep && !g.preview ? (
        <Prep g={g} idea={idea} />
      ) : (
        <Desk g={g} />
      )}
      {!g.held && !paused && (
        <div className="pfoot">
          <B onClick={() => g.open("Импровизация")}>＋ Импровизация</B>
          <Note g={g} />
          {["Кости", "Мешок", "Звук", "Экран игроков"].map((n) => (
            <B key={n} onClick={() => g.open(n)}>
              {n}
            </B>
          ))}
          <B onClick={() => g.open("Инструменты")}>Ещё</B>
        </div>
      )}
      {g.flash && (
        <div className="pflash" role="status">
          {g.flash}
        </div>
      )}
      {tool && !g.held && (
        <Dialog
          title={tool}
          close={close}
          wide={["Экран игроков", "Справочник", "Расследование", "Изменить план", "Подготовка", "Карточка"].includes(
            tool,
          )}
        >
          {err}
          {tool === "Изменить план" ? (
            <Plan g={g} edit />
          ) : tool === "Пробный прогон" ? (
            <>
              <p>
                Локальная копия встречи в этой вкладке. Можно пройти сцены, проверить исходы и откатиться к сохранённой
                точке. Экран игроков и изменения кампании отключены.
              </p>
              <B primary onClick={g.begin}>
                Начать прогон
              </B>
            </>
          ) : tool === "Конец прогона" ? (
            <TestEnd g={g} />
          ) : tool === "Перед началом" ? (
            <Start g={g} close={close} />
          ) : tool === "Завершение" ? (
            <>
              <p>Сцен и эпизодов в журнале · {g.stage.journal.length + g.doc.cards.filter(c=>c.kind==="Эпизод").length}. Лента и неразобранные записи останутся в итогах.</p>
              {g.doc.conflict.map((x, i) => (
                <label key={i}>
                  <input
                    type="checkbox"
                    checked={x.carry}
                    onChange={() =>
                      g.update((d) => {
                        d.conflict[i].carry = !x.carry;
                      })
                    }
                  />{" "}
                  Перенести «{x.name}» в следующую встречу
                </label>
              ))}
              <small>Завершённая встреча откроется для просмотра. Для правок выберите «Исправить итоги».</small>
              {finish}
            </>
          ) : tool === "Состав партии" ? (
            <Party g={g} edit />
          ) : tool === "Инструменты" ? (
            <>
              {!g.test && (
                <B
                  onClick={() => {
                    window.dispatchEvent(new Event("soyman:pult-tools"));
                    close();
                  }}
                >
                  Общие панели приложения · F4
                </B>
              )}
              {[
                "Состав партии",
                "План",
                "В сцене",
                "Мир",
                "Сюжет",
                "Кости",
                "Мешок",
                "Звук",
                "Экран игроков",
                "Лента",
                "Изменения",
                "Справочник",
                "Часы и угрозы",
              ].map((t) => (
                <B key={t} onClick={() => g.open(t)}>
                  {t}
                </B>
              ))}
            </>
          ) : (
            <Widget g={g} name={tool} idea={idea} />
          )}
        </Dialog>
      )}
    </div>
  );
}
