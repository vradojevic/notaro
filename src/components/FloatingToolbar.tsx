import type { MouseEvent } from 'react';
import type { ToolMode } from '../canvas/types.ts';

interface FloatingToolbarProps {
  tool: ToolMode;
  isSpacePanning: boolean;
  strokeCount: number;
  onSelectTool: (tool: ToolMode) => void;
  onClear: () => void;
  onResetView: () => void;
}

function blurAfterClick(event: MouseEvent<HTMLButtonElement>): void {
  event.currentTarget.blur();
}

export function FloatingToolbar({
  tool,
  isSpacePanning,
  strokeCount,
  onSelectTool,
  onClear,
  onResetView,
}: FloatingToolbarProps) {
  const penActive = tool === 'pen' && !isSpacePanning;
  const panActive = tool === 'pan' || isSpacePanning;

  return (
    <nav className="floating-toolbar" aria-label="Canvas tools">
      <button
        type="button"
        className={`toolbar-btn${penActive ? ' is-active' : ''}`}
        title="Pen tool (P)"
        aria-pressed={penActive}
        onClick={(e) => {
          onSelectTool('pen');
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        <span>Pen</span>
      </button>

      <button
        type="button"
        className={`toolbar-btn${panActive ? ' is-active' : ''}`}
        title="Pan tool (H or hold Space)"
        aria-pressed={panActive}
        onClick={(e) => {
          onSelectTool('pan');
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 11V6a2 2 0 0 0-4 0v4" />
          <path d="M14 10V4a2 2 0 0 0-4 0v6" />
          <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
          <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.4L3.3 16a2 2 0 0 1 2.9-2.7L6 13" />
        </svg>
        <span>Pan</span>
      </button>

      <span className="toolbar-divider" aria-hidden="true" />

      <button
        type="button"
        className="toolbar-btn"
        title="Clear all strokes"
        disabled={strokeCount === 0}
        onClick={(e) => {
          onClear();
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </svg>
        <span>Clear</span>
      </button>

      <button
        type="button"
        className="toolbar-btn"
        title="Reset View to 100% (Ctrl+0)"
        onClick={(e) => {
          onResetView();
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
        <span>Reset View</span>
      </button>
    </nav>
  );
}
