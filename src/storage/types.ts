import type {
  CanvasBackground,
  InkTool,
  NoteBackground,
  PaperTheme,
  StrokeData,
} from '../canvas/types.ts';
import {
  DEFAULT_PEN_STYLE,
  HIGHLIGHTER_OPACITY,
  computeStrokeBounds,
  normalizePointerType,
} from '../canvas/stroke.ts';

export const DEFAULT_NOTE_BACKGROUND: NoteBackground = {
  pattern: 'dot-grid',
  theme: 'light',
};

/**
 * Serialized note JSON schema saved to Documents/Notaro/<id>.json.
 */
export interface NoteDocument {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly background: NoteBackground;
  readonly strokes: readonly StrokeData[];
}

export interface NoteSummary {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly strokeCount: number;
}

export interface NoteStorage {
  readonly kind: 'tauri-fs' | 'browser-local';
  readonly locationLabel: string;
  listNotes(): Promise<NoteSummary[]>;
  loadNote(id: string): Promise<NoteDocument | null>;
  saveNote(note: NoteDocument): Promise<void>;
  deleteNote(id: string): Promise<void>;
}

let fallbackIdCounter = 0;

export function createNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackIdCounter += 1;
  return `note-${Date.now()}-${fallbackIdCounter}`;
}

export function createEmptyNote(
  title: string = 'Untitled Note',
  background: NoteBackground = DEFAULT_NOTE_BACKGROUND,
): NoteDocument {
  const now = Date.now();
  return {
    id: createNoteId(),
    title,
    createdAt: now,
    updatedAt: now,
    background: { ...background },
    strokes: [],
  };
}

export function toNoteSummary(note: NoteDocument): NoteSummary {
  return {
    id: note.id,
    title: note.title,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    strokeCount: note.strokes.length,
  };
}

export function sortNoteSummaries(summaries: readonly NoteSummary[]): NoteSummary[] {
  return summaries.slice().sort((a, b) => b.updatedAt - a.updatedAt);
}

function isValidPattern(value: unknown): value is CanvasBackground {
  return (
    value === 'blank' ||
    value === 'dot-grid' ||
    value === 'square-grid' ||
    value === 'ruled-lines'
  );
}

function isValidTheme(value: unknown): value is PaperTheme {
  return value === 'light' || value === 'dark';
}

function parseBackground(raw: unknown): NoteBackground {
  if (typeof raw === 'string' && isValidPattern(raw)) {
    return { pattern: raw, theme: 'light' };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      pattern: isValidPattern(obj.pattern) ? obj.pattern : 'dot-grid',
      theme: isValidTheme(obj.theme) ? obj.theme : 'light',
    };
  }
  return { ...DEFAULT_NOTE_BACKGROUND };
}

function parseStroke(raw: unknown): StrokeData | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !Array.isArray(obj.points)) {
    return null;
  }

  const points = [];
  for (let i = 0; i < obj.points.length; i += 1) {
    const pt = obj.points[i];
    if (!pt || typeof pt !== 'object') continue;
    const rec = pt as Record<string, unknown>;
    if (typeof rec.x === 'number' && typeof rec.y === 'number') {
      points.push({
        x: rec.x,
        y: rec.y,
        pressure: typeof rec.pressure === 'number' ? rec.pressure : 0.5,
      });
    }
  }
  if (points.length === 0) {
    return null;
  }

  const tool: InkTool = obj.tool === 'highlighter' ? 'highlighter' : 'pen';
  const rawStyle =
    obj.style && typeof obj.style === 'object'
      ? (obj.style as Record<string, unknown>)
      : {};

  const size =
    typeof rawStyle.size === 'number' && rawStyle.size > 0
      ? rawStyle.size
      : DEFAULT_PEN_STYLE.size;

  const style = {
    color:
      typeof rawStyle.color === 'string'
        ? rawStyle.color
        : DEFAULT_PEN_STYLE.color,
    size,
    opacity:
      typeof rawStyle.opacity === 'number'
        ? rawStyle.opacity
        : tool === 'highlighter'
          ? HIGHLIGHTER_OPACITY
          : 1,
    thinning:
      typeof rawStyle.thinning === 'number'
        ? rawStyle.thinning
        : DEFAULT_PEN_STYLE.thinning,
    smoothing:
      typeof rawStyle.smoothing === 'number'
        ? rawStyle.smoothing
        : DEFAULT_PEN_STYLE.smoothing,
    streamline:
      typeof rawStyle.streamline === 'number'
        ? rawStyle.streamline
        : DEFAULT_PEN_STYLE.streamline,
  };

  const bounds = computeStrokeBounds(points, Math.max(8, size * 1.6));

  return {
    id: obj.id,
    tool,
    pointerType: normalizePointerType(
      typeof obj.pointerType === 'string' ? obj.pointerType : 'unknown',
    ),
    style,
    points,
    bounds,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
  };
}

/**
 * Safely parses and validates a serialized NoteDocument JSON string.
 * Returns null if the JSON is malformed or missing an id.
 */
export function parseNoteDocument(jsonText: string): NoteDocument | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.id !== 'string' || obj.id.trim().length === 0) {
    return null;
  }

  const now = Date.now();
  const strokes: StrokeData[] = [];
  if (Array.isArray(obj.strokes)) {
    for (let i = 0; i < obj.strokes.length; i += 1) {
      const stroke = parseStroke(obj.strokes[i]);
      if (stroke) {
        strokes.push(stroke);
      }
    }
  }

  return {
    id: obj.id,
    title:
      typeof obj.title === 'string' && obj.title.trim().length > 0
        ? obj.title
        : 'Untitled Note',
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : now,
    background: parseBackground(obj.background),
    strokes,
  };
}

/**
 * Serializes a NoteDocument to human-readable JSON for disk persistence.
 */
export function serializeNoteDocument(note: NoteDocument): string {
  return JSON.stringify(
    {
      id: note.id,
      title: note.title,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      background: note.background,
      strokes: note.strokes,
    },
    null,
    2,
  );
}
