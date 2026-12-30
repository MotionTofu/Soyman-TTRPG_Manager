import { useState } from "react";
import { Link } from "react-router-dom";
import { MAP_VERSION_HEADER } from "@shared/maps/core";
import { useAfterWrite, useResource, write } from "../../data/hooks";
import { campaignPaths } from "../../data/campaigns";
import { useAuthenticatedFileUrl } from "../../utils/fileUrl";
import { randomUUID } from "../../utils/uuid";
import { useSoundEngineOptional } from "../../sound/engine";
import { useConfirm } from "../../hooks/useConfirm";
import type { Resource } from "../../types";
import type { EntityRecord } from "../../entityRecords";
import { useWorldObjects, indexWorld, stateName, fact } from "../campaign/worldBoard";
import { flag, rows, update, type WorkshopBook, type Row } from "../campaign/workshop";
import type { WorkbookInstance } from "../workbooks/model";
import type { Item } from "./model";
import { Dialog } from "./Controls";

export function WorldFacts({ campaign, setting, item }: { campaign: number; setting: number; item: Item }) {
  const world = useWorldObjects(campaign, setting || null);
  const records = useResource<{ records: EntityRecord[] }>(campaignPaths.records(campaign));
  const object = world.items.find((x) => x.key === item.id);
  if (world.error || records.error) return <small>{world.error || records.error}</small>;
  if (!object) return <p>{item.text}</p>;
  const chains = indexWorld(records.data?.records || []).rows(object);
  const current = chains.filter((x) => fact(x.record));
  const extra = chains.filter((x) => x.record.status === "established" && !fact(x.record));
  return (
    <>
      <h3>Сейчас в кампании</h3>
      <b>{stateName(object)}</b>
      {current.map(({ record: r }) => (
        <p key={r.id}>{r.text}</p>
      ))}
      {!current.length && <p>{object.native?.summary.text || item.text || object.description}</p>}
      {!!extra.length && (
        <details>
          <summary>Слухи и версии · {extra.length}</summary>
          {extra.map(({ record: r }) => (
            <p key={r.id}>{r.text}</p>
          ))}
        </details>
      )}
      {!!object.description && !object.localId && (
        <details>
          <summary>Из сеттинга</summary>
          <p>{object.description}</p>
        </details>
      )}
    </>
  );
}
export function FileCard({ item }: { item: Item }) {
  const r = useResource<Resource>(item.type === "resource" ? "/resources/" + item.ref : null);
  const t = useResource<{ thumbnail: string | null }>(item.type === "map" ? "/maps/" + item.ref + "/thumbnail" : null, {
    headers: { [MAP_VERSION_HEADER]: "6" },
  });
  const data = r.data,
    image = useAuthenticatedFileUrl(data?.category === "image" ? data.file_url : null);
  const [preview, open] = useState(false);
  const url = image || t.data?.thumbnail || item.image;
  const route =
    data?.category === "pdf"
      ? "/resources/" + data.id + "/read"
      : data?.type === "markdown"
        ? "/resources/" + data.id + "/markdown-file"
        : data?.uid
          ? "/resources/link/" + data.uid
          : "";
  if (r.error || t.error) return <p>{r.error || t.error}</p>;
  return (
    <>
      {url && (
        <button className="cs-media" onClick={() => open(true)}>
          <img alt={item.name} src={url} />
          Предпросмотр
        </button>
      )}
      {preview && (
        <Dialog title={item.name} close={() => open(false)}>
          <img className="cs-preview" src={url} alt={item.name} />
        </Dialog>
      )}
      {data?.notes && <p>{data.notes}</p>}
      {route && (
        <Link className="d-btn" to={route}>
          Открыть документ ↗
        </Link>
      )}
    </>
  );
}
export function SoundCard({ item }: { item: Item }) {
  const sound = useSoundEngineOptional();
  const [started, play] = useState(false);
  if (!sound || !item.ref) return null;
  return (
    <button
      className="d-btn"
      onClick={() => {
        if (started) sound.revertSceneSet();
        else sound.sceneSet(item.ref!, "Холст", item.name);
        play(!started);
      }}
    >
      {started ? "Вернуть прежний звук" : "Включить атмосферу"}
    </button>
  );
}
export function Preparation({ campaign, session, title }: { campaign: number; session: number | null; title: string }) {
  const notify = useAfterWrite();
  const list = useResource<WorkshopBook[]>("/workbooks/instances?project_type=campaign&project_id=" + campaign);
  const book = list.data?.find((b) => b.workshop);
  const instance = useResource<WorkbookInstance>(book ? "/workbooks/instances/" + book.id : null);
  const [text, set] = useState("Подготовить · " + title),
    [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const doc = instance.data,
    tasks = rows(doc?.answers ?? {}, "tasks").filter((r) =>
      session ? Number(r.session) === session : !r.session && !r.due,
    );
  async function save(task: Row, creating = false) {
    if (busy || list.loading || list.error || instance.loading || instance.error || (book && !doc)) return;
    wait(true);
    fail("");
    try {
      const answers = update(doc?.answers ?? {}, "tasks", task);
      if (doc) await write.put("/workbooks/instances/" + doc.id, { answers, revision: doc.revision });
      else await write.post("/workbooks/projects/campaign/" + campaign + "/workshop", { answers });
      if (creating) set("");
      notify([{ path: "/workbooks" }]);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <h3>Мастерская · {session ? "к встрече" : "без срока"}</h3>
      {tasks.map((r) => (
        <label key={r._id}>
          <input
            type="checkbox"
            checked={!!r.done}
            disabled={busy}
            onChange={() => save({ ...r, done: flag(!r.done) })}
          />
          {r.title}
        </label>
      ))}
      <input aria-label="Задача для Мастерской" value={text} onChange={(e) => set(e.target.value)} />
      <button
        className="d-btn"
        disabled={busy || !text.trim() || !!list.error || !!instance.error || list.loading || instance.loading}
        onClick={() => save({ _id: randomUUID(), title: text.trim(), session: session ? String(session) : "" }, true)}
      >
        Добавить в Мастерскую
      </button>
      {(list.error || instance.error || error) && (
        <p className="error-banner">{list.error || instance.error || error}</p>
      )}
      <Link to={"/campaigns/" + campaign + "?tab=Мастерская"}>Открыть Мастерскую ↗</Link>
    </>
  );
}
export function Knowledge({ item, campaign, session }: { item: Item; campaign: number; session: number | null }) {
  const [dialog, confirm] = useConfirm(),
    notify = useAfterWrite();
  const [error, fail] = useState(""),
    [busy, wait] = useState(false);
  const clue = item.type === "c",
    marked = clue ? item.status === "Найдена" : item.status === "Раскрыта";
  const label = clue
    ? marked
      ? "Снять отметку о находке"
      : "Отметить находку в кампании"
    : marked
      ? "Скрыть публикацию"
      : "Опубликовать тайну игрокам";
  async function mark() {
    if (
      !(await confirm({
        title: label,
        message:
          (!clue && !marked ? "Текст тайны может стать виден игрокам. " : "") +
          "Изменить отметку «" +
          item.name +
          "» в этой кампании?",
        confirmLabel: label,
      }))
    )
      return;
    wait(true);
    fail("");
    try {
      await write.put("/story/" + (clue ? "clues" : "secrets") + "/" + item.ref + "/state", {
        campaign_id: campaign,
        session_id: marked ? null : session,
        [clue ? "found" : "revealed"]: !marked,
      });
      notify([
        { path: "/entity-relations/adventure-graph" },
        { path: "/story" },
        { path: "/campaigns/" + campaign },
        { path: "/sessions" },
      ]);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button className="d-btn" disabled={busy} onClick={mark}>
        {label}
      </button>
      {error && <p>{error}</p>}
      {dialog}
    </>
  );
}
