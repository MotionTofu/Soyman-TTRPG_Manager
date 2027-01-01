import { describe, it, expect } from "vitest";
import { create, model, empty, type Catalog } from "./model";
import { projectFrame } from "./projection";

const cat: Catalog = {
  sources: [
    { kind: "image", key: "resource:1", name: "Шахта", tags: "штольня ночь", image: "/files/mine.png" },
    { kind: "audio", key: "resource:2", name: "Дождь", missing: true },
  ],
  links: [],
  meetings: [],
  scenes: [],
  projects: [],
  boards: [],
};
describe("Медиатека", () => {
  it("проекция не включает заметки, скрытые части и непоказанные слои", () => {
    const letter = { ...create("handout", "Записка"), note: "заметка Мастера", body: "Открыто", secret: "Пароль" };
    const m = model(empty(), cat);
    const publicView = projectFrame(m, letter);
    expect(publicView.text).toBe("Открыто");
    expect(JSON.stringify(publicView)).not.toContain("Пароль");
    expect(JSON.stringify(publicView)).not.toContain("заметка Мастера");
    expect(projectFrame(m, letter, "", true).text).toContain("Пароль");
    const view = create("composition", "Фон", [{ key: "resource:1", state: "Обвал", opacity: 55 }]);
    expect(projectFrame(m, view).layers).toEqual([]);
    expect(projectFrame(m, view, "Обвал").layers[0].alpha).toBe(55);
  });
  it("сохраняет положение варианта и видимость слоёв в постановке", () => {
    const doc = empty();
    const variant = { ...create("variant", "Фото", [{ key: "resource:1" }]), filter: "old", zoom: 125 };
    const scene = create("composition", "Кадр", [{ key: variant.key, x: 58, y: 12, width: 37, opacity: 60 }]);
    doc.cards = [variant, scene];
    const show = create("production", "Встреча", [{ key: scene.key, opacity: 50 }]);
    expect(projectFrame(model(doc, cat), show).layers).toEqual([
      { url: "/files/mine.png", x: 58, y: 12, width: 37, alpha: 30, filter: "old", zoom: 125 },
    ]);
  });
  it("при открытии прежнего представления оставляет выключенные слои скрытыми", () => {
    const scene = create("composition", "Место", [
      { key: "resource:1", x: 7, y: 8, width: 40, height: 25 },
      { key: "resource:1", hidden: true },
    ]);
    const view = projectFrame(model(empty(), cat), scene);
    expect(view.layers).toHaveLength(1);
    expect(view.layers[0]).toMatchObject({ x: 7, y: 8, width: 40, height: 25 });
  });
  it("учитывает исключения и ручные позиции смешанных подборок, не зацикливается", () => {
    const doc = empty();
    const a = create("collection", "Материалы"),
      b = create("collection", "Источники");
    a.items = [{ key: b.key }];
    b.items = [{ key: a.key }];
    a.mode = "mixed";
    a.query = "#штольня -день";
    doc.cards = [a, b];
    const m = model(doc, cat);
    expect(m.deps([a.key])).toEqual([a.key, b.key, "resource:1"]);
    a.exclude = ["resource:1"];
    expect(m.items(a)).toEqual([{ key: b.key }]);
  });
  it("сохраняет порядок дорожек, старые привязки и проверяет зависимости", () => {
    const doc = empty();
    const list = create("playlist", "Музыка", [{ key: "resource:2" }, { key: "resource:2" }]);
    doc.cards = [list];
    const m = model(doc, { ...cat, links: [{ key: list.key, meeting: 9, board: null, scene: null }] });
    expect(m.meeting(9)).toEqual([list.key]);
    expect(m.items(list)).toHaveLength(2);
    expect(m.issue(list.key)).toBe("Проверить состав");
    expect(m.issue("resource:999")).toBe("Нет карточки");
  });
});
