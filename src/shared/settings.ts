import { DEFAULT_PLAN, isPlan, type LimitMode, type Plan } from './limits';

export type LimitModeSetting = 'auto' | LimitMode;
export type HardLimitMode = 'auto' | 'model' | 'custom';

export interface Position {
  x: number;
  y: number;
}

export interface Settings {
  version: 1;
  enabled: boolean;
  plan: Plan;
  /** Detect the signed-in plan from ChatGPT; falls back to `plan`. */
  autoPlan: boolean;
  limitMode: LimitModeSetting;
  /** When set to a positive number it wins over the plan/model limit (soft limit). */
  limitOverride: number | null;
  hardLimitMode: HardLimitMode;
  /** Custom hard limit; used when hardLimitMode === 'custom'. */
  hardLimitOverride: number | null;
  warnThreshold: number;
  dangerThreshold: number;
  /** Extra tokens for system prompt / tool definitions not present in the API payload. */
  overheadTokens: number;
  position: Position | null;
}

export const SETTINGS_KEY = 'settings';
export const DETECTED_PLAN_KEY = 'detectedPlan';

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  enabled: true,
  plan: DEFAULT_PLAN,
  autoPlan: true,
  limitMode: 'auto',
  limitOverride: null,
  hardLimitMode: 'auto',
  hardLimitOverride: null,
  warnThreshold: 70,
  dangerThreshold: 95,
  overheadTokens: 2500,
  position: null,
};

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalPositive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null;
}

function normalizeHardLimitMode(value: unknown): HardLimitMode {
  return value === 'model' || value === 'custom' ? value : 'auto';
}

export function normalizeSettings(raw: unknown): Settings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings>;
  const warn = Math.min(
    100,
    Math.max(1, Math.round(finiteNumber(input.warnThreshold, DEFAULT_SETTINGS.warnThreshold))),
  );
  const danger = Math.min(
    100,
    Math.max(
      warn,
      Math.round(finiteNumber(input.dangerThreshold, DEFAULT_SETTINGS.dangerThreshold)),
    ),
  );
  const limitMode: LimitModeSetting =
    input.limitMode === 'instant' || input.limitMode === 'reasoning' ? input.limitMode : 'auto';
  const hardLimitMode = normalizeHardLimitMode(input.hardLimitMode);

  let position: Position | null = null;
  if (input.position && typeof input.position === 'object') {
    const x = finiteNumber((input.position as Position).x, Number.NaN);
    const y = finiteNumber((input.position as Position).y, Number.NaN);
    if (Number.isFinite(x) && Number.isFinite(y)) position = { x, y };
  }

  return {
    version: 1,
    enabled: input.enabled !== false,
    plan: isPlan(input.plan) ? input.plan : DEFAULT_PLAN,
    autoPlan: input.autoPlan !== false,
    limitMode,
    limitOverride: optionalPositive(input.limitOverride),
    hardLimitMode,
    hardLimitOverride: optionalPositive(input.hardLimitOverride),
    warnThreshold: warn,
    dangerThreshold: danger,
    overheadTokens: Math.min(
      500_000,
      Math.max(0, Math.round(finiteNumber(input.overheadTokens, DEFAULT_SETTINGS.overheadTokens))),
    ),
    position,
  };
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return normalizeSettings(stored[SETTINGS_KEY]);
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await loadSettings();
  const next = normalizeSettings({ ...current, ...patch });
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  const listener = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
    if (areaName !== 'local') return;
    const change = changes[SETTINGS_KEY];
    if (!change) return;
    callback(normalizeSettings(change.newValue));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
