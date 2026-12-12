import type { HardLimitSample } from '../shared/samples';
import { addHardLimitSample } from '../shared/samples';

export function isMaxLengthText(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

let lastScanAt = 0;

/**
 * The hard-limit notice is rendered in the page, not exposed via an API. Check
 * targeted notice elements first, then the conversation area as a fallback.
 */
export function detectMaxLengthNotice(patterns: readonly RegExp[], now = Date.now()): boolean {
  const noticeSelectors =
    '[role="alert"], [data-testid*="error"], [data-testid*="notice"], ' +
    '[data-testid*="toast"], [data-testid*="composer"]';

  // Targeted notice elements are cheap, so check them on every refresh.
  for (const element of document.querySelectorAll<HTMLElement>(noticeSelectors)) {
    const text = element.innerText || element.textContent || '';
    if (isMaxLengthText(text, patterns)) return true;
  }

  // The full conversation scan is expensive; throttle it. The targeted
  // elements above are still checked on every refresh.
  if (now - lastScanAt < 10000) return false;
  lastScanAt = now;

  const main = document.querySelector<HTMLElement>('main');
  if (!main) return false;

  // Limit the fallback to the bottom of the conversation to avoid matching an
  // old message that merely discussed the error text.
  const text = main.innerText || '';
  return isMaxLengthText(text.slice(-4000), patterns);
}

export function recordHardLimitSample(sample: HardLimitSample): Promise<HardLimitSample[]> {
  return addHardLimitSample(sample);
}
