// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import type { CampaignAdventureTree, CampaignGrouped, CampaignTreeScene, StorySecret } from "../../types";
import {
  readLines,
  patchLine,
  reorder,
  selection,
  treeRows,
  historyOf,
  materials,
  type Clue,
  type Lines,
} from "./lines";

describe("Сюжетные линии", () => {
  const original = {
    own: [],
    groups: [
      {
        arc: { id: 22, name: "Шахта", is_default: 0 },
        items: [
          {
            id: 7,
            arc_id: 22,
            title: "Старая",
            kind: "thread",
            content: "Содержание",
            position: 0,
            state: { revealed: 1, note: "" },
          },
        ],
      },
    ],
  } satisfies CampaignGrouped<StorySecret>;
  function example(): Lines {
    return { entries: [{ id: -1, status: 0, title: "Новая" }], order: [], pairs: [], revision: 1 };
  }
  it("оставляет правки нити и порядок при отвязке и повторном подключении приключения", () => {
    const doc = example();
    expect(readLines(doc, original)[0]).toMatchObject({ status: 3, refs: ["a:22"] });
    patchLine(doc, { id: 7, status: 0, now: "Решение за героями" });
    reorder(doc, readLines(doc, original), -1, -1);
    expect(readLines(doc).map((x) => x.id)).toEqual([-1]);
    expect(readLines(doc, original).map((x) => x.id)).toEqual([-1, 7]);
    expect(readLines(doc, original)[1]).toMatchObject({ title: "Старая", status: 0, now: "Решение за героями" });
    expect(original.groups[0].items[0].content).toBe("Содержание");
  });
  const arc = {
    setting_id: 1,
    description: "",
    hook: "",
    recommended_level: "",
    player_count: "",
    duration: "",
    source: "",
    tags: "",
    thumbnail_image_path: null,
    is_default: 0,
    is_favorite: 0,
    position: 0,
    scene_count: 2,
    created_at: "2026-01-01",
    archived_at: null,
  };
  const tree: CampaignAdventureTree[] = [
    {
      ...arc,
      kind: "adventure",
      parent_id: null,
      id: 22,
      name: "Шахта",
      scenes: [],
      chapters: [
        {
          ...arc,
          kind: "chapter",
          parent_id: 22,
          id: 23,
          name: "Точка входа",
          scenes: [
            {
              id: 101,
              source_scene_id: 1,
              name: "Контора",
              sessions: [
                { id: 2, date: "2026-01-02", number: 1, played: true },
                { id: 3, date: "2026-01-03", number: 2, played: false },
              ],
            },
            { id: 2, name: "Колодец", sessions: [] },
          ] as CampaignTreeScene[],
        },
      ],
    },
  ];
  it("собирает путь от копии сцены без соседних сцен, в историю идёт только сыгранное", () => {
    const pool = materials(1, tree, [], [], []);
    const l = { ...readLines(example())[0], refs: ["s:1"] };
    const selected = selection(pool, l, "контора");
    expect(treeRows(pool, selected).map((m) => m.id)).toEqual([22, 23, 101]);
    expect(historyOf(l, selected)).toEqual([{ session: 2, text: "Сыграна · Контора" }]);
    expect(treeRows(pool, selection(pool, { ...l, refs: ["a:22"] })).map((x) => x.id)).toEqual([22]);
  });
  it("отличает найденную улику от раскрытой тайны, не придумывает встречу и исключает предложения", () => {
    const base: Clue = {
      id: 23,
      root_id: 4,
      node_id: 1,
      found: true,
      text: "Ведомость",
      target_type: "secret",
      target_id: 5,
      proposed: 0,
      adventure_id: 22,
      marked_session_id: null,
      target_missing: false,
      target_title: "Смена",
      position: 0,
      scene_id: 101,
      arc_id: 23,
      source_clue_id: 4,
      how: "",
    };
    const clues = [base, { ...base, id: 6, root_id: 6, proposed: 1 }];
    const pool = materials(1, tree, [], [{ id: 5, kind: "secret", title: "Смена" } as StorySecret], clues);
    const clue = pool.get("c:4")!;
    expect(clue.goal).toBe("t:5");
    expect(pool.get(clue.goal!)?.done).toBe(false);
    expect(pool.has("c:6")).toBe(false);
    expect(historyOf(readLines(example())[0], [clue])).toEqual([{ session: null, text: "Найдена · Ведомость" }]);
  });
});
