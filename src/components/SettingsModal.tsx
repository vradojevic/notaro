import { memo, useEffect, useState } from 'react';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFINITIONS,
  assignShortcut,
  eventToShortcutString,
  formatShortcutLabel,
  type ShortcutActionId,
  type ShortcutMap,
} from '../settings/shortcuts.ts';

interface SettingsModalProps {
  isOpen: boolean;
  shortcuts: ShortcutMap;
  onChangeShortcuts: (next: ShortcutMap) => void;
  onClose: () => void;
}

function getActionLabel(id: ShortcutActionId): string {
  return SHORTCUT_DEFINITIONS.find((d) => d.id === id)?.label ?? id;
}

export const SettingsModal = memo(function SettingsModal({
  isOpen,
  shortcuts,
  onChangeShortcuts,
  onClose,
}: SettingsModalProps) {
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [notice, setNotice] = useState<{
    kind: 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setRecordingId(null);
      setNotice(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (recordingId) {
        event.preventDefault();
        event.stopPropagation();

        if (event.key === 'Escape') {
          setRecordingId(null);
          setNotice(null);
          return;
        }

        const binding = eventToShortcutString(event);
        if (!binding) {
          // Wait for non-modifier key to complete combo
          return;
        }

        const result = assignShortcut(shortcuts, recordingId, binding);
        if (result.error) {
          setNotice({ kind: 'error', text: result.error });
          return;
        }

        onChangeShortcuts(result.shortcuts);
        setRecordingId(null);

        if (result.conflictClearedAction) {
          const prevLabel = getActionLabel(result.conflictClearedAction);
          setNotice({
            kind: 'warning',
            text: `"${binding}" was reassigned from ${prevLabel} (${prevLabel} is now unassigned).`,
          });
        } else {
          setNotice(null);
        }
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onChangeShortcuts, onClose, recordingId, shortcuts]);

  if (!isOpen) {
    return null;
  }

  const toolDefs = SHORTCUT_DEFINITIONS.filter((d) => d.group === 'Tools');
  const actionDefs = SHORTCUT_DEFINITIONS.filter((d) => d.group === 'Actions');

  const handleResetDefaults = () => {
    onChangeShortcuts({ ...DEFAULT_SHORTCUTS });
    setRecordingId(null);
    setNotice(null);
  };

  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard Shortcuts Settings"
      >
        <header className="settings-header">
          <div>
            <h2 className="settings-title">Options &amp; Shortcuts</h2>
            <p className="settings-subtitle">
              Click any shortcut and press a key or combo. Non-writing tool
              shortcuts (Pan, Lasso, Eraser) toggle back to your last writing
              tool when pressed again.
            </p>
          </div>
          <button
            type="button"
            className="sidebar-icon-btn"
            aria-label="Close settings"
            onClick={onClose}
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
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </header>

        {notice && (
          <div
            className={`settings-notice is-${notice.kind}`}
            role="status"
          >
            {notice.text}
          </div>
        )}

        <div className="settings-body">
          <div className="settings-group">
            <div className="popover-section-title">Tools (Toggle)</div>
            <div className="shortcut-list">
              {toolDefs.map((def) => {
                const isRecording = recordingId === def.id;
                const binding = shortcuts[def.id];
                return (
                  <div key={def.id} className="shortcut-row">
                    <span className="shortcut-row-label">{def.label}</span>
                    <button
                      type="button"
                      className={`shortcut-keycap${isRecording ? ' is-recording' : ''}${!binding ? ' is-unassigned' : ''}`}
                      onClick={() => {
                        setRecordingId(isRecording ? null : def.id);
                        setNotice(null);
                      }}
                    >
                      {isRecording
                        ? 'Press a key...'
                        : formatShortcutLabel(binding)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="settings-group">
            <div className="popover-section-title">Actions</div>
            <div className="shortcut-list">
              {actionDefs.map((def) => {
                const isRecording = recordingId === def.id;
                const binding = shortcuts[def.id];
                return (
                  <div key={def.id} className="shortcut-row">
                    <span className="shortcut-row-label">{def.label}</span>
                    <button
                      type="button"
                      className={`shortcut-keycap${isRecording ? ' is-recording' : ''}${!binding ? ' is-unassigned' : ''}`}
                      onClick={() => {
                        setRecordingId(isRecording ? null : def.id);
                        setNotice(null);
                      }}
                    >
                      {isRecording
                        ? 'Press a key...'
                        : formatShortcutLabel(binding)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <footer className="settings-footer">
          <button
            type="button"
            className="settings-reset-btn"
            onClick={handleResetDefaults}
          >
            Reset to defaults
          </button>
          <button
            type="button"
            className="settings-done-btn"
            onClick={onClose}
          >
            Done
          </button>
        </footer>
      </section>
    </div>
  );
});
