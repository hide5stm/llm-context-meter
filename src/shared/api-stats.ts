export const API_CALL_STATS_KEY = 'apiCallStats';

export const API_CALL_KINDS = [
  'conversation',
  'session',
  'plan',
  'catalog',
  'organization',
  'other',
] as const;

export type ApiCallKind = (typeof API_CALL_KINDS)[number];

export interface ApiCallStats {
  total: number;
  byKind: Record<ApiCallKind, number>;
  /** Local-date key (YYYY-MM-DD) → call count. Pruned to a short recent window. */
  days: Record<string, number>;
  firstAt: number;
  updatedAt: number;
}

const KEEP_DAYS = 14;
const DAY_MS = 24 * 60 * 60_000;

function emptyByKind(): Record<ApiCallKind, number> {
  return {
    conversation: 0,
    session: 0,
    plan: 0,
    catalog: 0,
    organization: 0,
    other: 0,
  };
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function emptyApiCallStats(): ApiCallStats {
  return {
    total: 0,
    byKind: emptyByKind(),
    days: {},
    firstAt: 0,
    updatedAt: 0,
  };
}

export function localDateKey(at = Date.now()): string {
  const date = new Date(at);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function normalizeApiCallStats(raw: unknown): ApiCallStats {
  if (!raw || typeof raw !== 'object') return emptyApiCallStats();
  const input = raw as Partial<ApiCallStats>;
  const byKind = emptyByKind();
  if (input.byKind && typeof input.byKind === 'object') {
    for (const kind of API_CALL_KINDS) {
      byKind[kind] = nonNegativeInteger(input.byKind[kind]);
    }
  }

  const days: Record<string, number> = {};
  if (input.days && typeof input.days === 'object') {
    for (const [key, value] of Object.entries(input.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
      const count = nonNegativeInteger(value);
      if (count > 0) days[key] = count;
    }
  }

  return {
    total: nonNegativeInteger(input.total),
    byKind,
    days,
    firstAt: nonNegativeInteger(input.firstAt),
    updatedAt: nonNegativeInteger(input.updatedAt),
  };
}

function pruneDays(days: Record<string, number>, at: number): Record<string, number> {
  const cutoff = localDateKey(at - (KEEP_DAYS - 1) * DAY_MS);
  const pruned: Record<string, number> = {};
  for (const [key, value] of Object.entries(days)) {
    if (key >= cutoff && value > 0) pruned[key] = value;
  }
  return pruned;
}

export function addApiCall(stats: ApiCallStats, kind: ApiCallKind, at = Date.now()): ApiCallStats {
  const key = localDateKey(at);
  const days = { ...stats.days, [key]: (stats.days[key] ?? 0) + 1 };

  return {
    total: stats.total + 1,
    byKind: { ...stats.byKind, [kind]: stats.byKind[kind] + 1 },
    days: pruneDays(days, at),
    firstAt: stats.firstAt > 0 ? stats.firstAt : at,
    updatedAt: at,
  };
}

export function todayApiCalls(stats: ApiCallStats, at = Date.now()): number {
  return stats.days[localDateKey(at)] ?? 0;
}

/**
 * Counts only the extension's own live-meter endpoints. Importer and other
 * non-API work never reaches this function.
 */
export function classifyApiPath(url: string): ApiCallKind {
  if (url.includes('/api/auth/session')) return 'session';
  if (url.includes('/backend-api/conversation/') || url.includes('/chat_conversations/')) {
    return 'conversation';
  }
  if (url.includes('/accounts/check')) return 'plan';
  if (url.includes('/backend-api/models')) return 'catalog';
  if (url.includes('/api/organizations')) return 'organization';
  return 'other';
}
