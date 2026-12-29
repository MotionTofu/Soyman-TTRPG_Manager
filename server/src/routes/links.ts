import { effectiveOpinions, layers } from "../services/relationLayers";
import { linkKind as endpointKind, linkId } from "@soyman/shared";
import { Router } from "express";
import { profileChronicle } from "../services/profileChronicle";
import { profileMentions } from "../services/profileMentions";
import { cardBlurb } from "../services/cardBlurb";
import { sessionEventLinkError } from "../services/chronicle";
import { db } from "../db/db";
import { ENTITY_KINDS } from "../db/entityKinds";
import { SESSION_NUMBER_SQL } from "../services/sessionNumber";
import {
  MENTIONABLE,
  exists,
  mentionTextColumns,
  normUid,
  rewriteAllMentions,
  scanMentions,
} from "../services/mentions";
import { parseSceneParticipation } from "../services/beingForce";

export const linksRouter = Router();

linksRouter.get("/profile-mentions", (req, res) => {
  const id = Number(req.query.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: "Invalid profile id" });
  res.json(profileMentions(String(req.query.type), id));
});

linksRouter.get("/profile-chronicle", (req, res) => {
  const id = Number(req.query.id);
  const campaignId = req.query.campaign_id == null ? null : Number(req.query.campaign_id);
  if (!Number.isSafeInteger(id) || id < 1 || (campaignId != null && (!Number.isSafeInteger(campaignId) || campaignId < 1))) return res.status(400).json({ error: "Invalid profile id" });
  const result = profileChronicle(String(req.query.type), id, campaignId);
  if (!result) return res.status(404).json({ error: "Profile not found" });
  res.json(result);
});

const SAFE_IDENTIFIER = /^[a-z_][a-z_0-9]*$/;
function assertSafeIdent(kind: string, value: string): asserts value is string {
  if (!SAFE_IDENTIFIER.test(value)) throw new Error(`Unsafe SQL identifier (${kind}): "${value}"`);
}

/**
 * Виды, которые рисуются узлами графа. Фасет `graphNode` в реестре; таблица,
 * колонка имени и наличие `archived_at` — оттуда же.
 *
 * `hasArchivedAt: false` у записей компендиума не случайность: колонки нет
 * (записи удаляются насовсем), и запрос узлов не должен по ней фильтровать.
 */
const NODE_TABLES: Record<string, { table: string; nameCol: string; archivable?: boolean }> =
  Object.fromEntries(
    ENTITY_KINDS.filter((k) => k.graphNode).map((k) => [
      k.kind,
      { table: k.table, nameCol: k.nameCol as string, archivable: k.hasArchivedAt },
    ])
  );

// Mirror of client/src/graphTypes.ts:GraphNode — keep in sync.
interface GraphNode {
  key: string;
  type: string;
  id: number;
  title: string;
  blurb?: string; // первая фраза, максимум 120 знаков; полного описания в ответе нет
  scopeLabel?: string; // сеттинг или кампания сущности
  // Для ярусной раскладки графа приключений (решения 2026-09-30, Q4–Q6).
  date?: string; // сессия
  campaign_id?: number; // сессия — полоса «Все кампании»
  planned?: boolean; // сессия ещё не проведена
  position?: number; // приключение — порядок несыгранных
}
// Вид связи. До сих пор клиент различал только «с тоном» и «без тона», и
// членство, обитание, вложенность, участие в сцене и упоминание рисовались
// одной и той же серой линией — на тысяче рёбер это главная потеря смысла.
type EdgeKind = "relation" | "membership" | "habitat" | "nesting" | "scene" | "mention" | "link";

interface GraphEdge {
  from: string;
  to: string;
  section: string | null;
  tone: string | null; // positive | negative | neutral | mixed | null (plain generic_links edge)
  kind: EdgeKind;
}

// generic_links свалены в одну таблицу, и вид связи там читается только по
// section: у сцен свои префиксы, у меншенов своё значение, остальное —
// ручные связи из drop-zone'ов.
function linkKind(section: string | null): EdgeKind {
  if (section === "mention") return "mention";
  if (section && section.startsWith("scene_")) return "scene";
  return "link";
}

// Node types a `setting_id` graph filter can resolve down to. Types not
// listed here (player, resource, mastering, session, compendium_entry) are
// dropped entirely when the filter is active — they don't have an
// unambiguous single-setting home.
const SETTING_SCOPE_QUERIES: Record<string, string> = {
  being: "SELECT id FROM setting_beings WHERE setting_id = ?",
  community: "SELECT id FROM setting_communities WHERE setting_id = ?",
  location: "SELECT id FROM setting_locations WHERE setting_id = ?",
  artifact: "SELECT id FROM artifacts WHERE setting_id = ?",
  campaign: "SELECT id FROM campaigns WHERE setting_id = ?",
  character: "SELECT c.id FROM characters c JOIN campaigns ca ON ca.id = c.campaign_id WHERE ca.setting_id = ?",
  setting: "SELECT id FROM settings WHERE id = ?",
  // Only the setting's own scenes — a campaign's copy-on-write overrides
  // belong to that campaign's view, not to the setting-wide graph.
  scene: "SELECT id FROM story_scenes WHERE setting_id = ? AND campaign_id IS NULL",
  // Same as scenes above: a campaign's copy-on-write version of an
  // adventure belongs to that campaign's view, not to the setting-wide graph.
  adventure: "SELECT id FROM story_arcs WHERE setting_id = ? AND campaign_id IS NULL",
};

// Дерево приключений кампании: c — id кампании (параметр один, а нужен
// многократно), t — её приключения и все их главы вниз по parent_id.
const CAMPAIGN_ARC_TREE =
  "WITH RECURSIVE c(id) AS (SELECT ?), t(id) AS (" +
  "SELECT arc_id FROM campaign_adventures WHERE campaign_id = (SELECT id FROM c)" +
  " UNION SELECT id FROM story_arcs WHERE campaign_id = (SELECT id FROM c)" +
  " UNION SELECT a.id FROM story_arcs a JOIN t ON a.parent_id = t.id) ";

// Node types a `campaign_id` graph filter resolves through the campaign
// itself. Всё остальное (существа, фракции, локации, артефакты) кампания
// наследует от своего сеттинга — см. buildScope: без этого граф кампании
// оставался почти пустым, хотя её содержание как раз в населении сеттинга.
const CAMPAIGN_SCOPE_QUERIES: Record<string, string> = {
  character: "SELECT id FROM characters WHERE campaign_id = ?",
  campaign: "SELECT id FROM campaigns WHERE id = ?",
  player: "SELECT player_id as id FROM campaign_roster WHERE campaign_id = ?",
  session: "SELECT id FROM sessions WHERE campaign_id = ?",
  // Сцены кампании: её copy-on-write копии, сцены её приключений (и их глав)
  // и всё, что её сессии набрали или сыграли. Раньше брались только копии —
  // у «Вотердипа» это 4 сцены из 138, и граф приключений кампании оставался
  // без связей.
  scene:
    CAMPAIGN_ARC_TREE +
    "SELECT id FROM story_scenes WHERE campaign_id = (SELECT id FROM c) OR arc_id IN (SELECT id FROM t)" +
    " OR id IN (SELECT ss.scene_id FROM session_scenes ss JOIN sessions s ON s.id = ss.session_id WHERE s.campaign_id = (SELECT id FROM c))" +
    " OR id IN (SELECT ps.scene_id FROM session_planned_scenes ps JOIN sessions s ON s.id = ps.session_id WHERE s.campaign_id = (SELECT id FROM c))",
  // Приключения кампании — подключённые к ней (campaign_adventures) со всеми
  // главами, её копии и «Сцены вне приключений» сеттинга. По сеттингу
  // (campaign_id IS NULL) кампания видела все 60 приключений сеттинга.
  adventure:
    CAMPAIGN_ARC_TREE +
    "SELECT id FROM t UNION SELECT id FROM story_arcs WHERE is_default = 1 AND setting_id = (SELECT setting_id FROM campaigns WHERE id = (SELECT id FROM c))",
};

interface ScopeQuery {
  sql: string;
  param: string;
}

/**
 * Какие узлы каждого типа попадают в выбранную область. Для сеттинга это
 * просто его собственные строки; для кампании — её строки (персонажи, игроки,
 * сцены) поверх строк сеттинга, которому она принадлежит. Возвращает null,
 * если область не задана: тогда граф глобальный и не сужается.
 *
 * Если у кампании setting_id = NULL, граф будет содержать только
 * CAMPAIGN_SCOPE_QUERIES (персонажи, игроки, сцены) — сущности сеттинга
 * (существа, фракции, локации) не попадут, т.к. у них нет дома в рамках
 * этой кампании.
 */
function buildScope(
  campaignId?: string,
  settingId?: string,
  // Точки в область графа по умолчанию не входят (план «Зоны», этап 10):
  // иначе список «висят в воздухе» состоял бы из комнат. Изолированные
  // существа при этом не теряются — их обитание перепривязано на родителя.
  includeSpots = true
): Map<string, ScopeQuery> | null {
  const scope = new Map<string, ScopeQuery>();
  if (campaignId) {
    const row = db.prepare("SELECT setting_id FROM campaigns WHERE id = ?").get(campaignId) as
      | { setting_id: number | null }
      | undefined;
    if (row?.setting_id) {
      for (const [type, sql] of Object.entries(SETTING_SCOPE_QUERIES)) {
        scope.set(type, { sql, param: String(row.setting_id) });
      }
    }
    // Свои строки кампании перекрывают наследованные от сеттинга: список
    // персонажей и сцен у кампании собственный, а не «все в сеттинге».
    for (const [type, sql] of Object.entries(CAMPAIGN_SCOPE_QUERIES)) {
      scope.set(type, { sql, param: campaignId });
    }
  } else if (settingId) {
    for (const [type, sql] of Object.entries(SETTING_SCOPE_QUERIES)) {
      scope.set(type, { sql, param: settingId });
    }
  } else {
    return null;
  }
  if (!includeSpots) {
    const loc = scope.get("location");
    if (loc) {
      scope.set("location", {
        sql: "SELECT id FROM setting_locations WHERE setting_id = ? AND role != 'spot'",
        param: loc.param,
      });
    }
  }
  return scope;
}

// ── In-memory cache for /graph (TTL 30s) ─────────────────────────
// Graph data changes rarely but is expensive to build. Cache keyed by
// the full query string; stale entries are evicted on access.
const GRAPH_CACHE_TTL = 30_000;
export const graphCache = new Map<string, { data: unknown; expires: number }>();

linksRouter.get("/graph", (req, res) => {
  const { types, setting_id, campaign_id, focus, depth, spots, view: viewParam } = req.query as {
    types?: string;
    setting_id?: string;
    campaign_id?: string;
    focus?: string; // "being:416" — центр окрестности
    depth?: string; // сколько шагов от центра, 1..3
    spots?: string; // "1" — показывать точки (план «Зоны», этап 10)
    view?: string; // "world" | "adventures"
  };
  // Два графа вместо одного (решения 2026-09-12, «Два графа», п. 1, 7):
  // world — «кто с кем и что где», adventures — «что от чего зависит и где
  // всплывает». Старая закладка /graph без view отдаёт world (п. 4).
  const view: "world" | "adventures" = viewParam === "adventures" ? "adventures" : "world";
  // Валидация focus: формат "type:id", где type — известный тип, id — число.
  if (focus && !/^[a-z_]+:\d+$/.test(focus)) {
    return res.status(400).json({ error: "Invalid focus format, expected 'type:id'" });
  }
  if (setting_id && !/^\d+$/.test(setting_id)) {
    return res.status(400).json({ error: "Invalid setting_id, expected numeric id" });
  }
  if (campaign_id && !/^\d+$/.test(campaign_id)) {
    return res.status(400).json({ error: "Invalid campaign_id, expected numeric id" });
  }
  // Пустая строка — это «типы не выбраны», а не «фильтра нет»: снятые
  // галочки должны давать пустой граф, а не молча весь.
  const allowedTypes = types === undefined ? null : new Set(types.split(",").filter(Boolean));

  // Точки (`role=spot`, план «Зоны», этап 10) в граф по умолчанию не идут:
  // 25 комнат данжа превращали окрестность в паутину. Обитание и базирование
  // перепривязываются на родителя («Грик обитает в Подземелье» остаётся
  // правдой), вложенность и мнения про точки отбрасываются. Фокус на самой
  // точке («Показать в графе» с её карточки) точки включает принудительно —
  // иначе окрестность была бы пустой.
  let includeSpots = spots === "1";
  if (!includeSpots && focus) {
    const m = focus.match(/^location:(\d+)$/);
    if (m) {
      const row = db
        .prepare("SELECT role FROM setting_locations WHERE id = ?")
        .get(m[1]) as { role: string } | undefined;
      if (row?.role === "spot") includeSpots = true;
    }
  }

  // Cache check — graph data is expensive to build but changes rarely.
  const cacheKey = `${view}|${types ?? ""}|${setting_id ?? ""}|${campaign_id ?? ""}|${focus ?? ""}|${depth ?? ""}|${includeSpots ? "spots" : ""}`;
  const cached = graphCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return res.json(cached.data);
  }

  // campaign_id is the narrower scope, so it wins if both are given.
  const scopeQueries = buildScope(campaign_id, setting_id, includeSpots);

  // Мнения про точки (рёбра entity_relations с концом-точкой) в граф без
  // точек не идут: перепривязать мнение нельзя, оно адресовано именно
  // комнате (этап 10).
  const spotIds = includeSpots
    ? new Set<number>()
    : new Set(
        (
          db.prepare("SELECT id FROM setting_locations WHERE role = 'spot'").all() as {
            id: number;
          }[]
        ).map((r) => r.id)
      );
  const touchesSpot = (type: string, id: number) => type === "location" && spotIds.has(id);

  const edges: GraphEdge[] = [];
  const wanted = new Map<string, { type: string; id: number }>();

  // Отбор по типам живёт здесь, а не в каждом цикле: раньше ребро проходило,
  // если нужного типа был хотя бы один его конец, и узлы снятого типа всё
  // равно возвращались в граф — притянутые рёбрами от оставшихся. Тип, с
  // которого сняли галочку, теперь не даёт ключа, а значит и ребро с ним не
  // создаётся.
  const track = (type: string, id: number) => {
    if (type === "preproduction") type = "campaign"; // preproduction nodes collapse into their campaign
    if (!NODE_TABLES[type]) return null;
    if (allowedTypes && !allowedTypes.has(type)) return null;
    const key = `${type}:${id}`;
    wanted.set(key, { type, id });
    return key;
  };

  const connect = (
    fromType: string,
    fromId: number,
    toType: string,
    toId: number,
    section: string | null,
    tone: string | null,
    kind: EdgeKind
  ) => {
    const from = track(fromType, fromId);
    const to = track(toType, toId);
    if (from && to && from !== to) edges.push({ from, to, section, tone, kind });
  };

  if (view === "world") {
    // ── Граф мира/лора: «кто с кем и что где» ──────────────────────
    // Мнения (entity_relations, section IS NULL) с тоном и подписью.
    for (const r of effectiveOpinions(campaign_id ? Number(campaign_id) : null)) {
      const a=endpointKind(r.from), b=endpointKind(r.to), x=linkId(r.from), y=linkId(r.to);
      if (!includeSpots && (touchesSpot(a,x) || touchesSpot(b,y))) continue;
      connect(a,x,b,y,r.label||null,r.tone,"relation");
      if (r.mutual) connect(b,y,a,x,r.label||null,r.tone,"relation");
    }
    // Участие в сообществах, обитание, базирование, вложенность мест.
    const rawMemberships = db
      .prepare("SELECT being_id, community_id FROM being_communities")
      .all() as { being_id: number; community_id: number }[];
    const rawHabitats = (
      includeSpots
        ? db.prepare("SELECT being_id, location_id FROM being_locations").all()
        : db.prepare(
            `SELECT bl.being_id,
                    CASE WHEN sl.role = 'spot' THEN p.id ELSE bl.location_id END AS location_id
             FROM being_locations bl
             JOIN setting_locations sl ON sl.id = bl.location_id
             LEFT JOIN setting_locations p ON p.id = sl.parent_id AND p.archived_at IS NULL
             WHERE sl.role != 'spot' OR p.id IS NOT NULL`
          ).all()
    ) as { being_id: number; location_id: number }[];
    const rawLocationNesting = (
      includeSpots
        ? db.prepare("SELECT id, parent_id FROM setting_locations WHERE parent_id IS NOT NULL AND archived_at IS NULL").all()
        : db.prepare(
            `SELECT sl.id, sl.parent_id FROM setting_locations sl
             WHERE sl.parent_id IS NOT NULL AND sl.archived_at IS NULL AND sl.role != 'spot'`
          ).all()
    ) as { id: number; parent_id: number }[];
    const rawCommunityLocations = (
      includeSpots
        ? db.prepare("SELECT community_id, location_id FROM community_locations").all()
        : db.prepare(
            `SELECT cl.community_id,
                    CASE WHEN sl.role = 'spot' THEN p.id ELSE cl.location_id END AS location_id
             FROM community_locations cl
             JOIN setting_locations sl ON sl.id = cl.location_id
             LEFT JOIN setting_locations p ON p.id = sl.parent_id AND p.archived_at IS NULL
             WHERE sl.role != 'spot' OR p.id IS NOT NULL`
          ).all()
    ) as { community_id: number; location_id: number }[];
    // Скрытые в кампании факты не должны возвращаться через исходные таблицы.
    const ended = new Set(campaign_id ? layers(Number(campaign_id))
      .filter(r => r.campaign_id && r.source_key?.startsWith("s:") && JSON.parse(r.document).ended)
      .map(r => r.source_key) : []);
    for (const m of rawMemberships)
      if (!ended.has(`s:member:being:${m.being_id}:community:${m.community_id}`))
        connect("community", m.community_id, "being", m.being_id, "участник", null, "membership");
    for (const h of rawHabitats)
      if (!ended.has(`s:habitat:being:${h.being_id}:location:${h.location_id}`))
        connect("location", h.location_id, "being", h.being_id, "обитает", null, "habitat");
    for (const n of rawLocationNesting)
      if (!ended.has(`s:inside:location:${n.id}:location:${n.parent_id}`))
        connect("location", n.parent_id, "location", n.id, "вложенная локация", null, "nesting");
    for (const c of rawCommunityLocations)
      if (!ended.has(`s:base:community:${c.community_id}:location:${c.location_id}`))
        connect("location", c.location_id, "community", c.community_id, "базируется", null, "habitat");
    // Упоминания, у которых источник — сущность мира (решения 2026-09-12, п. 3).
    const WORLD_TYPES = new Set(["being", "location", "community", "artifact", "character"]);
    const worldMentions = db
      .prepare("SELECT from_type, from_id, to_type, to_id, section FROM generic_links WHERE section = 'mention'")
      .all() as { from_type: string; from_id: number; to_type: string; to_id: number; section: string }[];
    for (const r of worldMentions) {
      if (!includeSpots && (touchesSpot(r.from_type, r.from_id) || touchesSpot(r.to_type, r.to_id))) continue;
      if (WORLD_TYPES.has(r.from_type)) {
        connect(r.from_type, r.from_id, r.to_type, r.to_id, "mention", null, "mention");
      }
    }
  } else {
    // ── Граф приключений: «что от чего зависит и где всплывает」 ────
    // Сцены → приключения (arc_id).
    const sceneArcs = db
      .prepare("SELECT id, arc_id FROM story_scenes WHERE arc_id IS NOT NULL AND archived_at IS NULL")
      .all() as { id: number; arc_id: number }[];
    for (const s of sceneArcs)
      connect("scene", s.id, "adventure", s.arc_id, "сцена приключения", null, "scene");
    // Главы → родительское приключение (parent_id): клиент сворачивает
    // главу в родителя, как сцену в приключение (решения 2026-09-30, Q3).
    const chapterRows = db
      .prepare("SELECT id, parent_id FROM story_arcs WHERE parent_id IS NOT NULL AND archived_at IS NULL")
      .all() as { id: number; parent_id: number }[];
    for (const c of chapterRows) connect("adventure", c.id, "adventure", c.parent_id, "глава приключения", null, "scene");
    // Лента сессий — целиком, а не только сессии со сценами: иначе у
    // «Вотердипа» из 23 сессий на ленте было 9. Область сужает ниже.
    const sessionRows = db
      .prepare("SELECT id FROM sessions WHERE status IN ('held','planned') AND rescheduled_to_id IS NULL AND archived_at IS NULL")
      .all() as { id: number }[];
    for (const r of sessionRows) track("session", r.id);
    // Набор переходов выбирается целиком, как в story/clues и story:
    // собственный (даже пустой) либо наследованный. Область узлов и рёбер
    // отсекается ниже общим фильтром; campaign_id важнее setting_id.
    const ownsTransitions = campaign_id && (db.prepare(
      "SELECT own_arc_transitions FROM campaigns WHERE id = ?"
    ).get(campaign_id) as { own_arc_transitions: number } | undefined)?.own_arc_transitions === 1;
    const transitions = ownsTransitions
      ? db.prepare("SELECT from_arc_id, to_arc_id, label FROM story_arc_transitions WHERE campaign_id = ?").all(campaign_id)
      : db.prepare("SELECT from_arc_id, to_arc_id, label FROM story_arc_transitions WHERE campaign_id IS NULL").all();
    for (const t of transitions as { from_arc_id: number; to_arc_id: number; label: string }[])
      connect("adventure", t.from_arc_id, "adventure", t.to_arc_id, t.label || "переход", null, "link");
    // Сессии → сцены: набрано и сыграно — два разных вида ребра (п. 1 задания).
    const plannedScenes = db
      .prepare(
        `SELECT sp.session_id, sp.scene_id FROM session_planned_scenes sp
         JOIN sessions s ON s.id = sp.session_id AND s.archived_at IS NULL`
      )
      .all() as { session_id: number; scene_id: number }[];
    for (const p of plannedScenes)
      connect("session", p.session_id, "scene", p.scene_id, "набрано", null, "scene");
    const playedScenes = db
      .prepare(
        `SELECT ss.session_id, ss.scene_id FROM session_scenes ss
         JOIN sessions s ON s.id = ss.session_id AND s.archived_at IS NULL`
      )
      .all() as { session_id: number; scene_id: number }[];
    for (const p of playedScenes)
      connect("session", p.session_id, "scene", p.scene_id, "сыграно", null, "scene");
    // Содержимое сцен и списки кампаний/сессий из generic_links (п. 1 задания).
    const ADVENTURE_TYPES = new Set(["scene", "adventure", "session", "campaign"]);
    const adventureLinks = db
      .prepare(
        "SELECT from_type, from_id, to_type, to_id, section FROM generic_links WHERE section != 'mention'"
      )
      .all() as { from_type: string; from_id: number; to_type: string; to_id: number; section: string | null }[];
    for (const r of adventureLinks) {
      if (!includeSpots && (touchesSpot(r.from_type, r.from_id) || touchesSpot(r.to_type, r.to_id))) continue;
      if (ADVENTURE_TYPES.has(r.from_type) || ADVENTURE_TYPES.has(r.to_type)) {
        connect(r.from_type, r.from_id, r.to_type, r.to_id, r.section, null, linkKind(r.section));
      }
    }
    // Упоминания, у которых источник — приключенческая сущность (п. 3 задания).
    const adventureMentions = db
      .prepare("SELECT from_type, from_id, to_type, to_id, section FROM generic_links WHERE section = 'mention'")
      .all() as { from_type: string; from_id: number; to_type: string; to_id: number; section: string }[];
    for (const r of adventureMentions) {
      if (!includeSpots && (touchesSpot(r.from_type, r.from_id) || touchesSpot(r.to_type, r.to_id))) continue;
      if (ADVENTURE_TYPES.has(r.from_type)) {
        connect(r.from_type, r.from_id, r.to_type, r.to_id, "mention", null, "mention");
      }
    }
  }

  const byType = new Map<string, number[]>();
  for (const { type, id } of wanted.values()) {
    const list = byType.get(type) ?? [];
    list.push(id);
    byType.set(type, list);
  }

  let nodes: GraphNode[] = [];
  for (const [type, ids] of byType) {
    if (scopeQueries && !scopeQueries.has(type)) continue; // type has no defined home within this scope
    const { table, nameCol, archivable = true } = NODE_TABLES[type];
    assertSafeIdent("table", table);
    assertSafeIdent("nameCol", nameCol);
    const placeholders = ids.map(() => "?").join(",");
    // Короткая строка карточки, без переноса полных описаний по сети.
    // Таблица из реестра; колонки проверяем по схеме (у персонажа, например,
    // есть предыстория, но нет описания). Это тот же cardBlurb, что у холста.
    const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
    const description = columns.has("description") ? "n.description" : "NULL";
    const campaign = type === "campaign" ? "n.id" : columns.has("campaign_id") ? "n.campaign_id" : "NULL";
    const setting = type === "setting" ? "n.id" : columns.has("setting_id") ? "n.setting_id" : "NULL";
    const rows = db
      .prepare(
        `SELECT n.id, n.${nameCol} as name, ${description} AS descr,
                CASE WHEN c.name IS NOT NULL THEN 'Кампания · ' || c.name
                     WHEN s.name IS NOT NULL THEN 'Сеттинг · ' || s.name END AS scopeLabel
         FROM ${table} n LEFT JOIN campaigns c ON c.id = ${campaign}
         LEFT JOIN settings s ON s.id = ${setting}
         WHERE n.id IN (${placeholders})` + (archivable ? " AND n.archived_at IS NULL" : "")
      )
      .all(...ids) as { id: number; name: string; descr: string | null; scopeLabel: string | null }[];
    for (const r of rows) {
      const blurb = cardBlurb(r.descr);
      nodes.push({ key: `${type}:${r.id}`, type, id: r.id, title: r.name ?? "",
        ...(blurb ? { blurb } : {}), ...(r.scopeLabel ? { scopeLabel: r.scopeLabel } : {}) });
    }
  }

  // Сессии: только проведённые и запланированные; перенесённая показывается
  // один раз — новой строкой (у старой стоит rescheduled_to_id), отменённые
  // скрыты (Q6). Пустой заголовок — «Сессия N · дата», N по кампании.
  const sessionIds = nodes.filter((n) => n.type === "session").map((n) => n.id);
  if (sessionIds.length > 0) {
    const rows = db
      .prepare(
        `SELECT id, campaign_id, date, status,
                (SELECT COUNT(*) FROM sessions o WHERE o.campaign_id = s.campaign_id AND o.status IN ('held','planned')
                   AND o.rescheduled_to_id IS NULL AND o.archived_at IS NULL AND (o.date < s.date OR (o.date = s.date AND o.id <= s.id))) as n
         FROM sessions s WHERE id IN (${sessionIds.map(() => "?").join(",")})
           AND status IN ('held','planned') AND rescheduled_to_id IS NULL`
      )
      .all(...sessionIds) as { id: number; campaign_id: number; date: string; status: string; n: number }[];
    const meta = new Map(rows.map((r) => [r.id, r]));
    nodes = nodes.filter((n) => n.type !== "session" || meta.has(n.id));
    for (const n of nodes) {
      const m = n.type === "session" ? meta.get(n.id) : undefined;
      if (!m) continue;
      n.date = m.date;
      n.campaign_id = m.campaign_id;
      n.planned = m.status === "planned";
      if (!n.title) n.title = `Сессия ${m.n} · ${m.date.slice(8, 10)}.${m.date.slice(5, 7)}`;
    }
  }
  const adventureIds = nodes.filter((n) => n.type === "adventure").map((n) => n.id);
  if (adventureIds.length > 0) {
    const rows = db
      .prepare(`SELECT id, position FROM story_arcs WHERE id IN (${adventureIds.map(() => "?").join(",")})`)
      .all(...adventureIds) as { id: number; position: number }[];
    const pos = new Map(rows.map((r) => [r.id, r.position]));
    for (const n of nodes) if (n.type === "adventure") n.position = pos.get(n.id) ?? 0;
  }

  if (scopeQueries) {
    const allowedByType = new Map<string, Set<number>>();
    for (const type of new Set(nodes.map((n) => n.type))) {
      const query = scopeQueries.get(type);
      if (!query) continue;
      const rows = db.prepare(query.sql).all(query.param) as { id: number }[];
      allowedByType.set(type, new Set(rows.map((r) => r.id)));
    }
    nodes = nodes.filter((n) => allowedByType.get(n.type)?.has(n.id));
  }

  const nodeKeys = new Set(nodes.map((n) => n.key));
  let visibleEdges = edges.filter((e) => nodeKeys.has(e.from) && nodeKeys.has(e.to));

  // Окрестность одного узла: за столом нужен не мир целиком, а «кто завязан
  // на этого» — обход в ширину на заданную глубину по уже собранным рёбрам.
  // 5c: зеркало клиентского buildAdjacency/buildIsolation (graphTypes.ts) — логика одна, глубина 1..3.
  if (focus) {
    const neighbours = new Map<string, string[]>();
    const link = (a: string, b: string) => {
      const list = neighbours.get(a);
      if (list) list.push(b);
      else neighbours.set(a, [b]);
    };
    for (const e of visibleEdges) {
      link(e.from, e.to);
      link(e.to, e.from);
    }
    const maxDepth = Math.min(3, Math.max(1, Number(depth) || 1));
    const reached = new Set<string>([focus]);
    let frontier = [focus];
    for (let step = 0; step < maxDepth && frontier.length > 0; step++) {
      const next: string[] = [];
      for (const key of frontier) {
        for (const other of neighbours.get(key) ?? []) {
          if (reached.has(other)) continue;
          reached.add(other);
          next.push(other);
        }
      }
      frontier = next;
    }
    nodes = nodes.filter((n) => reached.has(n.key));
    visibleEdges = visibleEdges.filter((e) => reached.has(e.from) && reached.has(e.to));
  }

  // Сущности вообще без связей: граф строится от рёбер и их не показывает, а
  // «что у меня висит в воздухе» — как раз вопрос, ради которого в граф и
  // заходят при подготовке. Отдаются отдельным списком, а не узлами на холсте:
  // сотня одиночек по краю карты сделала бы её нечитаемой. Только в пределах
  // области — по всей базе это 1800 записей компендиума и прочий шум.
  const isolated: GraphNode[] = [];
  if (scopeQueries && !focus) {
    // Узел на холсте — не одиночка, даже без рёбер (сессии ленты).
    const connected = new Set<string>(nodes.map((n) => n.key));
    for (const e of visibleEdges) {
      connected.add(e.from);
      connected.add(e.to);
    }
    for (const [type, query] of scopeQueries) {
      if (!NODE_TABLES[type]) continue;
      if (allowedTypes && !allowedTypes.has(type)) continue;
      const { table, nameCol, archivable = true } = NODE_TABLES[type];
      assertSafeIdent("table", table);
      assertSafeIdent("nameCol", nameCol);
      const rows = db
        .prepare(
          `SELECT id, ${nameCol} as name FROM ${table} WHERE id IN (${query.sql})` +
            (archivable ? " AND archived_at IS NULL" : "")
        )
        .all(query.param) as { id: number; name: string }[];
      for (const r of rows) {
        const key = `${type}:${r.id}`;
        if (connected.has(key)) continue;
        isolated.push({ key, type, id: r.id, title: r.name ?? "" });
      }
    }
    isolated.sort((a, b) => a.type.localeCompare(b.type) || (a.title ?? "").localeCompare(b.title ?? ""));
  }

  const result = { nodes, edges: visibleEdges, isolated };
  graphCache.set(cacheKey, { data: result, expires: Date.now() + GRAPH_CACHE_TTL });
  // Evict stale entries (amortized cleanup).
  if (graphCache.size > 50) {
    const now = Date.now();
    for (const [k, v] of graphCache) { if (v.expires < now) graphCache.delete(k); }
  }
  res.json(result);
});

// Sessions whose Задумка/Основные события text @-mentions this entity —
// backs the "Упоминания" tab on Being/Location/Community/Artifact pages.
// syncMentionLinks always writes from_type = the entity that OWNS the text
// (always "session" here, since idea_notes/main_events go through
// EditableTextCard), so this only needs to look in one direction.
linksRouter.get("/mentioning-sessions", (req, res) => {
  const { type, id } = req.query as { type?: string; id?: string };
  if (!type || !id) return res.status(400).json({ error: "type and id are required" });
  const rows = db
    .prepare(
      `SELECT s.id, s.date, s.title, s.campaign_id, s.status, c.name as campaign_name,
              ${SESSION_NUMBER_SQL} as session_number
       FROM generic_links gl
       JOIN sessions s ON s.id = gl.from_id
       JOIN campaigns c ON c.id = s.campaign_id
       WHERE gl.from_type = 'session' AND gl.to_type = ? AND gl.to_id = ? AND gl.section = 'mention'
         AND s.archived_at IS NULL
       ORDER BY s.date DESC`
    )
    .all(type, id);
  res.json(rows);
});

linksRouter.get("/", (req, res) => {
  const { type, id, section } = req.query as { type?: string; id?: string; section?: string };
  if (!type || !id) return res.status(400).json({ error: "type and id are required" });
  // Количество приезжает вместе со связью: панели пульта показывают «1к6»
  // рядом с именем, и отдельным запросом за спутником ходить незачем.
  const rows = section
    ? db
        .prepare(
          `SELECT gl.*, lc.qty, lp.data AS participation FROM generic_links gl
           LEFT JOIN link_cast lc ON lc.link_id = gl.id
           LEFT JOIN link_participation lp ON lp.link_id = gl.id
           WHERE ((gl.from_type = ? AND gl.from_id = ?) OR (gl.to_type = ? AND gl.to_id = ?)) AND gl.section = ?`
        )
        .all(type, id, type, id, section)
    : db
        .prepare(
          `SELECT gl.*, lc.qty, lp.data AS participation FROM generic_links gl
           LEFT JOIN link_cast lc ON lc.link_id = gl.id
           LEFT JOIN link_participation lp ON lp.link_id = gl.id
           WHERE (gl.from_type = ? AND gl.from_id = ?) OR (gl.to_type = ? AND gl.to_id = ?)`
        )
        .all(type, id, type, id);
  // Роль и тактика в сцене (Q18) — объектом, а не строкой JSON.
  res.json(
    (rows as { participation?: string | null }[]).map((r) => ({
      ...r,
      participation: r.participation ? parseSceneParticipation(r.participation) : null,
    }))
  );
});

linksRouter.post("/", (req, res) => {
  const error = sessionEventLinkError(req.body);
  if (error) return res.status(400).json({ error });
  const { from_type, from_id, to_type, to_id, section, origin } = req.body as {
    from_type: string;
    from_id: number;
    to_type: string;
    to_id: number;
    section?: string;
    origin?: string;
  };
  if (!from_type || !from_id || !to_type || !to_id)
    return res.status(400).json({ error: "from_type, from_id, to_type, to_id are required" });
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO generic_links (from_type, from_id, to_type, to_id, section, origin) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(from_type, from_id, to_type, to_id, section ?? null, origin === "live" ? "live" : "planned");
  res.status(201).json({ ok: true, id: info.lastInsertRowid });
  graphCache.clear();
});

linksRouter.delete("/:id", (req, res) => {
  db.prepare("DELETE FROM generic_links WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
  graphCache.clear();
});

// --- Подвешенные ссылки: те, чья цель на этом устройстве не установлена ---

// Сколько раз по базе встречается ссылка на одну и ту же отсутствующую цель.
// Окно «ссылка не работает» показывает это число, чтобы человек понимал
// масштаб прежде, чем нажать «убрать».
linksRouter.get("/dangling", (req, res) => {
  const type = String(req.query.type || "");
  const uid = String(req.query.uid || "");
  if (!type || !uid) return res.status(400).json({ error: "нужны type и uid" });
  const want = normUid(uid);
  let count = 0;
  for (const { table, column } of mentionTextColumns()) {
    const rows = db
      .prepare(`SELECT ${column} AS v FROM ${table} WHERE ${column} LIKE '%[[' || ? || '@' || ? || '|%'`)
      .all(type, uid) as { v: string }[];
    for (const r of rows) {
      count += scanMentions(r.v || "").filter(
        (m) => m.kind === "ref" && m.type === type && normUid(m.uid) === want
      ).length;
    }
  }
  res.json({ count });
});

// Снятие ссылки: подпись остаётся обычным текстом.
//
// Снимается везде, а не в одном месте: подвешенная ссылка на отсутствующую
// сущность повторяется в десятках текстов сразу (одно приключение — десяток
// упоминаний), и убирать их поштучно означало бы открыть окно двадцать раз
// подряд ради одного и того же решения.
linksRouter.post("/dangling/strip", (req, res) => {
  const { type, uid } = req.body as { type?: string; uid?: string };
  if (!type || !uid) return res.status(400).json({ error: "нужны type и uid" });
  const want = normUid(uid);
  const removed = rewriteAllMentions((m) =>
    m.kind === "ref" && m.type === type && normUid(m.uid) === want ? m.label : null
  );
  res.json({ removed });
});

// --- Ссылки, указывающие в никуда ---
//
// Наследство в чистом виде: токен со старым локальным id, чья цель давно
// удалена. Разовая миграция такие схлопнула, но она не заходит в
// `modules.source_json` — а оттуда старый токен может всплыть при
// разворачивании модуля. Опознать его цель нечем: глобального ключа у
// пропавшей строки не было и уже не будет.
//
// Уборка схлопывает их в обычный текст — подпись остаётся, ложная ссылка
// уходит. Делается кнопкой, а не сама при обновлении: это единственное место,
// где приложение переписало бы тексты пользователя без его просьбы.

interface BrokenSample {
  type: string;
  label: string;
}

function scanBroken(): { count: number; samples: BrokenSample[] } {
  const samples: BrokenSample[] = [];
  const seen = new Set<string>();
  let count = 0;
  for (const { table, column } of mentionTextColumns()) {
    const rows = db
      .prepare(`SELECT ${column} AS v FROM ${table} WHERE ${column} LIKE '%[[%'`)
      .all() as { v: string | null }[];
    for (const row of rows) {
      for (const m of scanMentions(row.v || "")) {
        if (m.kind !== "legacy" || !MENTIONABLE[m.type] || exists(m.type, m.id)) continue;
        count++;
        const key = `${m.type}:${m.id}`;
        if (seen.has(key) || samples.length >= 12) continue;
        seen.add(key);
        samples.push({ type: m.type, label: m.label });
      }
    }
  }
  return { count, samples };
}

linksRouter.get("/broken", (_req, res) => {
  res.json(scanBroken());
});

linksRouter.post("/broken/strip", (_req, res) => {
  const removed = rewriteAllMentions((m) =>
    m.kind === "legacy" && MENTIONABLE[m.type] && !exists(m.type, m.id) ? m.label : null
  );
  res.json({ removed });
});
