export type SheetSnap = 'peek' | 'half' | 'full';

export interface SheetSnapHeights {
  peek: number;
  half: number;
  full: number;
}

const FLING_VELOCITY_PX_PER_MS = 0.38;
const FAST_FLING_VELOCITY_PX_PER_MS = 1.1;

/**
 * Computes pixel snap heights (peek, half, full) for a docked Google-Maps-style
 * bottom sheet inside the available viewport track below floating headers.
 */
export function computeSnapHeights(
  containerHeight: number,
  headerHeight = 84,
): SheetSnapHeights {
  const safeHeader = Math.max(76, Math.min(300, Math.round(headerHeight)));

  if (!Number.isFinite(containerHeight) || containerHeight <= 0) {
    return {
      peek: safeHeader,
      half: Math.max(safeHeader + 64, 360),
      full: Math.max(safeHeader + 140, 600),
    };
  }

  const full = Math.max(safeHeader + 120, Math.round(containerHeight - 8));
  const peek = Math.min(safeHeader, full - 96);
  const targetHalf = Math.min(Math.round(containerHeight * 0.56), 372);
  const half = Math.max(peek + 64, Math.min(targetHalf, full - 48));

  return { peek, half, full };
}

/**
 * Tracks 1:1 inside [peek, full] and applies rubber-band damping beyond bounds.
 */
export function clampDragHeight(rawHeight: number, heights: SheetSnapHeights): number {
  if (rawHeight < heights.peek) {
    const over = heights.peek - rawHeight;
    return Math.max(Math.max(56, heights.peek - 28), heights.peek - over * 0.22);
  }
  if (rawHeight > heights.full) {
    const over = rawHeight - heights.full;
    return Math.min(heights.full + 20, heights.full + over * 0.22);
  }
  return rawHeight;
}

/**
 * Resolves the target snap point after a drag/fling release using both
 * instantaneous release velocity (clientY delta / ms) and resting height.
 */
export function resolveSnapAfterDrag(params: {
  currentHeight: number;
  velocityPxPerMs: number;
  heights: SheetSnapHeights;
  startSnap: SheetSnap;
}): SheetSnap {
  const { currentHeight, velocityPxPerMs, heights, startSnap } = params;

  // Negative velocity means upward fling (sheet growing taller).
  if (velocityPxPerMs <= -FAST_FLING_VELOCITY_PX_PER_MS) {
    return 'full';
  }
  if (velocityPxPerMs >= FAST_FLING_VELOCITY_PX_PER_MS) {
    return 'peek';
  }

  if (velocityPxPerMs <= -FLING_VELOCITY_PX_PER_MS) {
    if (startSnap === 'peek' && currentHeight < heights.half - 20) {
      return 'half';
    }
    return 'full';
  }

  if (velocityPxPerMs >= FLING_VELOCITY_PX_PER_MS) {
    if (startSnap === 'full' && currentHeight > heights.half + 20) {
      return 'half';
    }
    return 'peek';
  }

  const snaps: SheetSnap[] = ['peek', 'half', 'full'];
  let bestSnap: SheetSnap = startSnap;
  let bestDist = Infinity;

  for (const candidate of snaps) {
    const dist = Math.abs(heights[candidate] - currentHeight);
    if (dist < bestDist) {
      bestDist = dist;
      bestSnap = candidate;
    }
  }

  return bestSnap;
}

export function nextCycleSnap(current: SheetSnap): SheetSnap {
  if (current === 'peek') return 'half';
  if (current === 'half') return 'full';
  return 'half';
}

export function stepSnap(current: SheetSnap, direction: 'up' | 'down'): SheetSnap {
  if (direction === 'up') {
    return current === 'peek' ? 'half' : 'full';
  }
  return current === 'full' ? 'half' : 'peek';
}
