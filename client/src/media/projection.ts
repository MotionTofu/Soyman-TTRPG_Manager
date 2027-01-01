import type { Card, Stored, Model } from "./model";
export type Layer = {
  url: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  alpha: number;
  filter: string;
  zoom: number;
};
export type Frame = { layers: Layer[]; title: string; text: string; paper: string; motion: boolean; effect: string };

export function projectFrame(m: Model, c: Card | Stored, state = "", reveal = false): Frame {
  // Только поля для зрителя. Ни карточка, ни заметки Мастера не покидают редактор.
  const frame: Frame = { layers: [], title: "", text: "", paper: "", motion: c.motion, effect: c.effect };
  const visited = new Set<string>();
  let steps = 0;
  function collect(node: Card | Stored, depth: number, layer?: Partial<Layer>) {
    if (++steps > 500 || depth > 8 || visited.has(node.key)) return;
    visited.add(node.key);
    if (node.kind === "handout") {
      frame.title = node.name;
      frame.text = [node.body, reveal ? node.secret : ""].filter(Boolean).join("\n\n");
      frame.paper = node.mode || "letter";
    }
    if (node.kind === "composition") {
      frame.text = node.body;
      frame.motion = node.motion;
      frame.effect = node.effect;
    }
    if ("image" in node && node.image)
      frame.layers.push({ x: 0, y: 0, width: 100, alpha: 100, filter: "", zoom: 100, ...layer, url: node.image });
    if (["production", "composition", "handout", "variant"].includes(node.kind))
      for (const item of node.items) {
        const next = m.find(item.key);
        if (!next || item.hidden || (item.state && item.state !== state)) continue;
        collect(next, depth + 1, {
          x: (layer?.x ?? 0) + ((item.x ?? 0) * (layer?.width ?? 100)) / 100,
          y: (layer?.y ?? 0) + ((item.y ?? 0) * (layer?.width ?? 100)) / 100,
          width: ((item.width ?? 100) * (layer?.width ?? 100)) / 100,
          height: item.height ?? layer?.height,
          alpha: ((item.opacity ?? 100) * (layer?.alpha ?? 100)) / 100,
          filter: node.filter || layer?.filter || "",
          zoom: (node.zoom * (layer?.zoom ?? 100)) / 100,
        });
      }
    visited.delete(node.key);
  }
  collect(c, 0);
  return frame;
}
