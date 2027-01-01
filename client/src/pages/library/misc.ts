import type { Resource } from "../../types";
import { guessResourceCategory } from "../../resourceCategories";
export function isMisc(type: string, category: string, attached: boolean) {
  return (
    !["pdf_notes", "markdown", "statblock_template"].includes(type) &&
    !["image", "map", "audio"].includes(category) &&
    !(attached && ["pdf", "markdown"].includes(category))
  );
}

export function miscKind(resource: Resource): "note" | "link" | "file" | "item" | null {
  const category = resource.category || guessResourceCategory(resource.file_url || resource.link_url || resource.name);
  if (!isMisc(resource.type, category, !!resource.file_path)) return null;
  if (resource.type === "item") return "item";
  if (resource.file_path || resource.type === "file") return "file";
  if (resource.link_url || category === "folder" || resource.type === "link") return "link";
  return resource.type === "note" ? "note" : "file";
}
