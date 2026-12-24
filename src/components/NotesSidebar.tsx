import { memo, useEffect, useRef, useState } from 'react';
import type { NoteSummary } from '../storage/index.ts';

export type SaveStatus = 'saved' | 'saving' | 'error';

interface NotesSidebarProps {
  isOpen: boolean;
  notes: readonly NoteSummary[];
  activeNoteId: string;
  activeNoteTitle: string;
  saveStatus: SaveStatus;
  storageLocation: string;
  onToggle: () => void;
  onCreateNote: () => void;
  onSelectNote: (id: string) => void;
  onRenameNote: (id: string, nextTitle: string) => void;
  onDeleteNote: (id: string) => void;
}

function formatUpdatedAt(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  if (diffMs < 60_000) {
    return 'Just now';
  }
  const date = new Date(timestamp);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const NotesSidebar = memo(function NotesSidebar({
  isOpen,
  notes,
  activeNoteId,
  activeNoteTitle,
  saveStatus,
  storageLocation,
  onToggle,
  onCreateNote,
  onSelectNote,
  onRenameNote,
  onDeleteNote,
}: NotesSidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  const startRename = (note: NoteSummary) => {
    setEditingId(note.id);
    setDraftTitle(note.title);
  };

  const commitRename = () => {
    if (!editingId) {
      return;
    }
    const trimmed = draftTitle.trim();
    if (trimmed.length > 0) {
      onRenameNote(editingId, trimmed);
    }
    setEditingId(null);
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraftTitle('');
  };

  if (!isOpen) {
    return (
      <button
        type="button"
        className="sidebar-toggle-pill"
        title="Open notes sidebar"
        onClick={(e) => {
          onToggle();
          e.currentTarget.blur();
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
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M9 3v18" />
        </svg>
        <span className="sidebar-toggle-title">{activeNoteTitle}</span>
        <span
          className={`save-dot is-${saveStatus}`}
          title={saveStatus === 'saving' ? 'Saving...' : 'Saved'}
        />
      </button>
    );
  }

  return (
    <aside className="notes-sidebar" aria-label="Notes list">
      <div className="sidebar-header">
        <div className="sidebar-brand">
          <span className="sidebar-brand-title">Notaro</span>
          <span className="sidebar-count">{notes.length}</span>
        </div>

        <button
          type="button"
          className="sidebar-icon-btn"
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
          onClick={(e) => {
            onToggle();
            e.currentTarget.blur();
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
            <path d="m11 17-5-5 5-5" />
            <path d="m18 17-5-5 5-5" />
          </svg>
        </button>
      </div>

      <button
        type="button"
        className="sidebar-new-btn"
        onClick={(e) => {
          onCreateNote();
          e.currentTarget.blur();
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
        <span>New Note</span>
      </button>

      <ul className="sidebar-list">
        {notes.map((note) => {
          const isActive = note.id === activeNoteId;
          const isEditing = editingId === note.id;

          return (
            <li
              key={note.id}
              className={`sidebar-item${isActive ? ' is-active' : ''}`}
            >
              {isEditing ? (
                <input
                  ref={inputRef}
                  type="text"
                  className="sidebar-rename-input"
                  value={draftTitle}
                  aria-label="Rename note"
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitRename();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelRename();
                    }
                  }}
                />
              ) : (
                <div
                  className="sidebar-item-main"
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectNote(note.id)}
                  onDoubleClick={() => startRename(note)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectNote(note.id);
                    }
                  }}
                >
                  <div className="sidebar-item-title">{note.title}</div>
                  <div className="sidebar-item-meta">
                    <span>
                      {note.strokeCount}{' '}
                      {note.strokeCount === 1 ? 'stroke' : 'strokes'}
                    </span>
                    <span>{formatUpdatedAt(note.updatedAt)}</span>
                  </div>
                </div>
              )}

              {!isEditing && (
                <div className="sidebar-item-actions">
                  <button
                    type="button"
                    className="sidebar-row-btn"
                    title="Rename note"
                    aria-label={`Rename ${note.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      startRename(note);
                    }}
                  >
                    <svg
                      className="sidebar-mini-icon"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="sidebar-row-btn is-danger"
                    title="Delete note"
                    aria-label={`Delete ${note.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteNote(note.id);
                    }}
                  >
                    <svg
                      className="sidebar-mini-icon"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 6h18" />
                      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    </svg>
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="sidebar-footer">
        <div className="sidebar-save-status">
          <span className={`save-dot is-${saveStatus}`} />
          <span>
            {saveStatus === 'saving'
              ? 'Saving...'
              : saveStatus === 'error'
                ? 'Save failed'
                : 'Saved'}
          </span>
        </div>
        <span className="sidebar-location" title={storageLocation}>
          {storageLocation}
        </span>
      </div>
    </aside>
  );
});
