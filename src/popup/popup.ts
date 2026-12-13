import { formatNumber } from '../shared/format';
import { isPlan, PLAN_ORDER, PLANS, type Plan, resolveLimit } from '../shared/limits';
import {
  HARD_LIMIT_SAMPLES_KEY,
  type HardLimitSample,
  loadHardLimitSamples,
} from '../shared/samples';
import {
  ACTIVE_PROVIDER_KEY,
  DEFAULT_SETTINGS,
  DETECTED_PLAN_KEY,
  type HardLimitMode,
  type LimitModeSetting,
  loadSettings,
  type Settings,
  type SettingsPatch,
  saveSettings,
} from '../shared/settings';
import type { ProviderId } from '../shared/types';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const enabledEl = byId<HTMLInputElement>('enabled');
const openImporterEl = byId<HTMLButtonElement>('open-importer');

const planEl = byId<HTMLSelectElement>('plan');
const autoPlanEl = byId<HTMLInputElement>('auto-plan');
const limitModeEl = byId<HTMLSelectElement>('limit-mode');
const overrideEnabledEl = byId<HTMLInputElement>('override-enabled');
const overrideValueRow = byId<HTMLElement>('override-value-row');
const overrideValueEl = byId<HTMLInputElement>('override-value');
const hardLimitModeEl = byId<HTMLSelectElement>('hard-limit-mode');
const hardLimitValueRow = byId<HTMLElement>('hard-limit-value-row');
const hardLimitValueEl = byId<HTMLInputElement>('hard-limit-value');
const effectiveEl = byId<HTMLElement>('effective');
const hardEffectiveEl = byId<HTMLElement>('hard-effective');

const claudeSoftReserveEl = byId<HTMLInputElement>('claude-soft-reserve');
const claudeHardModeEl = byId<HTMLSelectElement>('claude-hard-limit-mode');
const claudeHardValueRow = byId<HTMLElement>('claude-hard-limit-value-row');
const claudeHardValueEl = byId<HTMLInputElement>('claude-hard-limit-value');
const claudeModelWindowEl = byId<HTMLInputElement>('claude-model-window');
const claudeEffectiveEl = byId<HTMLElement>('claude-effective');

const warnEl = byId<HTMLInputElement>('warn');
const dangerEl = byId<HTMLInputElement>('danger');
const overheadEl = byId<HTMLInputElement>('overhead');

const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.provider-tab'));
const chatGptPanel = byId<HTMLElement>('panel-chatgpt');
const claudePanel = byId<HTMLElement>('panel-claude');

const samplesTitleEl = byId<HTMLElement>('samples-title');
const sampleListEl = byId<HTMLUListElement>('sample-list');
const sampleEmptyEl = byId<HTMLElement>('sample-empty');
const samplesRefreshEl = byId<HTMLButtonElement>('samples-refresh');
const samplesClearEl = byId<HTMLButtonElement>('samples-clear');

const resetButton = byId<HTMLButtonElement>('reset-position');
const versionEl = byId<HTMLElement>('version');

let current: Settings = DEFAULT_SETTINGS;
let detectedPlan: Plan | null = null;
let samples: HardLimitSample[] = [];
let activeProvider: ProviderId = 'chatgpt';

function numberValue(input: HTMLInputElement, fallback: number): number {
  const value = Number(input.value);
  return Number.isFinite(value) ? value : fallback;
}

function optionalPositive(input: HTMLInputElement): number | null {
  const value = Math.round(numberValue(input, 0));
  return value > 0 ? value : null;
}

function chatGptEffectiveLimit(settings: Settings): number {
  const provider = settings.providers.chatgpt;
  if (provider.limitOverride && provider.limitOverride > 0) return provider.limitOverride;
  const auto = provider.autoPlan && detectedPlan !== null;
  const plan = auto && detectedPlan ? detectedPlan : provider.plan;
  const mode = provider.limitMode === 'reasoning' ? 'reasoning' : 'instant';
  return resolveLimit(plan, mode);
}

function renderChatGptEffective(settings: Settings): void {
  const provider = settings.providers.chatgpt;
  if (provider.limitOverride && provider.limitOverride > 0) {
    effectiveEl.textContent = `有効上限: ${formatNumber(provider.limitOverride)} tokens（カスタム）`;
    return;
  }

  const auto = provider.autoPlan && detectedPlan !== null;
  const plan = auto && detectedPlan ? detectedPlan : provider.plan;
  const suffix = auto ? '（自動検出）' : provider.autoPlan ? '（フォールバック）' : '';
  const limits = PLANS[plan];

  if (provider.limitMode === 'auto') {
    effectiveEl.textContent = `${limits.label}${suffix}: Instant ${formatNumber(
      limits.instant,
    )} / Reasoning ${formatNumber(limits.reasoning)} tokens`;
  } else if (provider.limitMode === 'reasoning') {
    effectiveEl.textContent = `有効上限: ${formatNumber(
      limits.reasoning,
    )} tokens（${limits.label}${suffix} / Reasoning）`;
  } else {
    effectiveEl.textContent = `有効上限: ${formatNumber(limits.instant)} tokens（${
      limits.label
    }${suffix} / Instant）`;
  }
}

function renderChatGptHardEffective(settings: Settings): void {
  const provider = settings.providers.chatgpt;
  if (provider.hardLimitMode === 'custom') {
    hardEffectiveEl.textContent =
      provider.hardLimitOverride && provider.hardLimitOverride > 0
        ? `ハードリミット: ${formatNumber(provider.hardLimitOverride)} tokens（カスタム）`
        : 'ハードリミット: 未設定（モデル推定を使用）';
    return;
  }
  if (provider.hardLimitMode === 'model') {
    hardEffectiveEl.textContent =
      'ハードリミット: モデルのネイティブ上限（推定。例: GPT-6 系 1,050,000）';
    return;
  }
  hardEffectiveEl.textContent =
    'ハードリミット: チャットでカタログ値を検出。なければモデル推定を使用';
}

function renderClaudeEffective(settings: Settings): void {
  const provider = settings.providers.claude;
  const mode =
    provider.hardLimitMode === 'custom' && provider.hardLimitOverride
      ? `カスタム ${formatNumber(provider.hardLimitOverride)} tokens`
      : provider.modelWindowOverride
        ? `モデル窓カスタム ${formatNumber(provider.modelWindowOverride)} tokens`
        : 'モデル表から自動（1M / 500K / 200K）';
  claudeEffectiveEl.textContent = `圧縮開始: モデル窓 × ${provider.softReservePercent}% / ハード: ${mode}`;
}

function render(settings: Settings): void {
  current = settings;
  enabledEl.checked = settings.enabled;

  const chatgpt = settings.providers.chatgpt;
  planEl.value = chatgpt.plan;
  autoPlanEl.checked = chatgpt.autoPlan;
  limitModeEl.value = chatgpt.limitMode;

  const hasOverride = Boolean(chatgpt.limitOverride && chatgpt.limitOverride > 0);
  overrideEnabledEl.checked = hasOverride;
  overrideValueEl.disabled = !hasOverride;
  overrideValueRow.hidden = false;
  overrideValueEl.value = String(
    hasOverride
      ? chatgpt.limitOverride
      : chatGptEffectiveLimit({
          ...settings,
          providers: { ...settings.providers, chatgpt: { ...chatgpt, limitOverride: null } },
        }),
  );

  hardLimitModeEl.value = chatgpt.hardLimitMode;
  hardLimitValueRow.hidden = chatgpt.hardLimitMode !== 'custom';
  hardLimitValueEl.disabled = chatgpt.hardLimitMode !== 'custom';
  hardLimitValueEl.value = chatgpt.hardLimitOverride ? String(chatgpt.hardLimitOverride) : '';
  renderChatGptEffective(settings);
  renderChatGptHardEffective(settings);

  const claude = settings.providers.claude;
  claudeSoftReserveEl.value = String(claude.softReservePercent);
  claudeHardModeEl.value = claude.hardLimitMode === 'custom' ? 'custom' : 'model';
  claudeHardValueRow.hidden = claude.hardLimitMode !== 'custom';
  claudeHardValueEl.disabled = claude.hardLimitMode !== 'custom';
  claudeHardValueEl.value = claude.hardLimitOverride ? String(claude.hardLimitOverride) : '';
  claudeModelWindowEl.value = claude.modelWindowOverride ? String(claude.modelWindowOverride) : '';
  renderClaudeEffective(settings);

  warnEl.value = String(settings.warnThreshold);
  dangerEl.value = String(settings.dangerThreshold);
  overheadEl.value = String(settings.overheadTokens);
}

function readForm(): SettingsPatch {
  const chatgpt = current.providers.chatgpt;
  const claude = current.providers.claude;

  const plan = planEl.value as Plan;
  const limitMode = limitModeEl.value as LimitModeSetting;
  let limitOverride: number | null = null;
  if (overrideEnabledEl.checked) {
    const value = Math.round(numberValue(overrideValueEl, 0));
    limitOverride =
      value > 0 ? value : resolveLimit(plan, limitMode === 'reasoning' ? 'reasoning' : 'instant');
  }

  const hardLimitMode = hardLimitModeEl.value as HardLimitMode;
  const hardLimitOverride = hardLimitMode === 'custom' ? optionalPositive(hardLimitValueEl) : null;

  const claudeHardLimitMode = (
    claudeHardModeEl.value === 'custom' ? 'custom' : 'model'
  ) as HardLimitMode;
  const claudeHardLimitOverride =
    claudeHardLimitMode === 'custom' ? optionalPositive(claudeHardValueEl) : null;

  return {
    enabled: enabledEl.checked,
    warnThreshold: numberValue(warnEl, current.warnThreshold),
    dangerThreshold: numberValue(dangerEl, current.dangerThreshold),
    overheadTokens: numberValue(overheadEl, current.overheadTokens),
    providers: {
      chatgpt: {
        plan,
        autoPlan: autoPlanEl.checked,
        limitMode,
        limitOverride,
        hardLimitMode,
        hardLimitOverride: hardLimitOverride ?? chatgpt.hardLimitOverride,
      },
      claude: {
        softReservePercent: numberValue(claudeSoftReserveEl, claude.softReservePercent),
        hardLimitMode: claudeHardLimitMode,
        hardLimitOverride: claudeHardLimitOverride ?? claude.hardLimitOverride,
        modelWindowOverride: optionalPositive(claudeModelWindowEl),
      },
    },
  };
}

async function persist(patch: SettingsPatch = readForm()): Promise<void> {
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
      renderChatGptEffective(next);
      renderChatGptHardEffective(next);
      renderClaudeEffective(next);
    });
  }, 300);
}

openImporterEl.addEventListener('click', () => {
  if (!chrome.tabs?.create) return;
  void chrome.tabs.create({ url: chrome.runtime.getURL('importer.html') });
});

enabledEl.addEventListener('change', () => void persist());
planEl.addEventListener('change', () => void persist());
autoPlanEl.addEventListener('change', () => void persist());
limitModeEl.addEventListener('change', () => void persist());
warnEl.addEventListener('change', () => void persist());
dangerEl.addEventListener('change', () => void persist());
overheadEl.addEventListener('change', () => void persist());

for (const input of [
  warnEl,
  dangerEl,
  overheadEl,
  overrideValueEl,
  hardLimitValueEl,
  claudeSoftReserveEl,
  claudeHardValueEl,
  claudeModelWindowEl,
]) {
  input.addEventListener('input', persistLive);
}

hardLimitModeEl.addEventListener('change', () => {
  hardLimitValueRow.hidden = hardLimitModeEl.value !== 'custom';
  hardLimitValueEl.disabled = hardLimitModeEl.value !== 'custom';
  void persist();
});

claudeHardModeEl.addEventListener('change', () => {
  claudeHardValueRow.hidden = claudeHardModeEl.value !== 'custom';
  claudeHardValueEl.disabled = claudeHardModeEl.value !== 'custom';
  void persist();
});

overrideEnabledEl.addEventListener('change', () => {
  if (overrideEnabledEl.checked && Number(overrideValueEl.value) <= 0) {
    overrideValueEl.value = String(
      chatGptEffectiveLimit({
        ...current,
        providers: {
          ...current.providers,
          chatgpt: { ...current.providers.chatgpt, limitOverride: null },
        },
      }),
    );
  }
  overrideValueEl.disabled = !overrideEnabledEl.checked;
  void persist();
});

overrideValueEl.addEventListener('change', () => void persist());
hardLimitValueEl.addEventListener('change', () => void persist());
claudeHardValueEl.addEventListener('change', () => void persist());
claudeModelWindowEl.addEventListener('change', () => void persist());
claudeSoftReserveEl.addEventListener('change', () => void persist());

function setActiveProvider(provider: ProviderId): void {
  activeProvider = provider;
  chatGptPanel.hidden = provider !== 'chatgpt';
  claudePanel.hidden = provider !== 'claude';
  for (const tab of tabs) {
    const selected = tab.dataset.provider === provider;
    tab.setAttribute('aria-selected', String(selected));
  }
  renderSamples();
  void chrome.storage.local.set({ [ACTIVE_PROVIDER_KEY]: provider }).catch(() => {
    // The active tab hint is optional.
  });
}

for (const tab of tabs) {
  tab.addEventListener('click', () => {
    const provider = tab.dataset.provider;
    if (provider === 'chatgpt' || provider === 'claude') setActiveProvider(provider);
  });
}

function renderSamples(): void {
  const filtered = samples.filter((sample) => sample.provider === activeProvider);
  samplesTitleEl.textContent = `実測サンプル（${
    activeProvider === 'claude' ? 'Claude' : 'ChatGPT'
  }）`;
  sampleListEl.replaceChildren();
  sampleEmptyEl.hidden = filtered.length > 0;

  for (const sample of filtered.slice(0, 5)) {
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
      if (sample.provider === 'claude') {
        void persist({
          providers: { claude: { hardLimitMode: 'custom', hardLimitOverride: sample.used } },
        });
      } else {
        void persist({
          providers: { chatgpt: { hardLimitMode: 'custom', hardLimitOverride: sample.used } },
        });
      }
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

samplesClearEl.addEventListener('click', () => {
  if (!window.confirm('実測サンプルをすべて削除しますか？')) return;
  void chrome.storage.local.remove(HARD_LIMIT_SAMPLES_KEY).then(() => {
    samples = [];
    renderSamples();
    samplesClearEl.textContent = '削除しました';
    window.setTimeout(() => {
      samplesClearEl.textContent = '全削除';
    }, 1200);
  });
});

versionEl.textContent = `v${chrome.runtime.getManifest().version}`;

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;

  if (changes[DETECTED_PLAN_KEY]) {
    const next = changes[DETECTED_PLAN_KEY].newValue;
    detectedPlan = isPlan(next) ? next : null;
    renderChatGptEffective(current);
  }

  if (changes[HARD_LIMIT_SAMPLES_KEY]) {
    void loadSampleList();
  }
});

void Promise.all([
  loadSettings(),
  chrome.storage.local.get([DETECTED_PLAN_KEY, ACTIVE_PROVIDER_KEY]),
  loadHardLimitSamples(),
])
  .then(([settings, stored, storedSamples]) => {
    detectedPlan = isPlan(stored[DETECTED_PLAN_KEY]) ? stored[DETECTED_PLAN_KEY] : null;
    activeProvider = stored[ACTIVE_PROVIDER_KEY] === 'claude' ? 'claude' : 'chatgpt';
    samples = storedSamples;
    render(settings);
    setActiveProvider(activeProvider);
  })
  .catch(() => {
    render(DEFAULT_SETTINGS);
    setActiveProvider('chatgpt');
  });
