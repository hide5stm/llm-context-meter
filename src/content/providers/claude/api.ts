import { recordApiCallForUrl } from '../../api-call-stats';
import {
  type ClaudeConversationPayload,
  type ParsedClaudeConversation,
  parseClaudeConversation,
} from './parse';

export type {
  ClaudeApiMessage,
  ClaudeContentBlock,
  ClaudeConversationPayload,
  ParsedClaudeConversation,
} from './parse';
export { parseClaudeConversation } from './parse';

const REQUEST_TIMEOUT_MS = 6000;
const ORG_TTL_MS = 10 * 60_000;

let orgCache: { id: string; at: number } | null = null;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  recordApiCallForUrl(url);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') {
      throw new Error('Claude API がタイムアウトしました');
    }
    throw cause;
  } finally {
    window.clearTimeout(timer);
  }
}

export function getConversationId(): string | null {
  const match = location.pathname.match(/\/chat\/([0-9a-f-]+)/i);
  return match ? (match[1] ?? null) : null;
}

export function isChatSurface(): boolean {
  const path = location.pathname;
  if (path.startsWith('/settings') || path.startsWith('/login') || path.startsWith('/share/')) {
    return false;
  }
  return path === '/new' || path.startsWith('/chat/') || path.startsWith('/project/');
}

async function getOrganizationId(): Promise<string> {
  if (orgCache && Date.now() - orgCache.at < ORG_TTL_MS) return orgCache.id;

  const response = await fetchWithTimeout('/api/organizations', {
    credentials: 'include',
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Claude 組織情報の取得に失敗しました (${response.status})`);
  }

  const payload: unknown = await response.json();
  const organizations = Array.isArray(payload) ? payload : [];
  const first = organizations.find(
    (item): item is { uuid: string } =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as { uuid?: unknown }).uuid === 'string',
  );

  if (!first) throw new Error('Claude 組織IDが見つかりません');
  orgCache = { id: first.uuid, at: Date.now() };
  return first.uuid;
}

export async function fetchConversation(conversationId: string): Promise<ParsedClaudeConversation> {
  const orgId = await getOrganizationId();
  const url =
    `/api/organizations/${orgId}/chat_conversations/${encodeURIComponent(conversationId)}` +
    '?tree=True&rendering_mode=messages&render_all_tools=true';

  const response = await fetchWithTimeout(url, {
    credentials: 'include',
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });

  if (response.status === 401 || response.status === 403) {
    throw new Error('Claude の認証エラー（再読み込みしてください）');
  }
  if (response.status === 404) {
    throw new Error('Claude の会話が見つかりません');
  }
  if (!response.ok) {
    throw new Error(`Claude API エラー (${response.status})`);
  }

  const payload = (await response.json()) as ClaudeConversationPayload;
  return parseClaudeConversation(payload);
}
