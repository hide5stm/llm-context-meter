import { computeUsage } from '../../content/usage';
import {
  formatModelLabel,
  looksLikeReasoningModel,
  PLANS,
  resolveLimit,
  resolveNativeLimit,
} from '../../shared/limits';
import { formatClaudeModelLabel, resolveClaudeWindow } from '../../shared/providers/claude/limits';
import type { Settings } from '../../shared/settings';
import type { HardLimitSource } from '../../shared/types';
import type { ImportAnalysisInput, ImportAnalysisResult, ImportedConversation } from './types';

function analyzeChatGpt(
  conversation: ImportedConversation,
  input: ImportAnalysisInput,
  settings: Settings,
): ImportAnalysisResult {
  const providerSettings = settings.providers.chatgpt;
  const modelSlug = (input.modelSlug ?? conversation.modelSlug).trim();
  const hints = `${conversation.modelHints} ${modelSlug}`.trim();
  const reasoning = looksLikeReasoningModel(hints);
  const mode =
    providerSettings.limitMode === 'auto'
      ? reasoning
        ? 'reasoning'
        : 'instant'
      : providerSettings.limitMode;

  const customSoft =
    providerSettings.limitOverride && providerSettings.limitOverride > 0
      ? providerSettings.limitOverride
      : null;
  const soft = customSoft ?? resolveLimit(providerSettings.plan, mode);
  const softLabel = customSoft
    ? 'カスタム上限'
    : `${PLANS[providerSettings.plan].label} / ${mode === 'reasoning' ? 'Reasoning' : 'Instant'}`;

  const customHard =
    providerSettings.hardLimitMode === 'custom' &&
    providerSettings.hardLimitOverride &&
    providerSettings.hardLimitOverride > 0
      ? providerSettings.hardLimitOverride
      : null;
  const native = resolveNativeLimit(hints);
  const hard = customHard ?? native?.limit ?? null;
  const hardSource: HardLimitSource = customHard ? 'custom' : native ? 'model' : 'unknown';
  const hardLabel = customHard ? 'カスタム' : (native?.label ?? '不明');

  const usage = computeUsage({
    apiMessages: conversation.messages,
    domMessages: [],
    overheadTokens: settings.overheadTokens,
    streaming: false,
  });
  const primary = hard ?? soft;
  const percent = primary > 0 ? (usage.used / primary) * 100 : 0;

  const warnings: string[] = ['ChatGPT のハードリミットはモデル上限からの推定値です。'];
  if (!modelSlug) {
    warnings.push(
      'モデルIDがエクスポートに含まれていません。モデルIDを入力すると推定が変わります。',
    );
  }
  if (!native) {
    warnings.push(
      'このモデルのネイティブ上限を判定できませんでした。設定で上限を指定してください。',
    );
  }
  if (conversation.compactionDetected) {
    warnings.push('会話に圧縮（compaction）の痕跡が含まれています。');
  }

  return {
    provider: 'chatgpt',
    title: conversation.title,
    model: formatModelLabel(modelSlug) || modelSlug || '不明',
    modelSlug,
    used: usage.used,
    softLimit: soft,
    softLabel,
    hardLimit: hard,
    hardSource,
    hardLabel,
    percent,
    breakdown: usage.breakdown,
    messageCount: usage.messageCount,
    warnings,
    compactionDetected: conversation.compactionDetected,
    warnThreshold: settings.warnThreshold,
    dangerThreshold: settings.dangerThreshold,
  };
}

function analyzeClaude(
  conversation: ImportedConversation,
  input: ImportAnalysisInput,
  settings: Settings,
): ImportAnalysisResult {
  const providerSettings = settings.providers.claude;
  const modelSlug = (input.modelSlug ?? conversation.modelSlug).trim();
  const windowInfo = resolveClaudeWindow(modelSlug);
  const modelWindow =
    input.modelWindow && input.modelWindow > 0
      ? input.modelWindow
      : (providerSettings.modelWindowOverride ?? windowInfo.window);
  const customHard =
    providerSettings.hardLimitMode === 'custom' &&
    providerSettings.hardLimitOverride &&
    providerSettings.hardLimitOverride > 0
      ? providerSettings.hardLimitOverride
      : null;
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

  const usage = computeUsage({
    apiMessages: conversation.messages,
    domMessages: [],
    overheadTokens: settings.overheadTokens,
    streaming: false,
  });
  const percent = hard > 0 ? (usage.used / hard) * 100 : 0;

  const warnings: string[] = [
    'Claude のモデルはエクスポートに含まれないため、選択したモデルで計算しています。',
    'Claude のトークン数は o200k による近似です（公式トークナイザではありません）。',
  ];
  if (!modelSlug) {
    warnings.push('モデルが選択されていません。モデル窓の上書き値を確認してください。');
  }
  if (conversation.compactionDetected) {
    warnings.push('会話に圧縮（compaction）の痕跡が含まれています。');
  }

  return {
    provider: 'claude',
    title: conversation.title,
    model: formatClaudeModelLabel(modelSlug) || modelSlug || 'Claude',
    modelSlug,
    used: usage.used,
    softLimit: soft,
    softLabel: `モデル上限の${reserve}%（圧縮開始の推定）`,
    hardLimit: hard,
    hardSource,
    hardLabel,
    percent,
    breakdown: usage.breakdown,
    messageCount: usage.messageCount,
    warnings,
    compactionDetected: conversation.compactionDetected,
    warnThreshold: settings.warnThreshold,
    dangerThreshold: settings.dangerThreshold,
  };
}

export function analyzeImportedConversation(
  conversation: ImportedConversation,
  input: ImportAnalysisInput,
  settings: Settings,
): ImportAnalysisResult {
  return input.provider === 'claude'
    ? analyzeClaude(conversation, input, settings)
    : analyzeChatGpt(conversation, input, settings);
}
