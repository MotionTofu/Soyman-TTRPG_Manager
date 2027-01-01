import { describe, it, expect } from "vitest";
import { blank, collect, initial, match, snapshot, type Entry, type Collection } from "./model";
import { entries } from "./entries";
import type { LibraryBook } from "../../components/mastering/libraryTypes";

function material(key: string, tags: string[] = []): Entry {
  return {
    key,
    version: 1,
    name: "Заброшенная шахта",
    text: "Погоня под землёй",
    kind: "Заметка",
    scope: "campaign:4",
    fav: false,
    shelf: null,
    tags,
  };
}
describe("Библиотека", () => {
  it("различает старые источники с одинаковым номером и привязывает закладки к своей книге", () => {
    const books = ["mastering", "resource"].map(
      (t) =>
        ({
          source_type: t,
          key: t + ":1",
          source_id: 1,
          bookmarked: t === "resource",
          title: t,
          format: t === "resource" ? "pdf" : "markdown",
        }) as LibraryBook,
    );
    const all = entries(initial(), books, [], {
      meetings: [],
      notes: [
        { id: "pdf:1", source: "resource:1", page: 12, quote: "Цитата", body: "Мысль" },
        { id: "article:1", source: "mastering:1", page: null, quote: "", body: "Личное" },
      ],
    });
    expect(all.map((x) => x.key)).toEqual(["mastering:1", "resource:1", "pdf:1", "article:1"]);
    expect(all[1].fav).toBe(true);
    expect(all[2]).toMatchObject({ source: "resource:1", page: 12, text: "Цитата", comment: "Мысль" });
    expect(all[3]).toMatchObject({ source: "mastering:1", text: "Личное" });
  });
  it("собирает смешанные подборки по тегам с сохранением ручного порядка и исключений", () => {
    const c: Collection = {
      id: "one",
      name: "Поиск",
      mode: "Смешанная",
      filter: { ...blank(), q: '#петля "под землей" -море' },
      ids: ["b", "a"],
      exclude: ["c"],
      done: [],
      comments: {},
      sections: [],
      section: {},
    };
    expect(
      collect(
        c,
        ["a", "b", "c", "d"].map((k) => material(k, ["петля"])),
      ),
    ).toEqual(["b", "a", "d"]);
    expect(match(material("x", ["ночь"]), { ...blank(), mode: "Кроме", tags: "ночь" })).toBe(false);
  });
  it("в ссылку для встречи не входят личный комментарий и теги", () => {
    expect(snapshot({ ...material("x"), comment: "только мастер", page: 15, source: "resource:1" })).toEqual({
      version: 1,
      key: "x",
      source: "resource:1",
      page: 15,
    });
  });
});
