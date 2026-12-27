import { CAMPAIGN_ENTITY_STATES } from "@shared/campaignWorld";
import { WORLD_GROUPS, type WorldEntity, type WorldType, type CampaignWorld } from "../../campaignWorld";
import { campaignPaths } from "../../data/campaigns";
import { useResource } from "../../data/hooks";
import { recordChains, type EntityRecord, type RecordChain } from "../../entityRecords";
import { worldPath } from "../../settingWorld";
import { stripMentions } from "../../mentions";
import type { SettingEntry } from "../../types";
import { titleOf, preview, typeOf } from "../setting/encyclopedia";

export type Kind = WorldType | "entry";
export const kinds = [...WORLD_GROUPS, { type: "entry" as const, label: "Записи мира", kind: "запись мира", path: "" }];
export type Local = { name: string; description: string; type: Kind };
export type Board = {
  revision: number;
  local: Record<number, Local>;
  entries: number[];
  pins: string[];
  links: Record<string, number[]>;
  states: Record<string, string>;
};
export type Change =
  | { kind: "local"; id?: number; card: Local }
  | { kind: "entries"; ids: number[] }
  | { kind: "pins"; pins: string[] }
  | { kind: "links"; key: string; lines: number[] }
  | { kind: "state"; key: string; state: string; note: string; session: number | null };
export type Item = Local & {
  key: string;
  state: string;
  tag: string;
  native?: WorldEntity;
  entry?: SettingEntry;
  localId?: number;
  missing?: boolean;
};
export type WorldFocus = { key?: string; line?: number };
export const boardPath = (id: number) => "/campaigns/" + id + "/world-board";
export const options = (type: Kind): readonly { key: string; label: string }[] =>
  type === "entry"
    ? [
        { key: "base", label: "Без изменений" },
        { key: "detail", label: "Уточнение" },
        { key: "exception", label: "Исключение" },
        { key: "refuted", label: "Опровергнуто" },
      ]
    : CAMPAIGN_ENTITY_STATES[type];
export const stateName = (item: Item) =>
  item.localId && item.state === "as_setting"
    ? "на месте"
    : (options(item.type).find((s) => s.key === item.state)?.label ?? options(item.type)[0].label);
export const toKey = (r: EntityRecord) =>
  r.owner_type === "campaign" && /^world(-state)?:/.test(r.aspect)
    ? r.aspect.slice(r.aspect.indexOf(":") + 1)
    : r.owner_type + ":" + r.owner_id;
export function extras(board: Board, articles: SettingEntry[]): Item[] {
  const map = new Map(articles.map((e) => [e.id, e]));
  return [
    ...Object.entries(board.local).map(([id, l]) => {
      const key = "local:" + id;
      return {
        ...l,
        key,
        tag: "Только в кампании",
        localId: Number(id),
        state: board.states[key] ?? options(l.type)[0].key,
      };
    }),
    ...board.entries.map((id) => {
      const key = "entry:" + id,
        entry = map.get(id);
      return {
        key,
        entry,
        type: "entry" as const,
        missing: !entry,
        name: entry ? titleOf(entry) : "Запись недоступна · №" + id,
        description: entry ? entry.content || preview(entry) : "Исходная запись отсутствует в текущем сеттинге.",
        tag: entry ? typeOf(entry) : "Без источника",
        state: board.states[key] ?? "base",
      };
    }),
  ];
}
export function useWorldObjects(id: number, setting: number | null) {
  const store = useResource<Board>(boardPath(id));
  const entities = useResource<CampaignWorld>(campaignPaths.world(id));
  const source = useResource<SettingEntry[]>(setting ? worldPath(setting) : null);
  const articles = (source.data ?? []).filter((e) => e.category !== "notes");
  const ready = !!store.data && !!entities.data && (!setting || !!source.data);
  const error = store.error || entities.error || source.error;
  const items: Item[] = (entities.data?.entities ?? []).map((o) => ({
    key: o.entity_type + ":" + o.entity_id,
    type: o.entity_type,
    name: o.name,
    description: o.description ?? (o.summary.from_setting ? o.summary.text : ""),
    native: o,
    tag: o.category || "",
    state: o.state,
  }));
  if (store.data) items.push(...extras(store.data, articles));
  return {
    items,
    articles,
    board: store.data,
    ready,
    error,
    reload: () => {
      store.reload();
      entities.reload();
      if (setting) source.reload();
    },
  };
}
export const fact = (r: EntityRecord) => r.status === "established" && r.certainty === "known";
export const criteria = [
  ["fact", "Установлено"],
  ["draft", "Черновики"],
  ["assumption", "Предположения"],
  ["rumor", "Слухи"],
  ["disputed", "Спорные сведения"],
  ["reported", "Сообщения"],
] as const;
export function testRecord(r: EntityRecord, filter: string) {
  if (!filter) return true;
  if (filter === "fact") return fact(r);
  if (filter === "draft") return r.status === "draft";
  return r.status !== "draft" && (r.status === filter || r.certainty === filter);
}
export function indexWorld(records: EntityRecord[]) {
  const chains = recordChains(records.filter((r) => r.status !== "discarded"));
  const grouped = new Map<string, RecordChain[]>();
  for (const chain of chains) {
    const key = toKey(chain.record);
    const rows = grouped.get(key) ?? [];
    rows.push(chain);
    grouped.set(key, rows);
  }
  return {
    chains,
    rows: (o: Item) => grouped.get(o.key) ?? [],
    current: (o: Item) => grouped.get(o.key)?.find((x) => fact(x.record))?.record,
  };
}
export const includesText = (q: string, ...fields: string[]) =>
  stripMentions(fields.join(" ")).toLocaleLowerCase("ru").includes(q.trim().toLocaleLowerCase("ru"));
