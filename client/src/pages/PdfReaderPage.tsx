import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask } from "pdfjs-dist";
import { EventBus, PDFViewer, PDFLinkService, PDFFindController } from "pdfjs-dist/web/pdf_viewer.mjs";
import workerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import { getAuthToken } from "../api/client";
import { useAfterWrite, useResource, write } from "../data/hooks";
import { readResource } from "../data/imperative";
import type { Resource } from "../types";
import { addToBag } from "../bag";
import { NavIcon } from "../components/NavIcons";
import { PdfNotesPanel } from "./PdfNotesPanel";
import { PdfEntityPanel, type PdfEntitySource } from "./PdfEntityPanel";
import { capturePdfSelection, mergePdfLineRects, DEFAULT_PDF_PREFERENCES, type PdfAnchor, type PdfNote, type PdfNoteDraft, type PdfReaderPreferences } from "./pdfNotes";
import "./pdf-reader.css";
import "./book-library.css";
import {FileBookControls} from "../components/mastering/FileBookControls";
import { findSearchRange, searchJump, showSearchRange } from "../searchHighlight";

GlobalWorkerOptions.workerSrc = workerUrl;

type OutlineItem = {
  title: string;
  dest: string | unknown[] | null;
  items: OutlineItem[];
};

type Reader = { viewer: PDFViewer; bus: EventBus; linkService: PDFLinkService; task: PDFDocumentLoadingTask };
type SelectionMenu = { draft: PdfNoteDraft; range: Range };
type NoteComposer = { id: string | null; draft: PdfNoteDraft; body: string };

function OutlineList({ items, prefix = "", expanded, onToggle, onSelect }: {
  items: OutlineItem[];
  prefix?: string;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  onSelect: (item: OutlineItem, key: string) => void;
}) {
  return <ul className="pdf-reader__outline-list">
    {items.map((item, index) => {
      const key = prefix ? `${prefix}.${index}` : String(index);
      const hasChildren = item.items.length > 0;
      const isExpanded = expanded.has(key);
      return <li key={key}>
        <div className="pdf-reader__outline-row">
          {hasChildren ? (
            <button type="button" className="pdf-reader__outline-toggle" aria-label={`${isExpanded ? "Свернуть" : "Развернуть"} ${item.title}`}
              aria-expanded={isExpanded} onClick={() => onToggle(key)}>{isExpanded ? "▾" : "▸"}</button>
          ) : <span className="pdf-reader__outline-spacer" />}
          <button type="button" className="pdf-reader__outline-entry" disabled={!item.dest && !hasChildren}
            onClick={() => onSelect(item, key)}>{item.title || "Без названия"}</button>
        </div>
        {hasChildren && isExpanded && <OutlineList items={item.items} prefix={key} expanded={expanded} onToggle={onToggle} onSelect={onSelect} />}
      </li>;
    })}
  </ul>;
}

export function PdfReaderPage() {
  const { id } = useParams();
  const location = useLocation();
  const from = (location.state as { from?: unknown } | null)?.from;
  const returnTo = typeof from === "string" && from.startsWith("/") && !from.startsWith("//") ? from : "/mastering";
  const { data: resource, loading, error: resourceError } = useResource<Resource>(id ? `/resources/${id}` : null);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<Reader | null>(null);
  const outlineButtonRef = useRef<HTMLButtonElement>(null);
  const outlineCloseRef = useRef<HTMLButtonElement>(null);
  const selectionMenuRef = useRef<HTMLDivElement>(null);
  const [bookmarkSlot, setBookmarkSlot] = useState<HTMLSpanElement | null>(null);
  const [metadataSlot, setMetadataSlot] = useState<HTMLElement | null>(null);
  const [page, setPage] = useState(1);
  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const [bagMessage, setBagMessage] = useState("");
  const [pageCount, setPageCount] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [query, setQuery] = useState("");
  const [ignoredJump, setIgnoredJump] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [outlineError, setOutlineError] = useState("");
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [expandedOutline, setExpandedOutline] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<PdfNote[]>([]);
  const orderedNotes = useMemo(() => [...notes].sort((a, b) =>
    (a.page_number ?? Number.POSITIVE_INFINITY) - (b.page_number ?? Number.POSITIVE_INFINITY) ||
    (a.anchors[0]?.rects[0]?.y ?? 0) - (b.anchors[0]?.rects[0]?.y ?? 0) ||
    (a.anchors[0]?.rects[0]?.x ?? 0) - (b.anchors[0]?.rects[0]?.x ?? 0) ||
    a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)), [notes]);
  const noteNumbers = useMemo(() => new Map(orderedNotes.filter((note) => note.page_number != null && note.quote)
    .map((note, index) => [note.id, index + 1])), [orderedNotes]);
  const [preferences, setPreferences] = useState<PdfReaderPreferences>(DEFAULT_PDF_PREFERENCES);
  const preferencesRef = useRef(preferences);
  const requestedNotes = useRef<string | null>(null);
  const preferenceSaveRef = useRef(Promise.resolve());
  const [notesError, setNotesError] = useState("");
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenu | null>(null);
  const [composer, setComposer] = useState<NoteComposer | null>(null);
  const [entitySelection, setEntitySelection] = useState<{ quote: string; page: number | null } | null>(null);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(() => new URLSearchParams(location.search).has("notes"));
  const [continuousNotes, setContinuousNotes] = useState(() => new URLSearchParams(location.search).get("notes") === "text");
  const [savingNote, setSavingNote] = useState(false);
  const [hoveredNoteId, setHoveredNoteId] = useState<string | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [reattachId, setReattachId] = useState<string | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  const fileUrl = resource?.file_url?.split("?")[0];
  const isPdf = !!resource?.file_url && (resource.category === "pdf" || /\.pdf$/i.test(fileUrl ?? ""));
  const notesPath = id && isPdf ? `/resources/${id}/pdf-notes` : null;
  const preferencesPath = id && isPdf ? `/resources/${id}/pdf-reader-preferences` : null;
  const notesQuery = useResource<PdfNote[]>(notesPath);
  const markdownPath = id && isPdf && notes.length ? `/resources/${id}/pdf-notes-markdown` : null;
  const preferencesQuery = useResource<PdfReaderPreferences>(preferencesPath);
  const sourceQuery = useResource<PdfEntitySource[]>(id && isPdf ? `/pdf-entity-sources/resource/${id}` : null);
  const afterWrite = useAfterWrite();

  useEffect(() => { setNotes(notesQuery.data ?? []); }, [notesQuery.data, id]);
  useEffect(() => {
    if (!ready) return;
    const requested = Number(new URLSearchParams(location.search).get("page"));
    const viewer = readerRef.current?.viewer;
    if (viewer && Number.isInteger(requested) && requested > 0 && requested <= pageCount) viewer.currentPageNumber = requested;
  }, [ready, pageCount, location.search]);
  useEffect(() => {
    const reader = readerRef.current;
    const container = containerRef.current;
    const jump = searchJump(location.search);
    const requested = Number(new URLSearchParams(location.search).get("page"));
    if (!ready || !reader || !container || !jump || ignoredJump === location.key ||
        !Number.isSafeInteger(requested) || requested < 1 || requested > pageCount) return;
    reader.bus.dispatch("findbarclose", { source: null });
    setQuery(jump.query);
    reader.viewer.scrollPageIntoView({ pageNumber: requested });
    let cleanup: (() => void) | undefined;
    let scrolled = false;
    function highlight() {
      const pageElement: HTMLElement | undefined = reader?.viewer.getPageView(requested - 1)?.div;
      const layer = pageElement?.querySelector<HTMLElement>(".textLayer");
      const range = layer && findSearchRange(layer, jump!, false);
      if (!range) return;
      cleanup?.();
      cleanup = showSearchRange(range, { container: container!, scroll: !scrolled });
      scrolled = true;
    }
    const onTextLayer = ({ pageNumber }: { pageNumber: number }) => {
      if (pageNumber === requested) highlight();
    };
    reader.bus.on("textlayerrendered", onTextLayer);
    const frame = requestAnimationFrame(highlight);
    return () => {
      cancelAnimationFrame(frame);
      reader.bus.off("textlayerrendered", onTextLayer);
      cleanup?.();
    };
  }, [ready, pageCount, location.search, location.key, ignoredJump]);
  useEffect(() => {
    if (!preferencesQuery.data) return;
    const requestKey = `${id}:${location.search}`;
    const requested = requestedNotes.current !== requestKey && new URLSearchParams(location.search).has("notes");
    requestedNotes.current = requestKey;
    const next = requested ? { ...preferencesQuery.data, notes_collapsed: false } : preferencesQuery.data;
    preferencesRef.current = next;
    setPreferences(next);
  }, [preferencesQuery.data, location.search, id]);

  useEffect(() => {
    const view = new URLSearchParams(location.search).get("notes");
    setMobilePanelOpen(view !== null);
    setContinuousNotes(view === "text");
  }, [id, location.search]);

  useEffect(() => {
    if (!fileUrl || !isPdf || !containerRef.current || !viewerRef.current) return;
    let disposed = false;
    const bus = new EventBus();
    const linkService = new PDFLinkService({ eventBus: bus });
    const findController = new PDFFindController({ eventBus: bus, linkService });
    const viewer = new PDFViewer({
      container: containerRef.current, viewer: viewerRef.current,
      eventBus: bus, linkService, findController, textLayerMode: 1, annotationMode: 1,
    });
    linkService.setViewer(viewer);
    const token = getAuthToken();
    const task = getDocument({ url: fileUrl, httpHeaders: token ? { Authorization: `Bearer ${token}` } : undefined });
    readerRef.current = { viewer, bus, linkService, task };
    setReady(false);
    setError("");
    setOutline([]);
    setOutlineLoading(true);
    setOutlineError("");
    setOutlineOpen(false);
    setPage(1);
    setPageDraft(null);
    setBagMessage("");
    setPageCount(0);
    setSelectionMenu(null);
    setComposer(null);
    setEntitySelection(null);
    setActiveNoteId(null);
    setHoveredNoteId(null);
    setReattachId(null);
    bus.on("pagesinit", () => {
      if (disposed) return;
      viewer.currentScaleValue = "page-width";
      setReady(true);
      setLayoutTick((value) => value + 1);
    });
    bus.on("pagesloaded", () => { if (!disposed) setLayoutTick((value) => value + 1); });
    bus.on("pagerendered", () => { if (!disposed) setLayoutTick((value) => value + 1); });
    bus.on("pagechanging", (event: { pageNumber: number }) => { if (!disposed) setPage(event.pageNumber); });
    bus.on("scalechanging", () => {
      if (!disposed) {
        setZoom(Math.round(viewer.currentScale * 100));
        if (selectionMenuRef.current) window.getSelection()?.removeAllRanges();
        setSelectionMenu(null);
        setLayoutTick((value) => value + 1);
      }
    });
    void task.promise.then((doc) => {
      if (disposed) return;
      setPageCount(doc.numPages);
      linkService.setDocument(doc);
      viewer.setDocument(doc);
      void doc.getOutline().then((items) => {
        if (disposed) return;
        const entries = (items ?? []) as OutlineItem[];
        setOutline(entries);
        setExpandedOutline(new Set(entries.map((_, index) => String(index))));
      }).catch(() => {
        if (!disposed) setOutlineError("Не удалось прочитать оглавление PDF");
      }).finally(() => {
        if (!disposed) setOutlineLoading(false);
      });
    }).catch((reason: unknown) => {
      if (!disposed) setError(reason instanceof Error ? reason.message : "Не удалось открыть PDF");
      if (!disposed) setOutlineLoading(false);
    });
    return () => {
      disposed = true;
      readerRef.current = null;
      void task.destroy();
    };
  }, [fileUrl, isPdf]);

  useEffect(() => {
    if (outlineOpen) outlineCloseRef.current?.focus();
  }, [outlineOpen]);

  useEffect(() => {
    const container = containerRef.current;
    const viewer = readerRef.current?.viewer;
    if (!ready || !container || !viewer) return;

    let width = container.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = container.clientWidth;
      if (!nextWidth || width === nextWidth) return;
      width = nextWidth;
      if (viewer.currentScaleValue === "page-width") viewer.currentScaleValue = "page-width";
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [ready]);

  useEffect(() => {
    if (!selectionMenu && !reattachId) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (selectionMenu) window.getSelection()?.removeAllRanges();
        setSelectionMenu(null);
        setReattachId(null);
      }
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [selectionMenu, reattachId]);

  useLayoutEffect(() => {
    const menu = selectionMenuRef.current;
    const container = containerRef.current;
    const viewport = menu?.offsetParent;
    if (!menu || !container || !viewport || !selectionMenu) return;
    const { range } = selectionMenu;
    const positionMenu = () => {
      const { left, top } = viewport.getBoundingClientRect();
      const box = container.getBoundingClientRect();
      const right = box.left + container.clientWidth;
      const bottom = box.top + container.clientHeight;
      const visible = [...range.getClientRects()].filter((rect) =>
        rect.width > 1 && rect.height > 1 && rect.bottom > box.top && rect.top < bottom &&
        rect.right > box.left && rect.left < right);
      if (!visible.length) {
        menu.hidden = true;
        return;
      }
      menu.hidden = false;
      const margin = 8;
      menu.style.maxWidth = `${Math.max(0, container.clientWidth - margin * 2)}px`;
      const minX = Math.min(...visible.map((rect) => rect.left));
      const minY = Math.min(...visible.map((rect) => rect.top));
      const maxY = Math.max(...visible.map((rect) => rect.bottom));
      const below = maxY + margin;
      const preferredY = below + menu.offsetHeight <= bottom ? below : minY - margin - menu.offsetHeight;
      menu.style.left = `${Math.max(box.left + margin, Math.min(minX, right - margin - menu.offsetWidth)) - left}px`;
      menu.style.top = `${Math.max(box.top + margin, Math.min(preferredY, bottom - margin - menu.offsetHeight)) - top}px`;
    };
    const onSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed || selection.getRangeAt(0) !== range) setSelectionMenu(null);
    };
    const observer = new ResizeObserver(positionMenu);
    observer.observe(container);
    container.addEventListener("scroll", positionMenu);
    document.addEventListener("selectionchange", onSelectionChange);
    positionMenu();
    return () => {
      observer.disconnect();
      container.removeEventListener("scroll", positionMenu);
      document.removeEventListener("selectionchange", onSelectionChange);
    };
  }, [selectionMenu]);

  useEffect(() => {
    if (!bagMessage) return;
    const timer = window.setTimeout(() => setBagMessage(""), 3000);
    return () => window.clearTimeout(timer);
  }, [bagMessage]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    const clear = () => viewer.querySelectorAll(".pdf-reader__highlight-layer, .pdf-reader__pin-layer").forEach((layer) => layer.remove());
    const layers = new Map<number, { overlay: HTMLDivElement; pins: HTMLDivElement; left: number; lastPinCenter: number }>();
    const container = containerRef.current;
    const visibleLeft = (container?.getBoundingClientRect().left ?? 0) - (container?.scrollLeft ?? 0);
    const pages = new Map([...viewer.querySelectorAll<HTMLElement>(".page")].map((element) =>
      [Number(element.dataset.pageNumber), element] as const));
    const draw = (anchors: PdfAnchor[], kind: "saved" | "selection", noteNumber?: number) => {
      for (const [anchorIndex, anchor] of anchors.entries()) {
        const pageElement = pages.get(anchor.page);
        if (!pageElement) continue;
        let layer = layers.get(anchor.page);
        if (!layer) {
          const overlay = document.createElement("div");
          overlay.className = "pdf-reader__highlight-layer";
          overlay.setAttribute("aria-hidden", "true");
          // Note coordinates use the page's border box, including the PDF.js gutter.
          const border = getComputedStyle(pageElement);
          overlay.style.inset = [border.borderTopWidth, border.borderRightWidth, border.borderBottomWidth, border.borderLeftWidth]
            .map((width) => `${-parseFloat(width)}px`).join(" ");
          const pins = document.createElement("div");
          pins.className = "pdf-reader__pin-layer";
          pins.setAttribute("aria-hidden", "true");
          pins.style.inset = overlay.style.inset;
          pageElement.append(overlay, pins);
          const pageLeft = pageElement.getBoundingClientRect().left;
          const left = Math.min(0, Math.max(-12, visibleLeft + 2 - pageLeft));
          layer = { overlay, pins, left, lastPinCenter: 0 };
          layers.set(anchor.page, layer);
        }
        const rects = mergePdfLineRects(anchor.rects);
        const first = rects[0];
        if (first && noteNumber != null && anchorIndex === 0) {
          const pin = document.createElement("span");
          pin.className = "pdf-reader__note-pin";
          pin.textContent = String(noteNumber);
          const center = (first.y + first.h / 2) * pageElement.offsetHeight;
          layer.lastPinCenter = Math.max(center, layer.lastPinCenter + 20);
          pin.style.top = `${layer.lastPinCenter}px`;
          pin.style.left = `${layer.left}px`;
          layer.pins.append(pin);
        }
        for (const rect of rects) {
          const mark = document.createElement("div");
          mark.className = `pdf-reader__highlight is-${kind}`;
          mark.style.left = `${rect.x * 100}%`;
          mark.style.top = `${rect.y * 100}%`;
          mark.style.width = `${rect.w * 100}%`;
          mark.style.height = `${rect.h * 100}%`;
          layer.overlay.append(mark);
        }
      }
    };
    for (const note of orderedNotes) {
      if (note.needs_reattach || (!preferences.show_highlights && note.id !== hoveredNoteId)) continue;
      draw(note.anchors, "saved", noteNumbers.get(note.id));
    }
    if (selectionMenu) draw(selectionMenu.draft.anchors, "selection");
    return clear;
  }, [orderedNotes, noteNumbers, preferences.show_highlights, hoveredNoteId, ready, layoutTick, selectionMenu]);

  function closeOutline() {
    setOutlineOpen(false);
    outlineButtonRef.current?.focus();
  }

  function toggleOutline(key: string) {
    setExpandedOutline((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function selectOutlineItem(item: OutlineItem, key: string) {
    if (!item.dest) {
      toggleOutline(key);
      return;
    }
    const destination = item.dest;
    void readerRef.current?.linkService.goToDestination(destination).catch(() => {
      setOutlineError("Не удалось перейти к этому разделу");
    });
  }

  function updatePreferences(patch: Partial<PdfReaderPreferences>) {
    if (!preferencesPath) return;
    const next = { ...preferencesRef.current, ...patch };
    preferencesRef.current = next;
    setPreferences(next);
    preferenceSaveRef.current = preferenceSaveRef.current.catch(() => undefined)
      .then(() => write.put(preferencesPath, next))
      .then(() => { afterWrite([{ path: preferencesPath }]); })
      .catch(() => { setNotesError("Не удалось сохранить настройки заметок"); });
  }

  function showSelectionActions() {
    window.setTimeout(() => {
      const viewer = viewerRef.current;
      const selection = window.getSelection();
      const draft = viewer && capturePdfSelection(viewer);
      setSelectionMenu(draft && selection?.rangeCount ? { draft, range: selection.getRangeAt(0) } : null);
    }, 0);
  }

  function putQuoteInBag(draft: PdfNoteDraft) {
    const sourcePage = draft.anchors[0]?.page;
    if (!resource || !sourcePage) return;
    try {
      const result = addToBag({
        type: "resource",
        id: resource.id,
        title: resource.name.replace(/[<>]/g, "").slice(0, 200),
        pdfQuote: { page: sourcePage, text: draft.quote },
      });
      if (result === "ok" || result === "duplicate") {
        setBagMessage(result === "ok" ? "Цитата в мешке" : "Цитата уже в мешке");
        setSelectionMenu(null);
        window.getSelection()?.removeAllRanges();
      } else {
        setBagMessage(result === "full" ? "Мешок полон" : "Не удалось добавить цитату");
      }
    } catch {
      setBagMessage("Не удалось добавить цитату");
    }
  }

  function openComposer(note?: PdfNote, draft?: PdfNoteDraft) {
    const source = draft ?? (note ? {
      quote: note.quote, anchors: note.anchors,
      context_before: note.context_before, context_after: note.context_after,
    } : { quote: "", anchors: [], context_before: "", context_after: "" });
    setComposer({ id: note?.id ?? null, draft: source, body: note?.body ?? "" });
    setSelectionMenu(null);
    window.getSelection()?.removeAllRanges();
    setEntitySelection(null);
    setMobilePanelOpen(true);
    if (preferences.notes_collapsed) updatePreferences({ notes_collapsed: false });
  }

  function openEntity(quote = "", selectedPage: number | null = null) {
    setEntitySelection({ quote, page: selectedPage });
    setMobilePanelOpen(true);
    setSelectionMenu(null);
    window.getSelection()?.removeAllRanges();
  }

  function showNotes() {
    setEntitySelection(null);
    setMobilePanelOpen(true);
    if (preferences.notes_collapsed) updatePreferences({ notes_collapsed: false });
  }

  function closeSide() {
    setEntitySelection(null);
    setMobilePanelOpen(false);
    updatePreferences({ notes_collapsed: true });
  }

  async function downloadNotes() {
    if (!markdownPath) return;
    try {
      const { content } = await readResource<{ content: string }>(markdownPath, { fresh: true });
      const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `pdf-${id}.notes.md`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setNotesError(reason instanceof Error ? reason.message : "Не удалось скачать заметки");
    }
  }

  async function saveNote() {
    if (!composer || !notesPath || !composer.body.trim()) return;
    setSavingNote(true);
    setNotesError("");
    try {
      if (composer.id) {
        const saved = await write.put<PdfNote>(`${notesPath}/${composer.id}`, { body: composer.body.trim() });
        setNotes((previous) => previous.map((note) => note.id === saved.id ? saved : note));
      } else {
        const saved = await write.post<PdfNote>(notesPath, { ...composer.draft, body: composer.body.trim() });
        setNotes((previous) => [...previous, saved]);
        setActiveNoteId(saved.id);
      }
      afterWrite([{ path: notesPath }, { path: `/resources/${id}/pdf-notes-markdown` }, { path: "/resources" }]);
      setComposer(null);
    } catch (reason) {
      setNotesError(reason instanceof Error ? reason.message : "Не удалось сохранить заметку");
    } finally {
      setSavingNote(false);
    }
  }

  async function deleteNote(note: PdfNote) {
    if (!notesPath || !window.confirm("Удалить заметку?")) return;
    setNotesError("");
    try {
      await write.del(`${notesPath}/${note.id}`);
      setNotes((previous) => previous.filter((item) => item.id !== note.id));
      if (activeNoteId === note.id) setActiveNoteId(null);
      afterWrite([{ path: notesPath }, { path: `/resources/${id}/pdf-notes-markdown` }, { path: "/resources" }]);
    } catch (reason) {
      setNotesError(reason instanceof Error ? reason.message : "Не удалось удалить заметку");
    }
  }

  async function reattachNote(draft: PdfNoteDraft) {
    if (!notesPath || !reattachId) return;
    setNotesError("");
    try {
      const saved = await write.put<PdfNote>(`${notesPath}/${reattachId}`, draft);
      setNotes((previous) => previous.map((note) => note.id === saved.id ? saved : note));
      setActiveNoteId(saved.id);
      setReattachId(null);
      setSelectionMenu(null);
      window.getSelection()?.removeAllRanges();
      afterWrite([{ path: notesPath }, { path: `/resources/${id}/pdf-notes-markdown` }, { path: "/resources" }]);
    } catch (reason) {
      setNotesError(reason instanceof Error ? reason.message : "Не удалось перепривязать заметку");
    }
  }

  function locateNote(note: PdfNote) {
    if (note.needs_reattach || note.page_number == null) return;
    const viewer = readerRef.current?.viewer;
    if (!viewer) return;
    const firstRect = note.anchors[0]?.rects[0];
    const pageView = viewer.getPageView(note.page_number - 1);
    if (firstRect && pageView) {
      const [, pdfY] = pageView.viewport.convertToPdfPoint(0, firstRect.y * pageView.viewport.height);
      viewer.scrollPageIntoView({ pageNumber: note.page_number, destArray: [null, { name: "XYZ" }, 0, pdfY, null], ignoreDestinationZoom: true });
    } else viewer.currentPageNumber = note.page_number;
    setActiveNoteId(note.id);
  }

  function goToPage(value: number) {
    const viewer = readerRef.current?.viewer;
    if (viewer && pageCount) viewer.currentPageNumber = Math.max(1, Math.min(pageCount, value));
  }

  function commitPage() {
    if (pageDraft && /^\d+$/.test(pageDraft)) goToPage(Number(pageDraft));
    setPageDraft(null);
  }

  function search(value: string, again = false) {
    setIgnoredJump(location.key);
    setQuery(value);
    readerRef.current?.bus.dispatch(value ? "find" : "findbarclose", value ? {
      source: null, type: again ? "again" : "", query: value,
      caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false,
    } : { source: null });
  }

  async function download() {
    if (!id) return;
    try {
      const fresh = await readResource<Resource>(`/resources/${id}`, { fresh: true });
      if (!fresh.file_url) throw new Error("Файл не найден");
      const link = document.createElement("a");
      link.href = fresh.file_url;
      link.download = `${fresh.name}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось скачать PDF");
    }
  }

  if (loading) return <p className="muted">Открываю Ресурс…</p>;
  if (resourceError) return <p role="alert">{resourceError} <Link to="/resources">К Ресурсам</Link></p>;
  if (!resource) return <p role="alert">Ресурс не найден. <Link to="/resources">К Ресурсам</Link></p>;
  if (!isPdf) return <p role="alert">У этого Ресурса нет загруженного PDF. <Link to="/resources">К Ресурсам</Link></p>;

  const panelOpen = !preferences.notes_collapsed || !!entitySelection;
  return (
    <section className="pdf-reader" aria-label={`Читалка: ${resource.name}`}>
      <header className="pdf-reader__toolbar">
        <div className="pdf-reader__header">
          <Link className="d-btn d-btn--sm" to={returnTo}>← Библиотека</Link>
          <div className="pdf-reader__identity">
            <strong className="pdf-reader__title" title={resource.name}>{resource.name}</strong>
            <small className="d-mono">PDF<span ref={setMetadataSlot} /></small>
          </div>
          <span ref={setBookmarkSlot} className="pdf-reader__bookmark-slot" />
          <details className="library-menu">
            <summary className="d-btn pdf-reader__icon-button" aria-label="Действия с PDF">⋯</summary>
            <div className="library-menu__items">
              {resource.file_url && <button type="button" onClick={() => void download()}>Скачать PDF</button>}
              {notes.length > 0 && <button type="button" onClick={() => void downloadNotes()}>Скачать заметки .md</button>}
              <FileBookControls page={page} pageCount={pageCount} ready={ready}
                readerHeader={{ actions: bookmarkSlot, bookmarkIcon: <NavIcon name="bookmark" />, metadata: metadataSlot }}
                onRestore={value => { if (Number.isInteger(value) && value > 0 && value <= pageCount && readerRef.current?.viewer) readerRef.current.viewer.currentPageNumber = value; }} />
            </div>
          </details>
        </div>
        <div className="pdf-reader__controls">
          <button ref={outlineButtonRef} type="button" aria-expanded={outlineOpen} aria-controls="pdf-reader-outline"
            className="d-btn" onClick={() => setOutlineOpen((value) => !value)} disabled={!ready}>
            <NavIcon name="menu" /> Главы
          </button>
          <div className="pdf-reader__stepper" role="group" aria-label="Страницы PDF">
            <button type="button" onClick={() => goToPage(page - 1)} disabled={!ready || page <= 1} aria-label="Предыдущая страница">‹</button>
            <div className="pdf-reader__stepper-value">
              <span className="pdf-reader__page-number">
                <span aria-hidden="true">{(pageDraft ?? String(page)) || "0"}</span>
                <input aria-label="Номер страницы" type="text" inputMode="numeric" size={1}
                  value={pageDraft ?? page} onFocus={(event) => event.currentTarget.select()} onBlur={commitPage}
                  onChange={(event) => setPageDraft(event.target.value)} disabled={!ready}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") setPageDraft(null);
                  }} />
              </span>
              <span aria-label={`Всего страниц: ${pageCount}`}>/ {pageCount || "—"}</span>
            </div>
            <button type="button" onClick={() => goToPage(page + 1)} disabled={!ready || page >= pageCount} aria-label="Следующая страница">›</button>
          </div>
          <div className="pdf-reader__stepper" role="group" aria-label="Масштаб PDF">
            <button type="button" onClick={() => { const v = readerRef.current?.viewer; if (v) v.currentScale = Math.max(0.5, v.currentScale / 1.2); }} disabled={!ready} aria-label="Уменьшить">−</button>
            <span className="pdf-reader__stepper-value">{zoom} %</span>
            <button type="button" onClick={() => { const v = readerRef.current?.viewer; if (v) v.currentScale = Math.min(3, v.currentScale * 1.2); }} disabled={!ready} aria-label="Увеличить">+</button>
          </div>
          <button type="button" className="d-btn" onClick={() => { const v = readerRef.current?.viewer; if (v) v.currentScaleValue = "page-width"; }} disabled={!ready}>По ширине</button>
          <button type="button" className="d-btn pdf-reader__panel-trigger" aria-expanded={panelOpen && mobilePanelOpen}
            onClick={showNotes} disabled={!ready}>Заметки · {notes.length}</button>
          {!panelOpen && <button type="button" className="d-btn pdf-reader__panel-desktop"
            onClick={showNotes} disabled={!ready}>Заметки · {notes.length}</button>}
          <label className="pdf-reader__search">
            <NavIcon name="search" />
            <input aria-label="Поиск в PDF" type="search" placeholder="Поиск в PDF" value={query} onChange={(event) => search(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") search(query, true); }} disabled={!ready} />
          </label>
        </div>
      </header>
      {error && <p className="pdf-reader__error" role="alert">PDF не открылся: {error}</p>}
      {!ready && !error && <p className="pdf-reader__loading">Загружаю PDF…</p>}
      {preferences.notes_collapsed && notesError && <p className="pdf-reader__error" role="alert">{notesError}</p>}
      <div className={`pdf-reader__viewport${panelOpen ? " has-side" : ""}${outlineOpen ? " has-outline" : ""}${selectionMenu ? " has-selection" : ""}`}>
        {outlineOpen && <nav id="pdf-reader-outline" className="pdf-reader__outline" aria-label="Главы PDF"
          onKeyDown={event => { if (event.key === "Escape") closeOutline(); }}>
          <header className="pdf-reader__outline-header">
            <strong>Главы PDF</strong>
            <button ref={outlineCloseRef} type="button" aria-label="Закрыть главы" onClick={closeOutline}>×</button>
          </header>
          <div className="pdf-reader__outline-body">
            {outlineLoading && <p className="muted">Загружаю оглавление…</p>}
            {outlineError && <p role="alert">{outlineError}</p>}
            {!outlineLoading && !outlineError && outline.length === 0 &&
              <p className="muted">В этом PDF нет встроенного оглавления с главами.</p>}
            <OutlineList items={outline} expanded={expandedOutline} onToggle={toggleOutline} onSelect={selectOutlineItem} />
          </div>
        </nav>}
        <div ref={containerRef} className="pdf-reader__container" tabIndex={0} onPointerUp={showSelectionActions}
          onKeyUp={(event) => { if (event.shiftKey) showSelectionActions(); }} onClick={(event) => {
          if (window.getSelection()?.toString().trim()) return;
          const element = event.target as HTMLElement;
          const pageElement = element.closest<HTMLElement>(".page");
          if (!pageElement) return;
          const box = pageElement.getBoundingClientRect();
          const pageNumber = Number(pageElement.dataset.pageNumber);
          const x = (event.clientX - box.left) / box.width;
          const y = (event.clientY - box.top) / box.height;
          const hit = notes.find((note) => !note.needs_reattach && note.anchors.some((anchor) =>
            anchor.page === pageNumber && anchor.rects.some((rect) =>
              x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h)));
          if (hit && preferences.show_highlights) { setActiveNoteId(hit.id); showNotes(); }
        }}>
          <div ref={viewerRef} className="pdfViewer" />
        </div>
        {panelOpen && <>
          {mobilePanelOpen && <button type="button" className="pdf-reader__sheet-backdrop" aria-label="Закрыть панель PDF"
            onClick={() => setMobilePanelOpen(false)} />}
          <aside className={`pdf-reader__side${mobilePanelOpen ? " is-open" : ""}`} aria-label="Панель PDF">
            <div className="pdf-reader__side-tabs">
              <div className="pdf-reader__side-tablist" role="tablist" aria-label="Панель PDF">
                <button type="button" role="tab" aria-selected={!entitySelection}
                  onClick={showNotes}>Заметки <span className="d-mono">{notes.length}</span></button>
                <button type="button" role="tab" aria-selected={!!entitySelection}
                  disabled={!ready} onClick={() => { if (!entitySelection) openEntity(); }}>Сущность из PDF</button>
              </div>
              <button type="button" className="pdf-reader__side-close" aria-label="Свернуть панель PDF" onClick={closeSide}>×</button>
            </div>
            {entitySelection ? <PdfEntityPanel key={`${id}-${entitySelection.quote}-${entitySelection.page}`} resource={resource}
              sources={sourceQuery.data ?? []} quote={entitySelection.quote} page={entitySelection.page} />
              : <PdfNotesPanel notes={orderedNotes} noteNumbers={noteNumbers} preferences={preferences} onPreferenceChange={updatePreferences}
                continuous={continuousNotes} onContinuousChange={setContinuousNotes}
                onAddNote={() => openComposer()} ready={ready}
                actions={{ onHover: setHoveredNoteId, onLocate: note => { locateNote(note); setMobilePanelOpen(false); }, onEdit: (note) => openComposer(note),
                  onDelete: (note) => void deleteNote(note), onReattach: (note) => { setReattachId(note.id); setSelectionMenu(null); setMobilePanelOpen(false); } }}
                activeId={activeNoteId} container={containerRef.current} viewer={viewerRef.current} zoom={zoom} layoutTick={layoutTick}
                loading={notesQuery.loading} error={notesError || notesQuery.error} />}
          </aside>
        </>}
        {reattachId && <div className="pdf-reader__reattach-hint" role="status">
          Выделите новую цитату для перепривязки заметки.
          <button type="button" onClick={() => setReattachId(null)}>Отмена</button>
        </div>}
        {selectionMenu && <div ref={selectionMenuRef} className="pdf-reader__selection-menu" role="group" aria-label="Действия с цитатой"
          onMouseDown={(event) => event.preventDefault()}>
          <button type="button" onClick={() => reattachId ? void reattachNote(selectionMenu.draft) : openComposer(undefined, selectionMenu.draft)}>
            {reattachId ? "Привязать к заметке" : "+ Заметка"}
          </button>
          {!reattachId && <>
            <button type="button" className="pdf-reader__selection-entity"
              onClick={() => openEntity(selectionMenu.draft.quote, selectionMenu.draft.anchors[0]?.page ?? page)}>В сущность</button>
            <button type="button" onClick={() => putQuoteInBag(selectionMenu.draft)}>В мешок</button>
          </>}
        </div>}
        {bagMessage && <div className="pdf-reader__bag-status" role="status">{bagMessage}</div>}
        {composer && <div className="pdf-reader__composer" role="dialog" aria-label={composer.id ? "Править заметку" : "Новая заметка"}>
          <div className="pdf-reader__composer-head"><strong>{composer.id ? "Править заметку" : "Новая заметка"}</strong>
            <button type="button" aria-label="Закрыть редактор заметки" onClick={() => setComposer(null)}>×</button></div>
          {composer.draft.quote ? <blockquote>{composer.draft.quote}</blockquote> : <p>Заметка ко всему PDF</p>}
          <textarea aria-label="Текст заметки" value={composer.body} onChange={(event) => setComposer({ ...composer, body: event.target.value })}
            placeholder="Ваши мысли о фрагменте…" />
          <button type="button" onClick={() => void saveNote()} disabled={savingNote || !composer.body.trim()}>
            {savingNote ? "Сохраняю…" : "Сохранить заметку"}</button>
        </div>}
      </div>
    </section>
  );
}
