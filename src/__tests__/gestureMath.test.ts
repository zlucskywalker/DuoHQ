import { describe, expect, it } from 'vitest';
import { classifyTapZone, isShortTap } from '@/utils/gestureMath';

describe('gestureMath', () => {
  it('accepts a short single-finger tap (< 10px, < 300ms)', () => {
    expect(
      isShortTap({
        startX: 100,
        startY: 200,
        endX: 106,
        endY: 204,
        durationMs: 120,
        wasMultiTouch: false,
      }),
    ).toBe(true);
  });

  it('rejects drag movements >= 10px', () => {
    expect(
      isShortTap({
        startX: 100,
        startY: 200,
        endX: 110,
        endY: 200,
        durationMs: 100,
        wasMultiTouch: false,
      }),
    ).toBe(false);
    expect(
      isShortTap({
        startX: 0,
        startY: 0,
        endX: 8,
        endY: 8,
        durationMs: 90,
        wasMultiTouch: false,
      }),
    ).toBe(false);
  });

  it('rejects long presses >= 300ms', () => {
    expect(
      isShortTap({
        startX: 100,
        startY: 200,
        endX: 100,
        endY: 200,
        durationMs: 300,
        wasMultiTouch: false,
      }),
    ).toBe(false);
  });

  it('rejects multi-touch pinch gestures even with small displacement', () => {
    expect(
      isShortTap({
        startX: 100,
        startY: 200,
        endX: 102,
        endY: 201,
        durationMs: 80,
        wasMultiTouch: true,
      }),
    ).toBe(false);
  });

  it('classifies left 15%, center 70%, and right 15% tap zones accurately', () => {
    // 1000px container starting at x=100
    expect(classifyTapZone(100, 100, 1000)).toBe('left');
    expect(classifyTapZone(250, 100, 1000)).toBe('left');
    expect(classifyTapZone(251, 100, 1000)).toBe('center');
    expect(classifyTapZone(600, 100, 1000)).toBe('center');
    expect(classifyTapZone(949, 100, 1000)).toBe('center');
    expect(classifyTapZone(950, 100, 1000)).toBe('right');
    expect(classifyTapZone(1100, 100, 1000)).toBe('right');
    expect(classifyTapZone(50, 0, 0)).toBe('center');
  });
});
