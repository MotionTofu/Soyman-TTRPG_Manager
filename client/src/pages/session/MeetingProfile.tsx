import { LinkedMedia } from "../../media/LinkedMedia";
import { PlayerPreview } from "./Participant";
import { useState, type ReactNode, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { EntityPage } from "../../components/EntityPage";
import { Modal } from "../../components/Modal";
import { SessionBoardLink } from "../../components/canvasStudio/SessionBoardLink";
import { covers } from "../../components/canvasStudio/covers";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { useTabState } from "../../hooks/useTabState";
import { useResource } from "../../data/hooks";
import { sessionPaths } from "../../data/sessions";
import { campaignPaths } from "../../data/campaigns";
import { formatDateKeyRu, toLocalDateKey } from "../../utils/date";
import { isAtTable } from "../../characterStatus";
import { sessionLabel } from "../../sessionLabel";
import type {
  CampaignDetail,
  Character,
  PaymentType,
  SessionDetail,
  SessionReport,
  SessionSummary,
  SessionUnionRow,
} from "../../types";
import { useGame, elapsed, localCard, type Game, type State } from "../pult/game";
import { Tasks } from "../pult/common";
import { useCarry, useProfile, rows, previous, asLines, type Context, type Envelope } from "./profile";
import { MeetingPlan } from "./Plan";
import { Materials } from "./Materials";
import { Results } from "./Results";
import { Organization } from "./Organization";
import { NewMeeting } from "./NewMeeting";
import "./profile.css";

export interface Tools {
  session: SessionDetail;
  campaign: CampaignDetail;
  list: SessionSummary[];
  characters: Character[];
  report: SessionReport | null;
  dates: ReactNode;
  worldLabel?: string | null;
  secrets: ReactNode;
  media: ReactNode;
  cheats: ReactNode;
  resources: ReactNode;
  rateField: ReactNode;
  payment: (value: "" | PaymentType) => void;
  archive: () => void;
  outcome: () => void;
  outcomeModal: ReactNode;
}
const tabs = ["Обзор", "План", "Итоги", "Материалы"] as const;
const aliases = { Подготовка: "План", Ресурсы: "Материалы", Резюме: "Итоги" } as const;
function Duration({ g }: { g: Game }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (g.live) {
      const id = setInterval(() => tick(Date.now()), 1000);
      return () => clearInterval(id);
    }
  }, [g.live]);
  const t = Math.floor(elapsed(g.start, now, g.state) / 1000);
  return (
    <span>
      {[Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map((n) => String(n).padStart(2, "0")).join(":")}
    </span>
  );
}

export function MeetingProfile(tools: Tools) {
  const { session: s, campaign: c, characters, list } = tools,
    id = s.id;
  const [tab, pick] = useTabState<(typeof tabs)[number]>(tabs, "Обзор", aliases);
  const [params, setParams] = useSearchParams();
  const [current, setCurrent] = useState("");
  const panel = params.has("schedule") ? "Расписание" : current;
  function open(name: string) {
    if (params.has("schedule")) {
      const next = new URLSearchParams(params);
      next.delete("schedule");
      setParams(next, { replace: true });
    }
    setCurrent(name);
  }
  const [section, show] = useState("Сводка"),
    nav = useNavigate();
  const union = useResource<SessionUnionRow[]>(sessionPaths.castUnion(id));
  const g = useGame(
    { session: s, campaign: c, sessionId: id, characters: characters.filter(isAtTable), union: union.data ?? [] },
    true,
  );
  const p = useProfile(s),
    d = p.doc,
    held = s.status === "held",
    planned = s.status === "planned",
    active = g.running || !!s.live_mode;
  const art = useAuthenticatedFileUrl(c.background_image_url || c.thumbnail_image_url);
  const records = useResource<{ records: { status: string }[] }>(campaignPaths.records(c.id) + "?session_id=" + id);
  const pending =
    (records.data?.records.filter((x) => x.status === "draft").length ?? 0) +
    g.doc.cards.filter((x) => !x.done && ["Мир", "Последствие", "Партия", "Сюжет"].includes(x.kind)).length;
  const state =
    s.status === "waiting"
      ? "Без даты"
      : s.status === "cancelled"
        ? "Отменена"
        : held
          ? "Состоялась"
          : g.state.suspended
            ? "Отложена"
            : g.paused
              ? "Пауза"
              : s.live_mode === "rehearsal"
                ? "Прогон"
                : active
                  ? "Идёт игра"
                  : s.date < toLocalDateKey()
                    ? "Дата прошла"
                    : "Запланирована";
  const ordered = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id),
    index = ordered.findIndex((x) => x.id === id);
  function select(t: string) {
    if (tabs.includes(t as typeof tab)) pick(t as typeof tab);
    else {
      show(t);
      pick("Итоги");
    }
  }
  const ctx: Context = { g, p, list: ordered, open, select };
  const candidates = s.attendance,
    guests = d.guests ?? [];
  const count =
    active || held
      ? candidates.filter((a) => (held ? (d.people?.[a.player_id]?.attended ?? a.attended) : a.attended)).length +
        guests.filter((a) => a.attended).length
      : candidates.filter((a) => !["Не придёт", "В резерве"].includes(d.people?.[a.player_id]?.reply ?? "")).length +
        guests.filter((a) => !["Не придёт", "В резерве"].includes(a.reply)).length;
  const people = (
    <section>
      <div className="mf-line">
        <h3>{held ? "Участники" : "За столом"}</h3>
        <button onClick={() => open("Состав")}>Состав</button>
      </div>
      {candidates.map((a) => {
        const x = d.people?.[a.player_id];
        return (
          <div className="mf-line" key={a.player_id}>
            <div>
              <strong>
                {x?.hero ||
                  characters
                    .filter((h) => h.player_id === a.player_id && isAtTable(h))
                    .map((h) => h.character_name)
                    .join(", ") ||
                  a.name}
              </strong>
              <small>
                {(x?.hero || characters.some((h) => h.player_id === a.player_id && isAtTable(h))) && a.name}
              </small>
            </div>
            <small>
              {active || held
                ? (held ? (x?.attended ?? a.attended) : a.attended)
                  ? "Присутствие ✓"
                  : "—"
                : x?.reply || "Ожидается"}
            </small>
          </div>
        );
      })}
      {guests.map((x, i) => (
        <div className="mf-line" key={i}>
          {x.name} · {x.hero}
          <small>{active || held ? (x.attended ? "Присутствие ✓" : "—") : x.reply}</small>
        </div>
      ))}
      {!count && !candidates.length && !guests.length && <p>Можно добавить гостя только на эту встречу.</p>}
    </section>
  );
  const org = (
    <section>
      <h3>Организация</h3>
      <p>{[d.format, d.place, d.message].filter(Boolean).join(" · ")}</p>
      <div className="row">
        <button onClick={() => open("Параметры")}>Параметры встречи</button>
        {c.setting_id && (
          <button onClick={() => open("В мире")}>Дата в мире · {tools.worldLabel || "не указана"}</button>
        )}
      </div>
      {d.actualMinutes != null && <small>Игровое время · {d.actualMinutes} мин</small>}
      {d.external && <small>Расчёты вне приложения</small>}
    </section>
  );
  const tasks = (
    <section>
      <div className="mf-line">
        <h3>К подготовке</h3>
        <button onClick={() => open("Задача")}>＋ Задача</button>
      </div>
      <Tasks g={g} />
      <Link to={"/campaigns/" + c.id + "?tab=Мастерская"}>Мастерская кампании →</Link>
    </section>
  );
  const side = (
    <>
      {people}
      {!!d.focus?.length && (
        <section>
          <h3>В центре внимания</h3>
          {d.focus.map((n, i) => (
            <div key={i}>{n}</div>
          ))}
          <Link to={"/campaigns/" + c.id + "?tab=Сюжет"}>Сюжет →</Link>
        </section>
      )}
      {!held && tasks}
      {org}
    </>
  );
  const live = () => nav(g.base + "/live");
  const layout = rows(g),
    main = layout.filter((x) => !x.reserve);
  const ready = g.ready && !!p.query.data;
  const title = sessionLabel(s);
  const error = p.error || g.error;
  // инлайн-стиль намеренно — обложка конкретной кампании по авторизованной ссылке
  const head = (
    <div
      className="mf-cover"
      style={{
        backgroundImage:
          'linear-gradient(90deg,rgba(0,14,14,.91),rgba(6,24,24,.25)),linear-gradient(0deg,rgba(0,14,14,.65),transparent 75%),url("' +
          (art || covers[c.id % 5]) +
          '")',
      }}
    >
      <div className="mf-line">
        <div className="row">
          <Link to={"/campaigns/" + c.id}>{c.name}</Link>
          <select aria-label="Выбрать встречу" value={s.id} onChange={(e) => nav("/sessions/" + e.target.value)}>
            {ordered.map((a) => (
              <option key={a.id} value={a.id}>
                {a.status === "waiting"
                  ? "Без даты"
                  : a.status === "cancelled"
                    ? "Отмена"
                    : "№" + (a.session_number ?? "—")}{" "}
                · {a.title || a.date}
              </option>
            ))}
          </select>
        </div>
        <div className="row">
          <strong>● {state}</strong>
          {[-1, 1].map((n) => (
            <button
              key={n}
              aria-label={n === 1 ? "Следующая встреча" : "Предыдущая встреча"}
              disabled={!ordered[index + n]}
              onClick={() => nav("/sessions/" + ordered[index + n].id)}
            >
              {n === 1 ? "→" : "←"}
            </button>
          ))}
        </div>
      </div>
      <h1>
        {d.label && d.label + " · "}
        {title}
      </h1>
      <div className="mf-line">
        <div className="row">
          <button onClick={() => open("Расписание")}>
            {s.status === "waiting" ? "Назначить дату" : formatDateKeyRu(s.date) + " " + (s.start_time ?? "")}
          </button>
          {(active || held) && g.start ? (
            <Duration g={g} />
          ) : d.duration && !held ? (
            <span>{d.duration} мин</span>
          ) : null}
          <button onClick={() => open("Состав")}>
            {count} из {candidates.length + guests.length} за столом
          </button>
        </div>
        <div className="row">
          <SessionBoardLink session={s} />
          {planned && !active && <button onClick={() => nav(g.base + "/live?trial=1")}>Пробный прогон</button>}
          <button
            className="primary"
            onClick={() => (held ? select(pending ? "Изменения" : "Ход игры") : planned ? live() : open("Расписание"))}
          >
            {held
              ? pending
                ? "Разобрать итоги"
                : "Журнал встречи"
              : planned
                ? g.paused
                  ? "Продолжить игру"
                  : active
                    ? "Вернуться в Пульт"
                    : "Открыть Пульт"
                : "Восстановить"}
          </button>
        </div>
      </div>
    </div>
  );
  return (
    <EntityPage
      entityType="session"
      title={title}
      crumbs={[{ label: "Кампании", to: "/campaigns" }, { label: c.name, to: "/campaigns/" + c.id }, { label: title }]}
      paper
      hideIdent
      masthead={head}
      tabs={tabs.map((t) => ({
        id: t,
        count: t === "План" ? main.length || undefined : t === "Итоги" ? pending || undefined : undefined,
      }))}
      tab={tab}
      onTab={select}
      actions={[
        { label: "Как видит игрок", onClick: () => open("Как видит игрок") },
        { label: "Параметры встречи", onClick: () => open("Параметры") },
        { label: "Новая встреча", onClick: () => open("Новая встреча") },
        { label: "Архивировать", onClick: tools.archive, danger: true },
      ]}
    >
      <div className="mf">
        {error && <p role="alert">{error}</p>}
        {!ready ? (
          <p>{p.query.error || g.loadError || "Открываем встречу…"}</p>
        ) : (
          <>
            {tab === "Обзор" && !held && (
              <div className="mf-grid">
                <div className="mf-col">
                  {active && (
                    <section>
                      <h3>
                        {state} · {g.actual?.name || "Свободная игра"}
                      </h3>
                      <p>{d.stop}</p>
                      {g.state.events.slice(-3).map((e) => (
                        <small key={e.id}>
                          {e.kind} · {e.text}
                        </small>
                      ))}
                      <button onClick={() => select("Ход игры")}>Весь журнал →</button>
                      <div className="row">
                        <button onClick={live}>К Пульту</button>
                        {g.live && <button onClick={() => g.clock("pause")}>Пауза</button>}
                        {g.live && (
                          <button onClick={() => nav(g.base + "/live?finish=1")}>Завершить через Пульт</button>
                        )}
                      </div>
                    </section>
                  )}
                  {!planned ? (
                    <section>
                      <h3>{state}</h3>
                      <p>{d.reason} Подготовка сохранена.</p>
                      <button onClick={() => open("Расписание")}>Назначить дату</button>
                    </section>
                  ) : (
                    !active && (
                      <>
                        {s.date < toLocalDateKey() && (
                          <section>
                            <h3>Как прошла встреча?</h3>
                            <div className="row">
                              <button onClick={tools.outcome}>Состоялась</button>
                              <button onClick={() => open("Расписание")}>Перенести или отменить</button>
                            </div>
                          </section>
                        )}
                        <Previous ctx={ctx} />
                      </>
                    )
                  )}
                  <section>
                    <div className="mf-line">
                      <h3>Замысел встречи</h3>
                      <button onClick={() => open("Паспорт")}>Править</button>
                    </div>
                    <p>{s.idea_notes || "Можно начать игру без подготовки."}</p>
                    {asLines(s.passport?.questions ?? "").map((n, i) => (
                      <label className="mf-check" key={i}>
                        <input
                          type="checkbox"
                          checked={!!d.answers?.[n]}
                          onChange={(e) => p.save({ answers: { ...d.answers, [n]: e.target.checked ? "Решён" : "" } })}
                        />
                        {n}
                      </label>
                    ))}
                    {(s.passport?.player_intent || s.passport?.exit_state || d.secret) && (
                      <details>
                        <summary>Дополнения к паспорту</summary>
                        {[s.passport?.player_intent, s.passport?.exit_state, d.secret].map(
                          (x, i) => x && <p key={i}>{x}</p>,
                        )}
                      </details>
                    )}
                  </section>
                  <section>
                    <div className="mf-line">
                      <h3>План встречи</h3>
                      <button onClick={() => select("План")}>К плану →</button>
                    </div>
                    {!main.length && <p>План пока пуст. Добавьте сцену или свободный эпизод.</p>}
                    {main.map((x, i) => (
                      <div key={x.id} className="mf-line">
                        <strong>
                          {String(i + 1).padStart(2, "0")}　{x.name}
                        </strong>
                        <small>{x.kind}</small>
                      </div>
                    ))}
                    {!!(layout.length - main.length) && <small>В запасе · {layout.length - main.length}</small>}
                  </section>
                </div>
                <aside className="mf-col">{side}</aside>
              </div>
            )}
            {tab === "План" && (
              <MeetingPlan
                ctx={ctx}
                side={
                  <>
                    {tasks}
                    <Previous ctx={ctx} />
                  </>
                }
              />
            )}
            {tab === "Материалы" && <><LinkedMedia meeting={id}/><Materials ctx={ctx} tools={tools} /></>}
            {(tab === "Итоги" || (held && tab === "Обзор")) && (
              <Results
                ctx={ctx}
                tools={tools}
                side={side}
                pending={pending}
                page={tab === "Обзор" ? "Обзор" : section}
                tasks={tasks}
              />
            )}
          </>
        )}
      </div>
      {panel === "Новая встреча" ? (
        <NewMeeting campaign={c} sessions={list} initialDate={toLocalDateKey()} close={() => open("")} />
      ) : (
        panel && (
          <Modal className="mf-dialog" ariaLabel={panel} onClose={() => open("")}>
            <div className="mf">
              <h2>{panel}</h2>
              {panel === "Как видит игрок" ? (
                s.status === "waiting" ? (
                  <p>До назначения даты встреча скрыта из расписания.</p>
                ) : (
                  <>
                    <h3>
                      {s.date} · {s.title}
                    </h3>
                    <PlayerPreview pub={p.pub} />
                  </>
                )
              ) : panel === "Паспорт" ? (
                <Passport ctx={ctx} />
              ) : panel === "В мире" ? (
                tools.dates
              ) : panel === "Задача" ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const n = new FormData(e.currentTarget).get("name")?.toString().trim();
                    if (n && (await g.improv(localCard(n, "Задача")))) open("");
                  }}
                >
                  <input required name="name" />
                  <button className="primary">Добавить</button>
                </form>
              ) : (
                <Organization panel={panel} tools={tools} ctx={ctx} />
              )}
              {error && <p role="alert">{error}</p>}
            </div>
          </Modal>
        )
      )}
      {tools.outcomeModal}
    </EntityPage>
  );
}

function Passport({ ctx: { p, g, open } }: { ctx: Context }) {
  const s = g.session,
    d = p.doc;
  const [before] = useState(() => ({ s, d, put: p.put }));
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          value = (k: string) => String(f.get(k) ?? "");
        const ok = await p.run(async () => {
          await before.put({ focus: asLines(value("focus")), secret: value("secret") }, undefined, {
            idea_notes: value("idea"),
            passport: {
              ...before.s.passport,
              questions: value("questions"),
              player_intent: value("intent"),
              exit_state: value("end"),
            },
          });
        });
        if (ok) open("");
      }}
    >
      <label>
        Замысел
        <textarea name="idea" defaultValue={s.idea_notes} />
      </label>
      <label>
        В центре внимания · по строке
        <textarea name="focus" defaultValue={d.focus?.join("\n")} />
      </label>
      <label>
        Вопросы встречи
        <textarea name="questions" defaultValue={s.passport?.questions} />
      </label>
      <label>
        Намерения игроков
        <textarea name="intent" defaultValue={s.passport?.player_intent} />
      </label>
      <label>
        Возможное развитие
        <textarea name="end" defaultValue={s.passport?.exit_state} />
      </label>
      <label>
        Заметка Мастера
        <textarea name="secret" defaultValue={d.secret} />
      </label>
      <button disabled={p.busy} className="primary">
        Сохранить
      </button>
    </form>
  );
}

function Previous({ ctx: { p, g, list } }: { ctx: Context }) {
  const a = previous(g.session, list, p.doc.source);
  const path = a ? "/sessions/" + a.id : null;
  const before = useResource<Envelope>(path ? path + "/profile" : null).data?.document;
  const state = useResource<State>(path ? path + "/pult" : null).data;
  const carry = useCarry(a?.id, state);
  const options = list.filter((x) => x.status === "held" && x.id !== g.sessionId);
  const suggestions = before?.proposals?.filter((x) => !p.doc.accepted?.includes(x)) ?? [];
  return (
    <section>
      <div className="mf-line">
        <h3>{a ? "С прошлой встречи" : "С чего начинаем"}</h3>
        {a && <Link to={"/sessions/" + a.id}>{sessionLabel(a)} →</Link>}
      </div>
      <p>{state?.document.recap || a?.notes_text?.slice(-500) || a?.title || "Начните с замысла или плана встречи."}</p>
      {before?.stop && (
        <p>
          <b>Где остановились</b> · {before.stop}
        </p>
      )}
      {state?.document.next && (
        <p>
          <b>С чего начать</b> · {state.document.next}
        </p>
      )}
      {carry
        .filter((x) => !g.stage.planned.some((r) => r.id === x.id))
        .map((x) => (
          <button key={x.id} onClick={() => g.plan({ ...x, arc_name: null, arc_id: null, kind: null }, true)}>
            В план · {x.name}
          </button>
        ))}
      {suggestions.map((n) => (
        <div key={n} className="mf-line">
          {n}
          <button
            onClick={async () => {
              if (
                !g.doc.cards.some((c) => c.kind === "Сцена" && c.name === n) &&
                !(await g.improv(localCard(n, "Сцена")))
              )
                return;
              await p.save({ accepted: [...(p.doc.accepted ?? []), n] });
            }}
          >
            В план
          </button>
        </div>
      ))}
      <details>
        <summary>Источник продолжения</summary>
        <select
          aria-label="Источник продолжения"
          value={p.doc.source ?? 0}
          onChange={(e) => p.save({ source: +e.target.value })}
        >
          <option value={0}>Последняя сыгранная</option>
          <option value={-1}>Отдельная история</option>
          {options.map((x) => (
            <option key={x.id} value={x.id}>
              {sessionLabel(x)} · {x.date}
            </option>
          ))}
        </select>
      </details>
    </section>
  );
}
