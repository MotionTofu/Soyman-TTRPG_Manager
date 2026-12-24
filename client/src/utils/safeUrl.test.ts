import { describe, expect, it } from "vitest";
import { safeBackgroundImage } from "./safeUrl";

describe("safeBackgroundImage", () => {
  it("сохраняет кодирование пути и параметры подписанного URL", () => {
    const url = "/files/D%26D%205.5/%D0%9C%25.png?v=7&sig=abc&exp=123";
    expect(safeBackgroundImage(url)).toBe('url("' + url + '")');
  });

  it("кодирует пробелы, скобки и Юникод рядом с готовыми escape-последовательностями", () => {
    expect(safeBackgroundImage("/files/A%20Б (🎲).png")).toBe(
      'url("/files/A%20%D0%91%20%28%F0%9F%8E%B2%29.png")',
    );
  });

  it.each([null, "", "/files/x\".png", "/files/x\\y", "/files/x\ny", "data:image/svg+xml,<svg/>", "javascript:void(0)"])(
    "отклоняет недопустимый фон %s",
    (url) => expect(safeBackgroundImage(url)).toBeUndefined(),
  );
});
