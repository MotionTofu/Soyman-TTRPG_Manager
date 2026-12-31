import { PrepSheetLink } from "../../components/workbooks/WorkbookCampaignViews";
import { useState, type ReactNode } from "react";
import { Modal } from "../../components/Modal";
import { SessionSceneTree } from "../../components/SessionSceneTree";
import { Board } from "../pult/Panels";
import { localCard, sceneRef } from "../pult/game";
import { asLines, layout, rows, CARD_KINDS, sceneKey, type Context, type Row } from "./profile";

export function MeetingPlan({ ctx: { g, p }, side }: { ctx: Context; side: ReactNode }) {
  const all = rows(g),
    l = layout(g.doc.marks.planLayout);
  const [panel, set] = useState(""),
    [id, pick] = useState(""),
    [kind, type] = useState("Свободный эпизод");
  const [view, show] = useState("Список");
  const item = all.find((x) => x.id === id),
    held = g.session.status === "held";
  function inspect(x: Row) {
    pick(x.id);
    g.peek(x.scene ? sceneRef(x.scene, x.name) : null);
    set("Карточка эпизода");
  }
  function editor(x?: Row) {
    pick(x?.id || "");
    type(x?.kind || "Свободный эпизод");
    set("Элемент плана");
  }
  function save(next: Row[], first = l.first) {
    return g.update((d) => {
      l.order = next.map((x) => x.id);
      l.reserve = next.filter((x) => x.reserve && !x.scene).map((x) => x.id);
      l.first = next.some((x) => x.id === first && !x.reserve) ? first : undefined;
      d.marks.order = next.flatMap((x) => (x.scene ? [x.scene] : [])).join(",");
      d.reserve = next.flatMap((x) => (x.reserve && x.scene ? [x.scene] : []));
      d.marks.planLayout = JSON.stringify(l);
      const keep = new Set(l.order);
      d.cards = d.cards.filter((c) => c.kind !== "Сцена" || keep.has(c.id));
      for (const x of next.filter((x) => !x.scene)) {
        const c = d.cards.find((r) => r.id === x.id);
        if (c) Object.assign(c, { name: x.name, text: x.note });
        else d.cards.push({ ...localCard(x.name, "Сцена", x.note), id: x.id });
      }
    });
  }
  function move(from: string, to: string) {
    const next = [...all],
      i = next.findIndex((x) => x.id === from),
      j = next.findIndex((x) => x.id === to);
    if (i < 0 || j < 0 || i === j) return;
    next[i] = { ...next[i], reserve: next[j].reserve };
    next.splice(j, 0, ...next.splice(i, 1));
    void save(next);
  }
  const played = (x: { id: string; scene?: number }) =>
    x.scene
      ? g.stage.journal.some((j) => j.scene_id === x.scene)
      : g.doc.cards.some((c) => c.kind === "Эпизод" && c.source === x.id);
  const snapshot = p.doc.snapshot;
  const initial = [
    ...(g.state.original ?? []).map((x) => ({ name: x.name, id: sceneKey(x.id), scene: x.id })),
    ...(snapshot?.local ?? []).map((x) => ({ ...x, scene: undefined })),
  ];
  const original = layout(snapshot?.extra);
  const rank = (id: string) => (original.order.includes(id) ? original.order.indexOf(id) : Infinity);
  function block(reserve: boolean) {
    const list = all.filter((x) => x.reserve === reserve);
    return (
      <section>
        <h3>
          {reserve ? "В запасе" : "Ход встречи"} · {list.length}
        </h3>
        {!list.length && (
          <p>
            {reserve
              ? "Сюда можно отложить необязательные сцены."
              : "Можно начать с одной сцены или свободного эпизода."}
          </p>
        )}
        {list.map((x, i) => (
          <div
            className="mf-item"
            key={x.id}
            draggable={!held}
            onDragStart={(e) => e.dataTransfer.setData("application/x-session-row", x.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              move(e.dataTransfer.getData("application/x-session-row"), x.id);
            }}
          >
            <div className="mf-line">
              <div>
                <small>
                  {String(i + 1).padStart(2, "0")} · {x.kind}
                  {x.mode && " · " + x.mode}
                  {x.id === l.first && " · Старт"}
                  {played(x) && " · Сыграно"}
                </small>
                <button className="mf-name" onClick={() => inspect(x)}>
                  {x.name}
                </button>
              </div>
              {!held && (
                <div className="row">
                  {[-1, 1].map((n) => (
                    <button key={n} disabled={!list[i + n]} onClick={() => move(x.id, list[i + n].id)}>
                      {n < 0 ? "↑" : "↓"}
                    </button>
                  ))}
                  <button onClick={() => editor(x)}>Править</button>
                </div>
              )}
            </div>
            {x.note && <p>{x.note}</p>}
            {x.children.map((child) => {
              const target = all.find((r) => r.id === child);
              return target && <div key={child}>↳ {target.name}</div>;
            })}
            {!held && (
              <div className="row">
                {(x.scene || x.kind === "Свободный эпизод") && !reserve && (
                  <button aria-pressed={x.id === l.first} onClick={() => save(all, x.id === l.first ? "" : x.id)}>
                    Начать здесь
                  </button>
                )}
                <button onClick={() => save(all.map((a) => (a === x ? { ...a, reserve: !reserve } : a)))}>
                  {reserve ? "В план" : "В запас"}
                </button>
              </div>
            )}
          </div>
        ))}
      </section>
    );
  }
  return (
    <div className="mf-grid">
      <div className="mf-col">
        {held ? (
          <section>
            <h3>План на старте и факт</h3>
            {!g.state.original && !snapshot && <p>Для этой встречи нет снимка на старте. Ниже сохранённый план.</p>}
            {initial
              .sort((a, b) => rank(a.id) - rank(b.id))
              .map((x) => (
                <div key={x.id} className="mf-line">
                  {x.name}
                  <small>
                    {(x.scene ? snapshot?.reserve.includes(x.scene) : original.reserve.includes(x.id))
                      ? "Запас · "
                      : ""}
                    {played(x) ? "Сыграно" : "Не сыграно"}
                  </small>
                </div>
              ))}
            <h4>По ходу игры</h4>
            {g.stage.journal.map((j) => (
              <p key={j.id}>
                {j.name}
                {!initial.some((x) => x.scene === j.scene_id) && " · вне плана"}
              </p>
            ))}
            {g.doc.cards
              .filter((c) => c.kind === "Эпизод")
              .map((c) => (
                <p key={c.id}>{c.name}</p>
              ))}
          </section>
        ) : (
          <div className="row">
            <button className="primary" onClick={() => set("Из приключения")}>
              ＋ Сцена
            </button>
            <button onClick={() => editor()}>＋ Элемент плана</button>
            <button onClick={() => set("Холст")}>Из Холста</button>
          </div>
        )}
        <div className="row">
          {["Список", "Группы", "Схема"].map((x) => (
            <button key={x} aria-pressed={x === view} onClick={() => show(x)}>
              {x}
            </button>
          ))}
        </div>
        {view === "Список" ? (
          <>
            {block(false)}
            {block(true)}
          </>
        ) : (
          <section className={view === "Схема" ? "mf-flow" : ""}>
            {all
              .filter((x) => (view === "Схема" ? !x.reserve : !!x.children.length))
              .map((x) => (
                <div key={x.id} className="mf-branch">
                  <button onClick={() => inspect(x)}>
                    {x.kind} · {x.name}
                  </button>
                  {x.note && <p>{x.note}</p>}
                  {!!x.children.length && (
                    <div className="row">
                      {all
                        .filter((r) => x.children.includes(r.id))
                        .map((c) => (
                          <button key={c.id} onClick={() => inspect(c)}>
                            ↳ {c.name}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              ))}
            {view === "Группы" && !all.some((x) => x.children.length > 0) && (
              <p>Добавьте группу или развилку и отметьте связанные эпизоды.</p>
            )}
          </section>
        )}
      </div>
      <aside className="mf-col">
        <PrepSheetLink campaignId={g.campaign.id} />
        {side}
      </aside>
      {panel && (
        <Modal className="mf-dialog" onClose={() => set("")} ariaLabel={panel}>
          <div className="mf">
            <h2>{panel}</h2>
            {panel === "Карточка эпизода" && item ? (
              <div className="mf-col">
                <h3>{item.name}</h3>
                {item.note && <p>{item.note}</p>}
                {item.scene &&
                  (g.scene ? (
                    <>
                      <p>{g.scene.entryCondition}</p>
                      <p>{g.scene.summary}</p>
                      <p>{g.scene.readAloud}</p>
                      {g.scene.cast.map((x, i) => (
                        <div key={i}>
                          {x.role} · {x.name} {x.qty}
                        </div>
                      ))}
                      {g.scene.checks.map((x, i) => (
                        <details key={i}>
                          <summary>
                            {x.what} {x.dc}
                          </summary>
                          {x.outcomes.map((o, j) => (
                            <p key={j}>{o}</p>
                          ))}
                        </details>
                      ))}
                      {g.scene.exits.map((x) => (
                        <div key={x.scene.id}>
                          {x.label} → {x.scene.name}
                        </div>
                      ))}
                    </>
                  ) : (
                    <p>{g.sceneError || "Открываем сцену…"}</p>
                  ))}
                {all
                  .filter((x) => item.children.includes(x.id))
                  .map((x) => (
                    <button key={x.id} onClick={() => inspect(x)}>
                      {x.name}
                    </button>
                  ))}
                {!held && <button onClick={() => editor(item)}>Править в плане</button>}
              </div>
            ) : panel === "Из приключения" ? (
              <SessionSceneTree sessionId={g.sessionId} ideaNotes={g.session.idea_notes} />
            ) : panel === "Холст" ? (
              <Board g={g} profile />
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget),
                    key = id || localCard("", "Сцена").id;
                  const info = {
                    kind,
                    note: String(f.get("note")),
                    mode: String(f.get("mode") || ""),
                    children: f.getAll("child").map(String),
                  };
                  if (!id && kind === "Свободный эпизод" && !String(f.get("name")).trim()) {
                    const batch = asLines(info.note).map((name) => ({
                      ...info,
                      name,
                      note: "",
                      id: localCard("", "").id,
                      reserve: f.has("reserve"),
                    }));
                    if (batch.length && (await save([...all, ...batch]))) set("");
                    else if (!batch.length) g.setError("Введите название или список эпизодов");
                    return;
                  }
                  l.info[key] = info;
                  const row = {
                    ...item,
                    ...info,
                    id: key,
                    name: item?.scene ? item.name : String(f.get("name")).trim(),
                    reserve: f.has("reserve"),
                  };
                  if (row.name && (await save(item ? all.map((x) => (x === item ? row : x)) : [...all, row]))) set("");
                }}
              >
                {!item?.scene && (
                  <label>
                    Вид
                    <select value={kind} onChange={(e) => type(e.target.value)}>
                      {CARD_KINDS.slice(1).map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  Название
                  <input
                    name="name"
                    required={!!item || kind !== "Свободный эпизод"}
                    maxLength={240}
                    readOnly={!!item?.scene}
                    defaultValue={item?.name}
                  />
                </label>
                <label>
                  {kind === "Развилка" ? "Условие выбора" : "Заметка к этой встрече"}
                  <textarea
                    placeholder={
                      !item && kind === "Свободный эпизод"
                        ? "Для нескольких эпизодов оставьте название пустым и перечислите их по строкам"
                        : ""
                    }
                    name="note"
                    defaultValue={item?.note}
                  />
                </label>
                {["Группа", "Развилка"].includes(kind) && (
                  <fieldset>
                    <legend>{kind === "Группа" ? "В группе" : "Варианты"}</legend>
                    <select aria-label="Порядок" name="mode" defaultValue={item?.mode}>
                      {(kind === "Группа"
                        ? ["По порядку", "В любом порядке"]
                        : ["Один вариант", "Несколько вариантов"]
                      ).map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                    {all
                      .filter((x) => x.id !== id && ["Сцена", "Свободный эпизод"].includes(x.kind))
                      .map((x) => (
                        <label key={x.id}>
                          <input
                            type="checkbox"
                            name="child"
                            value={x.id}
                            defaultChecked={item?.children.includes(x.id)}
                          />
                          {x.name}
                        </label>
                      ))}
                  </fieldset>
                )}
                <label>
                  <input type="checkbox" name="reserve" defaultChecked={item?.reserve} /> В запас
                </label>
                <div className="row">
                  <button className="primary" disabled={g.busy}>
                    Сохранить
                  </button>
                  {item && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm("Убрать из плана встречи? Исходное приключение не изменится.")) return;
                        if (
                          item.scene
                            ? await g.plan(sceneRef(item.scene, item.name), false)
                            : await save(all.filter((x) => x !== item))
                        )
                          set("");
                      }}
                    >
                      Убрать из плана
                    </button>
                  )}
                </div>
              </form>
            )}
            {g.error && <p role="alert">{g.error}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
