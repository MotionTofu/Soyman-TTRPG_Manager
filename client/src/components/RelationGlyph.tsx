import { glyphName } from "../typeGlyphs";
import { TypeGlyph } from "./TypeGlyph";

/** Строки списка резервируют одну колонку и для типов без собственного знака. */
export function RelationGlyph({ type, name }: { type: string; name: string }) {
  const kind = type === "line" ? "adventure" : type === "campaign_event" ? "setting_event" : type;
  if (glyphName(kind)) return <TypeGlyph type={kind} />;
  return <span aria-hidden="true">{Array.from(name.trim())[0]?.toLocaleUpperCase("ru") ?? "·"}</span>;
}
