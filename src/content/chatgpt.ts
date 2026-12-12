import type { ConversationMessage, LimitHint, Role } from '../shared/types';
import { looksLikeReasoningModel, type Plan } from '../shared/limits';

const SESSION_ENDPOINT = '/api/auth/session';
const CONVERSATION_ENDPOINT = '/backend-api/conversation';
const ACCOUNTS_CHECK_ENDPOINT = '/backend-api/accounts/check/v4-2023-04-27';

const TOKEN_TTL_MS = 5 * 60_000;

export interface ModelInfo {
  slug: string;
  label: string;
  reasoning: boolean;
}

interface ApiNode {
  id?: string;
  parent?: string | null;
  message?: {
    author?: { role?: string };
    content?: unknown;
    metadata?: Record<string, unknown>;
  };
}

interface ConversationPayload {
  mapping?: Record<string, ApiNode>;
  current_node?: string | null;
  default_model_slug?: string;
  model_slug?: string;
  resolved_model_slug?: string;
  model?: unknown;
  metadata?: Record<string, unknown>;
}

export interface ConversationData {
  messages: ConversationMessage[];
  /** Best single slug for display (usually the model the user selected). */
  modelSlug: string;
  /** All model slugs found in the payload, joined for limit detection. */
  modelHints: string;
  /** Interesting limit/context/compaction fields found in the payload. */
  limitHints: LimitHint[];
  compactionDetected: boolean;
}

export function getConversationId(): string | null {
  const match = location.pathname.match(/\/c\/([A-Za-z0-9_-]+)/);
  return match ? match[1] ?? null : null;
}

export function isChatSurface(): boolean {
  const path = location.pathname;
  if (path.startsWith('/settings') || path.startsWith('/auth')) return false;
  if (path.startsWith('/gpts') || path.startsWith('/explore')) return false;
  return true;
}

function readElementLabel(element: Element | null): string {
  if (!element) return '';
  const text = (element.textContent || (element as HTMLElement).innerText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text) return text.split('·')[0]?.trim() ?? '';
  return (element.getAttribute('aria-label') || element.getAttribute('title') || '').trim();
}

function looksLikeModelLabel(text: string): boolean {
  if (!text || text.length > 60) return false;
  return /(gpt[-\s]?\d|astra|sol|luna|terra|o[134]\b|thinking)/i.test(text);
}

export function getModelInfo(): ModelInfo {
  const slugNodes = document.querySelectorAll<HTMLElement>(
    '[data-message-author-role="assistant"][data-message-model-slug], [data-model-slug]',
  );
  const last = slugNodes[slugNodes.length - 1];
  const slug =
    last?.getAttribute('data-message-model-slug')?.trim() ??
    last?.getAttribute('data-model-slug')?.trim() ??
    '';

  let label = '';
  const picker = document.querySelector<HTMLElement>(
    '[data-testid="model-switcher-dropdown-button"], [data-testid="model-switcher"], ' +
      '[data-testid*="model-switcher"], [data-testid*="model-picker"], ' +
      '[data-testid*="model-selector"]',
  );
  label = readElementLabel(picker);

  // The model picker markup changes regularly. Fall back to any menu button
  // near the composer that carries a model-like label.
  if (!looksLikeModelLabel(label)) {
    label = '';
    const candidates = document.querySelectorAll<HTMLElement>(
      '[data-testid*="model"], [aria-label*="model" i], ' +
        'button[aria-haspopup], [role="button"][aria-haspopup], ' +
        'button[aria-expanded], form button, [data-testid*="composer"] button',
    );
    // The model picker sits near the composer, so scan from the end and stop
    // at the first (last-in-DOM) match instead of reading every button.
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const text = readElementLabel(candidates[i]);
      if (looksLikeModelLabel(text)) {
        label = text;
        break;
      }
    }
  }

  const reasoning = looksLikeReasoningModel(`${slug} ${label}`);
  return { slug, label: label || slug, reasoning };
}

export function isStreaming(): boolean {
  return Boolean(
    document.querySelector(
      '[data-testid="stop-button"], [data-testid="stop-generating-button"], ' +
        'button[aria-label="Stop streaming"], button[aria-label*="Stop generating"], ' +
        'button[aria-label*="停止"]',
    ),
  );
}

function normalizeRole(role: string | undefined): Role {
  switch ((role ?? '').toLowerCase()) {
    case 'user':
      return 'user';
    case 'assistant':
      return 'assistant';
    case 'system':
      return 'system';
    case 'tool':
    case 'function':
      return 'tool';
    default:
      return 'unknown';
  }
}

function extractDomText(node: HTMLElement, role: Role): string {
  const selectors =
    role === 'assistant'
      ? ['.markdown', '[data-testid="assistant-message"]']
      : role === 'user'
        ? ['[data-testid="user-message"]', '.whitespace-pre-wrap']
        : [];

  for (const selector of selectors) {
    const elements = node.querySelectorAll<HTMLElement>(selector);
    if (elements.length > 0) {
      return Array.from(elements)
        .map((element) => element.innerText ?? '')
        .join('\n\n')
        .trim();
    }
  }

  return (node.innerText ?? '').trim();
}

function countDomImages(node: HTMLElement): number {
  let images = 0;
  for (const image of node.querySelectorAll('img')) {
    if (image.closest('button')) continue;
    images += 1;
    if (images >= 50) break;
  }
  return images;
}

/**
 * Fallback extraction straight from the rendered conversation. It cannot see
 * hidden system/tool messages, which is why the API payload is preferred.
 */
export function countDomMessages(): number {
  const root = document.querySelector('main') ?? document.body;
  if (!root) return 0;

  let count = 0;
  for (const node of root.querySelectorAll<HTMLElement>('[data-message-author-role]')) {
    if (!node.parentElement?.closest('[data-message-author-role]')) count += 1;
  }
  return count;
}

export function getDomMessages(): ConversationMessage[] {
  const root = document.querySelector('main') ?? document.body;
  if (!root) return [];

  const nodes = root.querySelectorAll<HTMLElement>('[data-message-author-role]');
  const messages: ConversationMessage[] = [];
  let index = 0;

  for (const node of nodes) {
    // Only take the outermost message container.
    if (node.parentElement?.closest('[data-message-author-role]')) continue;

    const role = normalizeRole(node.getAttribute('data-message-author-role') ?? undefined);
    const text = extractDomText(node, role);
    const images = countDomImages(node);
    if (!text && images === 0) continue;

    messages.push({
      id: node.getAttribute('data-message-id') || `dom-${index}`,
      role,
      text,
      images,
    });
    index += 1;
  }

  return messages;
}

const REQUEST_TIMEOUT_MS = 6000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') {
      throw new Error('API取得がタイムアウトしました');
    }
    throw cause;
  } finally {
    window.clearTimeout(timer);
  }
}

let tokenCache: { value: string; at: number } | null = null;

async function getAccessToken(force = false): Promise<string> {
  if (!force && tokenCache && Date.now() - tokenCache.at < TOKEN_TTL_MS) {
    return tokenCache.value;
  }

  const response = await fetchWithTimeout(SESSION_ENDPOINT, {
    credentials: 'include',
    cache: 'no-store',
    headers: { accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`セッション取得に失敗しました (${response.status})`);
  }

  const data = (await response.json()) as { accessToken?: string };
  if (!data.accessToken) {
    throw new Error('ログインセッションが見つかりません');
  }

  tokenCache = { value: data.accessToken, at: Date.now() };
  return data.accessToken;
}

/**
 * Fetch an authenticated same-origin backend-api endpoint. Used by the model
 * catalog probe and keeps the token refresh logic in one place.
 */
export async function apiGet(path: string): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const token = await getAccessToken(attempt > 0);
      const response = await fetchWithTimeout(path, {
        credentials: 'include',
        cache: 'no-store',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
        },
      });
      if (response.status === 401 && attempt === 0) {
        tokenCache = null;
        continue;
      }
      return response;
    } catch (cause) {
      lastError = cause;
      if (attempt === 0) continue;
      throw cause;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('API取得に失敗しました');
}

export async function fetchConversation(conversationId: string): Promise<ConversationData> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getAccessToken(attempt > 0);
    const response = await fetchWithTimeout(
      `${CONVERSATION_ENDPOINT}/${encodeURIComponent(conversationId)}`,
      {
        credentials: 'include',
        cache: 'no-store',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
        },
      },
    );

    if (response.status === 401 && attempt === 0) {
      tokenCache = null;
      continue;
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('認証エラー（ChatGPTを再読み込みしてください）');
    }
    if (response.status === 404) {
      throw new Error('会話が見つかりません');
    }
    if (!response.ok) {
      throw new Error(`会話APIエラー (${response.status})`);
    }

    const payload: unknown = await response.json();
    const limitHints = scanLimitHints(payload);
    return {
      messages: parseConversation(payload),
      ...extractConversationModel(payload),
      limitHints,
      compactionDetected: detectCompaction(payload, limitHints),
    };
  }

  throw new Error('認証に失敗しました');
}

export function extractApiContent(content: unknown): { text: string; images: number } {
  let text = '';
  let images = 0;

  const visit = (value: unknown, depth: number): void => {
    if (depth > 8 || value === null || value === undefined) return;

    if (typeof value === 'string') {
      text += value;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (typeof value !== 'object') return;

    const record = value as Record<string, unknown>;
    const contentType = typeof record.content_type === 'string' ? record.content_type : '';
    if (
      contentType === 'image_asset_pointer' ||
      contentType === 'image' ||
      contentType === 'video_asset_pointer'
    ) {
      images += 1;
    }

    if (typeof record.text === 'string') text += record.text;
    if (Array.isArray(record.parts)) visit(record.parts, depth + 1);
  };

  visit(content, 0);
  return { text, images };
}

export function normalizePlanValue(value: unknown): Plan | null {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!raw) return null;
  if (raw.includes('enterprise') || raw.includes('edu')) return 'enterprise';
  if (raw.includes('team') || raw.includes('business')) return 'business';
  if (raw.includes('pro') && !raw.includes('plus')) return 'pro';
  if (raw.includes('plus')) return 'plus';
  if (raw === 'go' || raw.startsWith('go_')) return 'go';
  if (raw.includes('free')) return 'free';
  return null;
}

export function parseAccountPlan(payload: unknown): Plan | null {
  const accounts = (payload as { accounts?: Record<string, unknown> } | null)?.accounts;
  if (!accounts || typeof accounts !== 'object') return null;

  const candidates: unknown[] = [];
  if (accounts.default) candidates.push(accounts.default);
  for (const [key, value] of Object.entries(accounts)) {
    if (key !== 'default') candidates.push(value);
  }

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const entry = candidate as {
      account?: { plan_type?: unknown };
      entitlement?: { subscription_plan?: unknown };
    };
    const plan =
      normalizePlanValue(entry.entitlement?.subscription_plan) ??
      normalizePlanValue(entry.account?.plan_type);
    if (plan) return plan;
  }

  return null;
}

let planCache: { plan: Plan | null; at: number } | null = null;
const PLAN_TTL_MS = 10 * 60_000;

export async function fetchAccountPlan(force = false): Promise<Plan | null> {
  if (!force && planCache && Date.now() - planCache.at < PLAN_TTL_MS) {
    return planCache.plan;
  }

  const token = await getAccessToken();
  const url = `${ACCOUNTS_CHECK_ENDPOINT}?timezone_offset_min=${-new Date().getTimezoneOffset()}`;
  const response = await fetchWithTimeout(url, {
    credentials: 'include',
    cache: 'no-store',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(`プラン取得に失敗しました (${response.status})`);
  }

  const plan = parseAccountPlan(await response.json());
  planCache = { plan, at: Date.now() };
  return plan;
}

function collectChain(payload: unknown): { root: ConversationPayload; chain: ApiNode[] } {
  const root = (payload ?? {}) as ConversationPayload;
  const mapping = root.mapping;
  if (!mapping || typeof mapping !== 'object') return { root, chain: [] };

  let startId = root.current_node ?? null;
  if (!startId || !mapping[startId]) {
    // Fall back to a leaf node when current_node is missing.
    const parents = new Set<string>();
    for (const key of Object.keys(mapping)) {
      const parent = mapping[key]?.parent;
      if (parent) parents.add(parent);
    }
    const leaves = Object.keys(mapping).filter((key) => !parents.has(key));
    startId = leaves[leaves.length - 1] ?? null;
  }
  if (!startId) return { root, chain: [] };

  const chain: ApiNode[] = [];
  const seen = new Set<string>();
  let cursor: string | null = startId;

  while (cursor && mapping[cursor] && !seen.has(cursor)) {
    seen.add(cursor);
    const node: ApiNode = mapping[cursor]!;
    chain.push(node);
    cursor = node.parent ?? null;
  }
  chain.reverse();

  return { root, chain };
}

export function parseConversation(payload: unknown): ConversationMessage[] {
  const { chain } = collectChain(payload);
  const messages: ConversationMessage[] = [];
  let index = 0;

  for (const node of chain) {
    const message = node.message;
    if (!message) continue;

    const role = normalizeRole(message.author?.role);
    const { text, images } = extractApiContent(message.content);
    const trimmed = text.trim();
    if (!trimmed && images === 0) continue;

    messages.push({
      id: node.id || `api-${index}`,
      role,
      text: trimmed,
      images,
    });
    index += 1;
  }

  return messages;
}

/**
 * The web UI hides the selected model from the DOM in some rollouts, but the
 * conversation payload carries it in `default_model_slug` /
 * `resolved_model_slug` / per-message metadata.
 */
export function extractConversationModel(payload: unknown): {
  modelSlug: string;
  modelHints: string;
} {
  const { root, chain } = collectChain(payload);
  const hints: string[] = [];
  const push = (value: unknown): void => {
    if (typeof value === 'string' && value.trim()) hints.push(value.trim());
  };

  push(root.default_model_slug);
  push(root.model_slug);
  push(root.resolved_model_slug);
  push(root.model);
  push(root.metadata?.model_slug);
  push(root.metadata?.resolved_model_slug);
  push(root.metadata?.default_model_slug);

  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const metadata = chain[i]?.message?.metadata;
    if (!metadata) continue;
    push(metadata.model_slug);
    push(metadata.resolved_model_slug);
    push(metadata.default_model_slug);
  }

  const unique = [...new Set(hints)];
  const primary =
    (typeof root.default_model_slug === 'string' ? root.default_model_slug.trim() : '') ||
    (typeof root.model_slug === 'string' ? root.model_slug.trim() : '') ||
    unique[0] ||
    '';

  return { modelSlug: primary, modelHints: unique.join(' ') };
}

const LIMIT_KEY_PATTERN = /(context|token|limit|compact|truncat|window|max|length)/i;

function primitiveText(value: unknown): string | null {
  if (typeof value === 'string') {
    return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return null;
}

function walkLimitFields(
  value: unknown,
  prefix: string,
  depth: number,
  out: LimitHint[],
): void {
  if (depth > 3 || value === null || typeof value !== 'object') return;

  if (Array.isArray(value)) {
    if (value.length <= 5) {
      value.forEach((item, index) =>
        walkLimitFields(item, `${prefix}[${index}]`, depth + 1, out),
      );
    }
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const text = primitiveText(child);
    if (text !== null && LIMIT_KEY_PATTERN.test(key)) {
      out.push({ key: path, value: text });
    }
    if (
      child &&
      typeof child === 'object' &&
      (key === 'metadata' || LIMIT_KEY_PATTERN.test(key))
    ) {
      walkLimitFields(child, path, depth + 1, out);
    }
  }
}

/**
 * Collect context/token/limit/compaction-related fields without walking the
 * (potentially huge) message contents. Used by the debug probe.
 */
export function scanLimitHints(payload: unknown): LimitHint[] {
  const out: LimitHint[] = [];
  walkLimitFields(payload, '', 0, out);

  const { chain } = collectChain(payload);
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const metadata = chain[i]?.message?.metadata;
    if (metadata) walkLimitFields(metadata, 'message.metadata', 0, out);
  }

  const seen = new Set<string>();
  return out
    .filter((hint) => {
      const signature = `${hint.key}=${hint.value}`;
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    })
    .slice(0, 60);
}

export function detectCompaction(payload: unknown, hints: LimitHint[]): boolean {
  const { chain } = collectChain(payload);
  for (const node of chain) {
    const content = node.message?.content;
    if (!content || typeof content !== 'object') continue;
    const type = String((content as Record<string, unknown>).content_type ?? '');
    if (/compact|summar/i.test(type)) return true;
  }

  return hints.some(
    (hint) =>
      /(compaction|compacted|summary|summarized|truncated|truncation)/i.test(hint.key) &&
      !/(limit|token|window)/i.test(hint.key),
  );
}
