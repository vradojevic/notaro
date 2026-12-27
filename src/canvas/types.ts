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

export type InkTool = 'pen' | 'fountain' | 'highlighter';

export type ShapeKind = 'line' | 'rectangle' | 'ellipse';

export type EraserMode = 'stroke' | 'area';

export type ToolMode =
  | 'pen'
  | 'fountain'
  | 'highlighter'
  | 'shape'
  | 'eraser'
  | 'lasso'
  | 'pan';

export type CanvasBackground =
  | 'blank'
  | 'dot-grid'
  | 'square-grid'
  | 'ruled-lines';

export type PaperTheme = 'light' | 'dark';

export type GridMode = 'dynamic' | 'static';

export interface NoteBackground {
  readonly pattern: CanvasBackground;
  readonly theme: PaperTheme;
  readonly gridMode?: GridMode;
  readonly gridSize?: number;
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
 * Stores its own resolved `simulatePressure` and `style.thinning` so toggling
 * the Pen Pressure setting later never mutates previously drawn strokes.
 */
export interface StrokeData {
  readonly id: string;
  readonly tool: InkTool;
  readonly pointerType: InputPointerType;
  readonly simulatePressure: boolean;
  readonly style: StrokeStyle;
  readonly points: readonly StrokePoint[];
  readonly bounds: BoundingBox;
  readonly createdAt: number;
}

/**
 * Runtime renderable stroke with cached world-space Path2D geometry:
 * - `path2d`: exact variable-width bi-tangent capsule union for crisp normal/zoomed-in rendering.
 * - `centerPath2d`: continuous C1 quadratic Bezier centerline for smooth pre-filtered
 *   anti-aliasing when zoomed out below sub-pixel screen widths.
 */
export interface RenderStroke extends StrokeData {
  readonly path2d: Path2D;
  readonly centerPath2d: Path2D;
}

export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

/**
 * Pure serializable canvas image placed in world coordinates beneath the ink layer.
 * Binary bytes live separately in Documents/Notaro/assets/<assetFile>.
 */
export interface CanvasImageData {
  readonly id: string;
  readonly assetFile: string;
  readonly mimeType: ImageMimeType;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly createdAt: number;
}

/**
 * Runtime renderable canvas image with a decoded bitmap ready for Canvas 2D drawImage.
 */
export interface RenderImage extends CanvasImageData {
  readonly bitmap: HTMLImageElement;
  readonly objectUrl?: string;
}

export interface ActiveStrokePreview {
  readonly tool: InkTool;
  readonly style: StrokeStyle;
  readonly path2d: Path2D;
  readonly centerPath2d: Path2D;
}

export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

export interface SelectionTransformPreview {
  readonly translateX: number;
  readonly translateY: number;
  readonly scale: number;
  readonly anchorX: number;
  readonly anchorY: number;
}

export interface SelectionSummary {
  readonly strokeCount: number;
  readonly imageCount: number;
  /** Screen-space bounding box of the active selection for positioning the floating action bar */
  readonly screenBounds: BoundingBox | null;
}

export type DraftShapeHandle =
  | 'line-start'
  | 'line-end'
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w'
  | 'move';

/**
 * Editable draft shape in world coordinates before the user finalizes it.
 * - For `line`, `(startX, startY)` and `(endX, endY)` are the two endpoints.
 * - For `rectangle` and `ellipse`, they define opposite corners of the bounding box.
 */
export interface DraftShape {
  readonly kind: ShapeKind;
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
  readonly color: string;
  readonly size: number;
  readonly snappedAxis?: 'horizontal' | 'vertical' | null;
}

export interface DraftShapeSummary {
  readonly kind: ShapeKind;
  readonly screenBounds: BoundingBox;
}

/**
 * World-space layout and original PDF point metrics for a single PDF page.
 * Pages are stacked vertically in world space so ink, images, lasso, and eraser
 * stay 100% aligned across zoom/pan and vector PDF export.
 */
export interface PdfPageMetric {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly worldX: number;
  readonly worldY: number;
  readonly worldWidth: number;
  readonly worldHeight: number;
}

/**
 * Serializable PDF attachment metadata stored inside a note's JSON.
 * Raw PDF bytes live separately in Documents/Notaro/pdfs/<pdfFile>.
 */
export interface NotePdfDocument {
  readonly pdfFile: string;
  readonly originalName: string;
  readonly pageCount: number;
  readonly pageGap: number;
  readonly pages: readonly PdfPageMetric[];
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
