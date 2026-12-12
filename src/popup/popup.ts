import {
  DEFAULT_SETTINGS,
  DETECTED_PLAN_KEY,
  loadSettings,
  saveSettings,
  type HardLimitMode,
  type LimitModeSetting,
  type Settings,
} from '../shared/settings';
import { PLAN_ORDER, PLANS, isPlan, resolveLimit, type Plan } from '../shared/limits';
import { formatNumber } from '../shared/format';
import {
  HARD_LIMIT_SAMPLES_KEY,
  loadHardLimitSamples,
  type HardLimitSample,
} from '../shared/samples';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const enabledEl = byId<HTMLInputElement>('enabled');
const planEl = byId<HTMLSelectElement>('plan');
const autoPlanEl = byId<HTMLInputElement>('auto-plan');
const limitModeEl = byId<HTMLSelectElement>('limit-mode');
const overrideEnabledEl = byId<HTMLInputElement>('override-enabled');
const overrideValueEl = byId<HTMLInputElement>('override-value');
const hardLimitModeEl = byId<HTMLSelectElement>('hard-limit-mode');
const hardLimitValueRow = byId<HTMLElement>('hard-limit-value-row');
const hardLimitValueEl = byId<HTMLInputElement>('hard-limit-value');
const hardEffectiveEl = byId<HTMLElement>('hard-effective');
const sampleListEl = byId<HTMLUListElement>('sample-list');
const sampleEmptyEl = byId<HTMLElement>('sample-empty');
const samplesRefreshEl = byId<HTMLButtonElement>('samples-refresh');
const warnEl = byId<HTMLInputElement>('warn');
const dangerEl = byId<HTMLInputElement>('danger');
const overheadEl = byId<HTMLInputElement>('overhead');
const effectiveEl = byId<HTMLElement>('effective');
const resetButton = byId<HTMLButtonElement>('reset-position');
const versionEl = byId<HTMLElement>('version');

let current: Settings = DEFAULT_SETTINGS;
let detectedPlan: Plan | null = null;
let samples: HardLimitSample[] = [];

function numberValue(input: HTMLInputElement, fallback: number): number {
  const value = Number(input.value);
  return Number.isFinite(value) ? value : fallback;
}

function effectiveLimit(settings: Settings): number {
  if (settings.limitOverride && settings.limitOverride > 0) return settings.limitOverride;
  const mode = settings.limitMode === 'reasoning' ? 'reasoning' : 'instant';
  return resolveLimit(settings.plan, mode);
}

function renderEffective(settings: Settings): void {
  if (settings.limitOverride && settings.limitOverride > 0) {
    effectiveEl.textContent = `有効上限: ${formatNumber(settings.limitOverride)} tokens（カスタム）`;
    return;
  }

  const auto = settings.autoPlan && detectedPlan !== null;
  const plan = auto && detectedPlan ? detectedPlan : settings.plan;
  const suffix = auto ? '（自動検出）' : settings.autoPlan ? '（フォールバック）' : '';
  const limits = PLANS[plan];

  if (settings.limitMode === 'auto') {
    effectiveEl.textContent = `${limits.label}${suffix}: Instant ${formatNumber(
      limits.instant,
    )} / Reasoning ${formatNumber(limits.reasoning)} tokens`;
  } else if (settings.limitMode === 'reasoning') {
    effectiveEl.textContent = `有効上限: ${formatNumber(limits.reasoning)} tokens（${limits.label}${suffix} / Reasoning）`;
  } else {
    effectiveEl.textContent = `有効上限: ${formatNumber(limits.instant)} tokens（${limits.label}${suffix} / Instant）`;
  }
}

function renderHardEffective(settings: Settings): void {
  if (settings.hardLimitMode === 'custom') {
    hardEffectiveEl.textContent =
      settings.hardLimitOverride && settings.hardLimitOverride > 0
        ? `ハードリミット: ${formatNumber(settings.hardLimitOverride)} tokens（カスタム）`
        : 'ハードリミット: 未設定（モデル推定を使用）';
    return;
  }
  if (settings.hardLimitMode === 'model') {
    hardEffectiveEl.textContent =
      'ハードリミット: モデルのネイティブ上限（推定。例: GPT-6 系 1,050,000）';
    return;
  }
  hardEffectiveEl.textContent =
    'ハードリミット: チャットでカタログ値を検出。なければモデル推定を使用';
}

function render(settings: Settings): void {
  current = settings;
  enabledEl.checked = settings.enabled;
  planEl.value = settings.plan;
  autoPlanEl.checked = settings.autoPlan;
  limitModeEl.value = settings.limitMode;
  const hasOverride = Boolean(settings.limitOverride && settings.limitOverride > 0);
  overrideEnabledEl.checked = hasOverride;
  overrideValueEl.disabled = !hasOverride;
  overrideValueEl.value = String(
    hasOverride ? settings.limitOverride : effectiveLimit({ ...settings, limitOverride: null }),
  );
  hardLimitModeEl.value = settings.hardLimitMode;
  hardLimitValueRow.hidden = settings.hardLimitMode !== 'custom';
  hardLimitValueEl.disabled = settings.hardLimitMode !== 'custom';
  hardLimitValueEl.value = settings.hardLimitOverride
    ? String(settings.hardLimitOverride)
    : '';
  warnEl.value = String(settings.warnThreshold);
  dangerEl.value = String(settings.dangerThreshold);
  overheadEl.value = String(settings.overheadTokens);
  renderEffective(settings);
  renderHardEffective(settings);
}

function readForm(): Partial<Settings> {
  const plan = planEl.value as Plan;
  const limitMode = limitModeEl.value as LimitModeSetting;
  let limitOverride: number | null = null;

  if (overrideEnabledEl.checked) {
    const value = Math.round(numberValue(overrideValueEl, 0));
    limitOverride = value > 0 ? value : resolveLimit(plan, limitMode === 'reasoning' ? 'reasoning' : 'instant');
  }

  const hardLimitMode = hardLimitModeEl.value as HardLimitMode;
  let hardLimitOverride: number | null = null;
  if (hardLimitMode === 'custom') {
    const value = Math.round(numberValue(hardLimitValueEl, 0));
    hardLimitOverride = value > 0 ? value : current.hardLimitOverride;
  }

  return {
    enabled: enabledEl.checked,
    plan,
    autoPlan: autoPlanEl.checked,
    limitMode,
    limitOverride,
    hardLimitMode,
    hardLimitOverride,
    warnThreshold: numberValue(warnEl, current.warnThreshold),
    dangerThreshold: numberValue(dangerEl, current.dangerThreshold),
    overheadTokens: numberValue(overheadEl, current.overheadTokens),
  };
}

async function persist(patch: Partial<Settings> = readForm()): Promise<void> {
  current = await saveSettings(patch);
  render(current);
}

for (const plan of PLAN_ORDER) {
  const option = document.createElement('option');
  option.value = plan;
  option.textContent = PLANS[plan].label;
  planEl.append(option);
}

let liveTimer: number | null = null;

function persistLive(): void {
  if (liveTimer !== null) window.clearTimeout(liveTimer);
  liveTimer = window.setTimeout(() => {
    liveTimer = null;
    void saveSettings(readForm()).then((next) => {
      current = next;
      renderEffective(next);
      renderHardEffective(next);
    });
  }, 300);
}

enabledEl.addEventListener('change', () => void persist());
planEl.addEventListener('change', () => void persist());
autoPlanEl.addEventListener('change', () => void persist());
limitModeEl.addEventListener('change', () => void persist());
hardLimitModeEl.addEventListener('change', () => {
  hardLimitValueRow.hidden = hardLimitModeEl.value !== 'custom';
  hardLimitValueEl.disabled = hardLimitModeEl.value !== 'custom';
  void persist();
});
hardLimitValueEl.addEventListener('change', () => void persist());
warnEl.addEventListener('change', () => void persist());
dangerEl.addEventListener('change', () => void persist());
overheadEl.addEventListener('change', () => void persist());

for (const input of [warnEl, dangerEl, overheadEl, overrideValueEl, hardLimitValueEl]) {
  input.addEventListener('input', persistLive);
}

overrideEnabledEl.addEventListener('change', () => {
  if (overrideEnabledEl.checked && Number(overrideValueEl.value) <= 0) {
    overrideValueEl.value = String(effectiveLimit({ ...current, limitOverride: null }));
  }
  overrideValueEl.disabled = !overrideEnabledEl.checked;
  void persist();
});

overrideValueEl.addEventListener('change', () => void persist());

function renderSamples(): void {
  sampleListEl.replaceChildren();
  sampleEmptyEl.hidden = samples.length > 0;

  for (const sample of samples.slice(0, 5)) {
    const item = document.createElement('li');
    item.className = 'sample';

    const main = document.createElement('div');
    main.className = 'sample-main';
    const model = document.createElement('span');
    model.className = 'sample-model';
    model.textContent = sample.model || sample.modelSlug || 'モデル不明';
    const meta = document.createElement('span');
    meta.className = 'sample-meta';
    const date = new Date(sample.at).toLocaleDateString('ja-JP');
    meta.textContent = `${date} · ${formatNumber(sample.used)} tokens · ${formatNumber(
      sample.messageCount,
    )} 件`;
    main.append(model, meta);

    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'この値を使う';
    button.addEventListener('click', () => {
      void persist({ hardLimitMode: 'custom', hardLimitOverride: sample.used });
    });

    item.append(main, button);
    sampleListEl.append(item);
  }
}

async function loadSampleList(): Promise<void> {
  samples = await loadHardLimitSamples().catch(() => []);
  renderSamples();
}

resetButton.addEventListener('click', () => {
  void persist({ position: null });
  resetButton.textContent = 'リセットしました';
  window.setTimeout(() => {
    resetButton.textContent = 'メーター位置をリセット';
  }, 1200);
});

samplesRefreshEl.addEventListener('click', () => void loadSampleList());

versionEl.textContent = `v${chrome.runtime.getManifest().version}`;

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;

  if (changes[DETECTED_PLAN_KEY]) {
    const next = changes[DETECTED_PLAN_KEY].newValue;
    detectedPlan = isPlan(next) ? next : null;
    renderEffective(current);
  }

  if (changes[HARD_LIMIT_SAMPLES_KEY]) {
    void loadSampleList();
  }
});

void Promise.all([
  loadSettings(),
  chrome.storage.local.get(DETECTED_PLAN_KEY),
  loadHardLimitSamples(),
])
  .then(([settings, stored, storedSamples]) => {
    const plan = stored[DETECTED_PLAN_KEY];
    detectedPlan = isPlan(plan) ? plan : null;
    samples = storedSamples;
    renderSamples();
    render(settings);
  })
  .catch(() => {
    render(DEFAULT_SETTINGS);
  });
