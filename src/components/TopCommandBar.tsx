import { memo, useEffect, useState, type MouseEvent } from 'react';
import type { HistoryStatus } from '../canvas/types.ts';
import type { ShortcutMap } from '../settings/shortcuts.ts';
import type { SaveStatus } from './NotesSidebar.tsx';

interface TopCommandBarProps {
  sidebarOpen: boolean;
  noteTitle: string;
  saveStatus: SaveStatus;
  history: HistoryStatus;
  zoomPercent: number;
  shortcuts: ShortcutMap;
  isPdfBusy?: boolean;
  onToggleSidebar: () => void;
  onRenameActiveNote: (nextTitle: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onImportPdf: () => void;
  onOpenExportPdf: () => void;
  onOpenSettings: () => void;
}

function blurAfterClick(event: MouseEvent<HTMLButtonElement>): void {
  event.currentTarget.blur();
}

export const TopCommandBar = memo(function TopCommandBar({
  sidebarOpen,
  noteTitle,
  saveStatus,
  history,
  zoomPercent,
  shortcuts,
  isPdfBusy = false,
  onToggleSidebar,
  onRenameActiveNote,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onResetView,
  onImportPdf,
  onOpenExportPdf,
  onOpenSettings,
}: TopCommandBarProps) {
  const [titleDraft, setTitleDraft] = useState(noteTitle);

  useEffect(() => {
    setTitleDraft(noteTitle);
  }, [noteTitle]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed.length > 0 && trimmed !== noteTitle) {
      onRenameActiveNote(trimmed);
    } else {
      setTitleDraft(noteTitle);
    }
  };

  return (
    <header className="top-command-bar" aria-label="Workspace command bar">
      {/* Left cluster: Brand, Library toggle, Breadcrumb & Inline Title, Save Pill */}
      <div className="topbar-left">
        <div className="brand-emblem" aria-hidden="true">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 512 512"
            width="24"
            height="24"
            fill="none"
          >
            <rect x="8" y="8" width="496" height="496" rx="116" fill="#12161F" />
            <path
              d="M 182 98 L 188 98 L 324 302 L 324 110 Q 324 98 336 98 L 372 98 Q 384 98 384 110 L 384 402 Q 384 414 372 414 L 336 414 Q 324 414 317.8 404.6 L 182 201 Z"
              fill="#2563EB"
            />
            <path
              d="M 140 98 L 188 98 L 188 224 C 188 242 182 252 180 264 L 136 264 C 134 252 128 242 128 224 L 128 110 Q 128 98 140 98 Z"
              fill="#FFFFFF"
            />
            <path
              d="M 136 280 L 180 280 C 183 298 193 314 200 328 C 188 354 176 382 167 412 Q 166.5 414 164.5 414 L 151.5 414 Q 149.5 414 149 412 C 140 382 128 354 116 328 C 123 314 133 298 136 280 Z"
              fill="#FFFFFF"
            />
            <rect x="154" y="346" width="8" height="69" fill="#12161F" />
            <circle cx="158" cy="338" r="13" fill="#2563EB" />
          </svg>
        </div>

        <button
          type="button"
          className={`topbar-icon-btn${sidebarOpen ? ' is-active' : ''}`}
          title={sidebarOpen ? 'Hide Library sidebar' : 'Show Library sidebar'}
          aria-label="Toggle Library sidebar"
          aria-pressed={sidebarOpen}
          onClick={(e) => {
            onToggleSidebar();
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
            <rect x="3" y="3" width="18" height="18" rx="2.5" />
            <path d="M9 3v18" />
          </svg>
        </button>

        <span className="topbar-sep" aria-hidden="true" />

        <div className="topbar-breadcrumb">
          <button
            type="button"
            className="breadcrumb-root"
            title="Toggle Library"
            onClick={(e) => {
              onToggleSidebar();
              blurAfterClick(e);
            }}
          >
            Notaro
          </button>
          <span className="breadcrumb-slash" aria-hidden="true">
            /
          </span>
          <input
            type="text"
            className="topbar-title-input"
            value={titleDraft}
            aria-label="Active note title"
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitTitle();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setTitleDraft(noteTitle);
                e.currentTarget.blur();
              }
            }}
          />
        </div>

        <div
          className={`topbar-save-pill is-${saveStatus}`}
          aria-live="polite"
          title={
            saveStatus === 'saving'
              ? 'Auto-saving changes...'
              : saveStatus === 'error'
                ? 'Failed to save note'
                : 'All changes saved locally'
          }
        >
          <span className={`save-dot is-${saveStatus}`} />
          <span>
            {saveStatus === 'saving'
              ? 'Saving…'
              : saveStatus === 'error'
                ? 'Error'
                : 'Saved'}
          </span>
        </div>
      </div>

      {/* Right cluster: Undo/Redo, Integrated Zoom Control, Theme Toggle, Preferences */}
      <div className="topbar-right">
        <div className="topbar-group">
          <button
            type="button"
            className="topbar-icon-btn"
            title={
              shortcuts['action.undo']
                ? `Undo (${shortcuts['action.undo']})`
                : 'Undo'
            }
            aria-label="Undo"
            disabled={!history.canUndo}
            onClick={(e) => {
              onUndo();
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
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
            </svg>
          </button>

          <button
            type="button"
            className="topbar-icon-btn"
            title={
              shortcuts['action.redo']
                ? `Redo (${shortcuts['action.redo']})`
                : 'Redo'
            }
            aria-label="Redo"
            disabled={!history.canRedo}
            onClick={(e) => {
              onRedo();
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
              <path d="m15 14 5-5-5-5" />
              <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13" />
            </svg>
          </button>
        </div>

        <span className="topbar-sep" aria-hidden="true" />

        {/* Integrated Zoom Control */}
        <div className="topbar-zoom-cluster" role="group" aria-label="Zoom controls">
          <button
            type="button"
            className="zoom-step-btn"
            title="Zoom out (Ctrl+-)"
            aria-label="Zoom out"
            onClick={(e) => {
              onZoomOut();
              blurAfterClick(e);
            }}
          >
            −
          </button>
          <button
            type="button"
            className="zoom-readout-btn"
            title={
              shortcuts['action.resetView']
                ? `Reset zoom to 100% (${shortcuts['action.resetView']})`
                : 'Reset zoom to 100%'
            }
            aria-label={`Current zoom ${zoomPercent}%. Click to reset to 100%`}
            onClick={(e) => {
              onResetView();
              blurAfterClick(e);
            }}
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className="zoom-step-btn"
            title="Zoom in (Ctrl+=)"
            aria-label="Zoom in"
            onClick={(e) => {
              onZoomIn();
              blurAfterClick(e);
            }}
          >
            +
          </button>
        </div>

        <button
          type="button"
          className="topbar-icon-btn"
          title={
            shortcuts['action.resetView']
              ? `Reset View (${shortcuts['action.resetView']})`
              : 'Reset View'
          }
          aria-label="Reset View"
          onClick={(e) => {
            onResetView();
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
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>

        <span className="topbar-sep" aria-hidden="true" />

        <div className="topbar-group">
          <button
            type="button"
            className="topbar-icon-btn"
            title="Import PDF into new note"
            aria-label="Import PDF"
            disabled={isPdfBusy}
            onClick={(e) => {
              onImportPdf();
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
              <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
              <polyline points="14 2 14 8 20 8" />
              <path d="M12 12v6" />
              <path d="m9.5 14.5 2.5-2.5 2.5 2.5" />
            </svg>
          </button>

          <button
            type="button"
            className="topbar-icon-btn"
            title="Export current note as PDF"
            aria-label="Export PDF"
            disabled={isPdfBusy}
            onClick={(e) => {
              onOpenExportPdf();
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
              <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" />
              <polyline points="14 2 14 8 20 8" />
              <path d="M12 18v-6" />
              <path d="m9.5 15.5 2.5 2.5 2.5-2.5" />
            </svg>
          </button>
        </div>

        <span className="topbar-sep" aria-hidden="true" />

        <button
          type="button"
          className="topbar-icon-btn"
          title="Preferences & Shortcuts"
          aria-label="Preferences"
          onClick={(e) => {
            onOpenSettings();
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
            <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      </div>
    </header>
  );
});
