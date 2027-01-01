import {LinkedMedia} from "../../media/LinkedMedia";
import {MeetingAid} from "../library/Aid";
import {LibraryLookup} from "../library/Lookup";
import {type Envelope,sceneKey} from "../session/profile";
import { useBag, bagItemKey } from "../../bag";
import { makeBoard } from "../../components/canvasStudio/library";
import { canonical, empty, place } from "../../components/canvasStudio/model";
import type { Data } from "../../components/adventureGraph/model";
import { readResource } from "../../data/imperative";
import { localCard } from "./game";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { dataKeys } from "../../data/entities";
import { useResource, write } from "../../data/hooks";
import { sessionPaths } from "../../data/sessions";
import type { CampaignGrouped, StorySecret } from "../../types";
import { usePrompt } from "../../hooks/useConfirm";
import { randomUUID } from "../../utils/uuid";
import { SESSION_PANEL_CONTENT, type SessionPanelKey } from "../sessionLivePanels";
import { PultGrid } from "../PultGrid";
import { requestPultGridReset } from "../../pultGridReset";
import { BagRulesControl } from "../../components/BagRulesControl";
import { PresentationPanel } from "../../components/presentation/PresentationPanel";
import { Preparation } from "../../components/canvasStudio/Materials";
import { linePath, readLines, type Lines } from "../../components/campaign/lines";
import { availableBoards, boardList, type Index, type Meta } from "../../components/canvasStudio/model";
import { Workspace } from "../../components/canvasStudio/Workspace";
import "../../components/canvasStudio/studio.css";
import { useSoundEngineOptional } from "../../sound/engine";
import { B, Box, Plan, Feed, Tasks, Changes } from "./common";
import { Clocks, Scene, Investigation, Dice } from "./Scene";
import { Party, People, Improv, Context, Conflicts } from "./People";
import type { Game } from "./game";

export function Plot({ g }: { g: Game }) {
  const c = g.campaign.id;
  const lines = useResource<Lines>(linePath(c)),
    secrets = useResource<CampaignGrouped<StorySecret>>(sessionPaths.campaignSecrets(c));
  const active = readLines(lines.data, secrets.data).filter((x) => !x.status);
  return (
    <>
      {active.map((x) => (
        <details key={x.id}>
          <summary>{x.title}</summary>
          <p>{x.now}</p>
          {x.hooks?.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
        </details>
      ))}
      {!active.length && <p>Нет активных линий</p>}
      {!g.test && <Link to={"/campaigns/" + c + "?tab=Сюжет"}>Сюжет кампании ↗</Link>}
    </>
  );
}
export function Board({ g, mini = false, profile=false }: { g: Game; mini?: boolean;profile?:boolean }) {
  const [dialog, prompt] = usePrompt();
  async function create() {
    const title = await prompt("Название доски", g.session.title || g.campaign.name + " · " + g.session.date);
    if (!title?.trim()) return;
    await g.run(async () => {
      const graph = await readResource<Data>("/entity-relations/adventure-graph?campaign=" + g.campaign.id);
      const sheet = empty("Подготовка игры");
      sheet.session = g.sessionId;
      sheet.plan = g.stage.planned.map((row) => canonical("scene:" + row.id, graph));
      place(sheet, sheet.plan, {});
      const url = await makeBoard(title.trim(), "campaign:" + g.campaign.id, sheet);
      const scope = "free:" + url.split("free_id=")[1];
      select(scope);
      ix.reload();
      meta.reload();
      g.msg("Доска создана в кампании");
    });
  }
  const meta = useResource<Meta[]>("/canvas/studio/index"),
    ix = useResource<Index>("/canvas/index");
  const [selected, select] = useState(""),
    [edit, toggle] = useState(false);
  const matches = meta.data?.filter((m) => m.session === g.sessionId) ?? [];
  const catalog = ix.data && availableBoards(ix.data, boardList(ix.data), matches);
  const boards = matches.map((m) => catalog?.get(m.scope)).filter((b) => b && b.campaign === g.campaign.id);
  const board = boards.find((b) => b?.scope === (selected || g.doc.marks.board)) || boards[0];
  const rows = g.stage.planned;
  if (!mini && edit && board && ix.data && !g.test)
    return (
      <>
        <B onClick={() => toggle(false)}>К плану встречи</B>
        <Workspace
          key={board.scope}
          ix={ix.data}
          board={board}
          focus={g.actual?.id ? "s:" + g.actual.id : ""}
          initial={g.live ? "live" : "plan"}
        />
      </>
    );
  return (
    <>
      <div className="prow">
        <b>План встречи</b>
        {!mini && !g.test && (
          <>
            {!!boards.length && (
              <>
                <select aria-label="Доска" value={board?.scope} onChange={(e) => select(e.target.value)}>
                  {boards.map(
                    (b) =>
                      b && (
                        <option key={b.scope} value={b.scope}>
                          {b.name}
                        </option>
                      ),
                  )}
                </select>
                <B onClick={() => toggle(true)}>Редактор доски</B>
                {board && board.scope !== g.doc.marks.board && (
                  <B
                    onClick={() =>
                      g.update((d) => {
                        d.marks.board = board.scope;
                      })
                    }
                  >
                    Сделать основной
                  </B>
                )}
              </>
            )}
            {dialog}
            <B disabled={g.busy} onClick={create}>
              Создать доску из плана
            </B>
            <Link to="/canvas">Все доски ↗</Link>
          </>
        )}
        {!mini && !profile && <B onClick={() => g.open("Изменить план")}>Изменить план</B>}
      </div>
      {profile?<p>В редакторе доски сравните план с этой встречей и добавьте выбранные сцены.</p>:<><div className="pboard">
        {rows.map((x, i) => (
          <button
            className="pnode"
            aria-pressed={g.actual?.id === x.id}
            key={x.id}
            onClick={() => {
              g.peek(x);
              g.view("Ведение");
            }}
          >
            <small>
              {i + 1} · {x.arc_name}
            </small>
            <b>{x.name}</b>
            <small>
              {g.actual?.id === x.id
                ? "Сейчас"
                : g.stage.journal.some((y) => y.scene_id === x.id)
                  ? "Сыграно"
                  : "В плане"}
            </small>
          </button>
        ))}
        {g.doc.cards
          .filter((c) => c.kind === "Сцена")
          .map((c) => (
            <button key={c.id} className="pnode" onClick={() => g.live && g.improv(c, true)}>
              <small>На встрече</small>
              {c.name}
            </button>
          ))}
        {!rows.length && <p>Добавьте сцену из плана или начните с импровизации.</p>}
      </div>
      {!mini && (
        <div className="pcolumns">
          <Scene g={g} />
          <Box title="Встреча">
            <Feed g={g} />
          </Box>
        </div>
      )}</>}
    </>
  );
}
export function Sound({ g }: { g: Game }) {
  const sound = useSoundEngineOptional(),
    track = g.scene?.sound;
  return g.test ? (
    <p>Звук прогона отключён.</p>
  ) : (
    <>
      <p>{sound?.state.background.trackName || "Нет фоновой музыки"}</p>
      {track && <B onClick={() => sound?.sceneSet(track.id, g.shown!.name, track.name)}>{track.name}</B>}
      <B onClick={() => sound?.setSilence(!sound.state.silence)}>{sound?.state.silence ? "Вернуть звук" : "Тишина"}</B>
      <label>
        <input
          type="checkbox"
          checked={!!g.doc.marks.autoSound}
          onChange={() =>
            g.update((d) => {
              d.marks.autoSound = d.marks.autoSound ? "" : "да";
            })
          }
        />{" "}
        Переключать набор при входе в сцену
      </label>
    </>
  );
}
export function Display({ g }: { g: Game }) {
  return g.test ? (
    <p>Пробный прогон видит только Мастер.</p>
  ) : (
    <>
      <B
        onClick={() =>
          g.run(async () => {
            await write.put(g.base + "/show-state", { shown: false });
            g.refresh();
          })
        }
      >
        Скрыть показ
      </B>
      <PresentationPanel sessionId={g.sessionId} campaignId={g.campaign.id} />
    </>
  );
}
type Props = { g: Game; idea: ReactNode };
const labels = [
  "Текущая сцена",
  "Партия",
  "В сцене",
  "Часы и угрозы",
  "Лента",
  "Напоминания",
  "Расследование",
  "Карточка",
  "Сюжет",
  "Заметка",
  "План",
  "Экран игроков",
  "Быстрые действия",
  "Карта",
  "Конфликт",
  "Связи",
  "Предметы и награды",
  "Справочник",
  "Подготовка",
  "Изменения",
  "Звук",
  "Мешок",
  "Импровизация",
  "Ситуации",
  "Миниатюра холста",
];
const presets: Record<string, string[]> = {};
const titles = [
  "Универсальная",
  "Ширма Мастера",
  "Расследование",
  "Песочница",
  "Импровизация",
  "Тактическая",
  "С экраном игроков",
  "Ширма D&D",
  "Ширма LitM",
];
const sets = [
  [1, 0, 2, 5, 4, 3],
  [1, 9, 2, 17, 5, 4],
  [2, 6, 7, 15, 4, 8],
  [13, 2, 1, 3, 8, 4],
  [22, 9, 1, 12, 4, 3],
  [14, 13, 7, 3, 4, 1],
  [11, 20, 21, 0, 4, 12],
  [1, 0, 14, 12, 17, 4],
  [1, 14, 3, 23, 4, 22],
];
titles.forEach((name, i) => {
  presets[name] = sets[i].map((index) => labels[index]);
});
const native: Record<string, SessionPanelKey> = {
  Напоминания: "reminders",
  Справочник: "compendium",
  НПЦ: "plotCharacters",
  Тайны: "secrets",
  "Предметы и награды": "loot",
  Места: "locations",
  Препятствия: "obstacles",
  Листы: "roster",
  Выводы: "reveals",
};
function Bag({ g }: { g: Game }) {
  const { items } = useBag();
  return (
    <>
      <BagRulesControl />
      {items.map((item) => (
        <div className="pline" key={bagItemKey(item)}>
          <div>
            <b>{item.title}</b>
            <small>{item.subtitle}</small>
          </div>
          <B
            onClick={() =>
              g.improv(localCard(item.title, item.pdfQuote ? "Цитата" : "Предмет", item.pdfQuote ? "с. "+item.pdfQuote.page+" · "+item.pdfQuote.text : item.subtitle || "", g.visit, item.type + ":" + item.id))
            }
          >
            На встречу
          </B>
        </div>
      ))}
      {!items.length && <p>В мешке пока нет материалов.</p>}
      {g.session.resources.map((x) => (
        <p key={x.id}>{x.name}</p>
      ))}
    </>
  );
}

function Handouts({g}:{g:Game}){
 const profile=useResource<Envelope>(g.base+"/profile").data
 const materials=Object.values(profile?.document.materials??{}).filter(x=>!x.hidden&&(x.pinned||x.ready||x.scenes.includes(g.actual?.id?sceneKey(g.actual.id):g.local?.source??"")))
 return <><LinkedMedia meeting={g.sessionId} scene={g.actual?.id} readOnly={g.test}/><LibraryLookup g={g} materials={materials}/>{materials.map((x,i)=><details key={x.library?.key||i}><summary>{x.name} · {x.kind}</summary><p>{x.text}</p><MeetingAid g={g} item={x}/></details>)}
 <Link to={g.base+"?tab=Материалы"}>Материалы встречи →</Link></>
}
export function Widget({ g, name, idea }: Props & { name: string }) {
  const Native = SESSION_PANEL_CONTENT[native[name]];
  if (Native) return g.test ? <p>В прогоне доступны локальные карточки.</p> : <Native {...g} />;
  switch (name) {
    case "Текущая сцена":
      return <Scene g={g} />;
    case "Партия":
      return <Party g={g} />;
    case "В сцене":
      return <People g={g} />;
    case "Часы и угрозы":
      return <Clocks g={g} />;
    case "Лента":
      return <Feed g={g} />;
    case "Расследование":
      return (
        <>
          <Investigation g={g} />
          {!g.test && <Widget name="Тайны" g={g} idea={idea} />}
        </>
      );
    case "Карточка":
      return <Context g={g} />;
    case "Сюжет":
      return <Plot g={g} />;
    case "Заметка":
      return <Note g={g} />;
    case "План":
      return <Plan g={g} />;
    case "Экран игроков":
      return <Display g={g} />;
    case "Карта":
      return (
        <>
          <B onClick={() => g.open("Экран игроков")}>Карта на экране игроков</B>
          <Widget g={g} idea={idea} name="Места" />
        </>
      );
    case "Конфликт":
      return <Conflicts g={g} />;
    case "Связи":
      return (
        <>
          <Context g={g} />
          {!g.test && <Link to={"/graph/world?campaign_id=" + g.campaign.id}>Связи мира ↗</Link>}
        </>
      );
    case "Подготовка":
      return (
        <>
          <Tasks g={g} />
          <Handouts g={g}/>
          {!g.test && (
            <>
              {idea}
              <Preparation campaign={g.campaign.id} session={g.sessionId} title={g.session.title || g.campaign.name} />
            </>
          )}
        </>
      );
    case "Изменения":
      return <Changes g={g} />;
    case "Звук":
      return <Sound g={g} />;
    case "Мешок":
      return <Bag g={g} />;
    case "Импровизация":
      return <Improv g={g} />;
    case "Ситуации":
      return <Scene g={g} />;
    case "Миниатюра холста":
      return <Board g={g} mini />;
    case "Мир":
      return <Context g={g} list />;
    case "Кости":
      return <Dice g={g} />;
    default:
      return (
        <div className="prow">
          {["Импровизация", "Кости", "Часы и угрозы", "Мир", "Звук", "Экран игроков"].map((n) => (
            <B key={n} onClick={() => g.open(n)}>
              {n}
            </B>
          ))}
        </div>
      );
  }
}
export function Note({ g }: { g: Game }) {
  const [text, set] = useState(""),
    [kind, pick] = useState("Заметка");
  return (
    <form
      className="pnote"
      onSubmit={async (e) => {
        e.preventDefault();
        if (text.trim() && (await g.note(g.prep ? "Задача" : kind, text.trim()))) set("");
      }}
    >
      {!g.prep && (
        <select aria-label="Тип записи" value={kind} onChange={(e) => pick(e.target.value)}>
          {["Заметка", "Цитата", "Событие", "Мир", "Сюжет", "Партия", "Задача"].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      )}
      <input
        value={text}
        onChange={(e) => set(e.target.value)}
        placeholder={g.prep ? "Задача на подготовку…" : "Что произошло?"}
      />
      <B type="submit" disabled={!text.trim() || g.busy} aria-label="Записать">
        ↵
      </B>
    </form>
  );
}

function device() {
  const key = "soyman.pult.device";
  try {
    const id = localStorage.getItem(key) || randomUUID();
    localStorage.setItem(key, id);
    return id;
  } catch {
    return "default";
  }
}
type Layout = { current: string; layouts: Record<string, string[]> };
type Saved = { revision: number; document: Layout | null };
export function Panels({ g, idea }: Props) {
  const [id] = useState(device),
    path = g.path + "/settings/" + id;
  const state = useResource<Saved>(path),
    cache = useQueryClient();
  const [dialog, prompt] = usePrompt(),
    [edit, toggle] = useState(false),
    [drag, move] = useState(-1),
    [temp, sim] = useState<Layout>();
  const data = (g.test ? temp : null) ?? state.data?.document ?? { current: titles[0], layouts: {} };
  const name = g.test && data.current === "Прежняя раскладка" ? titles[0] : data.current,
    layouts = { ...presets, ...data.layouts },
    cells = layouts[name] || [];
  function save(current: string, next?: string[]) {
    const document = { current, layouts: next ? { ...data.layouts, [current]: next } : data.layouts };
    if (g.test) {
      sim(document);
      return;
    }
    g.run(async () => {
      const result = await write.put<Saved>(path, { revision: state.data?.revision ?? 0, document });
      cache.setQueryData(dataKeys.resource(path), result);
    }).then((ok) => {
      if (!ok) state.reload();
    });
  }
  function shift(i: number, j: number) {
    if (i < 0 || i === j || j < 0 || j >= cells.length) return;
    const next = [...cells];
    next.splice(j, 0, ...next.splice(i, 1));
    save(name, next);
  }
  const legacy = name === "Прежняя раскладка";
  if (state.error || !state.data) return <p>{state.error || "Открываем панели…"}</p>;
  return (
    <>
      {dialog}
      <div className="prow">
        <select aria-label="Раскладка" value={name} onChange={(e) => save(e.target.value)}>
          {Object.keys(layouts).map((x) => (
            <option key={x}>{x}</option>
          ))}
          {!g.test && <option>Прежняя раскладка</option>}
        </select>
        {legacy ? (
          <B onClick={requestPultGridReset}>Сбросить позиции</B>
        ) : (
          <>
            <B
              onClick={async () => {
                const x = (await prompt("Имя новой раскладки"))?.trim();
                if (x && !(x in layouts) && x !== "Прежняя раскладка") save(x, cells);
                else if (x) g.setError("Выберите другое имя раскладки");
              }}
            >
              Сохранить как…
            </B>
            <B on={edit} onClick={() => toggle(!edit)}>
              {edit ? "Готово" : "Настроить"}
            </B>
            {edit && (
              <select value="" aria-label="Добавить панель" onChange={(e) => save(name, [...cells, e.target.value])}>
                <option disabled value="">
                  ＋ Панель
                </option>
                {Array.from(new Set([...labels, ...Object.keys(native)])).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            )}
          </>
        )}
      </div>
      {legacy && !g.test ? (
        <div className="session-live">
          <PultGrid panelProps={g} ideaCard={idea} presentation={<Display g={g} />} />
        </div>
      ) : (
        <div className="pwidgets">
          {cells.map((cell, i) => {
            const [title, width, pin] = cell.split("|");
            return (
              <div
                key={i + cell}
                className={width === "2" ? "pwide" : ""}
                draggable={edit}
                onDragStart={() => move(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  shift(drag, i);
                  move(-1);
                }}
              >
                <Box
                  title={title}
                  action={
                    edit && (
                      <div className="prow">
                        {title === "Карточка" && (
                          <B
                            title="Закрепить карточку"
                            on={!!pin}
                            onClick={async () => {
                              const nameOfCard = pin ? "" : await prompt("Имя героя или объекта мира", g.focus);
                              if (nameOfCard !== null && nameOfCard.length <= 135)
                                save(
                                  name,
                                  cells.map((x, j) =>
                                    j === i ? [title, width || "", nameOfCard.replaceAll("|", "")].join("|") : x,
                                  ),
                                );
                            }}
                          >
                            ◎
                          </B>
                        )}
                        <B onClick={() => shift(i, i - 1)}>←</B>
                        <B onClick={() => shift(i, i + 1)}>→</B>
                        <B
                          onClick={() =>
                            save(
                              name,
                              cells.map((x, j) => (j === i ? [title, width ? "" : "2", pin || ""].join("|") : x)),
                            )
                          }
                        >
                          ↔
                        </B>
                        <B
                          onClick={() =>
                            save(
                              name,
                              cells.filter((_, j) => j !== i),
                            )
                          }
                        >
                          ×
                        </B>
                      </div>
                    )
                  }
                >
                  <Widget name={title} g={pin ? { ...g, focus: pin } : g} idea={idea} />
                </Box>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
