import { Fragment, memo, useEffect, useState } from 'react';
import type { PaperTheme } from '../canvas/types.ts';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFINITIONS,
  assignShortcut,
  eventToShortcutString,
  type ShortcutActionId,
  type ShortcutMap,
} from '../settings/shortcuts.ts';

export type PreferencesTab = 'inking' | 'shortcuts' | 'appearance' | 'storage';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: PreferencesTab;
  shortcuts: ShortcutMap;
  penPressureEnabled: boolean;
  syncAppThemeWithPaper: boolean;
  appTheme: PaperTheme;
  storageLocation: string;
  onTogglePenPressure: (enabled: boolean) => void;
  onToggleSyncAppThemeWithPaper: (enabled: boolean) => void;
  onChangeAppTheme: (theme: PaperTheme) => void;
  onChangeShortcuts: (next: ShortcutMap) => void;
  onClose: () => void;
}

function getActionLabel(id: ShortcutActionId): string {
  return SHORTCUT_DEFINITIONS.find((d) => d.id === id)?.label ?? id;
}

function renderSplitKeycaps(binding: string) {
  if (!binding) {
    return <span className="kbd-unassigned">Unassigned</span>;
  }
  const parts = binding.split('+');
  return (
    <span className="kbd-combo">
      {parts.map((part, idx) => (
        <Fragment key={`${part}-${idx}`}>
          {idx > 0 && <span className="kbd-plus">+</span>}
          <kbd className="kbd-cap">{part}</kbd>
        </Fragment>
      ))}
    </span>
  );
}

export const SettingsModal = memo(function SettingsModal({
  isOpen,
  initialTab = 'inking',
  shortcuts,
  penPressureEnabled,
  syncAppThemeWithPaper,
  appTheme,
  storageLocation,
  onTogglePenPressure,
  onToggleSyncAppThemeWithPaper,
  onChangeAppTheme,
  onChangeShortcuts,
  onClose,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<PreferencesTab>(initialTab);
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [notice, setNotice] = useState<{
    kind: 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    } else {
      setRecordingId(null);
      setNotice(null);
    }
  }, [initialTab, isOpen]);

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
          return;
        }

        const result = assignShortcut(shortcuts, recordingId, binding);
        if (result.error) {
          setNotice({ kind: 'error', text: result.error });
          return;
        }

        onChangeShortcuts(result.shortcuts);
        setRecordingId(null);

        if (result.swappedWithAction) {
          const otherLabel = getActionLabel(result.swappedWithAction);
          setNotice({
            kind: 'warning',
            text: result.swappedBinding
              ? `"${binding}" was swapped with ${otherLabel} (${otherLabel} is now "${result.swappedBinding}").`
              : `"${binding}" was reassigned from ${otherLabel} (${otherLabel} is now unassigned).`,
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
        className="prefs-window"
        role="dialog"
        aria-modal="true"
        aria-label="Preferences"
      >
        {/* Left Navigation Rail */}
        <nav className="prefs-rail" aria-label="Preferences sections">
          <div className="prefs-rail-title">Preferences</div>
          <div className="prefs-rail-list">
            {(
              [
                { id: 'inking', label: 'Inking & Feel' },
                { id: 'shortcuts', label: 'Shortcuts' },
                { id: 'appearance', label: 'Appearance' },
                { id: 'storage', label: 'Storage' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`prefs-rail-btn${activeTab === item.id ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveTab(item.id);
                  setRecordingId(null);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </nav>

        {/* Right Content Pane */}
        <div className="prefs-pane">
          <header className="prefs-pane-header">
            <h2 className="prefs-pane-title">
              {activeTab === 'inking'
                ? 'Inking & Feel'
                : activeTab === 'shortcuts'
                  ? 'Shortcuts'
                  : activeTab === 'appearance'
                    ? 'Appearance'
                    : 'Storage'}
            </h2>
            <button
              type="button"
              className="topbar-icon-btn"
              aria-label="Close Preferences"
              onClick={onClose}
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
            </button>
          </header>

          <div className="prefs-pane-body">
            {activeTab === 'inking' && (
              <div className="prefs-section-stack">
                <div className="prefs-card">
                  <div className="prefs-card-row">
                    <div className="settings-pref-text">
                      <span className="prefs-card-title">Pen Pressure</span>
                      <span className="settings-pref-hint">
                        Use physical tablet pen pressure for stroke width. When
                        off, Pen draws uniform lines and Fountain Pen modulates
                        width by stroke speed.
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={penPressureEnabled}
                      aria-label="Pen Pressure"
                      className={`toggle-switch${penPressureEnabled ? ' is-on' : ''}`}
                      onClick={() => onTogglePenPressure(!penPressureEnabled)}
                    >
                      <span className="toggle-switch-thumb" />
                    </button>
                  </div>

                  {/* Live visual stroke response diagram */}
                  <div className="pressure-diagram" aria-hidden="true">
                    <svg viewBox="0 0 360 54" width="100%" height="54">
                      {penPressureEnabled ? (
                        <path
                          d="M 18 32 C 80 12, 130 42, 195 24 C 250 10, 295 36, 342 22 C 295 40, 250 18, 195 32 C 130 48, 80 17, 18 34 Z"
                          fill="var(--text-primary)"
                        />
                      ) : (
                        <path
                          d="M 18 32 C 80 12, 130 42, 195 26 C 250 12, 295 36, 342 24"
                          fill="none"
                          stroke="var(--text-primary)"
                          strokeWidth="4.5"
                          strokeLinecap="round"
                        />
                      )}
                    </svg>
                    <span className="pressure-diagram-caption">
                      {penPressureEnabled
                        ? 'Variable pressure-sensitive response'
                        : 'Uniform stroke weight (Fountain Pen still responds to speed)'}
                    </span>
                  </div>
                </div>

                <div className="prefs-info-card">
                  <span className="prefs-card-title">Smart Tool Toggle</span>
                  <span className="settings-pref-hint">
                    Pressing the active shortcut for Pan, Lasso, or Eraser a
                    second time automatically returns you to your last writing
                    instrument (Pen, Fountain Pen, or Highlighter).
                  </span>
                </div>
              </div>
            )}

            {activeTab === 'shortcuts' && (
              <div className="prefs-section-stack">
                {notice && (
                  <div
                    className={`settings-notice is-${notice.kind}`}
                    role="status"
                  >
                    {notice.text}
                  </div>
                )}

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
                            className={`shortcut-keycap-btn${isRecording ? ' is-recording' : ''}`}
                            onClick={() => {
                              setRecordingId(isRecording ? null : def.id);
                              setNotice(null);
                            }}
                          >
                            {isRecording ? (
                              <span className="kbd-recording-label">
                                Press keys…
                              </span>
                            ) : (
                              renderSplitKeycaps(binding)
                            )}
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
                            className={`shortcut-keycap-btn${isRecording ? ' is-recording' : ''}`}
                            onClick={() => {
                              setRecordingId(isRecording ? null : def.id);
                              setNotice(null);
                            }}
                          >
                            {isRecording ? (
                              <span className="kbd-recording-label">
                                Press keys…
                              </span>
                            ) : (
                              renderSplitKeycaps(binding)
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'appearance' && (
              <div className="prefs-section-stack">
                <div className="prefs-card">
                  <div className="popover-toggle-row">
                    <div className="prefs-card-copy">
                      <span className="prefs-card-title">
                        Match app theme to paper color
                      </span>
                      <span className="settings-pref-hint">
                        Automatically switches the app interface between Light
                        and Dark based on the active note&apos;s paper.
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={syncAppThemeWithPaper}
                      aria-label="Match app theme to paper color"
                      className={`toggle-switch${syncAppThemeWithPaper ? ' is-on' : ''}`}
                      onClick={() =>
                        onToggleSyncAppThemeWithPaper(!syncAppThemeWithPaper)
                      }
                    >
                      <span className="toggle-switch-thumb" />
                    </button>
                  </div>
                </div>

                <div
                  className={`theme-mockup-grid${syncAppThemeWithPaper ? ' is-disabled' : ''}`}
                >
                  <button
                    type="button"
                    disabled={syncAppThemeWithPaper}
                    className={`theme-mockup-card${appTheme === 'light' ? ' is-active' : ''}`}
                    onClick={() => onChangeAppTheme('light')}
                  >
                    <div className="theme-mockup-preview is-light" aria-hidden="true">
                      <div className="mockup-topbar" />
                      <div className="mockup-body">
                        <div className="mockup-sidebar" />
                        <div className="mockup-canvas">
                          <div className="mockup-dock" />
                        </div>
                      </div>
                    </div>
                    <div className="theme-mockup-meta">
                      <span className="prefs-card-title">Light</span>
                      <span className="settings-pref-hint">
                        Light app interface theme
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={syncAppThemeWithPaper}
                    className={`theme-mockup-card${appTheme === 'dark' ? ' is-active' : ''}`}
                    onClick={() => onChangeAppTheme('dark')}
                  >
                    <div className="theme-mockup-preview is-dark" aria-hidden="true">
                      <div className="mockup-topbar" />
                      <div className="mockup-body">
                        <div className="mockup-sidebar" />
                        <div className="mockup-canvas">
                          <div className="mockup-dock" />
                        </div>
                      </div>
                    </div>
                    <div className="theme-mockup-meta">
                      <span className="prefs-card-title">Dark</span>
                      <span className="settings-pref-hint">
                        Dark app interface theme
                      </span>
                    </div>
                  </button>
                </div>

                <div className="prefs-info-card">
                  <span className="prefs-card-title">Per-Note Paper &amp; Adaptive Ink</span>
                  <span className="settings-pref-hint">
                    Each note keeps its own Light or Dark paper (set in Paper
                    Style). Black ink displays as white on Dark paper, and white
                    ink displays as black on Light paper, without altering saved
                    note files.
                  </span>
                </div>
              </div>
            )}

            {activeTab === 'storage' && (
              <div className="prefs-section-stack">
                <div className="prefs-card">
                  <span className="prefs-card-title">Local Storage Location</span>
                  <span className="settings-pref-hint">
                    All notes and pasted images are stored 100% locally on your
                    machine with automatic debounced saving (~1s after edits).
                  </span>
                  <div className="storage-path-box">{storageLocation}</div>
                </div>
              </div>
            )}
          </div>

          <footer className="prefs-footer">
            {activeTab === 'shortcuts' ? (
              <button
                type="button"
                className="settings-reset-btn"
                onClick={handleResetDefaults}
              >
                Reset to defaults
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="settings-done-btn"
              onClick={onClose}
            >
              Done
            </button>
          </footer>
        </div>
      </section>
    </div>
  );
});
