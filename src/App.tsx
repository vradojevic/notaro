import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasViewport,
  type CanvasViewportHandle,
} from './canvas/CanvasViewport.tsx';
import {
  DEFAULT_HIGHLIGHTER_COLOR,
  DEFAULT_HIGHLIGHTER_SIZE,
  DEFAULT_PEN_COLOR,
  DEFAULT_PEN_SIZE,
} from './canvas/stroke.ts';
import type {
  CanvasBackground,
  DebugTelemetry,
  HistoryStatus,
  InkTool,
  NoteBackground,
  PaperTheme,
  StrokeData,
  ToolMode,
} from './canvas/types.ts';
import { DebugHud } from './components/DebugHud.tsx';
import { FloatingToolbar } from './components/FloatingToolbar.tsx';
import { NotesSidebar, type SaveStatus } from './components/NotesSidebar.tsx';
import {
  DEFAULT_NOTE_BACKGROUND,
  createEmptyNote,
  createNoteStorage,
  sortNoteSummaries,
  toNoteSummary,
  type NoteDocument,
  type NoteSummary,
} from './storage/index.ts';

const AUTOSAVE_DEBOUNCE_MS = 1000;

const INITIAL_TELEMETRY: DebugTelemetry = {
  pointerType: 'idle',
  pressure: 0,
  zoomPercent: 100,
  strokeCount: 0,
  eventSource: 'idle',
  isSpacePanning: false,
};

const INITIAL_HISTORY: HistoryStatus = {
  canUndo: false,
  canRedo: false,
};

export function App() {
  const storage = useMemo(() => createNoteStorage(), []);
  const viewportRef = useRef<CanvasViewportHandle | null>(null);

  // Tool & ink style state (Pen and Highlighter keep independent color & thickness)
  const [tool, setTool] = useState<ToolMode>('pen');
  const [lastInkTool, setLastInkTool] = useState<InkTool>('pen');
  const [penColor, setPenColor] = useState<string>(DEFAULT_PEN_COLOR);
  const [penSize, setPenSize] = useState<number>(DEFAULT_PEN_SIZE);
  const [highlighterColor, setHighlighterColor] = useState<string>(
    DEFAULT_HIGHLIGHTER_COLOR,
  );
  const [highlighterSize, setHighlighterSize] = useState<number>(
    DEFAULT_HIGHLIGHTER_SIZE,
  );

  // Canvas HUD & History state
  const [telemetry, setTelemetry] = useState<DebugTelemetry>(INITIAL_TELEMETRY);
  const [history, setHistory] = useState<HistoryStatus>(INITIAL_HISTORY);

  // Notes & Sidebar state
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(false);
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [activeNoteId, setActiveNoteId] = useState<string>('');
  const [activeNoteTitle, setActiveNoteTitle] = useState<string>('Untitled Note');
  const [background, setBackground] = useState<NoteBackground>(
    DEFAULT_NOTE_BACKGROUND,
  );
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');

  // Mutable document ref for debounced auto-save without triggering extra React re-renders
  const activeNoteRef = useRef<NoteDocument | null>(null);
  const isDirtyRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);

  const activeInkTool: InkTool =
    tool === 'highlighter' ? 'highlighter' : tool === 'pen' ? 'pen' : lastInkTool;
  const activeInkColor =
    activeInkTool === 'highlighter' ? highlighterColor : penColor;
  const activeInkSize =
    activeInkTool === 'highlighter' ? highlighterSize : penSize;

  const upsertNoteSummary = useCallback((note: NoteDocument) => {
    const summary = toNoteSummary(note);
    setNotes((prev) => {
      const filtered = prev.filter((item) => item.id !== summary.id);
      return sortNoteSummaries([summary, ...filtered]);
    });
  }, []);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const note = activeNoteRef.current;
    if (!note || !isDirtyRef.current) {
      return;
    }

    isDirtyRef.current = false;
    setSaveStatus('saving');
    try {
      await storage.saveNote(note);
      setSaveStatus('saved');
    } catch {
      isDirtyRef.current = true;
      setSaveStatus('error');
    }
  }, [storage]);

  const scheduleAutoSave = useCallback(
    (nextNote: NoteDocument) => {
      activeNoteRef.current = nextNote;
      isDirtyRef.current = true;
      upsertNoteSummary(nextNote);
      setSaveStatus('saving');

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }

      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushSave();
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [flushSave, upsertNoteSummary],
  );

  const applyActiveNote = useCallback((note: NoteDocument) => {
    activeNoteRef.current = note;
    isDirtyRef.current = false;
    setActiveNoteId(note.id);
    setActiveNoteTitle(note.title);
    setBackground(note.background);
    setSaveStatus('saved');
    viewportRef.current?.loadStrokes(note.strokes);
  }, []);

  // Load initial notes from Documents/Notaro (or browser storage fallback)
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      try {
        const summaries = await storage.listNotes();
        if (cancelled) return;

        if (summaries.length > 0 && summaries[0]) {
          setNotes(summaries);
          const firstNote = await storage.loadNote(summaries[0].id);
          if (cancelled) return;

          if (firstNote) {
            applyActiveNote(firstNote);
            return;
          }
        }

        // No saved notes yet: create and persist an initial note
        const initial = createEmptyNote('Untitled Note', DEFAULT_NOTE_BACKGROUND);
        await storage.saveNote(initial);
        if (cancelled) return;
        setNotes([toNoteSummary(initial)]);
        applyActiveNote(initial);
      } catch {
        if (cancelled) return;
        const fallback = createEmptyNote('Untitled Note', DEFAULT_NOTE_BACKGROUND);
        setNotes([toNoteSummary(fallback)]);
        applyActiveNote(fallback);
        setSaveStatus('error');
      }
    };

    void init();

    return () => {
      cancelled = true;
    };
  }, [applyActiveNote, storage]);

  // Flush pending auto-save before page/window closes or hides
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushSave();
      }
    };
    const handleBeforeUnload = () => {
      void flushSave();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flushSave]);

  const handleSelectTool = useCallback((nextTool: ToolMode) => {
    setTool(nextTool);
    if (nextTool === 'pen' || nextTool === 'highlighter') {
      setLastInkTool(nextTool);
    }
  }, []);

  const handleSelectColor = useCallback(
    (color: string) => {
      const targetInkTool =
        tool === 'pen' || tool === 'highlighter' ? tool : lastInkTool;
      if (targetInkTool === 'highlighter') {
        setHighlighterColor(color);
      } else {
        setPenColor(color);
      }
      if (tool !== 'pen' && tool !== 'highlighter') {
        setTool(targetInkTool);
      }
    },
    [lastInkTool, tool],
  );

  const handleSelectSize = useCallback(
    (size: number) => {
      const targetInkTool =
        tool === 'pen' || tool === 'highlighter' ? tool : lastInkTool;
      if (targetInkTool === 'highlighter') {
        setHighlighterSize(size);
      } else {
        setPenSize(size);
      }
    },
    [lastInkTool, tool],
  );

  const handleStrokesChange = useCallback(
    (strokes: StrokeData[]) => {
      const current = activeNoteRef.current;
      if (!current) {
        return;
      }
      scheduleAutoSave({
        ...current,
        strokes,
        updatedAt: Date.now(),
      });
    },
    [scheduleAutoSave],
  );

  const handleChangeBackgroundPattern = useCallback(
    (pattern: CanvasBackground) => {
      setBackground((prev) => {
        const next: NoteBackground = { ...prev, pattern };
        const current = activeNoteRef.current;
        if (current) {
          scheduleAutoSave({
            ...current,
            background: next,
            updatedAt: Date.now(),
          });
        }
        return next;
      });
    },
    [scheduleAutoSave],
  );

  const handleChangePaperTheme = useCallback(
    (theme: PaperTheme) => {
      setBackground((prev) => {
        const next: NoteBackground = { ...prev, theme };
        const current = activeNoteRef.current;
        if (current) {
          scheduleAutoSave({
            ...current,
            background: next,
            updatedAt: Date.now(),
          });
        }
        return next;
      });

      // Automatically flip default black/white ink for legibility when switching paper theme
      if (theme === 'dark' && penColor.toLowerCase() === '#18181b') {
        setPenColor('#f4f4f5');
      } else if (theme === 'light' && penColor.toLowerCase() === '#f4f4f5') {
        setPenColor('#18181b');
      }
    },
    [penColor, scheduleAutoSave],
  );

  const handleCreateNote = useCallback(async () => {
    await flushSave();
    const nextNumber = notes.length + 1;
    const newNote = createEmptyNote(`Note ${nextNumber}`, background);
    await storage.saveNote(newNote);
    upsertNoteSummary(newNote);
    applyActiveNote(newNote);
  }, [applyActiveNote, background, flushSave, notes.length, storage, upsertNoteSummary]);

  const handleSelectNote = useCallback(
    async (id: string) => {
      if (id === activeNoteId) {
        return;
      }
      await flushSave();
      const loaded = await storage.loadNote(id);
      if (loaded) {
        applyActiveNote(loaded);
      }
    },
    [activeNoteId, applyActiveNote, flushSave, storage],
  );

  const handleRenameNote = useCallback(
    async (id: string, nextTitle: string) => {
      const now = Date.now();
      if (id === activeNoteRef.current?.id) {
        const updated: NoteDocument = {
          ...activeNoteRef.current,
          title: nextTitle,
          updatedAt: now,
        };
        setActiveNoteTitle(nextTitle);
        scheduleAutoSave(updated);
        return;
      }

      const loaded = await storage.loadNote(id);
      if (!loaded) {
        return;
      }
      const updated: NoteDocument = {
        ...loaded,
        title: nextTitle,
        updatedAt: now,
      };
      await storage.saveNote(updated);
      upsertNoteSummary(updated);
    },
    [scheduleAutoSave, storage, upsertNoteSummary],
  );

  const handleDeleteNote = useCallback(
    async (id: string) => {
      if (id === activeNoteRef.current?.id && saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        isDirtyRef.current = false;
      } else {
        await flushSave();
      }

      await storage.deleteNote(id);
      const remaining = notes.filter((n) => n.id !== id);
      setNotes(remaining);

      if (id !== activeNoteId) {
        return;
      }

      if (remaining.length > 0 && remaining[0]) {
        const nextLoaded = await storage.loadNote(remaining[0].id);
        if (nextLoaded) {
          applyActiveNote(nextLoaded);
          return;
        }
      }

      // Ensure at least one active note always exists
      const fresh = createEmptyNote('Untitled Note', background);
      await storage.saveNote(fresh);
      setNotes([toNoteSummary(fresh)]);
      applyActiveNote(fresh);
    },
    [activeNoteId, applyActiveNote, background, flushSave, notes, storage],
  );

  const handleUndo = useCallback(() => {
    viewportRef.current?.undo();
  }, []);

  const handleRedo = useCallback(() => {
    viewportRef.current?.redo();
  }, []);

  const handleClear = useCallback(() => {
    viewportRef.current?.clear();
  }, []);

  const handleResetView = useCallback(() => {
    viewportRef.current?.resetView();
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => !prev);
  }, []);

  return (
    <main
      className={`app-shell theme-${background.theme}${sidebarOpen ? ' is-sidebar-open' : ''}`}
    >
      <CanvasViewport
        ref={viewportRef}
        tool={tool}
        inkColor={activeInkColor}
        inkSize={activeInkSize}
        background={background}
        onSelectTool={handleSelectTool}
        onTelemetryChange={setTelemetry}
        onHistoryChange={setHistory}
        onStrokesChange={handleStrokesChange}
      />

      <NotesSidebar
        isOpen={sidebarOpen}
        notes={notes}
        activeNoteId={activeNoteId}
        activeNoteTitle={activeNoteTitle}
        saveStatus={saveStatus}
        storageLocation={storage.locationLabel}
        onToggle={handleToggleSidebar}
        onCreateNote={() => {
          void handleCreateNote();
        }}
        onSelectNote={(id) => {
          void handleSelectNote(id);
        }}
        onRenameNote={(id, title) => {
          void handleRenameNote(id, title);
        }}
        onDeleteNote={(id) => {
          void handleDeleteNote(id);
        }}
      />

      <FloatingToolbar
        tool={tool}
        activeInkTool={activeInkTool}
        inkColor={activeInkColor}
        inkSize={activeInkSize}
        background={background}
        history={history}
        isSpacePanning={telemetry.isSpacePanning}
        strokeCount={telemetry.strokeCount}
        onSelectTool={handleSelectTool}
        onSelectColor={handleSelectColor}
        onSelectSize={handleSelectSize}
        onChangeBackground={handleChangeBackgroundPattern}
        onChangeTheme={handleChangePaperTheme}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onClear={handleClear}
        onResetView={handleResetView}
      />

      <DebugHud telemetry={telemetry} />
    </main>
  );
}

export default App;
