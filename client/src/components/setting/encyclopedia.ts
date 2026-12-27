import type { SettingEntry, WorldFolder } from "../../types";
import { ATLAS_CONTEXT_FIELDS, ENTRY_TYPE, entryLine, type EntryField } from "../../settingWorld";

export const starter: WorldFolder[] = [
  { id: "articles", name: "Статьи" },
  { id: "laws", name: "Законы мира" },
  { id: "culture", name: "Культура и общество" },
  { id: "conflicts", name: "Конфликты и угрозы" },
  { id: "secrets", name: "Тайны и слухи" },
  { id: "documents", name: "Документы мира" },
];

const previous: Record<string, string> = {
  world_truth: "laws", capability: "laws", tradition: "culture", norm: "culture",
  tension: "conflicts", claim: "secrets", diegetic_doc: "documents",
};

export function folderOf(entry: SettingEntry | null, folders: WorldFolder[]) {
  const id = entry?.fields.wiki_folder || (entry && previous[entry.category]) || "articles";
  return folders.find(f => f.id === id || f.includes?.includes(id)) ?? folders[0];
}

function template(id: string, name: string, hint: string, fields: Record<string, string> = {}) {
  return { id, name, hint, questions: Object.entries(fields).map(([key, label]) => ({ key, label })) };
}

export const templates = [
  template("free", "Без шаблона", "Что стоит запомнить?"),
  template("law", "Закон мира", "Как это работает?", {
    law_limits: "Условия и ограничения", law_effect: "Последствия",
  }),
  template("custom", "Обычай и норма", "Как здесь принято поступать?", {
    custom_people: "Кто соблюдает", custom_break: "Что будет, если нарушить",
  }),
  template("conflict", "Конфликт и угроза", "Что происходит и кому это угрожает?", {
    conflict_stakes: "Что поставлено на кон", conflict_future: "Если никто не вмешается",
  }),
  template("secret", "Тайна и слух", "Что об этом известно или что об этом говорят?", {
    secret_truth: "Что на самом деле", secret_find: "Как это узнать",
  }),
  template("phenomenon", "Явление", "Что можно увидеть, услышать или почувствовать?", {
    phenomenon_when: "Когда проявляется", phenomenon_interaction: "Как с этим взаимодействовать",
  }),
  template("doc", "Документ", "Как звучит оригинальный текст?", {
    doc_author: "Автор и адресат", doc_location: "Где найти",
  }),
];

// Эти ответы по-прежнему можно читать и править. При смене шаблона
// не подставляем их в похожие по смыслу поля и не меняем ключи в базе.
const retiredQuestions = Object.entries({
  law_conditions: "Условия и исключения", law_signs: "Как это заметить",
  custom_origin: "Как возник", conflict_sides: "Стороны и цели",
  secret_belief: "Что принято считать правдой", secret_rumors: "Другие версии",
  doc_check: "Что можно проверить",
  skill_rules: "Условия", skill_cost: "Цена", skill_limits: "Ограничения",
  supply_start: "Источник", supply_path: "Путь и получатели", supply_stop: "Что нарушит поставки",
}).map(([key, label]) => ({ key, label }));

export function templateOf(fields: SettingEntry["fields"]) {
  const id = fields.wiki_template === "skill" ? "law" : fields.wiki_template;
  return templates.find(t => t.id === id) ?? templates[0];
}
export const titleOf = (e: SettingEntry) => e.title || e.content.split("\n")[0].slice(0, 80) || "Без названия";
export const preview = (e: SettingEntry) => entryLine(ENTRY_TYPE.get(e.category), e.fields, e.content);
export const tagsOf = (e: SettingEntry) => (e.fields.wiki_tags ?? "").split(/[,#]/).map(s => s.trim()).filter(Boolean);

export function typeOf(e: SettingEntry) {
  const retired = e.fields.wiki_template === "skill" ? "Способность" : e.fields.wiki_template === "supply" ? "Поток" : "";
  const old = ENTRY_TYPE.get(e.category)?.one ?? retired;
  const current = templateOf(e.fields);
  return old ? (current.id === "free" || old === current.name ? old : old + " · " + current.name) : current.name;
}

export function questions(category: string, fields: SettingEntry["fields"]) {
  const type = ENTRY_TYPE.get(category);
  const current = templateOf(fields);
  const earlier = templates.filter(t => t !== current).flatMap(t => t.questions);
  const context = type?.atlas?.context ?? ATLAS_CONTEXT_FIELDS;
  const old: EntryField[] = [...(type?.fields ?? []), ...(type?.atlas?.details ?? [])];
  const unique = old.filter((f, i) => old.findIndex(g => g.key === f.key) === i && !context.some(g => g.key === f.key));
  return {
    active: current.questions,
    previous: [...earlier, ...retiredQuestions, ...unique].filter(f => f.key !== "promised" && fields[f.key] !== undefined),
    context: [{key: "wiki_context", label: "Контекст"}, ...context.filter(f => fields[f.key] !== undefined)],
  };
}

export const mentionText = (e: SettingEntry) => [e.content, ...Object.values(e.fields)].join("\n");
