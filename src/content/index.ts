import { isPlan, type Plan } from '../shared/limits';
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
import {
  API_COOLDOWN_KEY,
  API_LAST_CALL_KEY,
  API_MIN_INTERVAL_MS,
  addScrollDistance,
  canUseApi,
  isRateLimitMessage,
  RATE_LIMIT_COOLDOWN_MS,
} from './api-budget';
import { getApiCallSnapshot, initApiCallStats, subscribeApiCalls } from './api-call-stats';
import { detectMaxLengthNotice, recordHardLimitSample } from './limit-monitor';
import { Meter } from './meter';
import { getAdapter } from './providers';
import type { ProviderAdapter, ProviderConversationData } from './providers/types';
import { computeUsage } from './usage';

/** Cached conversation payloads are reused for a while to avoid duplicate calls. */
const API_CACHE_TTL_MS = 60_000;
/** DOM-only re-render coalescing. This never calls the network. */
const DOM_REFRESH_DEBOUNCE_MS = 250;
/** After an answer stops streaming, wait for the payload to settle before one fetch. */
const RESPONSE_SETTLE_MS = 1500;
/** Do not treat messages that appear during initial page rendering as new answers. */
const INITIAL_ACTIVITY_GRACE_MS = 8_000;
const CONVERSATION_ACTIVITY_GRACE_MS = 4_000;

const provider = getAdapter(location.hostname);

let settings: Settings;
let meter: Meter;
let domRefreshTimer: number | null = null;
let responseTimer: number | null = null;
let refreshSeq = 0;
let lastHref = location.href;
let detectedPlan: Plan | null = null;
let savedDetectedPlan: Plan | null = null;
let lastProbe: ProbeInfo | null = null;
let lastProbeKey = '';
let lastState: MeterState | null = null;

let lastApiAt = 0;
let apiBlockedUntil = 0;
let lastApiError = '';
let planDetectionAttempted = false;

let activityConversationId: string | null | undefined;
let activityInitialized = false;
let activityGraceUntil = 0;
let lastAssistantCount = 0;
let wasStreaming = false;

let scrollAccumulated = 0;
let scrollPositions = new WeakMap<EventTarget, number>();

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
  if (!force && cached && Date.now() - cached.at < API_CACHE_TTL_MS) {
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

function scheduleDomRefresh(delay = DOM_REFRESH_DEBOUNCE_MS): void {
  if (domRefreshTimer !== null) return;
  domRefreshTimer = window.setTimeout(() => {
    domRefreshTimer = null;
    renderFromCache();
  }, delay);
}

function renderSoon(): void {
  if (domRefreshTimer !== null) {
    window.clearTimeout(domRefreshTimer);
    domRefreshTimer = null;
  }
  scheduleDomRefresh(0);
}

function scheduleResponseApiCheck(): void {
  if (responseTimer !== null) window.clearTimeout(responseTimer);
  responseTimer = window.setTimeout(() => {
    responseTimer = null;
    if (requireProvider().isStreaming()) return;
    void refreshFromApi(true);
  }, RESPONSE_SETTLE_MS);
}

function requestManualRefresh(): void {
  renderSoon();
  void refreshFromApi(true);
}

async function syncApiBudgetFromStorage(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get([API_LAST_CALL_KEY, API_COOLDOWN_KEY]);
    const last = stored[API_LAST_CALL_KEY];
    if (
      typeof last === 'number' &&
      Number.isFinite(last) &&
      last > lastApiAt &&
      last <= Date.now() + 60_000
    ) {
      lastApiAt = last;
    }
    const until = stored[API_COOLDOWN_KEY];
    if (typeof until === 'number' && Number.isFinite(until) && until > apiBlockedUntil) {
      apiBlockedUntil = until;
    }
  } catch {
    // Use the in-memory budget if storage is unavailable.
  }
}

function markApiCall(at = Date.now()): void {
  lastApiAt = at;
  void chrome.storage.local.set({ [API_LAST_CALL_KEY]: at }).catch(() => {
    // Keep the in-memory timestamp even if persistence fails.
  });
}

function blockForRateLimit(): void {
  apiBlockedUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
  void chrome.storage.local.set({ [API_COOLDOWN_KEY]: apiBlockedUntil }).catch(() => {
    // Keep the in-memory block even if persistence fails.
  });
}

function clearRateLimitCooldown(): void {
  if (apiBlockedUntil === 0) return;
  apiBlockedUntil = 0;
  void chrome.storage.local.remove(API_COOLDOWN_KEY).catch(() => {
    // The in-memory state is already cleared.
  });
}

function requestProbeRefresh(): void {
  void refreshProbe();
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

function trackActivity(
  conversationId: string | null,
  streaming: boolean,
  assistantCount: number,
): void {
  if (conversationId !== activityConversationId) {
    const initial = !activityInitialized;
    activityInitialized = true;
    activityConversationId = conversationId;
    lastAssistantCount = assistantCount;
    wasStreaming = streaming;
    activityGraceUntil =
      Date.now() + (initial ? INITIAL_ACTIVITY_GRACE_MS : CONVERSATION_ACTIVITY_GRACE_MS);
    scrollAccumulated = 0;
    scrollPositions = new WeakMap<EventTarget, number>();
    return;
  }

  // The first seconds of a page/conversation include layout, lazy rendering,
  // and virtualized lists. Do not mistake those for a new answer. A stream we
  // actually observed finishing is still a real new answer.
  if (Date.now() < activityGraceUntil) {
    if (!streaming && wasStreaming) scheduleResponseApiCheck();
    if (assistantCount > lastAssistantCount) lastAssistantCount = assistantCount;
    wasStreaming = streaming;
    return;
  }

  if (!streaming) {
    if (wasStreaming || assistantCount > lastAssistantCount) {
      scheduleResponseApiCheck();
    }
    lastAssistantCount = assistantCount;
  }

  wasStreaming = streaming;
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

  const assistantCount = conversationId ? adapter.countDomAssistantMessages() : 0;
  trackActivity(conversationId, streaming, assistantCount);
}

function renderFromCache(): void {
  const adapter = requireProvider();
  const conversationId = adapter.getConversationId();
  const cached = conversationId ? (apiCache.get(conversationId)?.data ?? null) : null;
  const domModel = adapter.getModelInfo();
  const model = adapter.resolveModel(cached, domModel);
  const key = `${model.slug}|${model.hints}`;
  const probe = lastProbe && lastProbeKey === key ? lastProbe : null;
  updateState(cached, lastApiError, probe);
}

async function refreshFromApi(force: boolean): Promise<void> {
  const adapter = requireProvider();
  if (!settings.enabled || !adapter.isChatSurface()) {
    meter.setVisible(false);
    return;
  }

  const conversationId = adapter.getConversationId();
  if (!conversationId) {
    renderSoon();
    return;
  }

  await syncApiBudgetFromStorage();
  if (!canUseApi(Date.now(), lastApiAt, API_MIN_INTERVAL_MS, apiBlockedUntil)) {
    renderSoon();
    return;
  }

  markApiCall();
  const seq = ++refreshSeq;
  let apiData: ProviderConversationData | null = null;
  let error = '';

  try {
    apiData = await getConversationData(conversationId, force);
    lastApiError = '';
    clearRateLimitCooldown();
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    if (isRateLimitMessage(error)) {
      blockForRateLimit();
      error += `（${Math.ceil(RATE_LIMIT_COOLDOWN_MS / 60_000)}分間はAPI取得を停止します）`;
    }
    lastApiError = error;
  }

  if (seq !== refreshSeq) return;

  const domModel = adapter.getModelInfo();
  const model = adapter.resolveModel(apiData, domModel);
  const key = `${model.slug}|${model.hints}`;
  const probe = lastProbe && lastProbeKey === key ? lastProbe : null;
  updateState(apiData, error, probe);

  // Plan detection is deliberately not automatic: it is another endpoint and
  // consumed part of the same rate-limit budget. It remains available when the
  // user toggles "プランを自動検出" back on.
}

async function refreshProbe(): Promise<void> {
  const adapter = requireProvider();
  // Claude's probe is local (model table); only ChatGPT's catalog request
  // consumes the network budget.
  const usesApi = adapter.id === 'chatgpt';
  if (usesApi) {
    await syncApiBudgetFromStorage();
    if (!canUseApi(Date.now(), lastApiAt, API_MIN_INTERVAL_MS, apiBlockedUntil)) {
      renderSoon();
      return;
    }
  }

  const conversationId = adapter.getConversationId();
  const apiData = conversationId ? (apiCache.get(conversationId)?.data ?? null) : null;
  const model = adapter.resolveModel(apiData, adapter.getModelInfo());
  const key = `${model.slug}|${model.hints}`;
  const previousProbe = lastProbe && lastProbeKey === key ? lastProbe : null;
  if (usesApi) markApiCall();

  try {
    const probe = await adapter.fetchProbe(model, apiData, true);
    if (adapter.getConversationId() !== conversationId) return;
    if (probe?.error && isRateLimitMessage(probe.error)) {
      blockForRateLimit();
    } else if (usesApi) {
      clearRateLimitCooldown();
    }
    lastProbe = probe;
    lastProbeKey = key;
    updateState(apiData, lastApiError, probe);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (isRateLimitMessage(message)) {
      blockForRateLimit();
    }
    lastApiError = message;
    updateState(apiData, message, previousProbe);
  }
}

async function detectPlan(): Promise<void> {
  const adapter = requireProvider();
  if (!adapter.detectPlan || !settings.providers.chatgpt.autoPlan) return;
  if (planDetectionAttempted) return;
  await syncApiBudgetFromStorage();
  if (!canUseApi(Date.now(), lastApiAt, API_MIN_INTERVAL_MS, apiBlockedUntil)) return;
  planDetectionAttempted = true;
  markApiCall();

  try {
    const plan = await adapter.detectPlan();
    if (!plan) return;

    if (plan !== detectedPlan) {
      detectedPlan = plan;
      scheduleDomRefresh(0);
    }
    if (plan !== savedDetectedPlan) {
      savedDetectedPlan = plan;
      void chrome.storage.local.set({ [DETECTED_PLAN_KEY]: plan }).catch(() => {
        // The popup hint is optional; ignore storage failures.
      });
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (isRateLimitMessage(message)) {
      blockForRateLimit();
    }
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
    if (autoPlanTurnedOn) {
      planDetectionAttempted = false;
      void detectPlan();
    }
    scheduleDomRefresh(120);
  });
}

function installUrlWatcher(): void {
  const fire = (): void => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    apiCache.clear();
    refreshSeq += 1;
    lastApiError = '';
    lastProbe = null;
    lastProbeKey = '';
    activityConversationId = undefined;
    activityInitialized = true;
    lastAssistantCount = 0;
    wasStreaming = false;
    activityGraceUntil = Date.now() + CONVERSATION_ACTIVITY_GRACE_MS;
    scrollAccumulated = 0;
    scrollPositions = new WeakMap<EventTarget, number>();
    if (responseTimer !== null) {
      window.clearTimeout(responseTimer);
      responseTimer = null;
    }
    scheduleDomRefresh(120);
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
      scheduleDomRefresh();
      return;
    }

    for (const record of records) {
      const target = record.target;
      const element = target instanceof Element ? target : target.parentElement;
      if (element?.closest('main')) {
        // Only re-render from the DOM/cache. Network access is triggered by a
        // completed answer, significant scrolling, or an explicit refresh.
        scheduleDomRefresh();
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

function handleScroll(event: Event): void {
  if (!settings.enabled || !provider?.isChatSurface()) return;
  if (Date.now() < activityGraceUntil || provider.isStreaming()) return;

  const target = event.target;
  if (!target) return;
  const main = document.querySelector('main');
  if (!main) return;
  let next = 0;

  if (
    target instanceof Element &&
    target !== document.documentElement &&
    target !== document.body
  ) {
    // Accept both inner transcript scrollers and an outer container that wraps main.
    if (!main.contains(target) && !target.contains(main)) return;
    next = (target as HTMLElement).scrollTop;
  } else {
    next = window.scrollY;
  }

  const previous = scrollPositions.get(target) ?? next;
  scrollPositions.set(target, next);

  const budget = addScrollDistance(scrollAccumulated, next - previous);
  scrollAccumulated = budget.accumulatedPx;
  if (!budget.trigger) return;

  // About 100 lines of scrolling counts as meaningful activity; fetch once.
  void refreshFromApi(false);
}

function installScrollWatcher(): void {
  // Capture scroll events from inner conversation containers as well as window.
  document.addEventListener('scroll', handleScroll, true);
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

  try {
    const storedPlan = await chrome.storage.local.get(DETECTED_PLAN_KEY);
    const value = storedPlan[DETECTED_PLAN_KEY];
    detectedPlan = isPlan(value) ? value : null;
    savedDetectedPlan = detectedPlan;
  } catch {
    detectedPlan = null;
    savedDetectedPlan = null;
  }

  try {
    const storedCooldown = await chrome.storage.local.get(API_COOLDOWN_KEY);
    const value = storedCooldown[API_COOLDOWN_KEY];
    const until = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    if (until > Date.now()) {
      apiBlockedUntil = until;
    } else if (until > 0) {
      void chrome.storage.local.remove(API_COOLDOWN_KEY).catch(() => {
        // Expired timestamp cleanup is best effort.
      });
    }
  } catch {
    apiBlockedUntil = 0;
  }

  try {
    const storedLastCall = await chrome.storage.local.get(API_LAST_CALL_KEY);
    const value = storedLastCall[API_LAST_CALL_KEY];
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value > 0 &&
      value <= Date.now() + 60_000
    ) {
      lastApiAt = value;
    }
  } catch {
    lastApiAt = 0;
  }

  const samples = await loadHardLimitSamples().catch(() => []);
  for (const sample of samples) {
    if (sample.conversationKey) sampledConversations.add(sample.conversationKey);
  }

  await initApiCallStats();

  document.getElementById('lcm-context-meter')?.remove();

  meter = new Meter({
    initialSettings: settings,
    onPositionSave: handlePositionSave,
    onRefresh: requestManualRefresh,
    onProbeRefresh: requestProbeRefresh,
    onRecordSample: () => {
      if (lastState) void recordStateSample(lastState, true);
    },
  });

  meter.setVisible(settings.enabled && provider.isChatSurface());
  meter.setLoading();
  meter.setApiStats(getApiCallSnapshot());
  subscribeApiCalls(() => meter.setApiStats(getApiCallSnapshot()));

  void chrome.storage.local.set({ [ACTIVE_PROVIDER_KEY]: provider.id }).catch(() => {
    // The popup hint is optional.
  });

  installSettingsWatcher();
  installUrlWatcher();
  installMutationObserver();
  installScrollWatcher();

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

  // Show a DOM-only estimate immediately. No API request is made until a new
  // answer finishes, the user scrolls about 100 lines, or the user asks for a
  // manual refresh.
  renderFromCache();
}

void main().catch((error) => {
  console.error('[Context Meter] failed to initialize', error);
});
