import { neighbours, type Edge, type View } from "./model";
export type XY = { x: number; y: number };
export type Box = XY & { w: number; h: number };
export function arrange(
  keys: string[],
  edges: Edge[],
  mode: View,
  center: string,
  width: number,
  height: number,
  positions: Record<string, XY>,
) {
  const boxes: Record<string, Box> = {};
  const narrow = width < 600 && mode !== "Путь";
  let w = Math.max(width, narrow ? 380 : 680),
    h = Math.max(height, 480);
  const put = (k: string, x: number, y: number) => {
    boxes[k] = { x, y, w: narrow ? 94 : k === center ? 172 : 158, h: narrow ? 84 : k === center ? 68 : 62 };
  };
  const near = neighbours(edges, center);
  if (mode === "Окружение" && near.length <= 8 && keys.length <= 18) {
    const children = keys.filter((k) => k !== center && !near.includes(k));
    const parent = near.find((k) =>
      children.some((c) => edges.some((e) => [e.from, e.to].includes(c) && [e.from, e.to].includes(k))),
    );
    const ring = near.filter((n) => n !== parent);
    if (parent) ring.push(parent);
    const gap = (2 * Math.PI) / Math.max(1, ring.length);
    const stage = children.length ? 480 : h;
    put(center, w / 2, stage / 2);
    ring.forEach((k, i) => {
      const angle = (i - ring.length + 1) * gap + (parent ? 0 : Math.PI / 2);
      if (narrow) {
        const slots = [
          [0.5, 0.87],
          [0.155, 0.5],
          [0.845, 0.5],
          [0.5, 0.13],
          [0.155, 0.13],
          [0.845, 0.13],
          [0.155, 0.87],
          [0.845, 0.87],
        ];
        // Раскрытая ветвь уходит вниз, иначе заполняем верхнюю часть экрана первой.
        const slot = parent ? (k === parent ? 0 : i + 1) : [3, 1, 2, 0, 4, 5, 6, 7][i];
        const [x, y] = slots[slot];
        put(k, w * x, stage * y);
        return;
      }
      put(k, w / 2 + Math.sin(angle) * (w / 2 - 99), stage / 2 + Math.cos(angle) * (stage / 2 - 65));
    });
    if (children.length) {
      const cols = Math.min(narrow ? 3 : 5, children.length);
      w = Math.max(w, cols * (narrow ? 120 : 186));
      children.forEach((k, i) => put(k, (((i % cols) + 0.5) * w) / cols, stage + 66 + Math.floor(i / cols) * 126));
      h = Math.max(h, stage + Math.ceil(children.length / cols) * 126);
    }
  } else if (mode === "Путь") {
    w = Math.max(width, 300);
    h = Math.max(height, keys.length * 135);
    keys.forEach((k, i) => put(k, w / 2, ((i + 0.5) * h) / keys.length));
  } else {
    const cols = Math.min(
      keys.length || 1,
      Math.max(2, Math.round(Math.sqrt(((keys.length * width) / Math.max(height, 320)) * 0.72))),
    );
    const rows = Math.ceil(keys.length / cols);
    w = Math.max(w, cols * (narrow ? 136 : 226));
    h = Math.max(h, rows * 144);
    const slots = keys.map((_, i) => ({
      x: (((i % cols) + 0.5) * w) / Math.min(cols, keys.length - Math.floor(i / cols) * cols),
      y: ((Math.floor(i / cols) + 0.5) * h) / rows,
    }));
    const scores = new Map<string, number>();
    for (const e of edges) for (const k of [e.from, e.to]) scores.set(k, 1 + (scores.get(k) ?? 0));
    const order = [...keys].sort(
      (a, b) => (b === center ? Infinity : (scores.get(b) ?? 0)) - (a === center ? Infinity : (scores.get(a) ?? 0)),
    );
    for (const k of order) {
      const anchors = neighbours(edges, k)
        .map((n) => boxes[n])
        .filter(Boolean);
      const avg = anchors.length
        ? {
            x: anchors.reduce((n, b) => n + b.x, 0) / anchors.length,
            y: anchors.reduce((n, b) => n + b.y, 0) / anchors.length,
          }
        : { x: w / 2, y: h / 2 };
      const cost = (p: XY) => (p.x - avg.x) ** 2 + (p.y - avg.y) ** 2;
      let index = 0;
      for (let i = 1; i < slots.length; i++) if (cost(slots[i]) < cost(slots[index])) index = i;
      const p = slots.splice(index, 1)[0];
      put(k, p.x, p.y);
    }
  }
  for (const [k, p] of Object.entries(positions))
    if (boxes[k] && Number.isFinite(p?.x) && Number.isFinite(p?.y)) {
      boxes[k].x = Math.min(w - boxes[k].w / 2 - 6, Math.max(boxes[k].w / 2 + 6, p.x * w));
      boxes[k].y = Math.min(h - 50, Math.max(50, p.y * h));
    }
  return { boxes, w, h };
}
export function routeWire(coords: Record<string, Box>, W: number, H: number, a: string, b: string, i: number) {
  const A = coords[a],
    B = coords[b],
    pt = (p: XY) => [p.x, p.y],
    start = pt(A),
    end = pt(B);
  const distance = (p: number[], q: number[]) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const avoid =
    Object.keys(coords).length > 65
      ? []
      : Object.entries(coords)
          .filter(([k]) => k !== a && k !== b)
          .map(([, p]) => p);
  const cut = (p: Box, q: number[]) => {
    const dx = q[0] - p.x,
      dy = q[1] - p.y;
    const f = Math.min((p.w / 2 + 5) / Math.abs(dx || 0.01), (p.h / 2 + 5) / Math.abs(dy || 0.01), 0.98);
    return [p.x + dx * f, p.y + dy * f];
  };
  function score(path: number[][]) {
    let sum = (path.length - 2) * 19;
    for (let j = 1; j < path.length; j++) {
      const p = path[j - 1],
        q = path[j],
        n = Math.ceil(distance(p, q) / 11);
      sum += distance(p, q);
      for (let t = 0; t <= n; t++) {
        const x = p[0] + ((q[0] - p[0]) * t) / n,
          y = p[1] + ((q[1] - p[1]) * t) / n;
        if (avoid.some((o) => Math.abs(x - o.x) < o.w / 2 + 6 && Math.abs(y - o.y) < o.h / 2 + 8)) sum += 1000;
      }
    }
    return sum;
  }
  let best = [start, end],
    cost = score(best);
  const test = (...mid: number[][]) => {
    const p = [start, ...mid, end],
      c = score(p);
    if (c < cost) {
      best = p;
      cost = c;
    }
  };
  const shift = ((i % 5) - 2) * 4;
  if (avoid.length && cost > 900) {
    const slots = (prop: "x" | "y", max: number) =>
      [...new Set(Object.values(coords).map((p) => p[prop]))]
        .sort((a, b) => a - b)
        .map((v, j, arr) => (j ? (v + arr[j - 1]) / 2 : 10))
        .concat(max - 10);
    for (const x of slots("x", W)) {
      const col = Math.max(6, Math.min(W - 6, x + shift));
      if (Math.abs(col - A.x) > A.w / 2 && Math.abs(col - B.x) > B.w / 2) {
        test([col, A.y], [col, B.y]);
        test([col, (A.y + B.y) / 2]);
      }
    }
    for (const y of slots("y", H)) {
      const row = Math.max(6, Math.min(H - 6, y + shift));
      if (Math.abs(row - A.y) > A.h / 2 && Math.abs(row - B.y) > B.h / 2) {
        test([A.x, row], [B.x, row]);
        test([(A.x + B.x) / 2, row]);
      }
    }
  }
  best[0] = cut(A, best[1]);
  best[best.length - 1] = cut(B, best[best.length - 2]);
  const segments = best
    .slice(1)
    .map((p, j) => [best[j], p])
    .sort((a, b) => distance(b[0], b[1]) - distance(a[0], a[1]));
  let path = "M" + best[0].join(" ");
  for (let j = 1; j < best.length - 1; j++) {
    const q = best[j],
      near = (t: number[]) => q.map((v, k) => v + (t[k] - v) * Math.min(0.4, 12 / (distance(q, t) || 1)));
    path += " L" + near(best[j - 1]).join(" ") + " Q" + q.join(" ") + " " + near(best[j + 1]).join(" ");
  }
  return { path: path + " L" + best.at(-1)!.join(" "), segment: segments[0] };
}
