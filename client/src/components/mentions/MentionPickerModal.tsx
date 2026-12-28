import { LegacyFormActions } from "../LegacyFormActions";
import { useState } from "react";
import { useAction, useResource, write } from "../../data/hooks";
import { useSearch } from "../../data/search";
import { getCachedUser } from "../../api/currentUser";
import { Modal } from "../Modal";
import { LocationCascadePicker } from "../LocationCascadePicker";
import { ENTITY_TYPES, ENTITY_TYPE_SINGULAR } from "../../entityTypes";
import { CREATABLE_BEING_CATEGORIES } from "../../beingCategories";
import type { BeingCategory, Setting, SettingCommunity, SettingLocation } from "../../types";

const NO_SETTINGS: Setting[] = [];
const NO_LOCATIONS: SettingLocation[] = [];
const NO_COMMUNITIES: SettingCommunity[] = [];

interface PickResult {
  type: string;
  id: number;
  title: string;
}

interface SearchHit extends PickResult {
  subtitle?: string;
  context?: string;
}

// "Продвинутое упоминание": opens instead of the old inline @-dropdown.
// Search + type filter (same filter UI as the search panel) + an editable
// "как отображается" label, plus a "Создать новую сущность" flow that can
// mint a Location/Being/Community/Artifact in a chosen Setting without
// leaving the textarea. Location creation can nest under a parent location;
// Being creation can set its habitat location + faction(s) right away.
const CREATE_TYPES: { key: "location" | "being" | "community" | "artifact"; label: string }[] = [
  { key: "location", label: "Локация" },
  { key: "being", label: "Существо" },
  { key: "community", label: "Фракция (сообщество)" },
  { key: "artifact", label: "Артефакт" },
];

// Splits a list into rows of 2 for the faction/community checkbox table.
function chunkPairs<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return rows;
}

// Что игрок может упомянуть: у остального из его поиска (записи дневника)
// нет глобального ключа, и ссылка не собралась бы.
const PLAYER_MENTION_TYPES = ["being", "location", "community", "character", "compendium_entry"];

export function MentionPickerModal({
  initialQuery,
  defaultSettingId,
  onPick,
  onClose,
  heading = "Упоминание",
  direct = false,
  onlyTypes,
  allow,
  lockSetting = false,
  initialCreate = false,
  initialCreateType,
}: {
  initialQuery: string;
  defaultSettingId?: number;
  onPick: (result: PickResult) => void;
  /** Заголовок окна вне текста — например, «О ком» у узла. */
  heading?: string;
  /** Выбор сразу, без шага «Как отображается»: подпись нужна только упоминанию в тексте. */
  direct?: boolean;
  /** Только эти виды — и в поиске, и в создании («Мир кампании»: сущности сеттинга). */
  onlyTypes?: readonly string[];
  /** Что из найденного можно выбрать, например «из сеттинга кампании и ещё не задействовано». */
  allow?: (result: PickResult) => boolean;
  /** Новая сущность — только в `defaultSettingId`. */
  lockSetting?: boolean;
  /** Открыть сразу создание, например из «Новая в сеттинге». */
  initialCreate?: boolean;
  /** Предвыбранный вид; остальные разрешённые виды остаются доступны. */
  initialCreateType?: (typeof CREATE_TYPES)[number]["key"];
  onClose: () => void;
}) {
  const [query, setQuery] = useState(initialQuery);
  const typeOptions = onlyTypes ? ENTITY_TYPES.filter((t) => onlyTypes.includes(t.key)) : ENTITY_TYPES;
  const createTypes = onlyTypes ? CREATE_TYPES.filter((t) => onlyTypes.includes(t.key)) : CREATE_TYPES;
  const [activeTypes, setActiveTypes] = useState<Set<string>>(() => new Set(typeOptions.map((t) => t.key)));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const types = Array.from(activeTypes).join(",");
  // Игрок ищет только открытое ему (гриллинг 2026-09-28, Q27): выданное
  // «глазом», свою партию и компендиум своей системы. Общий поиск ему закрыт
  // и выдал бы неоткрытого NPC. Создавать сущности игрок не может.
  const isPlayer = getCachedUser()?.role === "player";
  const found = useSearch<SearchHit>(
    query.trim()
      ? isPlayer
        ? `/player/search?q=${encodeURIComponent(query)}`
        : `/search?q=${encodeURIComponent(query)}&types=${types}`
      : null
  ).results;
  const results = (isPlayer ? found.filter((r) => PLAYER_MENTION_TYPES.includes(r.type)) : found).filter((r) => !allow || allow(r));
  const [selected, setSelected] = useState<PickResult | null>(null);
  const [label, setLabel] = useState("");

  const [creating, setCreating] = useState(initialCreate && !isPlayer);
  const [createSettingId, setCreateSettingId] = useState<number | "">(initialCreate ? defaultSettingId ?? "" : "");
  const [createType, setCreateType] = useState<(typeof CREATE_TYPES)[number]["key"]>(initialCreateType && createTypes.some((t) => t.key === initialCreateType) ? initialCreateType : createTypes[0]?.key ?? "location");
  const [createName, setCreateName] = useState(initialCreate ? initialQuery : "");
  const [createBusy, setCreateBusy] = useState(false);
  const run = useAction();

  // Only fetched when relevant (location parent picker / being habitat &
  // faction pickers), scoped to whichever setting is currently selected.
  const settings = useResource<Setting[]>(creating ? "/settings" : null).data ?? NO_SETTINGS;
  const createLocations =
    useResource<SettingLocation[]>(
      creating && createSettingId && (createType === "location" || createType === "being")
        ? `/setting-locations?setting_id=${createSettingId}`
        : null
    ).data ?? NO_LOCATIONS;
  const createCommunities =
    useResource<SettingCommunity[]>(
      creating && createSettingId && createType === "being" ? `/setting-communities?setting_id=${createSettingId}` : null
    ).data ?? NO_COMMUNITIES;
  const [createParentLocationId, setCreateParentLocationId] = useState<number | null>(null);
  const [createBeingLocationId, setCreateBeingLocationId] = useState<number | null>(null);
  const [createBeingCommunityIds, setCreateBeingCommunityIds] = useState<number[]>([]);
  const [createBeingCategory, setCreateBeingCategory] = useState<BeingCategory>("key_figure");

  function toggleType(key: string) {
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleBeingCommunity(id: number) {
    setCreateBeingCommunityIds((prev) =>
      prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]
    );
  }

  function choose(result: PickResult) {
    if (direct) return onPick(result);
    setSelected(result);
    setLabel(result.title);
  }

  function openCreate() {
    setCreateSettingId(defaultSettingId ?? "");
    setCreateName(query);
    setCreateParentLocationId(null);
    setCreateBeingLocationId(null);
    setCreateBeingCommunityIds([]);
    setCreateBeingCategory("key_figure");
    setCreating(true);
  }

  async function createEntity() {
    if (!createSettingId || !createName.trim()) return;
    setCreateBusy(true);
    // Окно создания остаётся открытым, если не записалось; повтор создал бы
    // вторую сущность — поэтому без «Повторить».
    const created = await run(() => postEntity(), { affects: [{ kind: createType }], retry: false });
    setCreateBusy(false);
    if (!created) return;
    choose({ type: createType, id: created.id, title: created.name });
    setCreating(false);
  }

  async function postEntity(): Promise<{ id: number; name: string }> {
    let created: { id: number; name: string };
    if (createType === "artifact") {
      const form = new FormData();
      form.append("setting_id", String(createSettingId));
      form.append("name", createName.trim());
      created = await write.post<{ id: number; name: string }>("/artifacts", form);
    } else if (createType === "location") {
      created = await write.post<{ id: number; name: string }>("/setting-locations", {
        setting_id: createSettingId,
        name: createName.trim(),
        parent_id: createParentLocationId || null,
      });
    } else if (createType === "being") {
      created = await write.post<{ id: number; name: string }>("/setting-beings", {
        setting_id: createSettingId,
        name: createName.trim(),
        category: createBeingCategory,
        location_id: createBeingLocationId || null,
        community_ids: createBeingCommunityIds,
      });
    } else {
      created = await write.post<{ id: number; name: string }>("/setting-communities", {
        setting_id: createSettingId,
        name: createName.trim(),
      });
    }
    return created;
  }

  return (
    <Modal onClose={onClose} closeOnBackdropClick={false}>
      <div className="stack mention-picker-modal">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>{creating ? "Новая сущность" : heading}</h3>
          {!creating && (
            <button type="button" onClick={onClose} title="Закрыть">
              ✕
            </button>
          )}
        </div>

        {!creating ? (
          <>
            <input
              autoFocus
              placeholder="Что упоминаем…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {!isPlayer && (
            <div className="row">
              <button
                type="button"
                className={filtersOpen ? "active-sort" : ""}
                onClick={() => setFiltersOpen((v) => !v)}
              >
                Фильтры
              </button>
            </div>
            )}
            {!isPlayer && filtersOpen && (
              <>
                <div className="row">
                  <button
                    type="button"
                    onClick={() => setActiveTypes(new Set(typeOptions.map((t) => t.key)))}
                  >
                    Выбрать всё
                  </button>
                  <button type="button" onClick={() => setActiveTypes(new Set())}>
                    Сбросить фильтры
                  </button>
                </div>
                <div className="filters">
                  {typeOptions.map((t) => (
                    <label key={t.key}>
                      <input
                        type="checkbox"
                        checked={activeTypes.has(t.key)}
                        onChange={() => toggleType(t.key)}
                      />
                      {t.label}
                    </label>
                  ))}
                </div>
              </>
            )}
            <div className="stack mention-picker-results">
              {query.trim() && results.length === 0 && <span className="muted">Ничего не найдено</span>}
              {results.map((r) => (
                <div
                  key={`${r.type}:${r.id}`}
                  className={`search-result${selected?.type === r.type && selected.id === r.id ? " active-sort" : ""}`}
                  onClick={() => choose(r)}
                  style={{ cursor: "pointer" }}
                >
                  <div className="row" style={{ gap: 6, alignItems: "center" }}>
                    <div className={`entity-type-chip ${r.type}`}>{ENTITY_TYPE_SINGULAR[r.type] ?? r.type}</div>
                    {r.context && <span className="muted" style={{ fontSize: "var(--fs-meta)" }}>{r.context}</span>}
                  </div>
                  <div>{r.title}</div>
                  {r.subtitle && <div className="muted">{r.subtitle}</div>}
                </div>
              ))}
            </div>
            {!isPlayer && (
              <button type="button" onClick={openCreate} style={{ alignSelf: "flex-start" }}>
                + Создать новую сущность
              </button>
            )}
            {selected && (
              <div className="stack" style={{ borderTop: "1px solid var(--line)", paddingTop: 10 }}>
                <label>
                  Как отображается
                  <input value={label} onChange={(e) => setLabel(e.target.value)} />
                </label>
                <LegacyFormActions>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => onPick({ ...selected, title: label.trim() || selected.title })}
                  >
                    Вставить упоминание
                  </button>
                  <button type="button" onClick={() => setSelected(null)}>
                    Отмена
                  </button>
                </LegacyFormActions>
              </div>
            )}
          </>
        ) : (
          <>
            <label>
              Сеттинг
              <select
                value={createSettingId}
                disabled={lockSetting}
                onChange={(e) => setCreateSettingId(e.target.value ? Number(e.target.value) : "")}
              >
                <option value="">— выберите сеттинг —</option>
                {settings.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Тип
              <select value={createType} onChange={(e) => setCreateType(e.target.value as typeof createType)}>
                {createTypes.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Название
              <input value={createName} onChange={(e) => setCreateName(e.target.value)} />
            </label>
            {createType === "location" && createSettingId && (
              <details>
                <summary>Вложена в (необязательно)</summary>
                <LocationCascadePicker
                  locations={createLocations}
                  value={createParentLocationId}
                  onChange={setCreateParentLocationId}
                />
              </details>
            )}
            {createType === "being" && createSettingId && (
              <>
                <label>
                  Категория
                  <select
                    value={createBeingCategory}
                    onChange={(e) => setCreateBeingCategory(e.target.value as BeingCategory)}
                  >
                    {CREATABLE_BEING_CATEGORIES.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <details>
                  <summary>Место обитания (необязательно)</summary>
                  <LocationCascadePicker
                    locations={createLocations}
                    value={createBeingLocationId}
                    onChange={setCreateBeingLocationId}
                  />
                </details>
                <details>
                  <summary>Фракция / сообщество (необязательно)</summary>
                  {createCommunities.length === 0 ? (
                    <span className="muted">В сеттинге ещё нет сообществ.</span>
                  ) : (
                    <table className="mention-picker-community-table">
                      <tbody>
                        {chunkPairs(createCommunities).map((pair, i) => (
                          <tr key={i}>
                            {pair.map((c) => (
                              <td key={c.id}>
                                <label>
                                  <input
                                    type="checkbox"
                                    checked={createBeingCommunityIds.includes(c.id)}
                                    onChange={() => toggleBeingCommunity(c.id)}
                                  />
                                  {c.name}
                                </label>
                              </td>
                            ))}
                            {pair.length === 1 && <td />}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </details>
              </>
            )}
            <LegacyFormActions>
              <button
                type="button"
                className="primary"
                onClick={createEntity}
                disabled={createBusy || !createSettingId || !createName.trim()}
              >
                {createBusy ? "Создаю…" : "Создать"}
              </button>
              <button type="button" onClick={() => initialCreate ? onClose() : setCreating(false)}>
                Отмена
              </button>
            </LegacyFormActions>
          </>
        )}
      </div>
    </Modal>
  );
}
