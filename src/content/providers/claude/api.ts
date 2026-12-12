const REQUEST_TIMEOUT_MS = 6000;
const ORG_TTL_MS = 10 * 60_000;

export interface ClaudeContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  input?: unknown;
  content?: unknown;
  display_content?: unknown;
  [key: string]: unknown;
}

export interface ClaudeApiMessage {
  uuid?: string;
  parent_message_uuid?: string | null;
  sender?: string;
  text?: string;
  content?: ClaudeContentBlock[];
  attachments?: unknown[];
  files?: unknown[];
  compaction_summary?: unknown;
  truncated?: boolean;
  [key: string]: unknown;
}

export interface ClaudeConversationPayload {
  uuid?: string;
  model?: string;
  current_leaf_message_uuid?: string | null;
  chat_messages?: ClaudeApiMessage[];
  [key: string]: unknown;
}

export interface ParsedClaudeConversation {
  messages: Array<{
    id: string;
    role: 'user' | 'assistant' | 'system' | 'tool' | 'unknown';
    text: string;
    images: number;
  }>;
  modelSlug: string;
  modelHints: string;
  limitHints: Array<{ key: string; value: string }>;
  compactionDetected: boolean;
}

let orgCache: { id: string; at: number } | null = null;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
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

function collectToolResultText(value: unknown, parts: string[], depth = 0): void {
  if (depth > 6 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    parts.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectToolResultText(item, parts, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;

  const record = value as Record<string, unknown>;
  if (typeof record.text === 'string') parts.push(record.text);
  if (typeof record.title === 'string') parts.push(record.title);
  if (typeof record.url === 'string') parts.push(record.url);
  if (record.content) collectToolResultText(record.content, parts, depth + 1);
  if (record.display_content) collectToolResultText(record.display_content, parts, depth + 1);
}

function extractClaudeContent(message: ClaudeApiMessage): { text: string; images: number } {
  const parts: string[] = [];
  let images = 0;

  for (const block of message.content ?? []) {
    if (!block || typeof block !== 'object') continue;
    switch (block.type) {
      case 'text':
        if (typeof block.text === 'string') parts.push(block.text);
        break;
      case 'tool_use':
        if (block.input !== undefined) {
          try {
            parts.push(JSON.stringify(block.input));
          } catch {
            // Ignore non-serializable tool input.
          }
        }
        break;
      case 'tool_result':
        collectToolResultText(block.content, parts);
        collectToolResultText(block.display_content, parts);
        break;
      case 'image':
      case 'image_asset_pointer':
        images += 1;
        break;
      case 'thinking':
        // Extended thinking is not normally replayed into later turns.
        break;
      default:
        break;
    }
  }

  if (parts.length === 0 && typeof message.text === 'string') {
    parts.push(message.text);
  }

  for (const file of [...(message.attachments ?? []), ...(message.files ?? [])]) {
    if (!file || typeof file !== 'object') continue;
    const record = file as Record<string, unknown>;
    if (record.is_image === true || record.file_kind === 'image' || record.type === 'image') {
      images += 1;
    }
  }

  return { text: parts.join('\n\n').trim(), images };
}

function activeBranch(payload: ClaudeConversationPayload): ClaudeApiMessage[] {
  const all = payload.chat_messages ?? [];
  if (all.length === 0) return [];

  const byId = new Map<string, ClaudeApiMessage>();
  for (const message of all) {
    if (message.uuid) byId.set(message.uuid, message);
  }

  const leaf = payload.current_leaf_message_uuid;
  if (!leaf || !byId.has(leaf)) return all;

  const chain: ClaudeApiMessage[] = [];
  const seen = new Set<string>();
  let cursor: string | null | undefined = leaf;
  while (cursor && byId.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    const message = byId.get(cursor) as ClaudeApiMessage;
    chain.push(message);
    cursor = message.parent_message_uuid;
  }
  return chain.reverse();
}

function scanLimitHints(payload: ClaudeConversationPayload): {
  hints: Array<{ key: string; value: string }>;
  compaction: boolean;
} {
  const hints: Array<{ key: string; value: string }> = [];
  const interesting = /(context|token|limit|compact|truncat|window|max|length)/i;
  let compaction = false;

  for (const [key, value] of Object.entries(payload)) {
    if (!interesting.test(key)) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      hints.push({ key, value: String(value).slice(0, 300) });
    }
  }

  for (const message of payload.chat_messages ?? []) {
    if (message.compaction_summary) {
      compaction = true;
      hints.push({ key: 'message.compaction_summary', value: 'present' });
    }
    if (message.truncated === true) {
      hints.push({ key: 'message.truncated', value: 'true' });
    }
    for (const block of message.content ?? []) {
      if (typeof block.type === 'string' && /compact|summar/i.test(block.type)) {
        compaction = true;
      }
    }
  }

  return { hints: hints.slice(0, 60), compaction };
}

export function parseClaudeConversation(
  payload: ClaudeConversationPayload,
): ParsedClaudeConversation {
  const ordered = activeBranch(payload);
  const { hints, compaction } = scanLimitHints(payload);
  const modelSlug = typeof payload.model === 'string' ? payload.model : '';
  const messages: ParsedClaudeConversation['messages'] = [];

  let index = 0;
  for (const message of ordered) {
    const sender = (message.sender ?? '').toLowerCase();
    const role =
      sender === 'human'
        ? ('user' as const)
        : sender === 'assistant'
          ? ('assistant' as const)
          : ('unknown' as const);
    const { text, images } = extractClaudeContent(message);
    if (!text && images === 0) continue;

    messages.push({
      id: message.uuid || `claude-${index}`,
      role,
      text,
      images,
    });
    index += 1;
  }

  return {
    messages,
    modelSlug,
    modelHints: modelSlug,
    limitHints: hints,
    compactionDetected: compaction,
  };
}
