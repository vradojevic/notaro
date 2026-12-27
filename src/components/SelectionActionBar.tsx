import { memo, type MouseEvent } from 'react';
import { COLOR_PRESETS, resolveInkDisplayColor } from '../canvas/stroke.ts';
import type { PaperTheme, SelectionSummary } from '../canvas/types.ts';
import type { ShortcutMap } from '../settings/shortcuts.ts';

interface SelectionActionBarProps {
  selection: SelectionSummary;
  shortcuts: ShortcutMap;
  theme: PaperTheme;
  sidebarOpen: boolean;
  onRecolor: (color: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function blurAfterClick(event: MouseEvent<HTMLButtonElement>): void {
  event.currentTarget.blur();
}

export const SelectionActionBar = memo(function SelectionActionBar({
  selection,
  shortcuts,
  theme,
  sidebarOpen,
  onRecolor,
  onDuplicate,
  onDelete,
}: SelectionActionBarProps) {
  const bounds = selection.screenBounds;
  if (!bounds || (selection.strokeCount === 0 && selection.imageCount === 0)) {
    return null;
  }

  const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 800;

  // Keep action bar strictly inside the open canvas stage (never overlapping Library, Topbar, or Bottom Dock)
  const stageLeft = sidebarOpen ? 268 : 0;
  const halfBarEst = selection.strokeCount > 0 ? 185 : 105;
  const minSafeX = stageLeft + halfBarEst + 12;
  const maxSafeX = Math.max(minSafeX, winW - halfBarEst - 12);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const clampedX = Math.max(minSafeX, Math.min(maxSafeX, centerX));

  const topSafeMin = 56; // Below 44px TopCommandBar
  const bottomSafeMax = winH - 134; // Above 58px Studio Dock + 20px bottom gap
  const preferTop = bounds.minY - 52;
  const top =
    preferTop >= topSafeMin
      ? Math.min(bottomSafeMax, preferTop)
      : Math.max(topSafeMin, Math.min(bottomSafeMax, bounds.maxY + 14));

  return (
    <div
      className="selection-action-bar"
      style={{ left: `${clampedX}px`, top: `${top}px` }}
      role="toolbar"
      aria-label="Selection actions"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {selection.strokeCount > 0 && (
        <>
          <div className="ink-wells" role="group" aria-label="Recolor selection">
            {COLOR_PRESETS.map((preset) => (
              <button
                key={preset.value}
                type="button"
                className="ink-well-btn"
                title={`Change color to ${preset.name}`}
                aria-label={`Change color to ${preset.name}`}
                onClick={(e) => {
                  onRecolor(preset.value);
                  blurAfterClick(e);
                }}
              >
                <span
                  className="ink-well-dot"
                  style={{
                    backgroundColor: resolveInkDisplayColor(preset.value, theme),
                  }}
                />
              </button>
            ))}
          </div>
          <span className="dock-divider is-compact" aria-hidden="true" />
        </>
      )}

      <button
        type="button"
        className="selection-action-btn"
        title={
          shortcuts['action.duplicate']
            ? `Duplicate selection (${shortcuts['action.duplicate']})`
            : 'Duplicate selection'
        }
        onClick={(e) => {
          onDuplicate();
          blurAfterClick(e);
        }}
      >
        <svg
          className="topbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="9" y="9" width="13" height="13" rx="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </svg>
        <span>Duplicate</span>
      </button>

      <button
        type="button"
        className="selection-action-btn is-danger"
        title={
          shortcuts['action.delete']
            ? `Delete selection (${shortcuts['action.delete']})`
            : 'Delete selection'
        }
        onClick={(e) => {
          onDelete();
          blurAfterClick(e);
        }}
      >
        <svg
          className="topbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </svg>
        <span>Delete</span>
      </button>
    </div>
  );
});
