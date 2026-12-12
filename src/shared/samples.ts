export const HARD_LIMIT_SAMPLES_KEY = 'hardLimitSamples';
const MAX_SAMPLES = 20;

export interface HardLimitSample {
  at: number;
  conversationId: string | null;
  model: string;
  modelSlug: string;
  used: number;
  softLimit: number;
  hardLimit: number | null;
  messageCount: number;
  breakdown: Array<{ label: string; tokens: number }>;
}

function isSample(value: unknown): value is HardLimitSample {
  if (!value || typeof value !== 'object') return false;
  const sample = value as Partial<HardLimitSample>;
  return (
    typeof sample.at === 'number' &&
    typeof sample.used === 'number' &&
    typeof sample.softLimit === 'number' &&
    typeof sample.model === 'string'
  );
}

export async function loadHardLimitSamples(): Promise<HardLimitSample[]> {
  const stored = await chrome.storage.local.get(HARD_LIMIT_SAMPLES_KEY);
  const value = stored[HARD_LIMIT_SAMPLES_KEY];
  if (!Array.isArray(value)) return [];
  return value
    .filter(isSample)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_SAMPLES);
}

export async function addHardLimitSample(sample: HardLimitSample): Promise<HardLimitSample[]> {
  const existing = await loadHardLimitSamples();
  const duplicate = existing.some(
    (item) =>
      item.conversationId === sample.conversationId && Math.abs(item.used - sample.used) < 1000,
  );
  if (duplicate) return existing;

  const next = [sample, ...existing].sort((a, b) => b.at - a.at).slice(0, MAX_SAMPLES);
  await chrome.storage.local.set({ [HARD_LIMIT_SAMPLES_KEY]: next });
  return next;
}

export function sampleSignature(sample: HardLimitSample): string {
  return `${sample.conversationId ?? 'unknown'}:${Math.round(sample.used)}`;
}
