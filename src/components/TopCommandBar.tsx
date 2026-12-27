import { memo, useEffect, useState, type MouseEvent } from 'react';
import type { HistoryStatus, PaperTheme } from '../canvas/types.ts';
import type { ShortcutMap } from '../settings/shortcuts.ts';
import type { SaveStatus } from './NotesSidebar.tsx';

interface TopCommandBarProps {
  sidebarOpen: boolean;
  noteTitle: string;
  saveStatus: SaveStatus;
  history: HistoryStatus;
  zoomPercent: number;
  theme: PaperTheme;
  shortcuts: ShortcutMap;
  onToggleSidebar: () => void;
  onRenameActiveNote: (nextTitle: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  onToggleTheme: () => void;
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
  theme,
  shortcuts,
  onToggleSidebar,
  onRenameActiveNote,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onResetView,
  onToggleTheme,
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
          N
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

        <button
          type="button"
          className="topbar-icon-btn"
          title={
            theme === 'light'
              ? 'Switch to Studio Obsidian (Dark)'
              : 'Switch to Atelier Light'
          }
          aria-label="Toggle Light and Dark theme"
          onClick={(e) => {
            onToggleTheme();
            blurAfterClick(e);
          }}
        >
          {theme === 'light' ? (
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
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
          ) : (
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
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2" />
              <path d="M12 20v2" />
              <path d="m4.93 4.93 1.41 1.41" />
              <path d="m17.66 17.66 1.41 1.41" />
              <path d="M2 12h2" />
              <path d="M20 12h2" />
              <path d="m6.34 17.66-1.41 1.41" />
              <path d="m19.07 4.93-1.41 1.41" />
            </svg>
          )}
        </button>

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
