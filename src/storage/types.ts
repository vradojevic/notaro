import type {
  CanvasBackground,
  CanvasImageData,
  GridMode,
  ImageMimeType,
  InkTool,
  NoteBackground,
  NotePdfDocument,
  PaperTheme,
  PdfPageMetric,
  StrokeData,
} from '../canvas/types.ts';
import { DEFAULT_GRID_SIZE, GRID_SIZE_RANGE } from '../canvas/renderer.ts';
import {
  DEFAULT_PEN_STYLE,
  HIGHLIGHTER_OPACITY,
  computeStrokeBounds,
  normalizePointerType,
} from '../canvas/stroke.ts';

export const DEFAULT_NOTE_BACKGROUND: NoteBackground = {
  pattern: 'dot-grid',
  theme: 'light',
  gridMode: 'dynamic',
  gridSize: DEFAULT_GRID_SIZE,
};

/**
 * Serialized note JSON schema saved to Documents/Notaro/<id>.json.
 * Binary image assets live in Documents/Notaro/assets/<assetFile>.
 * Imported PDF copies live in Documents/Notaro/pdfs/<pdfFile>.
 */
export interface NoteDocument {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly background: NoteBackground;
  readonly strokes: readonly StrokeData[];
  readonly images: readonly CanvasImageData[];
  readonly pdf?: NotePdfDocument;
}

export interface NoteSummary {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly strokeCount: number;
  readonly hasPdf?: boolean;
}

export interface NoteStorage {
  readonly kind: 'tauri-fs' | 'browser-local';
  readonly locationLabel: string;
  listNotes(): Promise<NoteSummary[]>;
  loadNote(id: string): Promise<NoteDocument | null>;
  saveNote(note: NoteDocument): Promise<void>;
  deleteNote(id: string): Promise<void>;
  saveAsset(assetFile: string, bytes: Uint8Array): Promise<void>;
  loadAsset(assetFile: string): Promise<Uint8Array | null>;
  deleteAsset(assetFile: string): Promise<void>;
  savePdf(pdfFile: string, bytes: Uint8Array): Promise<void>;
  loadPdf(pdfFile: string): Promise<Uint8Array | null>;
  deletePdf(pdfFile: string): Promise<void>;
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
    images: [],
  };
}

export function toNoteSummary(note: NoteDocument): NoteSummary {
  return {
    id: note.id,
    title: note.title,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    strokeCount: note.strokes.length,
    ...(note.pdf ? { hasPdf: true } : {}),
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

function isValidGridMode(value: unknown): value is GridMode {
  return value === 'dynamic' || value === 'static';
}

function clampGridSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_GRID_SIZE;
  }
  return Math.max(
    GRID_SIZE_RANGE.min,
    Math.min(GRID_SIZE_RANGE.max, Math.round(value)),
  );
}

function isValidImageMime(value: unknown): value is ImageMimeType {
  return value === 'image/png' || value === 'image/jpeg' || value === 'image/webp';
}

function parseBackground(raw: unknown): NoteBackground {
  if (typeof raw === 'string' && isValidPattern(raw)) {
    return {
      pattern: raw,
      theme: 'light',
      gridMode: 'dynamic',
      gridSize: DEFAULT_GRID_SIZE,
    };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return {
      pattern: isValidPattern(obj.pattern) ? obj.pattern : 'dot-grid',
      theme: isValidTheme(obj.theme) ? obj.theme : 'light',
      gridMode: isValidGridMode(obj.gridMode) ? obj.gridMode : 'dynamic',
      gridSize: clampGridSize(obj.gridSize),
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

  const tool: InkTool =
    obj.tool === 'highlighter'
      ? 'highlighter'
      : obj.tool === 'fountain'
        ? 'fountain'
        : 'pen';
  const pointerType = normalizePointerType(
    typeof obj.pointerType === 'string' ? obj.pointerType : 'unknown',
  );
  // Preserve per-stroke simulatePressure; fall back to legacy behavior for older notes
  const simulatePressure =
    typeof obj.simulatePressure === 'boolean'
      ? obj.simulatePressure
      : pointerType !== 'pen';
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
    pointerType,
    simulatePressure,
    style,
    points,
    bounds,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
  };
}

function parseCanvasImage(raw: unknown): CanvasImageData | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    typeof obj.assetFile !== 'string' ||
    !isValidImageMime(obj.mimeType) ||
    typeof obj.x !== 'number' ||
    typeof obj.y !== 'number' ||
    typeof obj.width !== 'number' ||
    typeof obj.height !== 'number'
  ) {
    return null;
  }

  return {
    id: obj.id,
    assetFile: obj.assetFile,
    mimeType: obj.mimeType,
    x: obj.x,
    y: obj.y,
    width: Math.max(1, obj.width),
    height: Math.max(1, obj.height),
    naturalWidth:
      typeof obj.naturalWidth === 'number' && obj.naturalWidth > 0
        ? obj.naturalWidth
        : obj.width,
    naturalHeight:
      typeof obj.naturalHeight === 'number' && obj.naturalHeight > 0
        ? obj.naturalHeight
        : obj.height,
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
  };
}

function parsePdfPageMetric(raw: unknown): PdfPageMetric | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.pageNumber !== 'number' ||
    !Number.isFinite(obj.pageNumber) ||
    obj.pageNumber < 1 ||
    typeof obj.widthPt !== 'number' ||
    !Number.isFinite(obj.widthPt) ||
    obj.widthPt <= 0 ||
    typeof obj.heightPt !== 'number' ||
    !Number.isFinite(obj.heightPt) ||
    obj.heightPt <= 0 ||
    typeof obj.worldX !== 'number' ||
    !Number.isFinite(obj.worldX) ||
    typeof obj.worldY !== 'number' ||
    !Number.isFinite(obj.worldY) ||
    typeof obj.worldWidth !== 'number' ||
    !Number.isFinite(obj.worldWidth) ||
    obj.worldWidth <= 0 ||
    typeof obj.worldHeight !== 'number' ||
    !Number.isFinite(obj.worldHeight) ||
    obj.worldHeight <= 0
  ) {
    return null;
  }

  return {
    pageNumber: Math.round(obj.pageNumber),
    widthPt: obj.widthPt,
    heightPt: obj.heightPt,
    worldX: obj.worldX,
    worldY: obj.worldY,
    worldWidth: obj.worldWidth,
    worldHeight: obj.worldHeight,
  };
}

function parseNotePdf(raw: unknown): NotePdfDocument | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.pdfFile !== 'string' || obj.pdfFile.trim().length === 0) {
    return undefined;
  }
  if (!Array.isArray(obj.pages)) {
    return undefined;
  }

  const pages: PdfPageMetric[] = [];
  for (let i = 0; i < obj.pages.length; i += 1) {
    const metric = parsePdfPageMetric(obj.pages[i]);
    if (metric) {
      pages.push(metric);
    }
  }
  if (pages.length === 0) {
    return undefined;
  }

  const pageGap =
    typeof obj.pageGap === 'number' && Number.isFinite(obj.pageGap) && obj.pageGap >= 0
      ? obj.pageGap
      : 32;

  return {
    pdfFile: obj.pdfFile.trim(),
    originalName:
      typeof obj.originalName === 'string' && obj.originalName.trim().length > 0
        ? obj.originalName.trim()
        : obj.pdfFile.trim(),
    pageCount:
      typeof obj.pageCount === 'number' && obj.pageCount >= pages.length
        ? Math.round(obj.pageCount)
        : pages.length,
    pageGap,
    pages,
  };
}

/**
 * Safely parses and validates a serialized NoteDocument JSON string.
 * Backward compatible with older notes that omit `images` or `pdf`.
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

  const images: CanvasImageData[] = [];
  if (Array.isArray(obj.images)) {
    for (let i = 0; i < obj.images.length; i += 1) {
      const image = parseCanvasImage(obj.images[i]);
      if (image) {
        images.push(image);
      }
    }
  }

  const pdf = parseNotePdf(obj.pdf);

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
    images,
    ...(pdf ? { pdf } : {}),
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
      images: note.images,
      ...(note.pdf ? { pdf: note.pdf } : {}),
    },
    null,
    2,
  );
}
