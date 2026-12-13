import type { ProviderId } from './types';

export const HARD_LIMIT_SAMPLES_KEY = 'hardLimitSamples';
const MAX_SAMPLES = 20;

export interface HardLimitSample {
  at: number;
  provider: ProviderId;
  /** Short, non-reversible hash of the conversation ID (no raw ID is stored). */
  conversationKey: string | null;
  model: string;
  modelSlug: string;
  used: number;
  softLimit: number;
  hardLimit: number | null;
  messageCount: number;
  breakdown: Array<{ label: string; tokens: number }>;
}

/**
 * FNV-1a based short key. Used only for de-duplicating samples and showing the
 * "recorded" badge for the current conversation.
 */
export function sampleConversationKey(provider: ProviderId, conversationId: string): string {
  const input = `${provider}:${conversationId}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${provider}:${(hash >>> 0).toString(36)}`;
}

function normalizeSample(value: unknown): HardLimitSample | null {
  if (!value || typeof value !== 'object') return null;
  const sample = value as Partial<HardLimitSample> & { conversationId?: unknown };
  if (
    typeof sample.at !== 'number' ||
    typeof sample.used !== 'number' ||
    typeof sample.softLimit !== 'number' ||
    typeof sample.model !== 'string'
  ) {
    return null;
  }

  const provider: ProviderId = sample.provider === 'claude' ? 'claude' : 'chatgpt';
  const legacyId = typeof sample.conversationId === 'string' ? sample.conversationId : null;
  const conversationKey =
    typeof sample.conversationKey === 'string'
      ? sample.conversationKey
      : legacyId
        ? sampleConversationKey(provider, legacyId)
        : null;

  return {
    at: sample.at,
    provider,
    conversationKey,
    model: sample.model,
    modelSlug: typeof sample.modelSlug === 'string' ? sample.modelSlug : '',
    used: sample.used,
    softLimit: sample.softLimit,
    hardLimit: typeof sample.hardLimit === 'number' ? sample.hardLimit : null,
    messageCount: typeof sample.messageCount === 'number' ? sample.messageCount : 0,
    breakdown: Array.isArray(sample.breakdown) ? sample.breakdown : [],
  };
}

export async function loadHardLimitSamples(): Promise<HardLimitSample[]> {
  const stored = await chrome.storage.local.get(HARD_LIMIT_SAMPLES_KEY);
  const value = stored[HARD_LIMIT_SAMPLES_KEY];
  if (!Array.isArray(value)) return [];

  const hasLegacyId = value.some(
    (item) => Boolean(item) && typeof item === 'object' && 'conversationId' in item,
  );
  const samples = value
    .map(normalizeSample)
    .filter((sample): sample is HardLimitSample => sample !== null)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_SAMPLES);

  // Scrub raw conversation IDs left by v0.3.x.
  if (hasLegacyId) {
    await chrome.storage.local.set({ [HARD_LIMIT_SAMPLES_KEY]: samples }).catch(() => {});
  }

  return samples;
}

export async function addHardLimitSample(sample: HardLimitSample): Promise<HardLimitSample[]> {
  const existing = await loadHardLimitSamples();
  const duplicate = existing.some(
    (item) =>
      item.provider === sample.provider &&
      item.conversationKey === sample.conversationKey &&
      Math.abs(item.used - sample.used) < 1000,
  );
  if (duplicate) return existing;

  const next = [sample, ...existing].sort((a, b) => b.at - a.at).slice(0, MAX_SAMPLES);
  await chrome.storage.local.set({ [HARD_LIMIT_SAMPLES_KEY]: next });
  return next;
}

export function sampleSignature(sample: HardLimitSample): string {
  return `${sample.provider}:${sample.conversationKey ?? 'unknown'}:${Math.round(sample.used)}`;
}
