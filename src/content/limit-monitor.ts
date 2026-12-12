import type { HardLimitSample } from '../shared/samples';
import { addHardLimitSample } from '../shared/samples';

const MAX_LENGTH_PATTERNS = [
  /maximum length for this conversation/i,
  /reached the maximum length/i,
  /この会話は最大長に達しました/,
  /会話が長すぎます/,
  /最大長に達しました/,
  /コンテキストウィンドウがいっぱい/,
  /context window full/i,
];

export function isMaxLengthText(text: string): boolean {
  return MAX_LENGTH_PATTERNS.some((pattern) => pattern.test(text));
}

let lastScanAt = 0;

/**
 * The hard-limit notice is rendered in the page, not exposed via an API. Check
 * targeted notice elements first, then the conversation area as a fallback.
 */
export function detectMaxLengthNotice(now = Date.now()): boolean {
  const noticeSelectors =
    '[role="alert"], [data-testid*="error"], [data-testid*="notice"], ' +
    '[data-testid*="toast"], [data-testid*="composer"]';

  // Targeted notice elements are cheap, so check them on every refresh.
  for (const element of document.querySelectorAll<HTMLElement>(noticeSelectors)) {
    const text = element.innerText || element.textContent || '';
    if (isMaxLengthText(text)) return true;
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
  return isMaxLengthText(text.slice(-4000));
}

export function recordHardLimitSample(sample: HardLimitSample): Promise<HardLimitSample[]> {
  return addHardLimitSample(sample);
}
