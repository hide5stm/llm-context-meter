import {
  type LimitMode,
  PLANS,
  resolveLimit,
  resolveModelContext,
  resolveNativeLimit,
} from '../../../shared/limits';
import type { ChatGptSettings } from '../../../shared/settings';
import type { HardLimitSource, ProbeInfo } from '../../../shared/types';
import type {
  ProviderAdapter,
  ProviderLimitResult,
  ProviderModelInfo,
  ResolveLimitsArgs,
} from '../types';
import type { ModelInfo } from './api';
import {
  countDomAssistantMessages,
  countDomMessages,
  fetchAccountPlan,
  fetchConversation,
  getConversationId,
  getDomMessages,
  getModelInfo,
  isChatSurface,
  isStreaming,
} from './api';
import { catalogHardLimit, probeModelCatalog } from './catalog';
import { CHATGPT_MAX_LENGTH_PATTERNS } from './notices';

function toProviderModel(model: ModelInfo): ProviderModelInfo {
  return {
    slug: model.slug,
    label: model.label,
    hints: `${model.slug} ${model.label}`.trim(),
    reasoning: model.reasoning,
  };
}

function resolveHardLimit(
  modelHints: string,
  probe: ProbeInfo | null,
  settings: ChatGptSettings,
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

function resolveChatGptLimits({
  model,
  settings,
  probe,
  detectedPlan,
}: ResolveLimitsArgs): ProviderLimitResult {
  const providerSettings = settings.providers.chatgpt;
  const mode: LimitMode =
    providerSettings.limitMode === 'auto'
      ? model.reasoning
        ? 'reasoning'
        : 'instant'
      : providerSettings.limitMode;

  const autoPlan = providerSettings.autoPlan && detectedPlan !== null;
  const effectivePlan = autoPlan && detectedPlan ? detectedPlan : providerSettings.plan;
  const customLimit =
    providerSettings.limitOverride && providerSettings.limitOverride > 0
      ? providerSettings.limitOverride
      : null;
  const soft = customLimit ?? resolveLimit(effectivePlan, mode);

  const softLabel = customLimit
    ? 'カスタム上限'
    : `${PLANS[effectivePlan].label}${autoPlan ? '・自動検出' : ''} / ${
        mode === 'reasoning' ? 'Reasoning' : 'Instant'
      }`;

  const hard = resolveHardLimit(model.hints, probe, providerSettings);

  return {
    soft,
    softLabel,
    hard: hard.value,
    hardSource: hard.source,
    hardLabel: hard.label,
  };
}

export const chatGptAdapter: ProviderAdapter = {
  id: 'chatgpt',
  displayName: 'ChatGPT',
  matches: ['chatgpt.com', 'chat.openai.com'],

  isChatSurface,
  getConversationId,
  getDomMessages,
  countDomMessages,
  countDomAssistantMessages,
  getModelInfo: () => toProviderModel(getModelInfo()),
  resolveModel: (data, dom) => {
    const resolved = resolveModelContext(
      data?.modelSlug ?? '',
      data?.modelHints ?? '',
      dom.slug,
      dom.label,
    );
    return {
      slug: resolved.slug,
      label: resolved.label,
      hints: resolved.hints,
      reasoning: resolved.reasoning,
    };
  },
  isStreaming,
  fetchConversation,
  fetchProbe: (model, data, force) =>
    probeModelCatalog(model.slug, model.hints, data?.limitHints ?? [], force),
  detectPlan: fetchAccountPlan,
  resolveLimits: resolveChatGptLimits,
  maxLengthPatterns: CHATGPT_MAX_LENGTH_PATTERNS,
};
