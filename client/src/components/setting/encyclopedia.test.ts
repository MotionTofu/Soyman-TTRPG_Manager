import { describe, expect, it } from "vitest";
import type { SettingEntry } from "../../types";
import { folderOf, questions, starter, templateOf, templates, typeOf } from "./encyclopedia";

function record(category: string, fields: Record<string, string> = {}): SettingEntry {
  return { id: 1, setting_id: 1, title: "", content: "", category, fields, created_at: "", visible_to_players: 0 };
}

describe("Мир сеттинга", () => {
  it.each([
    ["world_truth", "laws"], ["capability", "laws"], ["tradition", "culture"], ["norm", "culture"],
    ["tension", "conflicts"], ["claim", "secrets"], ["diegetic_doc", "documents"],
    ["activity", "articles"], ["flow", "articles"], ["negative_space", "articles"],
  ])("показывает %s в %s без записи в базу", (type, folder) => {
    const entry = record(type);
    expect(folderOf(entry, starter).id).toBe(folder);
    expect(entry.fields).toEqual({});
    expect(typeOf(entry)).not.toBe("Без шаблона");
  });

  it("собирает записи упразднённых категорий, включая назначенные вручную", () => {
    const folders = [starter[0], { id: "local", name: "Остров", includes: ["culture", "first"] }];
    expect(folderOf(record("norm"), folders).id).toBe("local");
    expect(folderOf(record("article", { wiki_folder: "first" }), folders).id).toBe("local");
    expect(folderOf(record("norm", { wiki_folder: "articles" }), folders).id).toBe("articles");
  });

  it("сохраняет различие между доступом к способности и источником знаний", () => {
    const {previous, context} = questions("capability", { access: "Школа", knowledge_access: "Учитель" });
    expect(previous.map(f => f.key)).toContain("access");
    expect(context.map(f => f.key)).toContain("knowledge_access");
  });

  it("смена шаблона не скрывает заполненные поля и прежний тип", () => {
    const entry = record("flow", { wiki_template: "secret", law_effect: "Темнота", resource: "Уголь" });
    expect(templateOf(entry.fields).name).toBe("Тайна и слух");
    expect(typeOf(entry)).toContain("Поток");
    expect(questions(entry.category,entry.fields).previous.map(f => f.key)).toEqual(expect.arrayContaining(["law_effect","resource"]));
  });

  it("предлагает свободную запись и шесть шаблонов с двумя деталями", () => {
    expect(templates.map(t => t.id)).toEqual(["free", "law", "custom", "conflict", "secret", "phenomenon", "doc"]);
    expect(templates.map(t => t.questions.length)).toEqual([0,2,2,2,2,2,2]);
    expect(questions("tradition", {}).previous).toEqual([]);
  });

  it.each([
    ["skill", "law", "Способность", "skill_cost"],
    ["supply", "free", "Поток", "supply_start"],
  ])("подбирает замену %s без изменения исходных данных", (wiki_template, replacement, name, key) => {
    const entry = record("article", { wiki_template, [key]: "Ответ" });
    expect(templateOf(entry.fields).id).toBe(replacement);
    expect(typeOf(entry)).toContain(name);
    expect(questions(entry.category,entry.fields).previous.map(f => f.key)).toEqual([key]);
    expect(entry.fields).toEqual({ wiki_template, [key]: "Ответ" });
  });

  it("показывает каждый из 22 старых ответов ровно один раз при любом выборе шаблона", () => {
    const keys = [
      "law_conditions", "law_signs", "law_effect", "custom_people", "custom_origin", "custom_break",
      "conflict_sides", "conflict_stakes", "conflict_future", "secret_belief", "secret_rumors", "secret_truth", "secret_find",
      "doc_author", "doc_location", "doc_check", "skill_rules", "skill_cost", "skill_limits", "supply_start", "supply_path", "supply_stop",
    ];
    const fields = Object.fromEntries(keys.map(key => [key, "Ответ"]));
    for (const t of templates) {
      const {active,previous} = questions("article", { ...fields, wiki_template: t.id });
      expect([...active,...previous].map(f => f.key).filter(k => fields[k]).sort()).toEqual([...keys].sort());
    }
  });
});
