import { animate, motion, useDragControls, useMotionValue, useMotionValueEvent, type PanInfo } from "motion/react";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { cn } from "../../lib/utils.ts";
import { getPreview, popOutPreview, setPreviewFrame, subscribePreview } from "../preview.ts";
import { capVelocity, cornerPosition, fit, frameScale, FULLSCREEN_BELOW, HEADER, layoutSize, MARGIN, nearestCorner, PEEK, SETTLE, TUCK_OVERFLOW, tuckPosition, widthBand, type Size } from "./geometry.ts";
import { loadLayout, STORAGE_KEY, type Corner } from "./layout.ts";
import { EDGES, startResize } from "./resize.ts";
import type { Shape } from "./shapes.ts";
import { TitleBar } from "./title-bar.tsx";

export function PreviewWindow() {
  const preview = useSyncExternalStore(subscribePreview, getPreview);
  const [layout, setLayout] = useState(loadLayout);
  const [busy, setBusy] = useState<null | "drag" | "resize">(null);
  const [slow, setSlow] = useState(false);
  const [, setViewport] = useState(0);
  const controls = useDragControls();
  // Position and size are Motion values: a drag or resize writes them straight to the element, all in
  // the same frame, with no React render until the pointer is released (then `layout` is saved).
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const width = useMotionValue(0);
  const height = useMotionValue(0);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [hover, setHover] = useState(false);
  // A press on a tucked window that never became a drag is a click: it comes out.
  const dragged = useRef(false);

  // On a small screen the window is the screen: no corners, dragging, resizing, shapes or zoom (the saved layout is kept for when it's wide again).
  const full = innerWidth < FULLSCREEN_BELOW;
  const size = full ? { width: innerWidth, height: innerHeight } : layoutSize(layout);
  const shape = full ? null : layout.shape;
  const zoom = full ? 1 : layout.zoom;
  const tucked = !full && layout.tucked;
  // What the iframe needs to size itself, current as of this render, for the motion value handlers.
  const fitting = useRef({ shape, zoom });
  fitting.current = { shape, zoom };
  // The title bar's layout changes at a few widths; a resize re-renders only when it crosses one.
  const [band, setBand] = useState(() => widthBand(size.width));

  /**
   * Sizes the iframe from the window's size: the page renders at the shape's width (or the window's,
   * over the zoom) and is scaled down to fit. Derived, not measured, so it moves in the same frame.
   */
  function fitFrame() {
    const frame = frameRef.current;
    if(!frame) return;
    const scale = frameScale(fitting.current, width.get());
    frame.style.width = `${width.get() / scale}px`;
    frame.style.height = `${Math.max(0, height.get() - HEADER) / scale}px`;
    frame.style.transform = `scale(${scale})`;
  }

  useMotionValueEvent(width, "change", value => {
    fitFrame();
    const next = widthBand(value);
    if(next !== band) setBand(next);
  });
  useMotionValueEvent(height, "change", fitFrame);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {}
  }, [layout]);

  // Re-fit and re-place when the editor's window resizes.
  useEffect(() => {
    function onResize() {
      setViewport(n => n + 1);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // In its corner, unless it's being moved: on opening, after a size change, after the window resizes.
  useLayoutEffect(() => {
    if(!preview.open || busy) return;
    width.set(size.width);
    height.set(size.height);
    fitFrame();
    if(x.isAnimating() || y.isAnimating()) return;
    const target = full ? { x: 0, y: 0 } : tucked ? tuckPosition(false) : cornerPosition(layout.corner, size);
    x.set(target.x);
    y.set(target.y);
  });

  // A tucked window leans out a little on hover.
  useEffect(() => {
    if(!tucked || busy) return;
    const target = tuckPosition(hover);
    void animate(x, target.x, SETTLE);
    void animate(y, target.y, SETTLE);
  }, [hover]);

  // Opened, pointed at a page or a block: it comes out to be seen.
  const reveals = useRef(preview.reveals);
  useEffect(() => {
    if(reveals.current === preview.reveals) return;
    reveals.current = preview.reveals;
    if(tucked) untuck();
  }, [preview.reveals]);

  // A page that never announces itself didn't get the preview script: the cookie was refused, or the site doesn't route through vibe().
  useEffect(() => {
    setSlow(false);
    if(!preview.open || preview.ready) return;
    const timer = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timer);
  }, [preview.open, preview.ready, preview.src]);

  // A release outside the browser can go unreported; the next move with no button held ends the drag.
  useEffect(() => {
    if(busy !== "drag") return;
    function onMove(event: PointerEvent) {
      if(event.buttons === 0) controls.stop();
    }
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [busy]);

  if(!preview.open || !preview.src) return null;

  // A fixed shape renders the page at its own width, scaled to the window; freeform at the zoom, as wide as the window allows.
  const scale = frameScale({ shape, zoom }, size.width);
  const page = shape
    ? { width: shape.width, height: Math.round(shape.width * shape.h / shape.w) }
    : { width: Math.round(size.width / scale), height: Math.round((size.height - HEADER) / scale) };

  /** Eases into a corner, carrying some of the throw's velocity: capped, so a hard flick can't sail past it. */
  function settle(corner: Corner, next: Size, velocity = { x: 0, y: 0 }) {
    const target = cornerPosition(corner, next);
    void animate(x, target.x, { ...SETTLE, velocity: capVelocity(velocity.x) });
    void animate(y, target.y, { ...SETTLE, velocity: capVelocity(velocity.y) });
  }

  function onDragEnd(_: unknown, info: PanInfo) {
    // Where a flick was heading decides the corner, and whether it tucks away.
    const px = x.get() + info.velocity.x * 0.2;
    const py = y.get() + info.velocity.y * 0.2;
    const corner = nearestCorner(px, py, size);
    const overflow = Math.max((px + size.width - innerWidth) / size.width, (py + size.height - innerHeight) / size.height);
    setBusy(null);
    setHover(false);
    if(corner === "br" && overflow > TUCK_OVERFLOW) {
      // No carried velocity: it's already heading off-screen, and must stop with its corner showing.
      const target = tuckPosition(false);
      void animate(x, target.x, SETTLE);
      void animate(y, target.y, SETTLE);
      setLayout(current => ({ ...current, corner, tucked: true }));
      return;
    }
    settle(corner, size, info.velocity);
    setLayout(current => ({ ...current, corner, tucked: false }));
  }

  function untuck() {
    setHover(false);
    settle(layout.corner, size);
    setLayout(current => ({ ...current, tucked: false }));
  }

  /** Switches shape. Into freeform, the page keeps its current zoom; into a fixed shape, about the same page area. */
  function setShape(next: Shape | null) {
    setLayout(current => {
      if(!next) return { ...current, ...size, shape: null, zoom: scale };
      const area = size.width * (size.height - HEADER);
      const width = Math.sqrt(area * next.w / next.h);
      return { ...current, shape: next, zoom: "fit", ...fit({ width, height: width * next.h / next.w + HEADER }, next) };
    });
  }

  function rotate() {
    if(!shape) return;
    setLayout(current => {
      const rotated = { ...shape, w: shape.h, h: shape.w, width: Math.round(shape.width * shape.h / shape.w) };
      if(current.zoom !== "fit") return { ...current, shape: rotated };
      const width = Math.sqrt(size.width * (size.height - HEADER) * rotated.w / rotated.h);
      return { ...current, shape: rotated, ...fit({ width, height: width * rotated.h / rotated.w + HEADER }, rotated) };
    });
  }

  function setZoom(zoom: number | "fit") {
    setLayout(current => (zoom === "fit" ? { ...current, zoom, ...size } : { ...current, zoom }));
  }

  return (
    <motion.div
      role="dialog"
      aria-label="Draft preview"
      // Page transitions leave a hole here rather than draw their snapshots over it.
      data-above-transitions=""
      drag
      dragListener={false}
      dragControls={controls}
      dragMomentum={false}
      dragElastic={0.05}
      // Free to go past the bottom and right edges, into the corner to tuck away; never so far that it can't be grabbed.
      dragConstraints={{ left: MARGIN, top: MARGIN, right: innerWidth - PEEK.width, bottom: innerHeight - PEEK.height }}
      onDragStart={() => {
        dragged.current = true;
        setBusy("drag");
      }}
      onDragEnd={onDragEnd}
      className={cn("fixed top-0 left-0 z-40 flex flex-col bg-background", !full && "rounded-[14px] shadow-[0_0_0_1px_var(--border),0_12px_40px_-8px_rgb(0_0_0/0.3)]")}
      style={{ x, y, width, height }}
    >
      <TitleBar preview={preview} full={full} busy={busy} controls={controls} band={band} shape={shape} zoom={zoom} scale={scale} page={page} setShape={setShape} rotate={rotate} setZoom={setZoom} />
      <div className={cn("relative min-h-0 flex-1 overflow-hidden bg-muted/40", !full && "rounded-b-[14px]")}>
        <iframe
          // Known before the page loads, so its first message is recognised as the frame's.
          ref={element => {
            frameRef.current = element;
            setPreviewFrame(element?.contentWindow ?? null);
            fitFrame();
          }}
          src={preview.src}
          title="Draft preview"
          // Sized by `fitFrame`, never by React, so a render can't put back a stale size.
          className={cn("absolute top-0 left-0 origin-top-left border-0 bg-white", busy && "pointer-events-none")}
        />
        {!preview.ready && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/70 p-6 text-center text-sm text-muted-foreground">
            {slow ? (
              <>
                <p>The preview didn't connect. Your browser may block its cookie inside this frame.</p>
                <Button variant="outline" size="sm" onClick={() => void popOutPreview()}><ExternalLinkIcon /> Open in a new window</Button>
              </>
            ) : <Spinner />}
          </div>
        )}
      </div>
      {full ? null : tucked ? (
        // Tucked, the whole visible corner is a handle: hover leans it out, a click brings it back, a drag pulls it out.
        <div
          role="button"
          tabIndex={0}
          aria-label="Show preview"
          className="absolute inset-0 z-20 cursor-pointer touch-none rounded-[14px]"
          onPointerEnter={() => setHover(true)}
          onPointerLeave={() => setHover(false)}
          onPointerDown={event => {
            if(event.button !== 0) return;
            event.preventDefault();
            dragged.current = false;
            controls.start(event);
          }}
          onClick={() => {
            if(!dragged.current) untuck();
          }}
          onKeyDown={event => {
            if(event.key === "Enter" || event.key === " ") untuck();
          }}
        />
      ) : EDGES.map(({ edge, className }) => (
        <div key={edge} aria-hidden className={cn("absolute z-10 touch-none", className)} onPointerDown={event => startResize(event, edge, { x, y, width, height, size, shape, settle, setBusy, setLayout })} />
      ))}
    </motion.div>
  );
}
