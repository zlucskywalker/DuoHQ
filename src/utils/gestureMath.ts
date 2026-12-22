export const EDGE_ZONE_RATIO = 0.15;
export const MAX_TAP_DISTANCE_PX = 10;
export const MAX_TAP_DURATION_MS = 300;

export type TapZone = 'left' | 'center' | 'right';

export interface TapSample {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  wasMultiTouch: boolean;
}

export function isShortTap(sample: TapSample): boolean {
  if (sample.wasMultiTouch) {
    return false;
  }
  if (sample.durationMs < 0 || sample.durationMs >= MAX_TAP_DURATION_MS) {
    return false;
  }
  const distance = Math.hypot(
    sample.endX - sample.startX,
    sample.endY - sample.startY,
  );
  return distance < MAX_TAP_DISTANCE_PX;
}

export function classifyTapZone(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  edgeRatio: number = EDGE_ZONE_RATIO,
): TapZone {
  if (rectWidth <= 0) {
    return 'center';
  }
  const relativeX = clientX - rectLeft;
  const edgeWidth = rectWidth * edgeRatio;

  if (relativeX <= edgeWidth) {
    return 'left';
  }
  if (relativeX >= rectWidth - edgeWidth) {
    return 'right';
  }
  return 'center';
}
