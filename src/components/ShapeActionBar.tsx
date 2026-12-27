import { memo, type MouseEvent } from 'react';
import type { DraftShapeSummary } from '../canvas/types.ts';

interface ShapeActionBarProps {
  draftShape: DraftShapeSummary | null;
  sidebarOpen: boolean;
  onCommit: () => void;
  onCancel: () => void;
}

function blurAfterClick(event: MouseEvent<HTMLButtonElement>): void {
  event.currentTarget.blur();
}

export const ShapeActionBar = memo(function ShapeActionBar({
  draftShape,
  sidebarOpen,
  onCommit,
  onCancel,
}: ShapeActionBarProps) {
  if (!draftShape) {
    return null;
  }

  const bounds = draftShape.screenBounds;
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 800;

  const stageLeft = sidebarOpen ? 268 : 0;
  const halfBarEst = 88;
  const minSafeX = stageLeft + halfBarEst + 12;
  const maxSafeX = Math.max(minSafeX, winW - halfBarEst - 12);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const clampedX = Math.max(minSafeX, Math.min(maxSafeX, centerX));

  const topSafeMin = 56;
  const bottomSafeMax = winH - 134;
  const preferTop = bounds.minY - 50;
  const top =
    preferTop >= topSafeMin
      ? Math.min(bottomSafeMax, preferTop)
      : Math.max(topSafeMin, Math.min(bottomSafeMax, bounds.maxY + 14));

  return (
    <div
      className="selection-action-bar shape-action-bar"
      style={{ left: `${clampedX}px`, top: `${top}px` }}
      role="toolbar"
      aria-label="Draft shape actions"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="selection-action-btn is-primary"
        title="Finalize shape (Enter or click outside)"
        onClick={(e) => {
          onCommit();
          blurAfterClick(e);
        }}
      >
        <svg
          className="topbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
        <span>Done</span>
      </button>

      <button
        type="button"
        className="selection-action-btn is-danger"
        title="Discard draft shape (Esc)"
        onClick={(e) => {
          onCancel();
          blurAfterClick(e);
        }}
      >
        <svg
          className="topbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
        <span>Cancel</span>
      </button>
    </div>
  );
});
