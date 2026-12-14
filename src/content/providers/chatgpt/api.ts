import { looksLikeReasoningModel, type Plan } from '../../../shared/limits';
import type { ConversationMessage, Role } from '../../../shared/types';
import { recordApiCallForUrl } from '../../api-call-stats';
import type { ProviderConversationData } from '../types';
import {
  detectCompaction,
  extractConversationModel,
  normalizeRole,
  parseAccountPlan,
  parseConversation,
  scanLimitHints,
} from './parse';

export {
  detectCompaction,
  extractApiContent,
  extractConversationModel,
  normalizePlanValue,
  parseAccountPlan,
  parseConversation,
  scanLimitHints,
} from './parse';

const SESSION_ENDPOINT = '/api/auth/session';
const CONVERSATION_ENDPOINT = '/backend-api/conversation';
const ACCOUNTS_CHECK_ENDPOINT = '/backend-api/accounts/check/v4-2023-04-27';

const TOKEN_TTL_MS = 30 * 60_000;

export interface ModelInfo {
  slug: string;
  label: string;
  reasoning: boolean;
}

export function getConversationId(): string | null {
  const match = location.pathname.match(/\/c\/([A-Za-z0-9_-]+)/);
  return match ? (match[1] ?? null) : null;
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

/** Count assistant messages only, without extracting their text. */
export function countDomAssistantMessages(): number {
  const root = document.querySelector('main') ?? document.body;
  if (!root) return 0;

  let count = 0;
  for (const node of root.querySelectorAll<HTMLElement>('[data-message-author-role]')) {
    if (node.parentElement?.closest('[data-message-author-role]')) continue;
    if (normalizeRole(node.getAttribute('data-message-author-role') ?? undefined) === 'assistant') {
      count += 1;
    }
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
  recordApiCallForUrl(url);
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

export async function fetchConversation(conversationId: string): Promise<ProviderConversationData> {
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
