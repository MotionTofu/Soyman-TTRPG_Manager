import type { LibraryBook } from "../../components/mastering/libraryTypes";
import type { Resource } from "../../types";
import { miscKind } from "./misc";
import { split, type Card, type Desk, type Entry, type Sources } from "./model";
export function entries(state: Desk, books: LibraryBook[], resources: Resource[], sources?: Sources) {
  const result: Entry[] = [];
  function add(c: Card, extra: Partial<Entry> = {}) {
    const m = state.meta[c.key];
    result.push({ ...c, scope: "", fav: false, shelf: null, tags: [], ...extra, ...m });
  }
  const keys = new Map(books.map((b) => [b.key, b]));
  const files = new Set(books.filter((b) => b.source_type === "resource").map((b) => b.source_id));
  for (const b of books) {
    const row = b as LibraryBook & { resource_setting_id?: number; workbook_setting_id?: number };
    const setting = row.resource_setting_id || row.workbook_setting_id;
    add(
      {
        key: b.key,
        version: 0,
        name: b.title,
        text: [b.section_name, b.system_name, b.format.toUpperCase()].filter(Boolean).join(" · "),
        kind: b.format === "workbook" ? "Тетрадь" : b.format === "pdf" ? "Книга" : "Статья",
      },
      {
        book: b,
        shelf: b.shelf_id,
        fav: b.bookmarked,
        scope: setting ? "setting:" + setting : b.system_id ? "system:" + b.system_id : "",
      },
    );
  }
  for (const r of resources) {
    const kind = miscKind(r);
    if (!kind || files.has(r.id)) continue;
    add(
      {
        key: "misc:" + (r.uid || r.id),
        version: 0,
        name: r.name,
        text: r.notes || "",
        kind: { note: "Заметка", item: "Предмет", link: "Ссылка", file: "Документ" }[kind],
      },
      {
        resource: r,
        tags: split(r.tags || ""),
        scope: r.campaign_id ? "campaign:" + r.campaign_id : r.setting_id ? "setting:" + r.setting_id : "",
      },
    );
  }
  for (const n of sources?.notes || []) {
    const b = keys.get(n.source);
    if (b)
      add(
        {
          key: n.id,
          version: 0,
          name: b.title + (n.page ? " · с. " + n.page : ""),
          text: n.quote || n.body,
          comment: n.quote ? n.body : "",
          kind: n.quote ? "Цитата" : "Комментарий",
          page: n.page ?? undefined,
          source: n.source,
        },
        { origin: true },
      );
  }
  for (const c of state.cards) if (!c.archived) add(c);
  return result;
}
