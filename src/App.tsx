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
  exportNoteToPdfBytes,
  type PdfExportOptions,
} from './canvas/pdfExport.ts';
import { DEFAULT_PDF_PAGE_GAP } from './canvas/pdfLayout.ts';
import { inspectPdfBytes } from './canvas/pdfRenderer.ts';
import {
  DEFAULT_FOUNTAIN_COLOR,
  DEFAULT_FOUNTAIN_SIZE,
  DEFAULT_HIGHLIGHTER_COLOR,
  DEFAULT_HIGHLIGHTER_SIZE,
  DEFAULT_PEN_COLOR,
  DEFAULT_PEN_SIZE,
  resolveInkDisplayColor,
} from './canvas/stroke.ts';
import {
  INITIAL_TOOL_STATE,
  selectToolState,
  toggleToolByShortcut,
  type ToolSelectionState,
} from './canvas/toolState.ts';
import type {
  CanvasBackground,
  DebugTelemetry,
  DraftShapeSummary,
  EraserMode,
  GridMode,
  HistoryStatus,
  InkTool,
  NoteBackground,
  PaperTheme,
  RenderImage,
  SelectionSummary,
  ShapeKind,
  ToolMode,
} from './canvas/types.ts';
import { FloatingToolbar } from './components/FloatingToolbar.tsx';
import { NotesSidebar, type SaveStatus } from './components/NotesSidebar.tsx';
import { PdfExportModal } from './components/PdfExportModal.tsx';
import { SelectionActionBar } from './components/SelectionActionBar.tsx';
import {
  SettingsModal,
  type PreferencesTab,
} from './components/SettingsModal.tsx';
import { ShapeActionBar } from './components/ShapeActionBar.tsx';
import { TopCommandBar } from './components/TopCommandBar.tsx';
import {
  loadRecentColors,
  pushRecentColor,
  saveRecentColors,
} from './settings/colors.ts';
import {
  loadPreferences,
  savePreferences,
  type AppPreferences,
} from './settings/preferences.ts';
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
import { pickLocalPdfFile, saveLocalPdfFile } from './storage/fileDialogs.ts';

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

function getToolDisplayLabel(
  tool: ToolMode,
  isSpacePanning: boolean,
  shapeKind: ShapeKind,
): string {
  if (isSpacePanning || tool === 'pan') return 'Pan';
  switch (tool) {
    case 'pen':
      return 'Pen';
    case 'fountain':
      return 'Fountain Pen';
    case 'highlighter':
      return 'Highlighter';
    case 'shape':
      return shapeKind === 'rectangle'
        ? 'Rectangle'
        : shapeKind === 'ellipse'
          ? 'Ellipse'
          : 'Line';
    case 'eraser':
      return 'Eraser';
    case 'lasso':
      return 'Lasso';
  }
}

export function App() {
  const storage = useMemo(() => createNoteStorage(), []);
  const viewportRef = useRef<CanvasViewportHandle | null>(null);

  // Tool & ink style state (Pen, Fountain Pen, and Highlighter keep independent color & thickness)
  const [toolState, setToolState] =
    useState<ToolSelectionState>(INITIAL_TOOL_STATE);
  const tool = toolState.tool;
  const lastWritingTool: InkTool = toolState.lastWritingTool;
  const [penColor, setPenColor] = useState<string>(DEFAULT_PEN_COLOR);
  const [penSize, setPenSize] = useState<number>(DEFAULT_PEN_SIZE);
  const [fountainColor, setFountainColor] = useState<string>(
    DEFAULT_FOUNTAIN_COLOR,
  );
  const [fountainSize, setFountainSize] = useState<number>(
    DEFAULT_FOUNTAIN_SIZE,
  );
  const [highlighterColor, setHighlighterColor] = useState<string>(
    DEFAULT_HIGHLIGHTER_COLOR,
  );
  const [highlighterSize, setHighlighterSize] = useState<number>(
    DEFAULT_HIGHLIGHTER_SIZE,
  );
  const [shapeKind, setShapeKind] = useState<ShapeKind>('line');
  const [shapeColor, setShapeColor] = useState<string>(DEFAULT_PEN_COLOR);
  const [shapeSize, setShapeSize] = useState<number>(DEFAULT_PEN_SIZE);

  // Canvas HUD, History, Selection, and Draft Shape state
  const [telemetry, setTelemetry] = useState<DebugTelemetry>(INITIAL_TELEMETRY);
  const [history, setHistory] = useState<HistoryStatus>(INITIAL_HISTORY);
  const [selection, setSelection] = useState<SelectionSummary>(INITIAL_SELECTION);
  const [draftShape, setDraftShape] = useState<DraftShapeSummary | null>(null);

  // Preferences, Customizable Shortcuts, Recent Colors, and PDF dialog state
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsTab, setSettingsTab] = useState<PreferencesTab>('inking');
  const [pdfExportOpen, setPdfExportOpen] = useState<boolean>(false);
  const [isPdfBusy, setIsPdfBusy] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [activeNotePdfPageCount, setActiveNotePdfPageCount] =
    useState<number>(0);
  const [preferences, setPreferences] = useState<AppPreferences>(() =>
    loadPreferences(),
  );
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());
  const [recentColors, setRecentColors] = useState<string[]>(() =>
    loadRecentColors(),
  );

  // Notes & Docked Library Sidebar state
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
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
    tool === 'highlighter'
      ? 'highlighter'
      : tool === 'fountain'
        ? 'fountain'
        : tool === 'pen'
          ? 'pen'
          : lastWritingTool;
  const activeInkColor =
    tool === 'shape'
      ? shapeColor
      : activeInkTool === 'highlighter'
        ? highlighterColor
        : activeInkTool === 'fountain'
          ? fountainColor
          : penColor;
  const activeInkSize =
    tool === 'shape'
      ? shapeSize
      : activeInkTool === 'highlighter'
        ? highlighterSize
        : activeInkTool === 'fountain'
          ? fountainSize
          : penSize;

  const effectiveAppTheme: PaperTheme = preferences.syncAppThemeWithPaper
    ? background.theme
    : preferences.appTheme;

  // Apply either the active note's paper theme (when synced) or the chosen app theme
  useEffect(() => {
    document.documentElement.dataset.theme = effectiveAppTheme;
  }, [effectiveAppTheme]);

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

      let pdfBytes: Uint8Array | null = null;
      if (note.pdf) {
        try {
          pdfBytes = await storage.loadPdf(note.pdf.pdfFile);
        } catch {
          pdfBytes = null;
        }
      }

      activeNoteRef.current = note;
      isDirtyRef.current = false;
      setActiveNoteId(note.id);
      setActiveNoteTitle(note.title);
      setBackground(note.background);
      setActiveNotePdfPageCount(note.pdf ? note.pdf.pageCount : 0);
      setSaveStatus('saved');
      viewportRef.current?.loadDocument(
        note.strokes,
        hydratedImages,
        note.pdf ?? null,
        pdfBytes,
      );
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

  // Global Ctrl+V clipboard image paste listener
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

  const handleTogglePenPressure = useCallback((enabled: boolean) => {
    setPreferences((prev) => {
      const next: AppPreferences = { ...prev, penPressureEnabled: enabled };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleChangeEraserSize = useCallback((size: number) => {
    setPreferences((prev) => {
      const next: AppPreferences = {
        ...prev,
        eraserSize: size,
        eraserMatchCursor: false,
      };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleToggleEraserMatchCursor = useCallback(() => {
    setPreferences((prev) => {
      const next: AppPreferences = {
        ...prev,
        eraserMatchCursor: !prev.eraserMatchCursor,
      };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleChangeEraserMode = useCallback((mode: EraserMode) => {
    setPreferences((prev) => {
      const next: AppPreferences = { ...prev, eraserMode: mode };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleSelectColor = useCallback(
    (color: string, commitRecent: boolean = true) => {
      if (tool === 'shape') {
        setShapeColor(color);
        if (commitRecent) {
          setRecentColors((prev) => {
            const next = pushRecentColor(prev, color);
            saveRecentColors(next);
            return next;
          });
        }
        return;
      }

      const targetInkTool: InkTool =
        tool === 'pen' || tool === 'fountain' || tool === 'highlighter'
          ? tool
          : lastWritingTool;
      if (targetInkTool === 'highlighter') {
        setHighlighterColor(color);
      } else if (targetInkTool === 'fountain') {
        setFountainColor(color);
      } else {
        setPenColor(color);
      }
      if (commitRecent) {
        setRecentColors((prev) => {
          const next = pushRecentColor(prev, color);
          saveRecentColors(next);
          return next;
        });
      }
      if (tool !== 'pen' && tool !== 'fountain' && tool !== 'highlighter') {
        setToolState((prev) => selectToolState(prev, targetInkTool));
      }
    },
    [lastWritingTool, tool],
  );

  const handleSelectSize = useCallback(
    (size: number) => {
      if (tool === 'shape') {
        setShapeSize(size);
        return;
      }
      const targetInkTool: InkTool =
        tool === 'pen' || tool === 'fountain' || tool === 'highlighter'
          ? tool
          : lastWritingTool;
      if (targetInkTool === 'highlighter') {
        setHighlighterSize(size);
      } else if (targetInkTool === 'fountain') {
        setFountainSize(size);
      } else {
        setPenSize(size);
      }
    },
    [lastWritingTool, tool],
  );

  const handleCommitDraftShape = useCallback(() => {
    viewportRef.current?.commitDraftShape();
  }, []);

  const handleCancelDraftShape = useCallback(() => {
    viewportRef.current?.cancelDraftShape();
  }, []);

  const handleDocumentChange = useCallback(
    (snapshot: CanvasDocumentSnapshot) => {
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

  const handleChangeGridMode = useCallback(
    (gridMode: GridMode) => {
      setBackground((prev) => {
        const next: NoteBackground = { ...prev, gridMode };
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

  const handleChangeGridSize = useCallback(
    (gridSize: number) => {
      setBackground((prev) => {
        const next: NoteBackground = { ...prev, gridSize };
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

  const handleToggleSyncAppThemeWithPaper = useCallback((enabled: boolean) => {
    setPreferences((prev) => {
      const next: AppPreferences = {
        ...prev,
        syncAppThemeWithPaper: enabled,
      };
      savePreferences(next);
      return next;
    });
  }, []);

  const handleChangeAppTheme = useCallback((appTheme: PaperTheme) => {
    setPreferences((prev) => {
      const next: AppPreferences = { ...prev, appTheme };
      savePreferences(next);
      return next;
    });
  }, []);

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

  const handleRenameActiveNote = useCallback(
    (nextTitle: string) => {
      if (activeNoteId) {
        void handleRenameNote(activeNoteId, nextTitle);
      }
    },
    [activeNoteId, handleRenameNote],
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
        if (toDelete.pdf) {
          try {
            await storage.deletePdf(toDelete.pdf.pdfFile);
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

  const handleZoomIn = useCallback(() => {
    viewportRef.current?.zoomBy(1.2);
  }, []);

  const handleZoomOut = useCallback(() => {
    viewportRef.current?.zoomBy(1 / 1.2);
  }, []);

  const handleResetView = useCallback(() => {
    viewportRef.current?.resetView();
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => !prev);
  }, []);

  const handleImportPdf = useCallback(async () => {
    setPdfError(null);
    setIsPdfBusy(true);
    try {
      const picked = await pickLocalPdfFile();
      if (!picked) {
        return;
      }

      const pages = await inspectPdfBytes(picked.bytes, DEFAULT_PDF_PAGE_GAP);
      if (pages.length === 0) {
        throw new Error('Selected PDF contains no readable pages.');
      }

      await flushSave();
      const baseTitle = picked.name.replace(/\.pdf$/i, '').trim() || 'Imported PDF';
      const newNote = createEmptyNote(baseTitle, {
        ...background,
        pattern: 'blank',
      });
      const pdfFile = `${newNote.id}.pdf`;
      await storage.savePdf(pdfFile, picked.bytes);

      const noteWithPdf: NoteDocument = {
        ...newNote,
        pdf: {
          pdfFile,
          originalName: picked.name,
          pageCount: pages.length,
          pageGap: DEFAULT_PDF_PAGE_GAP,
          pages,
        },
      };

      await storage.saveNote(noteWithPdf);
      upsertNoteSummary(noteWithPdf);
      await applyActiveNote(noteWithPdf);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to import PDF file.';
      setPdfError(msg);
      setPdfExportOpen(false);
    } finally {
      setIsPdfBusy(false);
    }
  }, [applyActiveNote, background, flushSave, storage, upsertNoteSummary]);

  const handleOpenExportPdf = useCallback(() => {
    setPdfError(null);
    setPdfExportOpen(true);
  }, []);

  const handleExportPdf = useCallback(
    async (options: PdfExportOptions) => {
      viewportRef.current?.commitDraftShape();
      await flushSave();
      const current = activeNoteRef.current;
      if (!current) {
        return;
      }

      setPdfError(null);
      setIsPdfBusy(true);
      try {
        const pdfBytes = await exportNoteToPdfBytes(current, storage, options);
        const saved = await saveLocalPdfFile(current.title, pdfBytes);
        if (saved) {
          setPdfExportOpen(false);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to export PDF file.';
        setPdfError(msg);
      } finally {
        setIsPdfBusy(false);
      }
    },
    [flushSave, storage],
  );

  const handleOpenSettings = useCallback(() => {
    setSettingsTab('inking');
    setSettingsOpen(true);
  }, []);

  const handleOpenShortcuts = useCallback(() => {
    setSettingsTab('shortcuts');
    setSettingsOpen(true);
  }, []);

  const activeInkDisplayTheme: PaperTheme =
    activeNotePdfPageCount > 0 ? 'light' : background.theme;
  const activeChipColor = resolveInkDisplayColor(
    activeInkColor,
    activeInkDisplayTheme,
  );
  const showInkOnChip =
    !telemetry.isSpacePanning &&
    (tool === 'pen' ||
      tool === 'fountain' ||
      tool === 'highlighter' ||
      tool === 'shape');
  const showEraserOnChip = !telemetry.isSpacePanning && tool === 'eraser';

  return (
    <div className="atelier-shell">
      {/* Zone 1: Integrated 44px Top Command Bar */}
      <TopCommandBar
        sidebarOpen={sidebarOpen}
        noteTitle={activeNoteTitle}
        saveStatus={saveStatus}
        history={history}
        zoomPercent={telemetry.zoomPercent}
        shortcuts={shortcuts}
        isPdfBusy={isPdfBusy}
        onToggleSidebar={handleToggleSidebar}
        onRenameActiveNote={handleRenameActiveNote}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onResetView={handleResetView}
        onImportPdf={() => {
          void handleImportPdf();
        }}
        onOpenExportPdf={handleOpenExportPdf}
        onOpenSettings={handleOpenSettings}
      />

      {/* Zone 2 & 3 Workspace Body: Docked Library Sidebar + Canvas Stage */}
      <div className="workspace-body">
        <NotesSidebar
          isOpen={sidebarOpen}
          notes={notes}
          activeNoteId={activeNoteId}
          storageLocation={storage.locationLabel}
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
          onOpenShortcuts={handleOpenShortcuts}
        />

        <main className="canvas-stage">
          <CanvasViewport
            ref={viewportRef}
            tool={tool}
            shapeKind={shapeKind}
            inkColor={activeInkColor}
            inkSize={activeInkSize}
            penPressureEnabled={preferences.penPressureEnabled}
            eraserSize={preferences.eraserSize}
            eraserMode={preferences.eraserMode}
            eraserMatchCursor={preferences.eraserMatchCursor}
            background={background}
            shortcuts={shortcuts}
            shortcutsDisabled={settingsOpen || pdfExportOpen}
            onSelectTool={handleSelectTool}
            onToggleToolShortcut={handleToggleToolShortcut}
            onTelemetryChange={setTelemetry}
            onHistoryChange={setHistory}
            onSelectionChange={setSelection}
            onDraftShapeChange={setDraftShape}
            onDocumentChange={handleDocumentChange}
          />

          <SelectionActionBar
            selection={selection}
            shortcuts={shortcuts}
            theme={background.theme}
            sidebarOpen={sidebarOpen}
            onRecolor={handleRecolorSelection}
            onDuplicate={handleDuplicateSelection}
            onDelete={handleDeleteSelection}
          />

          <ShapeActionBar
            draftShape={draftShape}
            sidebarOpen={sidebarOpen}
            onCommit={handleCommitDraftShape}
            onCancel={handleCancelDraftShape}
          />

          {/* Discreet Bottom-Left Active Instrument Status Chip */}
          <div className="canvas-status-chip" aria-hidden="true">
            {showInkOnChip && (
              <span
                className="status-chip-dot"
                style={{
                  backgroundColor: activeChipColor,
                  opacity: tool === 'highlighter' ? 0.55 : 1,
                }}
              />
            )}
            <span>
              {getToolDisplayLabel(tool, telemetry.isSpacePanning, shapeKind)}
            </span>
            {showInkOnChip && (
              <>
                <span className="status-chip-sep">·</span>
                <span className="status-chip-mono">{activeInkSize}px</span>
              </>
            )}
            {showEraserOnChip && (
              <>
                <span className="status-chip-sep">·</span>
                <span>
                  {preferences.eraserMode === 'area' ? 'Area' : 'Stroke'}
                </span>
                <span className="status-chip-sep">·</span>
                <span className="status-chip-mono">
                  {preferences.eraserMatchCursor
                    ? 'Dot'
                    : `${preferences.eraserSize}px`}
                </span>
              </>
            )}
          </div>

          {/* Zone 3: Signature Bottom Sculpted Studio Ink Tray */}
          <FloatingToolbar
            tool={tool}
            shapeKind={shapeKind}
            activeInkTool={activeInkTool}
            inkColor={activeInkColor}
            inkSize={activeInkSize}
            penColor={penColor}
            fountainColor={fountainColor}
            highlighterColor={highlighterColor}
            penPressureEnabled={preferences.penPressureEnabled}
            eraserSize={preferences.eraserSize}
            eraserMode={preferences.eraserMode}
            eraserMatchCursor={preferences.eraserMatchCursor}
            recentColors={recentColors}
            background={background}
            shortcuts={shortcuts}
            isSpacePanning={telemetry.isSpacePanning}
            onSelectTool={handleSelectTool}
            onSelectShapeKind={setShapeKind}
            onSelectColor={handleSelectColor}
            onSelectSize={handleSelectSize}
            onTogglePenPressure={handleTogglePenPressure}
            onChangeEraserSize={handleChangeEraserSize}
            onChangeEraserMode={handleChangeEraserMode}
            onToggleEraserMatchCursor={handleToggleEraserMatchCursor}
            onChangeBackground={handleChangeBackgroundPattern}
            onChangeGridMode={handleChangeGridMode}
            onChangeGridSize={handleChangeGridSize}
            onChangeTheme={handleChangePaperTheme}
            onInsertImageFile={handleInsertImageFile}
          />
        </main>
      </div>

      {/* PDF Export Options Modal */}
      <PdfExportModal
        isOpen={pdfExportOpen}
        noteTitle={activeNoteTitle}
        hasPdfBackground={activeNotePdfPageCount > 0}
        pdfPageCount={activeNotePdfPageCount}
        isExporting={isPdfBusy}
        errorMessage={pdfError}
        onExport={(options) => {
          void handleExportPdf(options);
        }}
        onClose={() => {
          setPdfError(null);
          setPdfExportOpen(false);
        }}
      />

      {pdfError && !pdfExportOpen && (
        <div className="app-error-toast" role="alert">
          <span>{pdfError}</span>
          <button
            type="button"
            className="app-error-toast-close"
            aria-label="Dismiss message"
            onClick={() => setPdfError(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Split Two-Column Preferences Window */}
      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsTab}
        shortcuts={shortcuts}
        penPressureEnabled={preferences.penPressureEnabled}
        syncAppThemeWithPaper={preferences.syncAppThemeWithPaper}
        appTheme={effectiveAppTheme}
        storageLocation={storage.locationLabel}
        onTogglePenPressure={handleTogglePenPressure}
        onToggleSyncAppThemeWithPaper={handleToggleSyncAppThemeWithPaper}
        onChangeAppTheme={handleChangeAppTheme}
        onChangeShortcuts={handleChangeShortcuts}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
}

export default App;
