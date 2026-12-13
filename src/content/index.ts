import type { Plan } from '../shared/limits';
import {
  HARD_LIMIT_SAMPLES_KEY,
  type HardLimitSample,
  loadHardLimitSamples,
  sampleConversationKey,
} from '../shared/samples';
import {
  ACTIVE_PROVIDER_KEY,
  DEFAULT_SETTINGS,
  DETECTED_PLAN_KEY,
  loadSettings,
  type Position,
  type Settings,
  saveSettings,
  watchSettings,
} from '../shared/settings';
import type { MeterState, ProbeInfo } from '../shared/types';
import { detectMaxLengthNotice, recordHardLimitSample } from './limit-monitor';
import { Meter } from './meter';
import { getAdapter } from './providers';
import type { ProviderAdapter, ProviderConversationData } from './providers/types';
import { computeUsage } from './usage';

const API_TTL_MS = 2500;
const REFRESH_DEBOUNCE_MS = 350;
const STREAMING_REFRESH_MS = 1200;

const provider = getAdapter(location.hostname);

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
const apiCache = new Map<string, { data: ProviderConversationData; at: number }>();
const inFlight = new Map<string, Promise<ProviderConversationData>>();

function requireProvider(): ProviderAdapter {
  if (!provider) throw new Error(`No provider adapter for ${location.hostname}`);
  return provider;
}

function getConversationData(
  conversationId: string,
  force: boolean,
): Promise<ProviderConversationData> {
  const cached = apiCache.get(conversationId);
  if (!force && cached && Date.now() - cached.at < API_TTL_MS) {
    return Promise.resolve(cached.data);
  }

  const pending = inFlight.get(conversationId);
  if (pending) return pending;

  const promise = requireProvider()
    .fetchConversation(conversationId)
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

async function recordStateSample(state: MeterState, force = false): Promise<void> {
  if (!state.conversationId) return;
  const key = sampleConversationKey(state.provider, state.conversationId);
  if (!force && sampledConversations.has(key)) return;

  sampledConversations.add(key);
  const sample: HardLimitSample = {
    at: Date.now(),
    provider: state.provider,
    conversationKey: key,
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
    sampledConversations.delete(key);
    return;
  }

  if (lastState?.provider === state.provider && lastState.conversationId === state.conversationId) {
    lastState = { ...lastState, hardLimitReached: true };
    meter.setState(lastState);
  }
}

function updateState(
  apiData: ProviderConversationData | null,
  error: string,
  probe: ProbeInfo | null,
): void {
  const adapter = requireProvider();
  const conversationId = adapter.getConversationId();
  const streaming = adapter.isStreaming();
  const apiVisibleCount =
    apiData?.messages.filter((message) => message.role === 'user' || message.role === 'assistant')
      .length ?? 0;
  const domCount = conversationId ? adapter.countDomMessages() : 0;
  const needsDom =
    streaming || !apiData || apiData.messages.length === 0 || domCount > apiVisibleCount;
  const domMessages = needsDom ? adapter.getDomMessages() : [];
  const domModel = adapter.getModelInfo();
  const model = adapter.resolveModel(apiData, domModel);
  const limits = adapter.resolveLimits({ model, settings, probe, detectedPlan });

  const usage = computeUsage({
    apiMessages: apiData?.messages ?? null,
    domMessages,
    overheadTokens: settings.overheadTokens,
    streaming,
  });

  const softLimit = limits.soft;
  const softPercent = softLimit > 0 ? (usage.used / softLimit) * 100 : 0;
  const hardPercent = limits.hard && limits.hard > 0 ? (usage.used / limits.hard) * 100 : 0;
  const alreadySampled = conversationId
    ? sampledConversations.has(sampleConversationKey(adapter.id, conversationId))
    : false;
  const autoRecord =
    !alreadySampled &&
    Boolean(conversationId) &&
    usage.used > softLimit &&
    detectMaxLengthNotice(adapter.maxLengthPatterns);

  const state: MeterState = {
    provider: adapter.id,
    providerLabel: adapter.displayName,
    percent: limits.hard ? hardPercent : softPercent,
    used: usage.used,
    limit: softLimit,
    softPercent,
    hardLimit: limits.hard,
    hardPercent,
    hardLimitSource: limits.hardSource,
    hardLimitLabel: limits.hardLabel,
    compactionActive: usage.used > softLimit,
    compactionDetected: Boolean(apiData?.compactionDetected),
    hardLimitReached: alreadySampled || autoRecord,
    probe,
    model: model.label,
    modelSlug: model.slug,
    limitLabel: limits.softLabel,
    source: conversationId ? usage.source : 'dom',
    streaming,
    messageCount: usage.messageCount,
    breakdown: usage.breakdown,
    error: error || undefined,
    conversationId,
  };

  lastState = state;
  meter.setState(state);
  meter.setVisible(settings.enabled && adapter.isChatSurface());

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
  apiData: ProviderConversationData | null,
  error: string,
  seq: number,
  force: boolean,
): Promise<void> {
  const adapter = requireProvider();
  const domModel = adapter.getModelInfo();
  const model = adapter.resolveModel(apiData, domModel);
  const key = `${model.slug}|${model.hints}`;

  if (!force && lastProbe && lastProbeKey === key) {
    const updated = { ...lastProbe, hints: apiData?.limitHints ?? lastProbe.hints };
    if (seq !== refreshSeq) return;
    lastProbe = updated;
    updateState(apiData, error, updated);
    return;
  }

  let probe: ProbeInfo | null;
  try {
    probe = await adapter.fetchProbe(model, apiData, force);
  } catch {
    return;
  }

  if (seq !== refreshSeq) return;
  lastProbe = probe;
  lastProbeKey = key;
  updateState(apiData, error, probe);
}

async function refresh(force = false): Promise<void> {
  const adapter = requireProvider();
  if (!settings.enabled || !adapter.isChatSurface()) {
    meter.setVisible(false);
    return;
  }

  const seq = ++refreshSeq;
  const shouldForce = force || forceNextRefresh;
  forceNextRefresh = false;
  const forceProbeNow = probeForce;
  probeForce = false;

  const conversationId = adapter.getConversationId();
  let apiData: ProviderConversationData | null = null;
  let error = '';

  if (conversationId) {
    try {
      apiData = await getConversationData(conversationId, shouldForce);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  if (seq !== refreshSeq) return;

  const domModel = adapter.getModelInfo();
  const model = adapter.resolveModel(apiData, domModel);
  const key = `${model.slug}|${model.hints}`;
  const cachedProbe = lastProbe && lastProbeKey === key ? lastProbe : null;

  updateState(apiData, error, cachedProbe);
  void refineProbe(apiData, error, seq, forceProbeNow);
}

async function detectPlan(): Promise<void> {
  const adapter = requireProvider();
  if (!adapter.detectPlan || !settings.providers.chatgpt.autoPlan) return;
  try {
    const plan = await adapter.detectPlan();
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
    const autoPlanTurnedOn =
      next.providers.chatgpt.autoPlan && !settings.providers.chatgpt.autoPlan;
    settings = next;
    meter.applySettings(settings);
    meter.setVisible(settings.enabled && requireProvider().isChatSurface());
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
  if (!provider) {
    console.warn('[Context Meter] no provider adapter for', location.hostname);
    return;
  }

  try {
    settings = await loadSettings();
  } catch {
    settings = DEFAULT_SETTINGS;
  }

  const samples = await loadHardLimitSamples().catch(() => []);
  for (const sample of samples) {
    if (sample.conversationKey) sampledConversations.add(sample.conversationKey);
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

  meter.setVisible(settings.enabled && provider.isChatSurface());
  meter.setLoading();

  void chrome.storage.local.set({ [ACTIVE_PROVIDER_KEY]: provider.id }).catch(() => {
    // The popup hint is optional.
  });

  installSettingsWatcher();
  installUrlWatcher();
  installMutationObserver();

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[HARD_LIMIT_SAMPLES_KEY]) return;
    const next = changes[HARD_LIMIT_SAMPLES_KEY].newValue;
    if (Array.isArray(next) && next.length > 0) return;
    sampledConversations.clear();
    if (lastState) {
      lastState = { ...lastState, hardLimitReached: false };
      meter.setState(lastState);
    }
  });

  // Show a fast DOM-only estimate first; the API payload refines it a moment later.
  updateState(null, '', null);
  void detectPlan();
  await refresh(true);
}

void main().catch((error) => {
  console.error('[Context Meter] failed to initialize', error);
});
