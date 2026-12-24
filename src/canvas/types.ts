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

export type ToolMode = 'pen' | 'pan';

export interface StrokeStyle {
  readonly color: string;
  readonly size: number;
  readonly thinning: number;
  readonly smoothing: number;
  readonly streamline: number;
}

/**
 * Pure serializable stroke representation in world coordinates.
 * Designed so Phase 2 local file persistence can serialize it directly.
 */
export interface StrokeData {
  readonly id: string;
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
  readonly style: StrokeStyle;
  readonly path2d: Path2D;
}

export interface DebugTelemetry {
  readonly pointerType: InputPointerType | 'idle';
  readonly pressure: number;
  readonly zoomPercent: number;
  readonly strokeCount: number;
  readonly eventSource: PointerEventSource;
  readonly isSpacePanning: boolean;
}
