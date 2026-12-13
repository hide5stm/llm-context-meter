import type { Plan } from '../../../shared/limits';
import type { ConversationMessage, LimitHint, Role } from '../../../shared/types';

export interface ApiNode {
  id?: string;
  parent?: string | null;
  message?: {
    author?: { role?: string };
    content?: unknown;
    metadata?: Record<string, unknown>;
  };
}

export interface ConversationPayload {
  mapping?: Record<string, ApiNode>;
  current_node?: string | null;
  default_model_slug?: string;
  model_slug?: string;
  resolved_model_slug?: string;
  model?: unknown;
  metadata?: Record<string, unknown>;
}

export function normalizeRole(role: string | undefined): Role {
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

function walkLimitFields(value: unknown, prefix: string, depth: number, out: LimitHint[]): void {
  if (depth > 3 || value === null || typeof value !== 'object') return;

  if (Array.isArray(value)) {
    if (value.length <= 5) {
      value.forEach((item, index) => {
        walkLimitFields(item, `${prefix}[${index}]`, depth + 1, out);
      });
    }
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    const text = primitiveText(child);
    if (text !== null && LIMIT_KEY_PATTERN.test(key)) {
      out.push({ key: path, value: text });
    }
    if (child && typeof child === 'object' && (key === 'metadata' || LIMIT_KEY_PATTERN.test(key))) {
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
