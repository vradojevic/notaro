import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasViewport,
  type CanvasDocumentSnapshot,
  type CanvasViewportHandle,
} from './canvas/CanvasViewport.tsx';
import {
  hydrateRenderImage,
  prepareImageFromBlob,
} from './canvas/imageLoader.ts';
import {
  INITIAL_TOOL_STATE,
  selectToolState,
  toggleToolByShortcut,
  type ToolSelectionState,
} from './canvas/toolState.ts';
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
  RenderImage,
  SelectionSummary,
  ToolMode,
} from './canvas/types.ts';
import { DebugHud } from './components/DebugHud.tsx';
import { FloatingToolbar } from './components/FloatingToolbar.tsx';
import { NotesSidebar, type SaveStatus } from './components/NotesSidebar.tsx';
import { SelectionActionBar } from './components/SelectionActionBar.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import {
  loadShortcuts,
  saveShortcuts,
  type ShortcutMap,
} from './settings/shortcuts.ts';
import {
  DEFAULT_NOTE_BACKGROUND,
  createEmptyNote,
  createNoteId,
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

const INITIAL_SELECTION: SelectionSummary = {
  strokeCount: 0,
  imageCount: 0,
  screenBounds: null,
};

export function App() {
  const storage = useMemo(() => createNoteStorage(), []);
  const viewportRef = useRef<CanvasViewportHandle | null>(null);

  // Tool & ink style state (Pen and Highlighter keep independent color & thickness)
  const [toolState, setToolState] =
    useState<ToolSelectionState>(INITIAL_TOOL_STATE);
  const tool = toolState.tool;
  const lastWritingTool: InkTool = toolState.lastWritingTool;
  const [penColor, setPenColor] = useState<string>(DEFAULT_PEN_COLOR);
  const [penSize, setPenSize] = useState<number>(DEFAULT_PEN_SIZE);
  const [highlighterColor, setHighlighterColor] = useState<string>(
    DEFAULT_HIGHLIGHTER_COLOR,
  );
  const [highlighterSize, setHighlighterSize] = useState<number>(
    DEFAULT_HIGHLIGHTER_SIZE,
  );

  // Canvas HUD, History, and Selection state
  const [telemetry, setTelemetry] = useState<DebugTelemetry>(INITIAL_TELEMETRY);
  const [history, setHistory] = useState<HistoryStatus>(INITIAL_HISTORY);
  const [selection, setSelection] = useState<SelectionSummary>(INITIAL_SELECTION);
  const [imageCount, setImageCount] = useState<number>(0);

  // Settings & Customizable Shortcuts state
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());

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
  const activeObjectUrlsRef = useRef<string[]>([]);

  const activeInkTool: InkTool =
    tool === 'highlighter' ? 'highlighter' : tool === 'pen' ? 'pen' : lastWritingTool;
  const activeInkColor =
    activeInkTool === 'highlighter' ? highlighterColor : penColor;
  const activeInkSize =
    activeInkTool === 'highlighter' ? highlighterSize : penSize;

  const revokeActiveObjectUrls = useCallback(() => {
    for (const url of activeObjectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    activeObjectUrlsRef.current = [];
  }, []);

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

  const applyActiveNote = useCallback(
    async (note: NoteDocument) => {
      revokeActiveObjectUrls();

      const hydratedImages: RenderImage[] = [];
      for (let i = 0; i < note.images.length; i += 1) {
        const imgData = note.images[i];
        if (!imgData) continue;
        try {
          const bytes = await storage.loadAsset(imgData.assetFile);
          if (!bytes) continue;
          const hydrated = await hydrateRenderImage(imgData, bytes);
          if (hydrated.objectUrl) {
            activeObjectUrlsRef.current.push(hydrated.objectUrl);
          }
          hydratedImages.push(hydrated);
        } catch {
          // Skip missing or unreadable image assets gracefully
        }
      }

      activeNoteRef.current = note;
      isDirtyRef.current = false;
      setActiveNoteId(note.id);
      setActiveNoteTitle(note.title);
      setBackground(note.background);
      setImageCount(hydratedImages.length);
      setSaveStatus('saved');
      viewportRef.current?.loadDocument(note.strokes, hydratedImages);
    },
    [revokeActiveObjectUrls, storage],
  );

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
            await applyActiveNote(firstNote);
            return;
          }
        }

        const initial = createEmptyNote('Untitled Note', DEFAULT_NOTE_BACKGROUND);
        await storage.saveNote(initial);
        if (cancelled) return;
        setNotes([toNoteSummary(initial)]);
        await applyActiveNote(initial);
      } catch {
        if (cancelled) return;
        const fallback = createEmptyNote('Untitled Note', DEFAULT_NOTE_BACKGROUND);
        setNotes([toNoteSummary(fallback)]);
        await applyActiveNote(fallback);
        setSaveStatus('error');
      }
    };

    void init();

    return () => {
      cancelled = true;
      revokeActiveObjectUrls();
    };
  }, [applyActiveNote, revokeActiveObjectUrls, storage]);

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

  const insertImageBlob = useCallback(
    async (blob: Blob) => {
      const viewport = viewportRef.current;
      if (!viewport) return;

      const { camera, width, height } = viewport.getCameraAndViewport();
      const id = createNoteId();
      const prepared = await prepareImageFromBlob(
        blob,
        id,
        width,
        height,
        camera,
      );
      if (!prepared) {
        return;
      }

      await storage.saveAsset(prepared.renderImage.assetFile, prepared.bytes);
      if (prepared.renderImage.objectUrl) {
        activeObjectUrlsRef.current.push(prepared.renderImage.objectUrl);
      }
      viewport.addImage(prepared.renderImage);
    },
    [storage],
  );

  // Global Ctrl+V clipboard image paste listener (supports Windows Win+Shift+S screenshots)
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (
        event.target instanceof HTMLElement &&
        (event.target.tagName === 'INPUT' ||
          event.target.tagName === 'TEXTAREA' ||
          event.target.isContentEditable)
      ) {
        return;
      }

      const items = event.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item || item.kind !== 'file') continue;
        if (
          item.type === 'image/png' ||
          item.type === 'image/jpeg' ||
          item.type === 'image/webp'
        ) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            void insertImageBlob(blob);
            return;
          }
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('paste', handlePaste);
    };
  }, [insertImageBlob]);

  const handleSelectTool = useCallback((nextTool: ToolMode) => {
    setToolState((prev) => selectToolState(prev, nextTool));
  }, []);

  const handleToggleToolShortcut = useCallback((targetTool: ToolMode) => {
    setToolState((prev) => toggleToolByShortcut(prev, targetTool));
  }, []);

  const handleChangeShortcuts = useCallback((next: ShortcutMap) => {
    setShortcuts(next);
    saveShortcuts(next);
  }, []);

  const handleSelectColor = useCallback(
    (color: string) => {
      const targetInkTool =
        tool === 'pen' || tool === 'highlighter' ? tool : lastWritingTool;
      if (targetInkTool === 'highlighter') {
        setHighlighterColor(color);
      } else {
        setPenColor(color);
      }
      if (tool !== 'pen' && tool !== 'highlighter') {
        setToolState((prev) => selectToolState(prev, targetInkTool));
      }
    },
    [lastWritingTool, tool],
  );

  const handleSelectSize = useCallback(
    (size: number) => {
      const targetInkTool =
        tool === 'pen' || tool === 'highlighter' ? tool : lastWritingTool;
      if (targetInkTool === 'highlighter') {
        setHighlighterSize(size);
      } else {
        setPenSize(size);
      }
    },
    [lastWritingTool, tool],
  );

  const handleDocumentChange = useCallback(
    (snapshot: CanvasDocumentSnapshot) => {
      setImageCount(snapshot.images.length);
      const current = activeNoteRef.current;
      if (!current) {
        return;
      }
      scheduleAutoSave({
        ...current,
        strokes: snapshot.strokes,
        images: snapshot.images,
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
    },
    [scheduleAutoSave],
  );

  const handleCreateNote = useCallback(async () => {
    await flushSave();
    const nextNumber = notes.length + 1;
    const newNote = createEmptyNote(`Note ${nextNumber}`, background);
    await storage.saveNote(newNote);
    upsertNoteSummary(newNote);
    await applyActiveNote(newNote);
  }, [applyActiveNote, background, flushSave, notes.length, storage, upsertNoteSummary]);

  const handleSelectNote = useCallback(
    async (id: string) => {
      if (id === activeNoteId) {
        return;
      }
      await flushSave();
      const loaded = await storage.loadNote(id);
      if (loaded) {
        await applyActiveNote(loaded);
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

      // Clean up binary image assets owned by the deleted note
      const toDelete =
        id === activeNoteRef.current?.id
          ? activeNoteRef.current
          : await storage.loadNote(id);
      if (toDelete) {
        const uniqueAssets = new Set(toDelete.images.map((img) => img.assetFile));
        for (const assetFile of uniqueAssets) {
          try {
            await storage.deleteAsset(assetFile);
          } catch {
            // Ignore cleanup failure
          }
        }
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
          await applyActiveNote(nextLoaded);
          return;
        }
      }

      const fresh = createEmptyNote('Untitled Note', background);
      await storage.saveNote(fresh);
      setNotes([toNoteSummary(fresh)]);
      await applyActiveNote(fresh);
    },
    [activeNoteId, applyActiveNote, background, flushSave, notes, storage],
  );

  const handleRecolorSelection = useCallback((color: string) => {
    viewportRef.current?.recolorSelection(color);
  }, []);

  const handleDuplicateSelection = useCallback(() => {
    viewportRef.current?.duplicateSelection();
  }, []);

  const handleDeleteSelection = useCallback(() => {
    viewportRef.current?.deleteSelection();
  }, []);

  const handleInsertImageFile = useCallback(
    (file: File) => {
      void insertImageBlob(file);
    },
    [insertImageBlob],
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
        shortcuts={shortcuts}
        shortcutsDisabled={settingsOpen}
        onSelectTool={handleSelectTool}
        onToggleToolShortcut={handleToggleToolShortcut}
        onTelemetryChange={setTelemetry}
        onHistoryChange={setHistory}
        onSelectionChange={setSelection}
        onDocumentChange={handleDocumentChange}
      />

      <SelectionActionBar
        selection={selection}
        shortcuts={shortcuts}
        onRecolor={handleRecolorSelection}
        onDuplicate={handleDuplicateSelection}
        onDelete={handleDeleteSelection}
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
        shortcuts={shortcuts}
        isSpacePanning={telemetry.isSpacePanning}
        hasContent={telemetry.strokeCount > 0 || imageCount > 0}
        onSelectTool={handleSelectTool}
        onSelectColor={handleSelectColor}
        onSelectSize={handleSelectSize}
        onChangeBackground={handleChangeBackgroundPattern}
        onChangeTheme={handleChangePaperTheme}
        onInsertImageFile={handleInsertImageFile}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onClear={handleClear}
        onResetView={handleResetView}
      />

      <button
        type="button"
        className="settings-trigger-btn"
        title="Options & Shortcuts"
        aria-label="Options and Shortcuts"
        onClick={(e) => {
          setSettingsOpen(true);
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
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>

      <SettingsModal
        isOpen={settingsOpen}
        shortcuts={shortcuts}
        onChangeShortcuts={handleChangeShortcuts}
        onClose={() => setSettingsOpen(false)}
      />

      <DebugHud telemetry={telemetry} />
    </main>
  );
}

export default App;
