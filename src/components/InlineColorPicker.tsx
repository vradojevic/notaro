import {
  memo,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { hexToHsv, hsvToHex, type HsvColor } from '../settings/colors.ts';

interface InlineColorPickerProps {
  color: string;
  /**
   * Called at most once per animation frame during dragging so the parent can
   * update lightweight DOM refs (preview swatch / HEX input) WITHOUT triggering
   * React re-renders.
   */
  onLivePreview?: (hex: string) => void;
  /**
   * Called once on pointerup / pointercancel to commit the chosen color into
   * React state, recent colors, and localStorage.
   */
  onCommit: (hex: string) => void;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/**
 * High-frequency stylus-native HSV color picker.
 *
 * Key design choices for zero lag/glitch on Windows Ink graphics tablets (200-400 Hz):
 * - Zero React re-renders during drag (`pointerdown` -> `pointermove` -> `pointerup`).
 * - Pure GPU `translate3d(...)` positioning for thumbs (no `left`/`top` layout thrashing).
 * - Coalesces DOM painting and imperative preview callbacks to 1 update per rAF frame.
 * - Uses window-level capture listeners keyed by `pointerId` instead of `setPointerCapture`
 *   on nested divs inside an `overflow-y: auto` / `backdrop-filter` popover, which avoids
 *   dropped/stuck capture events across tablet drivers in WebView2.
 */
export const InlineColorPicker = memo(function InlineColorPicker({
  color,
  onLivePreview,
  onCommit,
}: InlineColorPickerProps) {
  const svPlaneRef = useRef<HTMLDivElement | null>(null);
  const svThumbRef = useRef<HTMLDivElement | null>(null);
  const hueRailRef = useRef<HTMLDivElement | null>(null);
  const hueThumbRef = useRef<HTMLDivElement | null>(null);

  const hsvRef = useRef<HsvColor>(hexToHsv(color));
  const lastPaintedHueRef = useRef<number>(-1);
  const lastEmittedHexRef = useRef<string>(color.toLowerCase());
  const svSizeRef = useRef<{ width: number; height: number }>({
    width: 222,
    height: 108,
  });
  const hueWidthRef = useRef<number>(222);

  const dragModeRef = useRef<'sv' | 'hue' | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const dragRectRef = useRef<DOMRect | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const onLivePreviewRef = useRef(onLivePreview);
  const onCommitRef = useRef(onCommit);
  onLivePreviewRef.current = onLivePreview;
  onCommitRef.current = onCommit;

  const paintDom = (forceHue: boolean = false) => {
    const { h, s, v } = hsvRef.current;
    const plane = svPlaneRef.current;
    const svThumb = svThumbRef.current;
    const hueThumb = hueThumbRef.current;
    const hex = hsvToHex(h, s, v);

    const hueChanged = forceHue || Math.abs(h - lastPaintedHueRef.current) > 0.05;
    if (hueChanged) {
      lastPaintedHueRef.current = h;
      const pureHue = `hsl(${h.toFixed(1)}, 100%, 50%)`;
      if (plane) {
        plane.style.backgroundColor = pureHue;
      }
      if (hueThumb) {
        hueThumb.style.backgroundColor = pureHue;
      }
    }

    if (svThumb) {
      const x = s * svSizeRef.current.width;
      const y = (1 - v) * svSizeRef.current.height;
      svThumb.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      svThumb.style.backgroundColor = hex;
    }

    if (hueThumb) {
      const hx = (h / 360) * hueWidthRef.current;
      hueThumb.style.transform = `translate3d(${hx.toFixed(1)}px, 0, 0) translate(-50%, -50%)`;
    }

    return hex;
  };

  const schedulePaintAndPreview = () => {
    if (rafIdRef.current !== null) {
      return;
    }
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      const hex = paintDom();
      if (hex !== lastEmittedHexRef.current) {
        lastEmittedHexRef.current = hex;
        onLivePreviewRef.current?.(hex);
      }
    });
  };

  const measureAndPaint = () => {
    if (svPlaneRef.current) {
      const rect = svPlaneRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        svSizeRef.current = { width: rect.width, height: rect.height };
      }
    }
    if (hueRailRef.current) {
      const rect = hueRailRef.current.getBoundingClientRect();
      if (rect.width > 0) {
        hueWidthRef.current = rect.width;
      }
    }
    paintDom(true);
  };

  // Sync external color changes (swatches / HEX input) without losing hue on neutrals
  useEffect(() => {
    if (dragModeRef.current !== null) {
      return;
    }
    const normalized = color.toLowerCase();
    if (normalized === lastEmittedHexRef.current) {
      return;
    }
    const incoming = hexToHsv(normalized);
    hsvRef.current = {
      h: incoming.s > 0.001 && incoming.v > 0.001 ? incoming.h : hsvRef.current.h,
      s: incoming.s,
      v: incoming.v,
    };
    lastEmittedHexRef.current = normalized;
    paintDom(true);
  }, [color]);

  // Measure layout, observe resizes, and clean up active drag listeners on unmount
  useEffect(() => {
    measureAndPaint();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (dragModeRef.current === null) {
          measureAndPaint();
        }
      });
      if (svPlaneRef.current) observer.observe(svPlaneRef.current);
      if (hueRailRef.current) observer.observe(hueRailRef.current);
    }

    return () => {
      observer?.disconnect();
      cleanupDragRef.current?.();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const updateFromClient = (clientX: number, clientY: number) => {
    const mode = dragModeRef.current;
    const rect = dragRectRef.current;
    if (!mode || !rect || rect.width <= 0) {
      return;
    }

    if (mode === 'sv') {
      if (rect.height <= 0) return;
      const s = clamp01((clientX - rect.left) / rect.width);
      const v = clamp01(1 - (clientY - rect.top) / rect.height);
      hsvRef.current = { h: hsvRef.current.h, s, v };
    } else {
      const t = clamp01((clientX - rect.left) / rect.width);
      // Keep slightly below 360 so hue slider never snaps back to 0 at the right edge
      const h = Math.min(359.9, t * 360);
      hsvRef.current = { h, s: hsvRef.current.s, v: hsvRef.current.v };
    }

    schedulePaintAndPreview();
  };

  const startDrag = (
    mode: 'sv' | 'hue',
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }
    event.stopPropagation();
    event.preventDefault();

    // Clean up any stale previous drag before starting a new one
    cleanupDragRef.current?.();

    const targetEl = event.currentTarget;
    const rect = targetEl.getBoundingClientRect();
    if (mode === 'sv' && rect.width > 0 && rect.height > 0) {
      svSizeRef.current = { width: rect.width, height: rect.height };
    } else if (mode === 'hue' && rect.width > 0) {
      hueWidthRef.current = rect.width;
    }

    dragModeRef.current = mode;
    activePointerIdRef.current = event.pointerId;
    dragRectRef.current = rect;

    const handleWindowMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== activePointerIdRef.current) {
        return;
      }
      moveEvent.stopPropagation();
      moveEvent.preventDefault();
      updateFromClient(moveEvent.clientX, moveEvent.clientY);
    };

    const handleWindowEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== activePointerIdRef.current) {
        return;
      }
      endEvent.stopPropagation();
      // For pointerup (not cancel), apply final release coordinates before committing
      if (endEvent.type === 'pointerup') {
        updateFromClient(endEvent.clientX, endEvent.clientY);
      }

      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const finalHex = paintDom();
      cleanupDrag();
      lastEmittedHexRef.current = finalHex;
      onLivePreviewRef.current?.(finalHex);
      onCommitRef.current(finalHex);
    };

    const cleanupDrag = () => {
      window.removeEventListener('pointermove', handleWindowMove, true);
      window.removeEventListener('pointerup', handleWindowEnd, true);
      window.removeEventListener('pointercancel', handleWindowEnd, true);
      window.removeEventListener('blur', handleWindowBlur);
      dragModeRef.current = null;
      activePointerIdRef.current = null;
      dragRectRef.current = null;
      cleanupDragRef.current = null;
    };

    const handleWindowBlur = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const finalHex = paintDom();
      cleanupDrag();
      lastEmittedHexRef.current = finalHex;
      onCommitRef.current(finalHex);
    };

    cleanupDragRef.current = cleanupDrag;
    window.addEventListener('pointermove', handleWindowMove, {
      capture: true,
      passive: false,
    });
    window.addEventListener('pointerup', handleWindowEnd, { capture: true });
    window.addEventListener('pointercancel', handleWindowEnd, {
      capture: true,
    });
    window.addEventListener('blur', handleWindowBlur);

    // Apply initial press coordinate immediately
    updateFromClient(event.clientX, event.clientY);
    const initialHex = paintDom();
    lastEmittedHexRef.current = initialHex;
    onLivePreviewRef.current?.(initialHex);
  };

  return (
    <div
      className="hsv-picker"
      aria-label="Custom color spectrum"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
    >
      <div
        ref={svPlaneRef}
        className="hsv-sv-plane"
        onPointerDown={(e) => startDrag('sv', e)}
      >
        <div ref={svThumbRef} className="hsv-sv-thumb" aria-hidden="true" />
      </div>

      <div
        ref={hueRailRef}
        className="hsv-hue-rail"
        onPointerDown={(e) => startDrag('hue', e)}
      >
        <div ref={hueThumbRef} className="hsv-hue-thumb" aria-hidden="true" />
      </div>
    </div>
  );
});
