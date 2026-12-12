export interface ClaudeModelWindow {
  window: number;
  label: string;
  known: boolean;
}

const ONE_MILLION = 1_000_000;
const FIVE_HUNDRED_K = 500_000;
const TWO_HUNDRED_K = 200_000;

export function formatClaudeModelLabel(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  if (/\s/.test(text) && /[A-Z]/.test(text)) return text;

  return text
    .replace(/^claude[-_ ]?/i, 'Claude ')
    .replace(/[-_]+/g, ' ')
    .replace(
      /\b(opus|sonnet|haiku|fable|mythos)\b/gi,
      (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .replace(/\b(\d+)\s+(\d+)\b/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * claude.ai chat context windows (Anthropic Help Center, 2026-12).
 * The plan does not change the window; the selected model does.
 */
export function resolveClaudeWindow(haystack: string): ClaudeModelWindow {
  const text = haystack.toLowerCase();
  if (!text) return { window: TWO_HUNDRED_K, label: 'Claude（200K）', known: false };

  // 1M models.
  if (/fable[-_ ]?5[._-]?(1|2)\b/.test(text)) {
    return { window: ONE_MILLION, label: 'Claude Fable 5.x（1M）', known: true };
  }
  if (/opus[-_ ]?5([._-]?5)?\b/.test(text)) {
    return { window: ONE_MILLION, label: 'Claude Opus 5.x（1M）', known: true };
  }
  if (/sonnet[-_ ]?5([._-]?5)?\b/.test(text)) {
    return { window: ONE_MILLION, label: 'Claude Sonnet 5.x（1M）', known: true };
  }
  if (/haiku[-_ ]?5[._-]?5\b/.test(text)) {
    return { window: ONE_MILLION, label: 'Claude Haiku 5.5（1M）', known: true };
  }

  // 500K models.
  if (/fable[-_ ]?5\b/.test(text)) {
    return { window: FIVE_HUNDRED_K, label: 'Claude Fable 5（500K）', known: true };
  }
  if (/opus[-_ ]?4[._-]?(6|7|8)\b/.test(text)) {
    return { window: FIVE_HUNDRED_K, label: 'Claude Opus 4.x（500K）', known: true };
  }
  if (/sonnet[-_ ]?4[._-]?6\b/.test(text)) {
    return { window: FIVE_HUNDRED_K, label: 'Claude Sonnet 4.6（500K）', known: true };
  }

  // Everything else on claude.ai chat is 200K.
  const looksLikeClaude = /claude|sonnet|opus|haiku|fable|mythos/i.test(text);
  return { window: TWO_HUNDRED_K, label: 'Claude（200K）', known: looksLikeClaude };
}
