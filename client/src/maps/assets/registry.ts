import { subscribeTokenTape, prepareTokenTape } from "./tokenTape";
import { CARTOGRAPHY_OBJECTS, CARTOGRAPHY_SCATTER, CARTOGRAPHY_PACK, cartographyId, cartographyUrl } from "./cartography";
import { CRYPT_OBJECTS, CRYPT_PACK, CRYPT_SIDES, CRYPT_STYLE_KEYS, cryptId, cryptUrl, type CryptSide } from "./crypt";
import { deckKey, VILLAGE_OBJECTS, VILLAGE_PACK, VILLAGE_ROAD_KEYS, VILLAGE_SCATTER, VILLAGE_SURFACE_KEYS, variantKeys, villageId, villageSurfaceKey, villageUrl } from "./village";
import { WORLD_OBJECTS, WORLD_PACK, WORLD_SCATTER, WORLD_SURFACES, worldId, worldSurfaceKey, worldUrl } from "./world";
import type { MapDocumentV6 } from "@shared/maps/core";
import type { VisualRef } from "../core/refs";
import type { MapDocumentV5 } from "../core/types";

// First local pack. IDs and version are document data; drawing and names stay
// in the installed registry, so a map never stores an image URL or artwork.
export const MAP_SYMBOL_PACK = { id: "soyman-symbols", version: "1" } as const;
export const MAP_RESOURCE_IMAGE_PACK = { id: "soyman-resource-images", version: "1" } as const;

export interface MapImageResource {
  uid: string;
  name: string;
  file_url: string;
  tags?: string;
}

export interface MapImageAsset {
  id: string;
  name: string;
  tags: readonly string[];
  kind: "image";
  image: HTMLImageElement | null;
  ready: Promise<void>;
  failed?: boolean;
  /** Поворотный предмет: свой рисунок на каждую сторону вместо поворота картинки. */
  views?: Readonly<Partial<Record<CryptSide, MapImageAsset>>>;
  /** Картинки нет, пока набор в архиве: на карте заглушка с этой подписью. */
  missing?: string;
}

export interface MapSymbolAsset {
  id: string;
  name: string;
  tags: readonly string[];
  glyph: "tree" | "tower" | "camp" | "mountain";
}

export type MapVisualAsset = MapSymbolAsset | MapImageAsset;

export const MAP_SYMBOL_ASSETS: readonly MapSymbolAsset[] = [
  { id: "soyman-symbols:mountain", name: "Гора", tags: ["природа", "местность"], glyph: "mountain" },
  { id: "soyman-symbols:tree", name: "Дерево", tags: ["природа", "местность"], glyph: "tree" },
  { id: "soyman-symbols:tower", name: "Башня", tags: ["постройки", "ориентир"], glyph: "tower" },
  { id: "soyman-symbols:camp", name: "Лагерь", tags: ["поселение", "ориентир"], glyph: "camp" },
];

export const MAP_CARTOGRAPHY_ASSETS: readonly MapImageAsset[] = CARTOGRAPHY_OBJECTS.map(item => ({
  id: cartographyId(item.key), name: item.name, tags: [item.group, "картография"], kind: "image", image: null, ready: Promise.resolve(),
}));
const localAsset = (id: string, name: string, tags: readonly string[] = []): MapImageAsset => ({ id, name, tags, kind: "image", image: null, ready: Promise.resolve() });
export const MAP_CRYPT_ASSETS: readonly MapImageAsset[] = CRYPT_OBJECTS.map(item => {
  const asset = localAsset(cryptId(item.key), item.name, [item.category, "склеп"]);
  if (item.directional) asset.views = Object.fromEntries(CRYPT_SIDES.map(side => [side, localAsset(cryptId(`${item.key}-${side}`), item.name)])) as Record<CryptSide, MapImageAsset>;
  return asset;
});
/** Все варианты каждого семейства «Местности»: на карте лежит конкретный вариант. */
export const MAP_VILLAGE_ASSETS: readonly MapImageAsset[] = VILLAGE_OBJECTS.flatMap(item =>
  variantKeys(item.key, item.variants).map(key => localAsset(villageId(key), item.name, [item.category, "местность"])));
export const MAP_WORLD_ASSETS: readonly MapImageAsset[] = WORLD_OBJECTS.flatMap(item =>
  variantKeys(item.key, item.variants).map(key => localAsset(worldId(key), item.name, [item.category, "мир"])));
/** Россыпи с рисованными картинками: каким набором они требуют владеть и из каких вариантов берутся. */
export const ARTWORK_SCATTER: readonly { key: string; name: string; assetId: string; assetIds: readonly string[]; size: number; pack: { id: string; version: string } }[] = [
  ...CARTOGRAPHY_SCATTER.map(item => ({ ...item, assetIds: [item.assetId], size: 1, pack: CARTOGRAPHY_PACK })),
  ...VILLAGE_SCATTER.map(item => ({ ...item, pack: VILLAGE_PACK })),
  ...WORLD_SCATTER.map(item => ({ ...item, pack: WORLD_PACK })),
];
const localImages = new Map<string, MapImageAsset>([...MAP_CARTOGRAPHY_ASSETS, ...["stone-floor", "earth", "water"].map(key => localAsset(cartographyId(key), key)),
  ...MAP_CRYPT_ASSETS, ...MAP_CRYPT_ASSETS.flatMap(asset => asset.views ? Object.values(asset.views) : []),
  ...CRYPT_STYLE_KEYS.map(key => localAsset(cryptId(key), key)),
  ...MAP_VILLAGE_ASSETS, ...[...VILLAGE_SURFACE_KEYS, ...VILLAGE_ROAD_KEYS].map(key => localAsset(villageId(key), key)),
  ...MAP_WORLD_ASSETS, ...WORLD_SURFACES.map(item => localAsset(worldId(item.key), item.name))].map(asset => [asset.id, asset]));
const cryptPrefix = `${CRYPT_PACK.id}:`, villagePrefix = `${VILLAGE_PACK.id}:`, worldPrefix = `${WORLD_PACK.id}:`;
const localUrl = (id: string) => id.startsWith(cryptPrefix) ? cryptUrl(id.slice(cryptPrefix.length))
  : id.startsWith(villagePrefix) ? villageUrl(id.slice(villagePrefix.length)) : id.startsWith(worldPrefix) ? worldUrl(id.slice(worldPrefix.length)) : cartographyUrl(id.slice(CARTOGRAPHY_PACK.id.length + 1));
const localLoads = new Map<string, Promise<void>>();

const byId = new Map(MAP_SYMBOL_ASSETS.map((asset) => [asset.id, asset]));
const imageAssets = new Map<string, MapImageAsset>();
const imageUrls = new Map<string, string>();
const blobUrls = new Map<string, string>();
const listeners = new Set<() => void>();
subscribeTokenTape(() => { for (const listener of listeners) listener(); });
const settledReady: Promise<void> = Promise.resolve();

export function resourceImageAssetId(uid: string): string {
  return `soyman-resource-images:${uid.toLowerCase()}`;
}

const OWN_SURFACE = "own-";
/** Код материала поверхности своего набора — `own-<uid картинки>`: обычный код террейна, формат карты не меняется. */
export const ownSurfaceCode = (uid: string) => `${OWN_SURFACE}${uid.toLowerCase()}`;
export const ownSurfaceAssetId = (code: string) => code.startsWith(OWN_SURFACE) ? resourceImageAssetId(code.slice(OWN_SURFACE.length)) : null;

export function mapAssetPackForId(assetId: string): { id: string; version: string } | null {
  if (localImages.has(assetId)) return assetId.startsWith(cryptPrefix) ? CRYPT_PACK : assetId.startsWith(villagePrefix) ? VILLAGE_PACK : assetId.startsWith(worldPrefix) ? WORLD_PACK : CARTOGRAPHY_PACK;
  if (byId.has(assetId)) return MAP_SYMBOL_PACK;
  if (imageAssets.has(assetId)) return MAP_RESOURCE_IMAGE_PACK;
  return null;
}

export function subscribeMapImageAssets(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let announcing = false;
/** Подписчики узнают о правке реестра один раз за такт и не посреди отрисовки: наборы заводятся в реестр прямо из useMemo страницы. */
function announceImageChange(): void {
  if (announcing) return;
  announcing = true;
  queueMicrotask(() => { announcing = false; for (const listener of listeners) listener(); });
}

/** Register metadata, then decode only referenced or selected images. */
export function registerMapImageResources(resources: readonly MapImageResource[]): void {
  for (const resource of resources) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(resource.uid)) continue;
    if (!resource.file_url.startsWith("/files/")) continue;
    const id = resourceImageAssetId(resource.uid);
    const signed = new URL(resource.file_url, "http://local.invalid");
    signed.searchParams.delete("sig");
    signed.searchParams.delete("exp");
    const url = signed.pathname + signed.search;
    const existing = imageAssets.get(id);
    if (existing && imageUrls.get(id) === url) continue;
    const oldBlobUrl = blobUrls.get(id);
    if (oldBlobUrl) URL.revokeObjectURL(oldBlobUrl);
    blobUrls.delete(id);
    const asset: MapImageAsset = existing ?? {
      id, name: resource.name, tags: [], kind: "image", image: null, ready: settledReady,
    };
    asset.name = resource.name;
    asset.missing = undefined;
    asset.failed = false;
    asset.tags = resource.tags?.split(",").map((tag) => tag.trim()).filter(Boolean) ?? [];
    asset.image = null;
    asset.ready = settledReady;
    imageAssets.set(id, asset);
    imageUrls.set(id, url);
    announceImageChange();
  }
}

/** Виды поворотного предмета из своего набора: рисунок на сторону вместо поворота картинки. Стороны без вида рисуются поворотом. */
export function setMapImageViews(id: string, views: Partial<Record<CryptSide, string>>): void {
  const asset = imageAssets.get(id);
  if (!asset) return;
  const entries = Object.entries(views).flatMap(([side, viewId]) => { const view = imageAssets.get(viewId); return view ? [[side, view] as const] : []; });
  asset.views = entries.length ? Object.fromEntries(entries) : undefined;
}

/** Картинка набора из архива: на карте вместо неё заглушка с подписью, пока набор не вернут. */
export function markMapImageMissing(uid: string, label: string): void {
  const id = resourceImageAssetId(uid), existing = imageAssets.get(id);
  if (existing?.missing === label) return;
  const blobUrl = blobUrls.get(id);
  if (blobUrl) URL.revokeObjectURL(blobUrl);
  blobUrls.delete(id); imageUrls.delete(id);
  imageAssets.set(id, Object.assign(existing ?? { id, name: label, tags: [], kind: "image" as const }, { image: null, ready: settledReady, missing: label, views: undefined }));
  announceImageChange();
}

export function getMapImageAsset(id: string): MapImageAsset | null {
  return localImages.get(id) ?? imageAssets.get(id) ?? null;
}

export function loadMapImageAsset(id: string): Promise<void> {
  const local = localImages.get(id);
  if (local) {
    const existing = localLoads.get(id);
    if (existing) return existing;
    const load = local.views
      ? Promise.all(Object.values(local.views).map(view => loadMapImageAsset(view.id))).then(() => { local.image = local.views!.s!.image; local.failed = false; announceImageChange(); })
      : (async () => {
        const image = new Image();
        image.src = localUrl(id);
        await image.decode();
        local.image = image;
        local.failed = false;
        announceImageChange();
      })();
    local.ready = load;
    localLoads.set(id, load);
    // A failed local file keeps its stable catalog identity and placeholder.
    // Cache the failure to avoid a request/redraw loop; reloading the app retries it.
    void load.catch(() => { local.failed = true; announceImageChange(); });
    return load;
  }
  const asset = imageAssets.get(id);
  const url = imageUrls.get(id);
  if (asset?.missing) return Promise.resolve();
  if (asset?.views) for (const view of Object.values(asset.views)) if (view && !view.image) void loadMapImageAsset(view.id).catch(() => undefined);
  if (!asset || !url) return Promise.reject(new Error(`Ресурс карты ${id} не найден`));
  if (asset.image) return Promise.resolve();
  if (asset.ready !== settledReady) return asset.ready;
  const token = (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("rpgManagerAuthToken") : null)
    ?? (typeof localStorage !== "undefined" ? localStorage.getItem("rpgManagerAuthToken") : null);
  if (!token) return Promise.reject(new Error("Требуется вход в приложение"));
  asset.ready = fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    .then((response) => {
      if (!response.ok) throw new Error(`Изображение ${asset.name}: ${response.status}`);
      return response.blob();
    })
    .then(async (blob) => {
      const blobUrl = URL.createObjectURL(blob);
      try {
        const image = new Image();
        image.src = blobUrl;
        await image.decode();
        if (imageUrls.get(id) !== url) return;
        asset.image = image;
        asset.failed = false;
        blobUrls.set(id, blobUrl);
        announceImageChange();
      } finally {
        if (blobUrls.get(id) !== blobUrl) URL.revokeObjectURL(blobUrl);
      }
    })
    .catch((error) => {
      // Пометка останавливает тех, кто просит картинку на каждом кадре (полосы линий); карта и каталог попробуют снова.
      if (imageUrls.get(id) === url) { asset.ready = settledReady; asset.failed = true; }
      announceImageChange();
      throw error;
    });
  return asset.ready;
}

export async function prepareMapImageAssets(doc: MapDocumentV5 | MapDocumentV6): Promise<void> {
  if (doc.layers.some(layer => layer.kind === "gameplay" && layer.items.some(item => item.kind === "token"))) prepareTokenTape();
  const ids = new Set(doc.layers.flatMap((layer) => layer.kind === "object"
    ? layer.items.flatMap((item) => item.visual.type === "asset" && (item.visual.assetId.startsWith(`${MAP_RESOURCE_IMAGE_PACK.id}:`) || localImages.has(item.visual.assetId))
      ? [item.visual.assetId] : []) : []));
  for (const layer of doc.layers) if (layer.kind === "scatter") for (const area of layer.areas) {
    const profile = area.profileRef.type === "builtin" ? ARTWORK_SCATTER.find(item => item.key === (area.profileRef.type === "builtin" ? area.profileRef.key : null)) : null;
    for (const id of profile?.assetIds ?? []) ids.add(id);
  }
  for (const layer of doc.layers) if (layer.kind === "path") for (const path of layer.paths) {
    if (path.styleRef.type === "asset" && localImages.has(path.styleRef.assetId)) ids.add(path.styleRef.assetId);
    // Настилы переправ этой дороги: какой понадобится, решает вода под ней, поэтому берутся все три.
    if (path.kind === "road" && path.styleRef.type === "asset" && path.styleRef.assetId.startsWith(villagePrefix))
      for (const kind of ["bridge-wood", "bridge-stone", "ford"] as const) ids.add(villageId(deckKey(kind, path.styleRef.assetId)));
  }
  // Поверхности «Местности» — материалы слоя, а не оформление: грузятся по тому, что накрашено.
  for (const layer of doc.layers) if (layer.kind === "terrain") {
    for (const material of [layer.defaultMaterial, ...(layer.representation === "mask" ? layer.mask.materials : layer.cells.map(cell => cell.material))]) {
      const key = material.type === "builtin" ? villageSurfaceKey(material.key.replace(/^terrain\//, "")) : null;
      if (key && localImages.has(villageId(key))) ids.add(villageId(key));
      const world = material.type === "builtin" ? worldSurfaceKey(material.key.replace(/^terrain\//, "")) : null;
      if (world) ids.add(worldId(world));
      const own = material.type === "builtin" ? ownSurfaceAssetId(material.key.replace(/^terrain\//, "")) : null;
      if (own && imageAssets.has(own)) ids.add(own);
    }
  }
  // Подложка: только файлы, адрес которых уже известен (список файлов карты пришёл).
  for (const layer of doc.layers) if (layer.kind === "reference" && layer.visible) for (const item of layer.items) {
    const id = resourceImageAssetId(item.image);
    if (imageAssets.has(id)) ids.add(id);
  }
  if (doc.layers.some(layer => layer.kind === "path" && layer.paths.some(path => path.kind === "wall"))) {
    for (const key of ["wall-masonry", "wall-masonry-end"]) ids.add(cryptId(key));
  }
  await Promise.all([...ids].map(loadMapImageAsset));
}

export function resolveMapSymbol(visual: VisualRef): MapVisualAsset | null {
  return visual.type === "asset" ? byId.get(visual.assetId) ?? localImages.get(visual.assetId) ?? imageAssets.get(visual.assetId) ?? null : null;
}

/** Built-in decoration is installed with the app and never needs a login. */
const STYLE_IMAGES = ["stone-floor", "earth", "water", "stone-wall", "wood-door"].map(cartographyId);
const PUNK_IMAGES = CRYPT_STYLE_KEYS.map(cryptId);
const styleImages = (style: "paper-ink" | "comic-punk") => style === "comic-punk" ? PUNK_IMAGES : STYLE_IMAGES;
export function cartographyStyleUnavailable(style: "paper-ink" | "comic-punk" = "paper-ink"): boolean {
  return styleImages(style).some(id => getMapImageAsset(id)?.failed);
}
export async function prepareCartographyStyle(style: "paper-ink" | "comic-punk" = "paper-ink"): Promise<void> {
  await Promise.allSettled(styleImages(style).map(id => loadMapImageAsset(id)));
}

/** Retry failed local artwork without modifying any map entities. */
export function retryMapArtwork() {
  const ids: string[] = [];
  for (const [id, asset] of localImages) {
    if (asset.failed) { ids.push(id); localLoads.delete(id); asset.failed = false; }
  }
  return Promise.allSettled(ids.map(loadMapImageAsset));
}
