import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CampaignEntityState } from "@shared/campaignWorld";
import { campaignPaths } from "../../data/campaigns";
import { dataKeys } from "../../data/entities";
import { useAction, write } from "../../data/hooks";
import { lastHeldSession } from "../../entityRecords";
import { stripMentions } from "../../mentions";
import { WORLD_TYPES, useSetCampaignEntityState, type WorldType } from "../../campaignWorld";
import type { SettingEntry, SessionSummary } from "../../types";
import { Modal } from "../Modal";
import { MentionPickerModal } from "../mentions/MentionPickerModal";
import { RecordFormModal } from "../records/RecordFormModal";
import { titleOf, typeOf } from "../setting/encyclopedia";
import { WorldPicker } from "./CampaignWorldTab";
import { Meeting } from "./LineDialogs";
import { states, type Line } from "./lines";
import { boardPath, includesText, kinds, options, type Change, type Board, type Item, type Kind } from "./worldBoard";

export type Panel =
  "add" | "entry" | "local" | "native" | "create" | "pins" | "links" | "state" | "record" | "choose" | "remove";
type Props = {
  id: number;
  setting: number | null;
  sessions: SessionSummary[];
  board: Board;
  items: Item[];
  articles: SettingEntry[];
  lines: Line[];
  panel: Panel;
  item?: Item;
  close: (key?: string) => void;
};
const titles = {
  add: "Добавить объект",
  entry: "Записи мира сеттинга",
  local: "Только в кампании",
  native: "Из сеттинга",
  create: "Создать в сеттинге",
  pins: "В фокусе",
  links: "Сюжетные линии",
  state: "Состояние в кампании",
  record: "Запись",
  choose: "Объект записи",
  remove: "Убрать из кампании?",
};
export function WorldBoardDialog({ id, setting, sessions, board, items, articles, lines, panel, item, close }: Props) {
  const [initial] = useState(board);
  const [view, show] = useState(panel);
  const [selected, pick] = useState(item?.key ?? "");
  const active = items.find((o) => o.key === selected);
  const [type, kind] = useState<Kind>(item?.type ?? "location");
  const [name, rename] = useState(item?.name ?? "");
  const [text, describe] = useState(panel === "local" ? (item?.description ?? "") : "");
  const [state, set] = useState(item?.state);
  const [session, meet] = useState<number | null>(
    sessions.find((s) => s.live_mode === "live")?.id ?? lastHeldSession(sessions)?.id ?? null,
  );
  const [q, search] = useState("");
  const [chosen, select] = useState<string[]>(() =>
    panel === "pins" ? initial.pins : panel === "links" && item ? (initial.links[item.key] ?? []).map(String) : [],
  );
  const [error, warn] = useState("");
  const [busy, working] = useState(false);
  const run = useAction(),
    client = useQueryClient(),
    changeState = useSetCampaignEntityState(id);
  const path = boardPath(id);
  const quit = () => {
    if (!busy) close();
  };
  const native = items.flatMap((o) => (o.native ? [o.native] : []));
  async function engage(type: string, n: number) {
    if (busy) return;
    working(true);
    const done = await run(() => write.post(campaignPaths.world(id), { entity_type: type, entity_id: n }), {
      affects: [{ path: campaignPaths.world(id) }, { kind: type as WorldType, id: n }],
      retry: false,
    });
    working(false);
    if (done) close(type + ":" + n);
  }
  if (view === "native" && setting)
    return <WorldPicker settingId={setting} types={WORLD_TYPES} engaged={native} onPick={engage} onClose={quit} />;
  if (view === "create" && setting)
    return (
      <MentionPickerModal
        initialQuery=""
        initialCreate
        defaultSettingId={setting}
        lockSetting
        direct
        onlyTypes={WORLD_TYPES}
        onPick={(r) => void engage(r.type, r.id)}
        onClose={quit}
      />
    );
  if (view === "record" && active)
    return (
      <RecordFormModal
        campaignId={id}
        settingId={setting}
        worldName={stripMentions(active.name)}
        ownerType={active.native?.entity_type ?? "campaign"}
        ownerId={active.native?.entity_id ?? id}
        aspect={active.native ? "note" : "world:" + active.key}
        onClose={quit}
      />
    );
  async function commit(change: Change) {
    working(true);
    const saved = await run(() => write.put<Board>(path, { revision: initial.revision, change }), {
      affects: [{ path }, { path: campaignPaths.records(id) }],
      retry: false,
    });
    working(false);
    if (!saved) {
      warn("Изменения не сохранены. Если мир изменился в другом окне, скопируйте текст и откройте форму заново.");
      void client.invalidateQueries({ queryKey: dataKeys.resource(path) });
      return;
    }
    client.setQueryData(dataKeys.resource(path), saved);
    if (change.kind === "entries") return close("entry:" + change.ids[0]);
    if (change.kind === "local")
      return close("local:" + (change.id ?? Object.keys(saved.local).find((k) => !initial.local[+k])));
    close();
  }
  async function submit() {
    if (busy) return;
    if (view === "entry") return commit({ kind: "entries", ids: chosen.map(Number) });
    if (view === "local") return commit({ kind: "local", id: item?.localId, card: { name, description: text, type } });
    if (view === "pins")
      return commit({ kind: "pins", pins: chosen.filter((k) => items.some((o) => o.key === k && !o.missing)) });
    if (!item) return;
    if (view === "links")
      return commit({
        kind: "links",
        key: item.key,
        lines: chosen.map(Number).filter((n) => lines.some((l) => l.id === n)),
      });
    if (view === "remove" && item.native) {
      working(true);
      const removed = await run(
        () => write.del(campaignPaths.world(id) + "/" + item.type + "/" + item.native!.entity_id).then(() => true),
        { affects: [{ path: campaignPaths.world(id) }, { kind: item.native.entity_type, id: item.native.entity_id }] },
      );
      working(false);
      if (removed) close("");
    }
    if (view === "state" && state) {
      if (!item.native) return commit({ kind: "state", key: item.key, state, note: text, session });
      working(true);
      const done = await changeState(item.native, state as CampaignEntityState, { note: text, session_id: session });
      working(false);
      if (done) close();
    }
  }
  const list: { key: string; label: string; hint: string }[] =
    view === "entry"
      ? articles
          .filter((e) => !board.entries.includes(e.id))
          .map((e) => ({ key: String(e.id), label: titleOf(e), hint: typeOf(e) }))
      : view === "links"
        ? lines.map((l) => ({ key: String(l.id), label: l.title, hint: states[l.status] }))
        : items
            .filter((o) => !o.missing)
            .map((o) => ({
              key: o.key,
              label: o.name,
              hint: [kinds.find((k) => k.type === o.type)!.kind, o.tag].filter(Boolean).join(" · "),
            }));
  const visible = list.filter((o) => includesText(q, o.label, o.hint));
  const title = titles[view] + (item && view !== "choose" ? " · " + stripMentions(item.name) : "");
  const disable =
    (view === "entry" && !chosen.length) ||
    (view === "local" && !name.trim()) ||
    (view === "state" && state === item?.state);
  return (
    <Modal key={view} ariaLabel={title} className="wiki-dialog" closeOnBackdropClick={false} onClose={quit}>
      <form
        className="wiki-form plot-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!disable) void submit();
        }}
      >
        <h2>{title}</h2>
        <div className="wiki-form-body">
          {view === "add" && (
            <>
              {setting && (
                <>
                  <button type="button" className="d-btn" onClick={() => show("native")}>
                    Добавить из сеттинга
                  </button>
                  <button type="button" className="d-btn" onClick={() => show("entry")}>
                    Подключить запись «Мира»
                  </button>
                </>
              )}
              <button type="button" className="d-btn d-btn--primary" onClick={() => show("local")}>
                Создать только в кампании
              </button>
              {setting ? (
                <>
                  <button type="button" className="d-btn" onClick={() => show("create")}>
                    Создать в сеттинге
                  </button>
                  <small>Новый объект сеттинга будет доступен и в других кампаниях этого мира.</small>
                </>
              ) : (
                <small>Подключить сеттинг можно на «Обзоре».</small>
              )}
            </>
          )}
          {view === "local" && (
            <>
              <label>
                Название
                <input autoFocus required value={name} onChange={(e) => rename(e.target.value)} />
              </label>
              <label>
                Вид
                <select value={type} onChange={(e) => kind(e.target.value as Kind)} disabled={!!item}>
                  {kinds.map((k) => (
                    <option key={k.type} value={k.type}>
                      {k.kind}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Описание
                <textarea rows={4} value={text} onChange={(e) => describe(e.target.value)} />
              </label>
              <small>Эта карточка доступна только Мастеру в данной кампании.</small>
            </>
          )}
          {view === "state" && item && (
            <>
              <label>
                Состояние
                <select value={state} onChange={(e) => set(e.target.value)}>
                  {options(item.type).map((s) => (
                    <option key={s.key} value={s.key}>
                      {item.localId && s.key === "as_setting" ? "на месте" : s.label}
                    </option>
                  ))}
                </select>
              </label>
              <Meeting sessions={sessions} value={session} change={meet} />
              <label>
                Что произошло?
                <textarea rows={3} value={text} onChange={(e) => describe(e.target.value)} placeholder="По желанию" />
              </label>
              <small>Изменение останется в истории этой кампании.</small>
            </>
          )}
          {view === "remove" && <p>Объект останется в сеттинге.</p>}
          {["pins", "entry", "links", "choose"].includes(view) && (
            <>
              <input
                type="search"
                aria-label="Найти"
                placeholder="Найти по названию…"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              {visible.map((x) => {
                const checked = chosen.includes(x.key);
                const caption = (
                  <span>
                    {stripMentions(x.label)} <small className="muted">{x.hint}</small>
                  </span>
                );
                return view === "choose" ? (
                  <button
                    type="button"
                    className="cw-pick"
                    key={x.key}
                    onClick={() => {
                      pick(x.key);
                      show("record");
                    }}
                  >
                    {caption}
                  </button>
                ) : (
                  <label key={x.key} className="cw-pick">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => select(checked ? chosen.filter((k) => k !== x.key) : [...chosen, x.key])}
                    />
                    {caption}
                  </label>
                );
              })}
              {!visible.length && (
                <p className="muted">
                  {q
                    ? "Ничего не найдено."
                    : view === "links"
                      ? "Сначала добавьте линию в «Сюжете»."
                      : "Нет доступных объектов."}
                </p>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
        <div className="wiki-actions">
          <button type="button" className="d-btn" onClick={quit} disabled={busy}>
            Отмена
          </button>
          {view !== "add" && view !== "choose" && (
            <button className="d-btn d-btn--primary" disabled={busy || disable}>
              {view === "remove" ? "Убрать" : view === "entry" ? "Добавить" : "Сохранить"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
