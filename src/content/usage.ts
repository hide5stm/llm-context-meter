import type { ConversationMessage, Role } from '../shared/types';
import { countMessage } from './counter';

const VISIBLE_ROLES: ReadonlySet<Role> = new Set<Role>(['user', 'assistant']);

const ROLE_LABELS: Record<string, string> = {
  user: 'ユーザー',
  assistant: 'アシスタント',
  system: 'システム',
  tool: 'ツール',
  hidden: 'システム/ツール（推定）',
  overhead: '補正',
};

export interface UsageInput {
  apiMessages: ConversationMessage[] | null;
  domMessages: ConversationMessage[];
  overheadTokens: number;
  streaming: boolean;
}

export interface UsageResult {
  used: number;
  source: 'api' | 'dom';
  hiddenTokens: number;
  messageCount: number;
  breakdown: Array<{ label: string; tokens: number }>;
}

function isVisible(message: ConversationMessage): boolean {
  return VISIBLE_ROLES.has(message.role);
}

function addBreakdown(
  map: Map<string, number>,
  key: string,
  tokens: number,
): void {
  if (tokens <= 0) return;
  map.set(key, (map.get(key) ?? 0) + tokens);
}

export function computeUsage(input: UsageInput): UsageResult {
  const api = input.apiMessages ?? [];
  const visibleDom = input.domMessages.filter(isVisible);
  const overhead = Math.max(0, Math.round(input.overheadTokens));

  let apiTotal = 0;
  let apiVisibleTotal = 0;
  let apiVisibleCount = 0;
  const apiByRole = new Map<string, number>();

  for (const message of api) {
    const tokens = countMessage(message);
    apiTotal += tokens;
    addBreakdown(apiByRole, message.role, tokens);
    if (isVisible(message)) {
      apiVisibleTotal += tokens;
      apiVisibleCount += 1;
    }
  }

  const hiddenTokens = Math.max(0, apiTotal - apiVisibleTotal);

  let domVisibleTotal = 0;
  const domByRole = new Map<string, number>();
  for (const message of visibleDom) {
    const tokens = countMessage(message);
    domVisibleTotal += tokens;
    addBreakdown(domByRole, message.role, tokens);
  }

  const hasApi = api.length > 0;
  // The API response can lag behind the DOM while an answer is streaming, or
  // briefly after it finishes. In that case the DOM is the fresher source and
  // hidden system/tool tokens are taken from the last API payload.
  const preferDom =
    visibleDom.length > 0 && (input.streaming || visibleDom.length > apiVisibleCount);

  let used = 0;
  let source: 'api' | 'dom' = 'dom';
  let messageCount = 0;
  const breakdownMap = new Map<string, number>();

  if (hasApi && !preferDom) {
    used = apiTotal;
    source = 'api';
    messageCount = api.length;
    for (const [key, tokens] of apiByRole) addBreakdown(breakdownMap, key, tokens);
  } else if (hasApi) {
    // Use the DOM estimate when it is fresher/larger, but never fall below the
    // last API total. This protects against virtualized message lists where
    // the DOM only contains a subset of the conversation.
    const domEstimate = domVisibleTotal + hiddenTokens;
    if (apiTotal > domEstimate) {
      used = apiTotal;
      source = 'api';
      messageCount = api.length;
      for (const [key, tokens] of apiByRole) addBreakdown(breakdownMap, key, tokens);
    } else {
      used = domEstimate;
      source = 'dom';
      messageCount = visibleDom.length;
      for (const [key, tokens] of domByRole) addBreakdown(breakdownMap, key, tokens);
      addBreakdown(breakdownMap, 'hidden', hiddenTokens);
    }
  } else {
    used = domVisibleTotal;
    source = 'dom';
    messageCount = visibleDom.length;
    for (const [key, tokens] of domByRole) addBreakdown(breakdownMap, key, tokens);
  }

  if (used === 0 && messageCount === 0) {
    return { used: 0, source: 'dom', hiddenTokens, messageCount: 0, breakdown: [] };
  }

  used += overhead;
  addBreakdown(breakdownMap, 'overhead', overhead);

  const order = ['user', 'assistant', 'system', 'tool', 'hidden', 'overhead'];
  const breakdown = [...breakdownMap.entries()]
    .sort((a, b) => {
      const ai = order.indexOf(a[0]);
      const bi = order.indexOf(b[0]);
      return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    })
    .map(([key, tokens]) => ({ label: ROLE_LABELS[key] ?? key, tokens }));

  return { used, source, hiddenTokens, messageCount, breakdown };
}
