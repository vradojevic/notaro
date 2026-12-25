import { forwardRef, memo } from 'react';
import type { ToolMode } from '../canvas/types.ts';

export const ERASER_SCREEN_RADIUS_PX = 12;

interface CanvasCursorOverlayProps {
  tool: ToolMode;
  isPressed: boolean;
  hiddenByMode: boolean;
}

/**
 * Pure vector HTML/SVG cursor overlay positioned imperatively via `translate3d(...)`
 * on the forwarded ref (zero React re-renders during pointer movement).
 *
 * - Pen, Highlighter, and Eraser share the same crisp small black dot with a thin
 *   white outer outline, staying continuously visible while pressing/dragging a stylus.
 * - Pan renders a crisp solid black hand (open or grabbing) with a thin white 1px
 *   outline so it stands out cleanly on both Light and Dark paper.
 */
export const CanvasCursorOverlay = memo(
  forwardRef<HTMLDivElement, CanvasCursorOverlayProps>(
    function CanvasCursorOverlay({ tool, isPressed, hiddenByMode }, ref) {
      const isDotTool =
        tool === 'pen' || tool === 'highlighter' || tool === 'eraser';

      return (
        <div
          ref={ref}
          className={`canvas-cursor-overlay${hiddenByMode ? ' is-suppressed' : ''}`}
          aria-hidden="true"
        >
          {isDotTool && (
            <svg
              className="cursor-svg"
              width="12"
              height="12"
              viewBox="0 0 12 12"
              style={{ marginLeft: -6, marginTop: -6 }}
            >
              <circle
                cx="6"
                cy="6"
                r={isPressed ? 2.8 : 2.5}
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
