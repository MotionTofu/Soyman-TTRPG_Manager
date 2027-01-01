import { Link } from "react-router-dom";
import { useState } from "react";
import { Modal } from "../../components/Modal";
import { Display, Sound } from "../pult/Panels";
import { localCard } from "../pult/game";
import { rows, unique, type Context, type Material } from "./profile";
import type { Tools } from "./MeetingProfile";

type Entry = Material & { id: string };
const empty = (id: string, name = "", kind = "Заметка", scenes: string[] = []): Entry => ({
  id,
  name,
  kind,
  scenes,
  pinned: false,
  text: "",
  ready: false,
  hidden: false,
});
export function Materials({ ctx: { g, p }, tools }: { ctx: Context; tools: Tools }) {
  const [tab, view] = useState("Под рукой"),
    [q, search] = useState(""),
    [filter, choose] = useState(""),
    [item, pick] = useState<Entry>(),
    [check, verify] = useState(false);
  const scenes = rows(g),
    saved = p.doc.materials || {},
    pub = p.pub;
  const items = new Map<string, Entry>();
  function add(x: Entry) {
    const old = saved[x.id];
    items.set(x.id, {
      ...x,
      ...old,
      name: x.name || old?.name || "",
      scenes: unique([...x.scenes, ...(old?.scenes || [])]),
    });
  }
  for (const x of g.union)
    add(
      empty(
        x.to_type + ":" + x.to_id,
        x.name,
        x.panel,
        scenes.filter((r) => x.scenes.includes(r.name)).map((r) => r.id),
      ),
    );
  for (const x of g.session.resources) add(empty("file:" + x.id, x.name, x.category || x.type));
  for (const x of g.doc.cards.filter((c) => !["Сцена", "Эпизод", "Задача"].includes(c.kind)))
    add({ ...empty("pult:" + x.id, x.name, x.kind), text: x.text });
  for (const [id, x] of Object.entries(saved)) if (!items.has(id)) items.set(id, { ...x, id });
  const all = Array.from(items.values());
  const matches = all.filter(
    (x) =>
      (x.name + " " + x.text).toLowerCase().includes(q.trim().toLowerCase()) &&
      (!filter ||
        filter === x.kind ||
        (filter === "Использованы" && x.shown) ||
        (filter === "Созданы за игрой" && x.id.startsWith("pult:"))),
  );
  const displayed = matches.filter((x) => !x.hidden);
  const kinds = unique(all.map((x) => x.kind));
  function save({ id, ...value }: Entry) {
    return p.save({ materials: { ...saved, [id]: value } });
  }
  function group(name: string, list: Entry[]) {
    if (!list.length) return null;
    return (
      <section key={name}>
        <h3>
          {name} · {list.length}
        </h3>
        <div className="mf-gallery">
          {list.map((x) => (
            <button key={x.id} onClick={() => pick(x)}>
              <small>
                {x.pinned && "★ "}
                {x.kind}
                {x.shown && " · ✓"}
              </small>
              <strong>{x.name}</strong>
              <small>{x.ready ? "Для показа" : x.text.slice(0, 90) || "Только Мастеру"}</small>
            </button>
          ))}
        </div>
      </section>
    );
  }
  const published = pub?.materials.find((x) => x.id === item?.id);
  const without = pub?.materials.filter((x) => x.id !== item?.id) ?? [];
  return (
    <div className="mf-col">
      <div className="mf-line">
        <div className="row">
          {["Под рукой", "По сценам", "По типам", "Для показа"].map((x) => (
            <button key={x} aria-pressed={x === tab} onClick={() => view(x)}>
              {x}
            </button>
          ))}
        </div>
        <div className="row">
          <Link to={"/mastering?target="+g.sessionId}>Из Библиотеки</Link>
          <button onClick={() => verify(!check)}>Проверить</button>
          <button className="primary" onClick={() => pick(empty("manual:" + localCard("", "").id))}>
            ＋ Добавить
          </button>
        </div>
      </div>
      <div className="mf-line">
        <input type="search" placeholder="Найти материал…" value={q} onChange={(e) => search(e.target.value)} />
        <select aria-label="Тип материала" value={filter} onChange={(e) => choose(e.target.value)}>
          <option value="">Все типы</option>
          {[...kinds, "Использованы", "Созданы за игрой"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      {check && (
        <section>
          <h3>Проверка материалов</h3>
          <p>
            Без привязки к сценам · {displayed.filter((x) => !x.scenes.length).length}　Скрыты ·{" "}
            {all.filter((x) => x.hidden).length}
          </p>
          {all
            .filter((x) => x.scenes.some((id) => !scenes.some((r) => r.id === id)))
            .map((x) => (
              <p key={x.id}>Сцены больше нет в плане · {x.name}</p>
            ))}
          {pub?.materials.map((x) => (
            <p key={x.id}>
              Опубликовано · {x.name}
              {!items.get(x.id)?.ready && " · проверьте доступ"}{" "}
              <button
                onClick={() =>
                  p.publish(
                    pub.recap,
                    pub.materials.filter((y) => y.id !== x.id),
                  )
                }
              >
                Снять
              </button>
            </p>
          ))}
        </section>
      )}
      <div className="mf-grid">
        <div className="mf-col">
          {tab === "По сценам" ? (
            <>
              {group(
                "Общие",
                displayed.filter((x) => !x.scenes.length),
              )}
              {scenes.map((r) => (
                <div key={r.id}>
                  {group(
                    r.name,
                    displayed.filter((x) => x.scenes.includes(r.id)),
                  )}
                </div>
              ))}
            </>
          ) : tab === "По типам" ? (
            kinds.map((k) =>
              group(
                k,
                displayed.filter((x) => x.kind === k),
              ),
            )
          ) : tab === "Для показа" ? (
            <>
              {group(
                "Разрешены к показу",
                displayed.filter((x) => x.ready),
              )}
              <section>
                <h3>Временный показ</h3>
                <p>Показ на экране не меняет публикации.</p>
                <Display g={g} />
              </section>
            </>
          ) : (
            <>
              {group(
                "Закреплено",
                displayed.filter((x) => x.pinned),
              )}
              {group(
                "Встреча",
                displayed.filter((x) => !x.pinned),
              )}
              {group(
                "Скрыто",
                matches.filter((x) => x.hidden),
              )}
            </>
          )}
          {!(tab === "Для показа" ? displayed.some((x) => x.ready) : matches.length) && (
            <p>Пока нет материалов по этим условиям.</p>
          )}
          <details>
            <summary>Файлы и ссылки</summary>
            {tools.resources}
          </details>
          {tools.media}
        </div>
        <aside className="mf-col">
          <section>
            <h3>За столом</h3>
            {tools.cheats}
            <details>
              <summary>Звук</summary>
              <Sound g={g} />
            </details>
          </section>
          {tools.secrets}
        </aside>
      </div>
      {item && (
        <Modal className="mf-dialog" ariaLabel="Материал" onClose={() => pick(undefined)}>
          <div className="mf">
            <h2>Материал встречи</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (item.name.trim() && (await save(item))) pick(undefined);
              }}
            >
              {item.library&&<Link to={"/mastering?entry="+encodeURIComponent(item.library.key)}>Открыть источник · {item.library.version?"версия "+item.library.version:"Библиотека"}</Link>}
              <label>
                Название
                <input
                  required
                  maxLength={260}
                  readOnly={!item.id.startsWith("manual:")}
                  value={item.name}
                  onChange={(e) => pick({ ...item, name: e.target.value })}
                />
              </label>
              <label>
                Тип
                <input required value={item.kind} onChange={(e) => pick({ ...item, kind: e.target.value })} />
              </label>
              <label>
                Заметка Мастера
                <textarea value={item.text} onChange={(e) => pick({ ...item, text: e.target.value })} />
              </label>
              <details>
                <summary>Привязка к сценам · {item.scenes.length}</summary>
                {scenes.map((r) => (
                  <label key={r.id}>
                    <input
                      type="checkbox"
                      checked={item.scenes.includes(r.id)}
                      onChange={(e) =>
                        pick({
                          ...item,
                          scenes: e.target.checked ? [...item.scenes, r.id] : item.scenes.filter((id) => id !== r.id),
                        })
                      }
                    />
                    {r.name}
                  </label>
                ))}
              </details>
              {(["pinned", "ready", "shown", "hidden"] as const).map((k, i) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={!!item[k]}
                    onChange={(e) => pick({ ...item, [k]: e.target.checked })}
                  />
                  {["Закрепить", "Для показа", "Использовано", "Скрыть из подборки"][i]}
                </label>
              ))}
              <button className="primary" disabled={p.busy}>
                Сохранить
              </button>
            </form>
            {pub && published && <button onClick={() => p.publish(pub.recap, without)}>Снять с публикации</button>}
            {pub && item.ready && saved[item.id]?.ready && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  if (
                    await p.publish(pub.recap, [
                      ...without,
                      { id: item.id, name: String(f.get("name")), text: String(f.get("text")) },
                    ])
                  )
                    pick(undefined);
                }}
              >
                <h3>Открытый текст игрокам</h3>
                <label>
                  Заголовок
                  <input name="name" required maxLength={260} defaultValue={published?.name} />
                </label>
                <label>
                  Текст без заметок Мастера
                  <textarea name="text" required defaultValue={published?.text} />
                </label>
                <button disabled={p.busy}>Опубликовать для игроков</button>
              </form>
            )}
            {item.ready && !saved[item.id]?.ready && (
              <p>Сначала сохраните материал. Затем его можно открыть и подготовить текст игрокам.</p>
            )}
            {p.error && <p role="alert">{p.error}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
