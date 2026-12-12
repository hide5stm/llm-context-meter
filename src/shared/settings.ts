import { DEFAULT_PLAN, isPlan, type LimitMode, type Plan } from './limits';

export type LimitModeSetting = 'auto' | LimitMode;
export type HardLimitMode = 'auto' | 'model' | 'custom';

export interface Position {
  x: number;
  y: number;
}

export interface ChatGptSettings {
  plan: Plan;
  /** Detect the signed-in plan from ChatGPT; falls back to `plan`. */
  autoPlan: boolean;
  limitMode: LimitModeSetting;
  /** When set to a positive number it wins over the plan/model limit (soft limit). */
  limitOverride: number | null;
  hardLimitMode: HardLimitMode;
  /** Custom hard limit; used when hardLimitMode === 'custom'. */
  hardLimitOverride: number | null;
}

export interface ClaudeSettings {
  /** Percentage of the model window treated as the soft/compaction threshold. */
  softReservePercent: number;
  hardLimitMode: HardLimitMode;
  hardLimitOverride: number | null;
  /** Override for the model window when the model table does not resolve. */
  modelWindowOverride: number | null;
}

export interface Settings {
  version: 2;
  enabled: boolean;
  providers: {
    chatgpt: ChatGptSettings;
    claude: ClaudeSettings;
  };
  warnThreshold: number;
  dangerThreshold: number;
  /** Extra tokens for system prompt / tool definitions not present in the API payload. */
  overheadTokens: number;
  position: Position | null;
}

export interface SettingsPatch extends Omit<Partial<Settings>, 'providers'> {
  providers?: {
    chatgpt?: Partial<ChatGptSettings>;
    claude?: Partial<ClaudeSettings>;
  };
}

export const SETTINGS_KEY = 'settings';
export const DETECTED_PLAN_KEY = 'detectedPlan';
export const ACTIVE_PROVIDER_KEY = 'activeProvider';

export const DEFAULT_CHATGPT_SETTINGS: ChatGptSettings = {
  plan: DEFAULT_PLAN,
  autoPlan: true,
  limitMode: 'auto',
  limitOverride: null,
  hardLimitMode: 'auto',
  hardLimitOverride: null,
};

export const DEFAULT_CLAUDE_SETTINGS: ClaudeSettings = {
  softReservePercent: 95,
  hardLimitMode: 'model',
  hardLimitOverride: null,
  modelWindowOverride: null,
};

export const DEFAULT_SETTINGS: Settings = {
  version: 2,
  enabled: true,
  providers: {
    chatgpt: DEFAULT_CHATGPT_SETTINGS,
    claude: DEFAULT_CLAUDE_SETTINGS,
  },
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

function normalizeHardLimitMode(value: unknown, fallback: HardLimitMode): HardLimitMode {
  return value === 'auto' || value === 'model' || value === 'custom' ? value : fallback;
}

function normalizeChatGptSettings(
  raw: unknown,
  legacy: Partial<ChatGptSettings> & { version?: unknown },
): ChatGptSettings {
  const input = (raw && typeof raw === 'object' ? raw : legacy) as Partial<ChatGptSettings>;
  const limitMode: LimitModeSetting =
    input.limitMode === 'instant' || input.limitMode === 'reasoning' ? input.limitMode : 'auto';

  return {
    plan: isPlan(input.plan) ? input.plan : DEFAULT_PLAN,
    autoPlan: input.autoPlan !== false,
    limitMode,
    limitOverride: optionalPositive(input.limitOverride),
    hardLimitMode: normalizeHardLimitMode(input.hardLimitMode, 'auto'),
    hardLimitOverride: optionalPositive(input.hardLimitOverride),
  };
}

function normalizeClaudeSettings(raw: unknown): ClaudeSettings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<ClaudeSettings>;
  const mode = normalizeHardLimitMode(input.hardLimitMode, 'model');

  return {
    softReservePercent: Math.min(
      100,
      Math.max(50, Math.round(finiteNumber(input.softReservePercent, 95))),
    ),
    hardLimitMode: mode === 'auto' ? 'model' : mode,
    hardLimitOverride: optionalPositive(input.hardLimitOverride),
    modelWindowOverride: optionalPositive(input.modelWindowOverride),
  };
}

export function normalizeSettings(raw: unknown): Settings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<Settings> & {
    plan?: unknown;
    autoPlan?: unknown;
    limitMode?: unknown;
    limitOverride?: unknown;
    hardLimitMode?: unknown;
    hardLimitOverride?: unknown;
  };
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

  let position: Position | null = null;
  if (input.position && typeof input.position === 'object') {
    const x = finiteNumber((input.position as Position).x, Number.NaN);
    const y = finiteNumber((input.position as Position).y, Number.NaN);
    if (Number.isFinite(x) && Number.isFinite(y)) position = { x, y };
  }

  const legacy = input as Partial<ChatGptSettings>;

  return {
    version: 2,
    enabled: input.enabled !== false,
    providers: {
      chatgpt: normalizeChatGptSettings(input.providers?.chatgpt, legacy),
      claude: normalizeClaudeSettings(input.providers?.claude),
    },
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

export async function saveSettings(patch: SettingsPatch): Promise<Settings> {
  const current = await loadSettings();
  const next = normalizeSettings({
    ...current,
    ...patch,
    providers: {
      chatgpt: { ...current.providers.chatgpt, ...(patch.providers?.chatgpt ?? {}) },
      claude: { ...current.providers.claude, ...(patch.providers?.claude ?? {}) },
    },
  });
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
