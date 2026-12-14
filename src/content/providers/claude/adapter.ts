import {
  formatClaudeModelLabel,
  resolveClaudeWindow,
} from '../../../shared/providers/claude/limits';
import type { ClaudeSettings } from '../../../shared/settings';
import type { HardLimitSource, ProbeInfo } from '../../../shared/types';
import type {
  ProviderAdapter,
  ProviderLimitResult,
  ProviderModelInfo,
  ResolveLimitsArgs,
} from '../types';
import { fetchConversation, getConversationId, isChatSurface } from './api';
import {
  countDomAssistantMessages,
  countDomMessages,
  getDomMessages,
  getModelInfo,
  isStreaming,
} from './dom';
import { CLAUDE_MAX_LENGTH_PATTERNS } from './notices';

function resolveClaudeLimits({ model, settings }: ResolveLimitsArgs): ProviderLimitResult {
  const providerSettings: ClaudeSettings = settings.providers.claude;
  const windowInfo = resolveClaudeWindow(`${model.hints} ${model.slug} ${model.label}`);
  const customHard =
    providerSettings.hardLimitMode === 'custom' &&
    providerSettings.hardLimitOverride &&
    providerSettings.hardLimitOverride > 0
      ? providerSettings.hardLimitOverride
      : null;
  const modelWindow = providerSettings.modelWindowOverride ?? windowInfo.window;
  const hard = customHard ?? modelWindow;
  const hardSource: HardLimitSource = customHard ? 'custom' : 'model';
  const hardLabel = customHard
    ? 'カスタム'
    : providerSettings.modelWindowOverride
      ? 'モデル窓（カスタム）'
      : windowInfo.known
        ? 'モデル上限'
        : 'モデル上限（不明・200Kフォールバック）';

  const reserve = providerSettings.softReservePercent;
  const soft = Math.round((hard * reserve) / 100);

  return {
    soft,
    softLabel: `モデル上限の${reserve}%（圧縮開始の推定）`,
    hard,
    hardSource,
    hardLabel,
  };
}

function claudeProbe(
  model: ProviderModelInfo,
  data: Parameters<ProviderAdapter['fetchProbe']>[1],
): ProbeInfo {
  const windowInfo = resolveClaudeWindow(`${model.hints} ${model.slug} ${model.label}`);
  return {
    fetchedAt: Date.now(),
    modelCount: windowInfo.known ? 1 : 0,
    entrySlug: model.slug,
    entry: {
      model: model.label,
      model_slug: model.slug,
      context_window: windowInfo.window,
      window_label: windowInfo.label,
      source: 'Anthropic Help Center (2026-12)',
    },
    fields: [
      { key: 'model', value: model.label || 'unknown' },
      { key: 'model_slug', value: model.slug || 'unknown' },
      { key: 'context_window', value: String(windowInfo.window) },
      { key: 'window_label', value: windowInfo.label },
    ],
    hints: data?.limitHints ?? [],
    error: windowInfo.known
      ? undefined
      : 'モデル名からコンテキスト窓を判定できませんでした（200Kフォールバック）',
  };
}

export const claudeAdapter: ProviderAdapter = {
  id: 'claude',
  displayName: 'Claude',
  matches: ['claude.ai'],

  isChatSurface,
  getConversationId,
  getDomMessages,
  countDomMessages,
  countDomAssistantMessages,
  getModelInfo,
  resolveModel: (data, dom) => {
    const slug = data?.modelSlug || dom.slug;
    const domIsSpecific = /(sonnet|opus|haiku|fable|mythos)/i.test(dom.label);
    const label =
      (domIsSpecific ? dom.label : '') || formatClaudeModelLabel(slug) || dom.label || 'Claude';
    const hints = `${data?.modelHints ?? ''} ${dom.hints} ${slug}`.trim();
    return {
      slug: slug || dom.slug,
      label,
      hints,
      reasoning: false,
    };
  },
  isStreaming,
  fetchConversation,
  fetchProbe: (model, data) => Promise.resolve(claudeProbe(model, data)),
  resolveLimits: resolveClaudeLimits,
  maxLengthPatterns: CLAUDE_MAX_LENGTH_PATTERNS,
};
