export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface Camera {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface StrokePoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

export interface BoundingBox {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export type InputPointerType = 'pen' | 'mouse' | 'touch' | 'unknown';

export type PointerEventSource = 'raw' | 'move' | 'idle';

export type InkTool = 'pen' | 'highlighter';

export type ToolMode = 'pen' | 'highlighter' | 'eraser' | 'pan';

export type CanvasBackground =
  | 'blank'
  | 'dot-grid'
  | 'square-grid'
  | 'ruled-lines';

export type PaperTheme = 'light' | 'dark';

export interface NoteBackground {
  readonly pattern: CanvasBackground;
  readonly theme: PaperTheme;
}

export interface StrokeStyle {
  readonly color: string;
  readonly size: number;
  readonly opacity: number;
  readonly thinning: number;
  readonly smoothing: number;
  readonly streamline: number;
}

/**
 * Pure serializable stroke representation in world coordinates.
 * Persisted directly inside each note's JSON file in Documents/Notaro/.
 */
export interface StrokeData {
  readonly id: string;
  readonly tool: InkTool;
  readonly pointerType: InputPointerType;
  readonly style: StrokeStyle;
  readonly points: readonly StrokePoint[];
  readonly bounds: BoundingBox;
  readonly createdAt: number;
}

/**
 * Runtime renderable stroke with a cached world-space Path2D outline.
 */
export interface RenderStroke extends StrokeData {
  readonly path2d: Path2D;
}

export interface ActiveStrokePreview {
  readonly tool: InkTool;
  readonly style: StrokeStyle;
  readonly path2d: Path2D;
}

export interface HistoryStatus {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface DebugTelemetry {
  readonly pointerType: InputPointerType | 'idle';
  readonly pressure: number;
  readonly zoomPercent: number;
  readonly strokeCount: number;
  readonly eventSource: PointerEventSource;
  readonly isSpacePanning: boolean;
}
