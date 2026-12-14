/**
 * API access budget helpers.
 *
 * The live meter used to refetch the conversation whenever the page mutated.
 * Chat apps mutate constantly (streaming text, timestamps, typing indicators),
 * so that behaviour produced far more requests than necessary and could hit
 * HTTP 429. These helpers keep the policy explicit and testable.
 */

/** One "line" is approximated as 24 CSS pixels. */
export const SCROLL_LINE_PX = 24;
/** Refetch only after the user has scrolled about this many lines. */
export const SCROLL_TRIGGER_LINES = 100;
export const SCROLL_TRIGGER_PX = SCROLL_LINE_PX * SCROLL_TRIGGER_LINES;

export interface ScrollBudgetResult {
  accumulatedPx: number;
  trigger: boolean;
}

/**
 * Accumulate absolute scroll distance. Returns `trigger: true` once the
 * threshold is crossed and resets the accumulator so the next call requires
 * another full threshold.
 */
export function addScrollDistance(accumulatedPx: number, deltaPx: number): ScrollBudgetResult {
  if (!Number.isFinite(deltaPx) || deltaPx === 0) {
    return { accumulatedPx, trigger: false };
  }

  const next = accumulatedPx + Math.abs(deltaPx);
  if (next < SCROLL_TRIGGER_PX) {
    return { accumulatedPx: next, trigger: false };
  }

  return { accumulatedPx: 0, trigger: true };
}

/** Returns true when a call is outside both the rate-limit window and the cooldown. */
export function canUseApi(
  now: number,
  lastCallAt: number,
  minIntervalMs: number,
  blockedUntil = 0,
): boolean {
  if (now < blockedUntil) return false;
  if (lastCallAt <= 0) return true;
  return now - lastCallAt >= minIntervalMs;
}

export function isRateLimitMessage(message: string): boolean {
  return /(?:\b429\b|rate[\s_-]?limit|too many requests)/i.test(message);
}
