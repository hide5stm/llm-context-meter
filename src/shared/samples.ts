import type { ProviderId } from './types';

export const HARD_LIMIT_SAMPLES_KEY = 'hardLimitSamples';
const MAX_SAMPLES = 20;

export interface HardLimitSample {
  at: number;
  provider: ProviderId;
  conversationId: string | null;
  model: string;
  modelSlug: string;
  used: number;
  softLimit: number;
  hardLimit: number | null;
  messageCount: number;
  breakdown: Array<{ label: string; tokens: number }>;
}

function normalizeSample(value: unknown): HardLimitSample | null {
  if (!value || typeof value !== 'object') return null;
  const sample = value as Partial<HardLimitSample>;
  if (
    typeof sample.at !== 'number' ||
    typeof sample.used !== 'number' ||
    typeof sample.softLimit !== 'number' ||
    typeof sample.model !== 'string'
  ) {
    return null;
  }
  return {
    at: sample.at,
    provider: sample.provider === 'claude' ? 'claude' : 'chatgpt',
    conversationId: typeof sample.conversationId === 'string' ? sample.conversationId : null,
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
  return value
    .map(normalizeSample)
    .filter((sample): sample is HardLimitSample => sample !== null)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_SAMPLES);
}

export async function addHardLimitSample(sample: HardLimitSample): Promise<HardLimitSample[]> {
  const existing = await loadHardLimitSamples();
  const duplicate = existing.some(
    (item) =>
      item.provider === sample.provider &&
      item.conversationId === sample.conversationId &&
      Math.abs(item.used - sample.used) < 1000,
  );
  if (duplicate) return existing;

  const next = [sample, ...existing].sort((a, b) => b.at - a.at).slice(0, MAX_SAMPLES);
  await chrome.storage.local.set({ [HARD_LIMIT_SAMPLES_KEY]: next });
  return next;
}

export function sampleSignature(sample: HardLimitSample): string {
  return `${sample.provider}:${sample.conversationId ?? 'unknown'}:${Math.round(sample.used)}`;
}
