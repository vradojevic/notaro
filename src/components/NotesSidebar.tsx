import { memo, useEffect, useRef, useState } from 'react';
import type { NoteSummary } from '../storage/index.ts';

export type SaveStatus = 'saved' | 'saving' | 'error';

interface NotesSidebarProps {
  isOpen: boolean;
  notes: readonly NoteSummary[];
  activeNoteId: string;
  storageLocation: string;
  onCreateNote: () => void;
  onSelectNote: (id: string) => void;
  onRenameNote: (id: string, nextTitle: string) => void;
  onDeleteNote: (id: string) => void;
  onOpenShortcuts: () => void;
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
  storageLocation,
  onCreateNote,
  onSelectNote,
  onRenameNote,
  onDeleteNote,
  onOpenShortcuts,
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

  return (
    <aside
      className={`library-sidebar${isOpen ? ' is-open' : ''}`}
      aria-label="Library"
      aria-hidden={!isOpen}
    >
      <div className="library-sidebar-inner">
        <div className="library-header">
          <div className="library-heading">
            <span className="library-label">Library</span>
            <span className="library-count">{notes.length}</span>
          </div>

          <button
            type="button"
            className="library-new-btn"
            tabIndex={isOpen ? 0 : -1}
            onClick={(e) => {
              onCreateNote();
              e.currentTarget.blur();
            }}
          >
            <svg
              className="library-plus-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
            <span>New</span>
          </button>
        </div>

        <ul className="library-list">
          {notes.map((note) => {
            const isActive = note.id === activeNoteId;
            const isEditing = editingId === note.id;

            return (
              <li
                key={note.id}
                className={`library-card${isActive ? ' is-active' : ''}`}
              >
                {isEditing ? (
                  <input
                    ref={inputRef}
                    type="text"
                    className="library-rename-input"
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
                    className="library-card-main"
                    role="button"
                    tabIndex={isOpen ? 0 : -1}
                    onClick={() => onSelectNote(note.id)}
                    onDoubleClick={() => startRename(note)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectNote(note.id);
                      }
                    }}
                  >
                    <div className="library-card-title">{note.title}</div>
                    <div className="library-card-meta">
                      <span>
                        {note.strokeCount}{' '}
                        {note.strokeCount === 1 ? 'stroke' : 'strokes'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatUpdatedAt(note.updatedAt)}</span>
                    </div>
                  </div>
                )}

                {!isEditing && (
                  <div className="library-card-actions">
                    <button
                      type="button"
                      className="library-row-btn"
                      title="Rename note"
                      aria-label={`Rename ${note.title}`}
                      tabIndex={isOpen ? 0 : -1}
                      onClick={(e) => {
                        e.stopPropagation();
                        startRename(note);
                      }}
                    >
                      <svg
                        className="library-mini-icon"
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
                      className="library-row-btn is-danger"
                      title="Delete note"
                      aria-label={`Delete ${note.title}`}
                      tabIndex={isOpen ? 0 : -1}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteNote(note.id);
                      }}
                    >
                      <svg
                        className="library-mini-icon"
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

        <div className="library-footer">
          <div className="library-location" title={storageLocation}>
            <svg
              className="library-mini-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
            </svg>
            <span>{storageLocation}</span>
          </div>

          <button
            type="button"
            className="library-row-btn"
            title="Keyboard Shortcuts"
            aria-label="Open Keyboard Shortcuts"
            tabIndex={isOpen ? 0 : -1}
            onClick={(e) => {
              onOpenShortcuts();
              e.currentTarget.blur();
            }}
          >
            <svg
              className="library-mini-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="M6 8h.01" />
              <path d="M10 8h.01" />
              <path d="M14 8h.01" />
              <path d="M18 8h.01" />
              <path d="M8 12h.01" />
              <path d="M12 12h.01" />
              <path d="M16 12h.01" />
              <path d="M7 16h10" />
            </svg>
          </button>
        </div>
      </div>
    </aside>
  );
});
