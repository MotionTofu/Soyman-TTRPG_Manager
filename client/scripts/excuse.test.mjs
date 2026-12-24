import { describe, expect, it } from "vitest";
import { excuseMarker, reasonsFor } from "./excuse.mjs";
import { frameStops, tabViolations } from "./frame-places.mjs";

describe("Метки отступлений", () => {
  const marker = excuseMarker("кегль мимо шкалы");
  const label = "кегль мимо шкалы намеренно";

  it.each([" — */", " - }", " —\r\nследующая строка", ""])(
    "пустая метка не подхватывает код или более раннюю причину (%s)",
    (ending) => {
      const text = "/* " + label + " — старая */\n/* " + label + ending + "\nfont-size";
      expect(reasonsFor(text, [{ index: text.indexOf("font-size") }], marker)).toEqual([null]);
    },
  );

  it("учитывает начало CSS-правила, порядок мест и отдельную причину для каждого", () => {
    const text = "/* " + label + " — значок */ .a { A B } /* " + label + " — печать */ .b { C }";
    const hits = ["C", "A", "B"].map((key) => ({ index: text.indexOf(key), floor: 0 }));
    expect(reasonsFor(text, hits, marker)).toEqual(["печать", "значок", null]);
    expect(reasonsFor(text, [{ ...hits[1], floor: text.indexOf(".a") }], marker)).toEqual([null]);
  });

  it("причина для вкладки карточки не распространяется на скелет списка", () => {
    const text = 'EntityPage\n// каркас в обход намеренно — лист\nuseTabState(id, "Лист");\nsearch-skeleton-pulse';
    const hits = [...frameStops(text), ...tabViolations(text)];
    expect(reasonsFor(text, hits, excuseMarker("каркас в обход"))).toEqual([null, "лист"]);
  });

  it("проверяет названия вкладок и пропускает ключи псевдонимов", () => {
    const text = 'EntityPage; const TABS = ["Изображения", {"Изображения": "Галерея"}]';
    expect(tabViolations(text).map((hit) => hit.index)).toEqual([text.indexOf('"Изображения"')]);
  });
});
