import { screenToWorld } from './camera.ts';
import type {
  Camera,
  CanvasImageData,
  ImageMimeType,
  RenderImage,
} from './types.ts';

const DEFAULT_MAX_INSERT_SCREEN_WIDTH = 460;
const DEFAULT_MAX_INSERT_SCREEN_HEIGHT = 360;

export function normalizeImageMimeType(mime: string): ImageMimeType | null {
  switch (mime.toLowerCase()) {
    case 'image/png':
      return 'image/png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'image/jpeg';
    case 'image/webp':
      return 'image/webp';
    default:
      return null;
  }
}

export function extensionForMimeType(mime: ImageMimeType): string {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/webp':
      return 'webp';
  }
}

/**
 * Decodes raw image bytes into an HTMLImageElement backed by an object URL.
 */
export function decodeImageFromBytes(
  bytes: Uint8Array,
  mimeType: ImageMimeType,
): Promise<{ bitmap: HTMLImageElement; objectUrl: string }> {
  return new Promise((resolve, reject) => {
    // Copy into a standard ArrayBuffer to satisfy strict BlobPart typing
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();

    img.onload = () => {
      resolve({ bitmap: img, objectUrl });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image bytes'));
    };
    img.src = objectUrl;
  });
}

/**
 * Hydrates a serialized CanvasImageData with its binary asset bytes from storage.
 */
export async function hydrateRenderImage(
  data: CanvasImageData,
  bytes: Uint8Array,
): Promise<RenderImage> {
  const { bitmap, objectUrl } = await decodeImageFromBytes(bytes, data.mimeType);
  return {
    ...data,
    bitmap,
    objectUrl,
  };
}

/**
 * Computes a well-proportioned world-space placement centered inside the current viewport.
 */
export function computeCenteredImagePlacement(
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  camera: Camera,
): { x: number; y: number; width: number; height: number } {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);

  const maxScreenW = Math.min(DEFAULT_MAX_INSERT_SCREEN_WIDTH, viewportWidth * 0.65);
  const maxScreenH = Math.min(DEFAULT_MAX_INSERT_SCREEN_HEIGHT, viewportHeight * 0.65);

  const scaleToFit = Math.min(1, maxScreenW / safeW, maxScreenH / safeH);
  const worldWidth = (safeW * scaleToFit) / camera.zoom;
  const worldHeight = (safeH * scaleToFit) / camera.zoom;

  const centerWorld = screenToWorld(
    { x: viewportWidth / 2, y: viewportHeight / 2 },
    camera,
  );

  return {
    x: centerWorld.x - worldWidth / 2,
    y: centerWorld.y - worldHeight / 2,
    width: worldWidth,
    height: worldHeight,
  };
}

/**
 * Strips runtime bitmap/objectUrl fields from RenderImage entries for JSON persistence.
 */
export function toSerializableImages(
  images: readonly RenderImage[],
): CanvasImageData[] {
  return images.map(
    ({ bitmap: _bitmap, objectUrl: _url, ...serializable }) => serializable,
  );
}

/**
 * Extracts raw bytes and decoded RenderImage from a File/Blob (file picker or clipboard paste).
 */
export async function prepareImageFromBlob(
  blob: Blob,
  id: string,
  viewportWidth: number,
  viewportHeight: number,
  camera: Camera,
): Promise<{ renderImage: RenderImage; bytes: Uint8Array } | null> {
  const mimeType = normalizeImageMimeType(blob.type);
  if (!mimeType) {
    return null;
  }

  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength === 0) {
    return null;
  }

  const { bitmap, objectUrl } = await decodeImageFromBytes(bytes, mimeType);
  const naturalWidth = bitmap.naturalWidth || 300;
  const naturalHeight = bitmap.naturalHeight || 200;
  const placement = computeCenteredImagePlacement(
    naturalWidth,
    naturalHeight,
    viewportWidth,
    viewportHeight,
    camera,
  );

  const ext = extensionForMimeType(mimeType);
  const renderImage: RenderImage = {
    id,
    assetFile: `${id}.${ext}`,
    mimeType,
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    naturalWidth,
    naturalHeight,
    createdAt: Date.now(),
    bitmap,
    objectUrl,
  };

  return { renderImage, bytes };
}
