import { useEffect, useRef, useState } from "react";
import { LegacyFormActions } from "./LegacyFormActions";
import { Modal } from "./Modal";

export type CropShape = "background" | "square" | "thumbnail";

// Container box each shape crops into — background is a 16:9 banner,
// square is used for avatars/item photos, thumbnail is 16:10 as campaign-tile.
const BOX: Record<CropShape, { w: number; h: number; outW: number; outH: number; label: string }> = {
  background: { w: 480, h: 270, outW: 1600, outH: 900, label: "фон (16:9)" },
  square: { w: 320, h: 320, outW: 640, outH: 640, label: "квадрат 1:1" },
  thumbnail: { w: 360, h: 225, outW: 900, outH: 562, label: "тамбнейл (16:10)" },
};

interface Props {
  file: File;
  shape: CropShape;
  preview?: "dnd-portrait";
  onCancel: () => void;
  onSkip: (file: File) => void;
  onConfirm: (file: File) => void;
}

export function ImageCropModal({ file, shape, preview, onCancel, onSkip, onConfirm }: Props) {
  const box = BOX[shape];
  const imgRef = useRef<HTMLImageElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; startOffset: { x: number; y: number } } | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  useEffect(() => {
    const viewport = containerRef.current;
    if (!viewport) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((z) => Math.min(4, Math.max(1, z - event.deltaY * 0.001)));
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, []);

  const baseScale = natural ? Math.max(box.w / natural.w, box.h / natural.h) : 1;
  const dispScale = baseScale * zoom;
  const dispW = natural ? natural.w * dispScale : 0;
  const dispH = natural ? natural.h * dispScale : 0;
  const maxOffsetX = Math.max(0, (dispW - box.w) / 2);
  const maxOffsetY = Math.max(0, (dispH - box.h) / 2);

  function clamp(o: { x: number; y: number }, mx: number, my: number) {
    return { x: Math.min(mx, Math.max(-mx, o.x)), y: Math.min(my, Math.max(-my, o.y)) };
  }

  function handlePointerDown(e: React.PointerEvent) {
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = { startX: e.clientX, startY: e.clientY, startOffset: offset };
  }
  function handlePointerMove(e: React.PointerEvent) {
    if (!dragRef.current) return;
    const ratio = box.w / (containerRef.current?.getBoundingClientRect().width || box.w);
    const dx = (e.clientX - dragRef.current.startX) * ratio;
    const dy = (e.clientY - dragRef.current.startY) * ratio;
    setOffset(
      clamp(
        { x: dragRef.current.startOffset.x + dx, y: dragRef.current.startOffset.y + dy },
        maxOffsetX,
        maxOffsetY
      )
    );
  }
  function handlePointerUp() {
    dragRef.current = null;
  }
  function handleZoomSlider(v: number) {
    setZoom(v);
  }

  // Re-clamp whenever zoom changes the max pan range.
  useEffect(() => {
    setOffset((o) => clamp(o, maxOffsetX, maxOffsetY));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, natural]);

  function drawCrop(canvas: HTMLCanvasElement) {
    const img = imgRef.current;
    if (!img || !natural) return false;
    const srcLeft = (dispW / 2 - box.w / 2 - offset.x) / dispScale;
    const srcTop = (dispH / 2 - box.h / 2 - offset.y) / dispScale;
    const srcW = box.w / dispScale;
    const srcH = box.h / dispScale;
    canvas.width = box.outW;
    canvas.height = box.outH;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, box.outW, box.outH);
    ctx.drawImage(img, srcLeft, srcTop, srcW, srcH, 0, 0, box.outW, box.outH);
    return true;
  }

  useEffect(() => {
    if (previewRef.current) drawCrop(previewRef.current);
  }, [natural, zoom, offset, preview]);

  function handleConfirm() {
    const canvas = document.createElement("canvas");
    if (!drawCrop(canvas)) return;
    canvas.toBlob(
      (blob) => {
        if (blob) onConfirm(new File([blob], "cropped.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9
    );
  }

  return (
    <Modal onClose={onCancel}>
      <h3>Обрезка изображения</h3>
      <p className="muted">Формат: {box.label}. Перетащите картинку, чтобы выбрать область, колесо мыши — зум.</p>
      <div className={preview ? "crop-with-portrait-preview" : undefined}>
      <div
        ref={containerRef}
        className="crop-viewport"
        style={{ width: box.w, maxWidth: "100%", aspectRatio: `${box.w} / ${box.h}` }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {url && (
          <img
            ref={imgRef}
            src={url}
            alt=""
            draggable={false}
            onLoad={(e) =>
              setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
            }
            style={{
              width: natural ? `${dispW / box.w * 100}%` : undefined,
              height: natural ? `${dispH / box.h * 100}%` : undefined,
              left: `${50 + offset.x / box.w * 100}%`,
              top: `${50 + offset.y / box.h * 100}%`,
              transform: "translate(-50%, -50%)",
            }}
          />
        )}
      </div>
      {preview === "dnd-portrait" && <section className="crop-portrait-preview" aria-label="Превью портрета на чарнике">
        <strong>На чарнике</strong>
        <div className="crop-portrait-surface dnd-card-portrait">
          <canvas ref={previewRef} aria-label="Кадрированный портрет с градиентом" />
          <div className="dnd-card-portrait-grain" />
          <div className="dnd-card-portrait-fade" />
        </div>
        <p className="muted">Превью обновляется при перемещении и увеличении. Градиент накладывается на чарнике и не записывается в картинку.</p>
      </section>}
      </div>
      <label className="row" style={{ alignItems: "center", gap: 8 }}>
        Зум
        <input
          type="range"
          min={1}
          max={4}
          step={0.01}
          value={zoom}
          onChange={(e) => handleZoomSlider(Number(e.target.value))}
          style={{ flex: 1 }}
        />
      </label>
      <LegacyFormActions>
        <button className="primary" onClick={handleConfirm} disabled={!natural}>
          Обрезать и загрузить
        </button>
        <button onClick={() => onSkip(file)}>Пропустить и загрузить как есть</button>
        <button onClick={onCancel}>Отмена</button>
      </LegacyFormActions>
    </Modal>
  );
}
