import { Meter } from './meter';
import {
  DEFAULT_SETTINGS,
  DETECTED_PLAN_KEY,
  loadSettings,
  saveSettings,
  watchSettings,
  type Position,
  type Settings,
} from '../shared/settings';
import {
  PLANS,
  resolveLimit,
  resolveModelContext,
  resolveNativeLimit,
  type LimitMode,
  type Plan,
} from '../shared/limits';
import { catalogHardLimit, probeModelCatalog } from './catalog';
import {
  countDomMessages,
  fetchAccountPlan,
  fetchConversation,
  getConversationId,
  getDomMessages,
  getModelInfo,
  isChatSurface,
  isStreaming,
  type ConversationData,
} from './chatgpt';
import { detectMaxLengthNotice, recordHardLimitSample } from './limit-monitor';
import { computeUsage } from './usage';
import { loadHardLimitSamples, type HardLimitSample } from '../shared/samples';
import type { HardLimitSource, MeterState, ProbeInfo } from '../shared/types';

const API_TTL_MS = 2500;
const REFRESH_DEBOUNCE_MS = 350;
const STREAMING_REFRESH_MS = 1200;

let settings: Settings;
let meter: Meter;
let refreshTimer: number | null = null;
let refreshSeq = 0;
let lastHref = location.href;
let detectedPlan: Plan | null = null;
let savedDetectedPlan: Plan | null = null;
let wasStreaming = false;
let forceNextRefresh = false;
let lastProbe: ProbeInfo | null = null;
let lastProbeKey = '';
let probeForce = false;
let lastState: MeterState | null = null;

const sampledConversations = new Set<string>();
const apiCache = new Map<string, { data: ConversationData; at: number }>();
const inFlight = new Map<string, Promise<ConversationData>>();

function getConversationData(conversationId: string, force: boolean): Promise<ConversationData> {
  const cached = apiCache.get(conversationId);
  if (!force && cached && Date.now() - cached.at < API_TTL_MS) {
    return Promise.resolve(cached.data);
  }

  const pending = inFlight.get(conversationId);
  if (pending) return pending;

  const promise = fetchConversation(conversationId)
    .then((data) => {
      apiCache.set(conversationId, { data, at: Date.now() });
      return data;
    })
    .finally(() => {
      inFlight.delete(conversationId);
    });

  inFlight.set(conversationId, promise);
  return promise;
}

function scheduleRefresh(delay = REFRESH_DEBOUNCE_MS): void {
  if (refreshTimer !== null) return;
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null;
    void refresh();
  }, delay);
}

function requestImmediateRefresh(): void {
  if (refreshTimer !== null) {
    window.clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  scheduleRefresh(0);
}

function requestProbeRefresh(): void {
  probeForce = true;
  requestImmediateRefresh();
}

function resolveHardLimit(
  modelHints: string,
  probe: ProbeInfo | null,
): { value: number | null; source: HardLimitSource; label: string } {
  if (settings.hardLimitMode === 'custom') {
    const value = settings.hardLimitOverride;
    if (value && value > 0) return { value, source: 'custom', label: 'カスタム' };
  }

  if (settings.hardLimitMode === 'auto') {
    const fromCatalog = catalogHardLimit(probe);
    if (fromCatalog) return { value: fromCatalog, source: 'catalog', label: 'カタログ検出' };
  }

  const native = resolveNativeLimit(modelHints);
  if (native) return { value: native.limit, source: 'model', label: native.label };
  return { value: null, source: 'unknown', label: '不明' };
}

async function recordStateSample(state: MeterState, force = false): Promise<void> {
  if (!state.conversationId) return;
  if (!force && sampledConversations.has(state.conversationId)) return;

  sampledConversations.add(state.conversationId);
  const sample: HardLimitSample = {
    at: Date.now(),
    conversationId: state.conversationId,
    model: state.model,
    modelSlug: state.modelSlug,
    used: state.used,
    softLimit: state.limit,
    hardLimit: state.hardLimit,
    messageCount: state.messageCount,
    breakdown: state.breakdown,
  };

  try {
    await recordHardLimitSample(sample);
  } catch {
    sampledConversations.delete(state.conversationId);
    return;
  }

  if (lastState?.conversationId === state.conversationId) {
    lastState = { ...lastState, hardLimitReached: true };
    meter.setState(lastState);
  }
}

function updateState(
  apiData: ConversationData | null,
  error: string,
  probe: ProbeInfo | null,
): void {
  const conversationId = getConversationId();
  const streaming = isStreaming();
  const apiVisibleCount =
    apiData?.messages.filter((message) => message.role === 'user' || message.role === 'assistant')
      .length ?? 0;
  const domCount = conversationId ? countDomMessages() : 0;
  const needsDom =
    streaming ||
    !apiData ||
    apiData.messages.length === 0 ||
    domCount > apiVisibleCount;
  const domMessages = needsDom ? getDomMessages() : [];
  const domModel = getModelInfo();
  const model = resolveModelContext(
    apiData?.modelSlug ?? '',
    apiData?.modelHints ?? '',
    domModel.slug,
    domModel.label,
  );

  const mode: LimitMode =
    settings.limitMode === 'auto'
      ? model.reasoning
        ? 'reasoning'
        : 'instant'
      : settings.limitMode;

  const autoPlan = settings.autoPlan && detectedPlan !== null;
  const effectivePlan = autoPlan && detectedPlan ? detectedPlan : settings.plan;

  const customLimit =
    settings.limitOverride && settings.limitOverride > 0 ? settings.limitOverride : null;
  // The soft limit is the plan's request/compaction window. Model-native
  // windows (Astra/GPT-6 etc.) are used for the hard-limit estimate instead.
  const softLimit = customLimit ?? resolveLimit(effectivePlan, mode);

  const usage = computeUsage({
    apiMessages: apiData?.messages ?? null,
    domMessages,
    overheadTokens: settings.overheadTokens,
    streaming,
  });

  const softPercent = softLimit > 0 ? (usage.used / softLimit) * 100 : 0;
  const hard = resolveHardLimit(model.hints, probe);
  const hardPercent = hard.value && hard.value > 0 ? (usage.used / hard.value) * 100 : 0;
  const alreadySampled = conversationId ? sampledConversations.has(conversationId) : false;
  const autoRecord =
    !alreadySampled &&
    Boolean(conversationId) &&
    usage.used > softLimit &&
    detectMaxLengthNotice();

  const limitLabel = customLimit
    ? 'カスタム上限'
    : `${PLANS[effectivePlan].label}${autoPlan ? '・自動検出' : ''} / ${
        mode === 'reasoning' ? 'Reasoning' : 'Instant'
      }`;

  const state: MeterState = {
    percent: hard.value ? hardPercent : softPercent,
    used: usage.used,
    limit: softLimit,
    softPercent,
    hardLimit: hard.value,
    hardPercent,
    hardLimitSource: hard.source,
    hardLimitLabel: hard.label,
    compactionActive: usage.used > softLimit,
    compactionDetected: Boolean(apiData?.compactionDetected),
    hardLimitReached: alreadySampled || autoRecord,
    probe,
    model: model.label,
    modelSlug: model.slug,
    limitLabel,
    source: conversationId ? usage.source : 'dom',
    streaming,
    messageCount: usage.messageCount,
    breakdown: usage.breakdown,
    error: error || undefined,
    conversationId,
  };

  lastState = state;
  meter.setState(state);
  meter.setVisible(settings.enabled && isChatSurface());

  if (autoRecord) void recordStateSample(state);

  if (wasStreaming && !streaming) {
    // The stream just finished: force a fresh API payload so hidden tool /
    // system tokens from the completed turn are included.
    forceNextRefresh = true;
    scheduleRefresh(900);
  }
  wasStreaming = streaming;

  if (streaming) scheduleRefresh(STREAMING_REFRESH_MS);
}

async function refineProbe(
  apiData: ConversationData | null,
  error: string,
  seq: number,
  force: boolean,
): Promise<void> {
  const domModel = getModelInfo();
  const model = resolveModelContext(
    apiData?.modelSlug ?? '',
    apiData?.modelHints ?? '',
    domModel.slug,
    domModel.label,
  );
  const key = `${model.slug}|${model.hints}`;

  if (!force && lastProbe && lastProbeKey === key) {
    const updated = { ...lastProbe, hints: apiData?.limitHints ?? lastProbe.hints };
    if (seq !== refreshSeq) return;
    lastProbe = updated;
    updateState(apiData, error, updated);
    return;
  }

  let probe: ProbeInfo;
  try {
    probe = await probeModelCatalog(model.slug, model.hints, apiData?.limitHints ?? [], force);
  } catch {
    return;
  }

  if (seq !== refreshSeq) return;
  lastProbe = probe;
  lastProbeKey = key;
  updateState(apiData, error, probe);
}

async function refresh(force = false): Promise<void> {
  if (!settings.enabled || !isChatSurface()) {
    meter.setVisible(false);
    return;
  }

  const seq = ++refreshSeq;
  const shouldForce = force || forceNextRefresh;
  forceNextRefresh = false;
  const forceProbeNow = probeForce;
  probeForce = false;

  const conversationId = getConversationId();
  let apiData: ConversationData | null = null;
  let error = '';

  if (conversationId) {
    try {
      apiData = await getConversationData(conversationId, shouldForce);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  if (seq !== refreshSeq) return;

  const domModel = getModelInfo();
  const model = resolveModelContext(
    apiData?.modelSlug ?? '',
    apiData?.modelHints ?? '',
    domModel.slug,
    domModel.label,
  );
  const key = `${model.slug}|${model.hints}`;
  const cachedProbe = lastProbe && lastProbeKey === key ? lastProbe : null;

  updateState(apiData, error, cachedProbe);
  void refineProbe(apiData, error, seq, forceProbeNow);
}

async function detectPlan(): Promise<void> {
  if (!settings.autoPlan) return;
  try {
    const plan = await fetchAccountPlan();
    if (!plan) return;

    if (plan !== detectedPlan) {
      detectedPlan = plan;
      scheduleRefresh(0);
    }
    if (plan !== savedDetectedPlan) {
      savedDetectedPlan = plan;
      void chrome.storage.local.set({ [DETECTED_PLAN_KEY]: plan }).catch(() => {
        // The popup hint is optional; ignore storage failures.
      });
    }
  } catch {
    // Best effort: the configured fallback plan is used when detection fails.
  }
}

function handlePositionSave(position: Position): void {
  settings = { ...settings, position };
  void saveSettings({ position }).catch(() => {
    // Keep the in-memory position even if persistence is unavailable.
  });
}

function installSettingsWatcher(): void {
  watchSettings((next) => {
    const autoPlanTurnedOn = next.autoPlan && !settings.autoPlan;
    settings = next;
    meter.applySettings(settings);
    meter.setVisible(settings.enabled && isChatSurface());
    if (autoPlanTurnedOn) void detectPlan();
    scheduleRefresh(120);
  });
}

function installUrlWatcher(): void {
  const fire = (): void => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    apiCache.clear();
    scheduleRefresh(120);
  };

  // Overriding pushState only affects the isolated world, so a light interval
  // is the reliable way to notice SPA navigation.
  window.setInterval(fire, 1000);
  window.addEventListener('popstate', fire);
}

function installMutationObserver(): void {
  const observer = new MutationObserver((records) => {
    if (!settings.enabled) return;

    const hasMain = Boolean(document.querySelector('main'));
    if (!hasMain) {
      scheduleRefresh();
      return;
    }

    for (const record of records) {
      const target = record.target;
      const element = target instanceof Element ? target : target.parentElement;
      if (element?.closest('main')) {
        scheduleRefresh();
        return;
      }
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

async function main(): Promise<void> {
  try {
    settings = await loadSettings();
  } catch {
    settings = DEFAULT_SETTINGS;
  }

  const samples = await loadHardLimitSamples().catch(() => []);
  for (const sample of samples) {
    if (sample.conversationId) sampledConversations.add(sample.conversationId);
  }

  document.getElementById('lcm-context-meter')?.remove();

  meter = new Meter({
    initialSettings: settings,
    onPositionSave: handlePositionSave,
    onRefresh: requestImmediateRefresh,
    onProbeRefresh: requestProbeRefresh,
    onRecordSample: () => {
      if (lastState) void recordStateSample(lastState, true);
    },
  });

  meter.setVisible(settings.enabled && isChatSurface());
  meter.setLoading();

  installSettingsWatcher();
  installUrlWatcher();
  installMutationObserver();

  // Show a fast DOM-only estimate first; the API payload refines it a moment later.
  updateState(null, '', null);
  void detectPlan();
  await refresh(true);
}

void main().catch((error) => {
  console.error('[Context Meter] failed to initialize', error);
});
