import { forwardRef, memo } from 'react';
import { DEFAULT_ERASER_SIZE } from '../canvas/stroke.ts';
import type { ToolMode } from '../canvas/types.ts';

export const DOT_CURSOR_RADIUS_IDLE_PX = 2.5;
export const DOT_CURSOR_RADIUS_PRESSED_PX = 2.8;

/**
 * Computes the exact 1:1 screen-space eraser hit-test radius in CSS pixels
 * matching the visible cursor geometry:
 * - When `matchCursor` is enabled: matches the pressed dot radius (`2.8px`, no outer ring).
 * - Otherwise: matches the exact outer ring radius (`eraserSize / 2`).
 */
export function resolveEraserScreenRadiusPx(
  eraserSize: number,
  matchCursor: boolean = false,
): number {
  if (matchCursor) {
    return DOT_CURSOR_RADIUS_PRESSED_PX;
  }
  return eraserSize * 0.5;
}

interface CanvasCursorOverlayProps {
  tool: ToolMode;
  eraserSize?: number;
  eraserMatchCursor?: boolean;
  isPressed: boolean;
  hiddenByMode: boolean;
}

/**
 * Pure vector HTML/SVG cursor overlay positioned imperatively via `translate3d(...)`
 * on the forwarded ref (zero React re-renders during pointer movement).
 *
 * - Pen, Fountain Pen, Highlighter, and Match-Cursor Eraser share the same crisp
 *   small black dot with a thin white outer outline, staying continuously visible
 *   while pressing/dragging a stylus.
 * - When Match-Cursor is off for Eraser, draws a crisp 1:1 dual-contrast circle
 *   ring of exact diameter `eraserSize` centered around the dot.
 * - Pan renders a crisp solid black hand (open or grabbing) with a thin white 1px
 *   outline so it stands out cleanly on both Light and Dark paper.
 */
export const CanvasCursorOverlay = memo(
  forwardRef<HTMLDivElement, CanvasCursorOverlayProps>(
    function CanvasCursorOverlay(
      {
        tool,
        eraserSize = DEFAULT_ERASER_SIZE,
        eraserMatchCursor = true,
        isPressed,
        hiddenByMode,
      },
      ref,
    ) {
      const isDotTool =
        tool === 'pen' ||
        tool === 'fountain' ||
        tool === 'highlighter' ||
        tool === 'shape' ||
        tool === 'eraser';

      const showEraserRing = tool === 'eraser' && !eraserMatchCursor;
      const dotRadius = isPressed
        ? DOT_CURSOR_RADIUS_PRESSED_PX
        : DOT_CURSOR_RADIUS_IDLE_PX;
      const ringRadius = Math.max(dotRadius + 1, eraserSize * 0.5);
      const dotSvgSize = showEraserRing ? Math.ceil(ringRadius * 2 + 10) : 12;
      const dotCenter = dotSvgSize / 2;

      return (
        <div
          ref={ref}
          className={`canvas-cursor-overlay${hiddenByMode ? ' is-suppressed' : ''}`}
          aria-hidden="true"
        >
          {isDotTool && (
            <svg
              className="cursor-svg"
              width={dotSvgSize}
              height={dotSvgSize}
              viewBox={`0 0 ${dotSvgSize} ${dotSvgSize}`}
              style={{ marginLeft: -dotCenter, marginTop: -dotCenter }}
            >
              {showEraserRing && (
                <>
                  <circle
                    cx={dotCenter}
                    cy={dotCenter}
                    r={ringRadius}
                    fill={
                      isPressed
                        ? 'rgba(200, 85, 46, 0.08)'
                        : 'rgba(17, 24, 39, 0.03)'
                    }
                    stroke="rgba(255, 255, 255, 0.88)"
                    strokeWidth="2.4"
                  />
                  <circle
                    cx={dotCenter}
                    cy={dotCenter}
                    r={ringRadius}
                    fill="none"
                    stroke={isPressed ? '#C8552E' : '#111827'}
                    strokeWidth="1.15"
                  />
                </>
              )}
              <circle
                cx={dotCenter}
                cy={dotCenter}
                r={dotRadius}
                fill="#111827"
                stroke="#ffffff"
                strokeWidth="1.2"
              />
            </svg>
          )}

          {tool === 'pan' && (
            <svg
              className="cursor-svg"
              width="22"
              height="22"
              viewBox="0 0 24 24"
              style={{ marginLeft: -11, marginTop: -11 }}
            >
              {isPressed ? (
                /* Closed grabbing hand — solid black fill + crisp 1.1px light outline */
                <path
                  d="M7 11.5V9.5a1.5 1.5 0 0 1 3 0v1m0-1.5a1.5 1.5 0 0 1 3 0v1.5m0-1a1.5 1.5 0 0 1 3 0V11m0-1a1.5 1.5 0 0 1 3 0v4.5a6.5 6.5 0 0 1-6.5 6.5h-1.8a6 6 0 0 1-4.8-2.4L5.2 15.8a1.5 1.5 0 0 1 2.2-2L7 14.3v-2.8Z"
                  fill="#111827"
                  stroke="#ffffff"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : (
                /* Open hand — solid black fill + crisp 1.1px light outline */
                <path
                  d="M8.5 12V6.2a1.3 1.3 0 0 1 2.6 0V11m0-6.2a1.3 1.3 0 0 1 2.6 0V11m0-5.4a1.3 1.3 0 0 1 2.6 0v5.9m0-3.7a1.3 1.3 0 0 1 2.6 0v6.7a6.5 6.5 0 0 1-6.5 6.5h-1.5a6 6 0 0 1-4.7-2.3l-2.3-3a1.4 1.4 0 0 1 2.2-1.8L8.5 15v-3Z"
                  fill="#111827"
                  stroke="#ffffff"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
            </svg>
          )}

          {tool === 'lasso' && (
            <svg
              className="cursor-svg"
              width="18"
              height="18"
              viewBox="0 0 18 18"
              style={{ marginLeft: -9, marginTop: -9 }}
            >
              <path
                d="M9 2v14M2 9h14"
                stroke="#ffffff"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
              <path
                d="M9 2v14M2 9h14"
                stroke="#111827"
                strokeWidth="1.3"
                strokeLinecap="round"
              />
            </svg>
          )}
        </div>
      );
    },
  ),
);
