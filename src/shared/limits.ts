export type Plan = 'free' | 'go' | 'plus' | 'business' | 'pro' | 'enterprise';
export type LimitMode = 'instant' | 'reasoning';

export interface PlanLimits {
  label: string;
  instant: number;
  reasoning: number;
}

/**
 * Effective context windows inside the ChatGPT web app (not the raw model limit).
 * Based on publicly documented plan limits as of late 2026. Users can override
 * the value from the extension popup.
 */
export const PLANS: Record<Plan, PlanLimits> = {
  free: { label: 'Free', instant: 27_000, reasoning: 27_000 },
  go: { label: 'Go', instant: 54_000, reasoning: 256_000 },
  plus: { label: 'Plus', instant: 54_000, reasoning: 256_000 },
  business: { label: 'Business', instant: 54_000, reasoning: 256_000 },
  pro: { label: 'Pro', instant: 128_000, reasoning: 400_000 },
  enterprise: { label: 'Enterprise', instant: 128_000, reasoning: 256_000 },
};

export const PLAN_ORDER: Plan[] = ['free', 'go', 'plus', 'business', 'pro', 'enterprise'];

export const DEFAULT_PLAN: Plan = 'plus';

export function isPlan(value: unknown): value is Plan {
  return typeof value === 'string' && value in PLANS;
}

export function resolveLimit(plan: Plan, mode: LimitMode): number {
  const limits = PLANS[plan] ?? PLANS[DEFAULT_PLAN];
  return mode === 'reasoning' ? limits.reasoning : limits.instant;
}

/**
 * Models whose ChatGPT context window is driven by the model itself rather
 * than the plan's instant/reasoning table. Astra / GPT-6 Pro uses the full
 * ~1.05M-token window that OpenAI documents for the model.
 */
export interface ModelLimit {
  pattern: RegExp;
  limit: number;
  label: string;
}

export const MODEL_LIMITS: ModelLimit[] = [
  {
    pattern: /astra|gpt[-\s]?6(?:[.\-]\d+)?[-\s]?pro\b/i,
    limit: 1_050_000,
    label: 'Astra / GPT-6 Pro',
  },
];

export function resolveModelLimit(
  haystack: string,
): { limit: number; label: string } | null {
  if (!haystack) return null;
  const rule = MODEL_LIMITS.find((candidate) => candidate.pattern.test(haystack));
  return rule ? { limit: rule.limit, label: rule.label } : null;
}

/** Turn an API model slug into a readable label. */
export function formatModelLabel(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  if (/\s/.test(text) && /[A-Z]/.test(text)) return text;

  return text
    .replace(/[-_]+/g, ' ')
    .replace(/^gpt (\d+) (\d+)\b/i, 'GPT-$1.$2')
    .replace(/^gpt (\d+)\b/i, 'GPT-$1')
    .replace(
      /\b(astra|sol|luna|terra|pro|thinking|instant|medium|high|extra high)\b/gi,
      (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Rough detection of reasoning / thinking models from the model slug or the
 * label in the model switcher. When in doubt we prefer "instant", which uses a
 * smaller window and therefore warns earlier rather than later.
 */
export function looksLikeReasoningModel(haystack: string): boolean {
  const text = haystack.toLowerCase();
  if (!text) return false;
  if (/\b(thinking|reasoning|deep research|medium|high|extra high)\b/.test(text)) return true;
  if (/\b(astra|o[134])\b/.test(text)) return true;
  if (/gpt-5(\.\d+)?[-\s]?pro\b/.test(text)) return true;
  return false;
}

export interface NativeLimit {
  limit: number;
  label: string;
}

/**
 * Native model context window, used only as a hard-limit estimate when the
 * product-side (stored-thread) hard limit is not exposed.
 */
export function resolveNativeLimit(haystack: string): NativeLimit | null {
  const text = haystack.toLowerCase();
  if (!text) return null;

  if (/astra|gpt[-_ ]?6/.test(text)) {
    return { limit: 1_050_000, label: 'モデルネイティブ上限（推定）' };
  }
  if (/gpt[-_ ]?5[._-]?[2-6]/.test(text)) {
    return { limit: 1_050_000, label: 'モデルネイティブ上限（推定）' };
  }
  if (/gpt[-_ ]?4[._-]?1/.test(text)) {
    return { limit: 1_047_576, label: 'モデルネイティブ上限（推定）' };
  }
  if (/\bo[34]\b/.test(text)) {
    return { limit: 200_000, label: 'モデルネイティブ上限（推定）' };
  }
  if (/gpt[-_ ]?5\b/.test(text)) {
    return { limit: 400_000, label: 'モデルネイティブ上限（推定）' };
  }
  return null;
}

export interface ResolvedModel {
  slug: string;
  label: string;
  hints: string;
  limit: { limit: number; label: string } | null;
  reasoning: boolean;
}

/**
 * Reconcile the API model slug with the DOM label. The API wins when it names
 * a specific model/thinking level; otherwise the DOM label is used to fill in
 * the gaps (this also avoids a stale DOM label overriding the API).
 */
export function resolveModelContext(
  apiSlug: string,
  apiHints: string,
  domSlug: string,
  domLabel: string,
): ResolvedModel {
  const apiSpecific = /(astra|thinking|high|medium|extra high|pro|sol|luna|terra)/i.test(
    apiSlug,
  );
  const apiAll = `${apiHints} ${apiSlug}`.trim();
  const domAll = `${domSlug} ${domLabel}`.trim();
  const hints = apiSpecific ? apiAll : `${apiAll} ${domAll}`.trim();
  const slug = apiSpecific ? apiSlug : domSlug || apiSlug;

  const apiLabel = formatModelLabel(apiSlug);
  const label =
    (apiSpecific && apiLabel) || domLabel || apiLabel || formatModelLabel(slug) || '不明';

  return {
    slug,
    label,
    hints,
    limit: resolveModelLimit(hints),
    reasoning: looksLikeReasoningModel(hints),
  };
}
