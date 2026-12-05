import type { SampleRegion } from "../services/backendClient";

export interface ContainedImageRect {
  offsetX: number;
  offsetY: number;
  displayWidth: number;
  displayHeight: number;
}

export interface PreviewRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Compute the rendered image bounds inside an `object-contain` container,
 * accounting for aspect-ratio scaling and letterboxing.
 */
export function computeContainedImageRect(
  containerWidth: number,
  containerHeight: number,
  originalWidth: number,
  originalHeight: number
): ContainedImageRect {
  if (
    containerWidth <= 0 ||
    containerHeight <= 0 ||
    originalWidth <= 0 ||
    originalHeight <= 0
  ) {
    return { offsetX: 0, offsetY: 0, displayWidth: 0, displayHeight: 0 };
  }

  const containerAspect = containerWidth / containerHeight;
  const imageAspect = originalWidth / originalHeight;

  if (imageAspect > containerAspect) {
    const displayWidth = containerWidth;
    const displayHeight = containerWidth / imageAspect;
    return {
      offsetX: 0,
      offsetY: (containerHeight - displayHeight) / 2,
      displayWidth,
      displayHeight,
    };
  }

  const displayHeight = containerHeight;
  const displayWidth = containerHeight * imageAspect;
  return {
    offsetX: (containerWidth - displayWidth) / 2,
    offsetY: 0,
    displayWidth,
    displayHeight,
  };
}

/**
 * Convert a rectangle in container-relative preview coordinates into clamped
 * integer pixel coordinates in the original image space.
 */
export function previewRectToOriginalRegion(
  rect: PreviewRect,
  contained: ContainedImageRect,
  originalWidth: number,
  originalHeight: number
): SampleRegion | null {
  if (contained.displayWidth <= 0 || contained.displayHeight <= 0) {
    return null;
  }

  const rx1 = Math.max(contained.offsetX, rect.x);
  const ry1 = Math.max(contained.offsetY, rect.y);
  const rx2 = Math.min(contained.offsetX + contained.displayWidth, rect.x + rect.width);
  const ry2 = Math.min(contained.offsetY + contained.displayHeight, rect.y + rect.height);

  if (rx2 <= rx1 || ry2 <= ry1) {
    return null;
  }

  const scaleX = originalWidth / contained.displayWidth;
  const scaleY = originalHeight / contained.displayHeight;

  const origX = Math.max(0, Math.floor((rx1 - contained.offsetX) * scaleX));
  const origY = Math.max(0, Math.floor((ry1 - contained.offsetY) * scaleY));
  const origX2 = Math.min(originalWidth, Math.ceil((rx2 - contained.offsetX) * scaleX));
  const origY2 = Math.min(originalHeight, Math.ceil((ry2 - contained.offsetY) * scaleY));

  const origW = origX2 - origX;
  const origH = origY2 - origY;

  if (origW < 2 || origH < 2) {
    return null;
  }

  return {
    x: origX,
    y: origY,
    width: origW,
    height: origH,
  };
}
