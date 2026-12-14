import {
  API_CALL_STATS_KEY,
  type ApiCallKind,
  type ApiCallStats,
  addApiCall,
  classifyApiPath,
  emptyApiCallStats,
  normalizeApiCallStats,
  todayApiCalls,
} from '../shared/api-stats';

const PERSIST_DELAY_MS = 800;

export interface ApiCallSnapshot {
  pageTotal: number;
  pageByKind: Record<ApiCallKind, number>;
  total: number;
  today: number;
  byKind: Record<ApiCallKind, number>;
  firstAt: number;
}

interface PendingCall {
  kind: ApiCallKind;
  at: number;
}

let stats: ApiCallStats = emptyApiCallStats();
let pageTotal = 0;
const pageByKind = emptyApiCallStats().byKind;
let pending: PendingCall[] = [];
let persistTimer: number | null = null;
let persisting = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getApiCallSnapshot(at = Date.now()): ApiCallSnapshot {
  return {
    pageTotal,
    pageByKind: { ...pageByKind },
    total: stats.total,
    today: todayApiCalls(stats, at),
    byKind: { ...stats.byKind },
    firstAt: stats.firstAt,
  };
}

export function subscribeApiCalls(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function initApiCallStats(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get(API_CALL_STATS_KEY);
    stats = normalizeApiCallStats(stored[API_CALL_STATS_KEY]);
  } catch {
    stats = emptyApiCallStats();
  }
  emit();
}

function persistSoon(): void {
  if (persistTimer !== null || persisting) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    void persistNow();
  }, PERSIST_DELAY_MS);
}

async function persistNow(): Promise<void> {
  if (persisting || pending.length === 0) return;
  persisting = true;
  const batch = pending;
  pending = [];

  try {
    // Read-modify-write so calls from another tab are not overwritten by this
    // page's total. No URL or request data is stored, only aggregate counts.
    const stored = await chrome.storage.local.get(API_CALL_STATS_KEY);
    let latest = normalizeApiCallStats(stored[API_CALL_STATS_KEY]);
    for (const call of batch) latest = addApiCall(latest, call.kind, call.at);

    await chrome.storage.local.set({ [API_CALL_STATS_KEY]: latest });

    // Keep any calls recorded while the read/write above was in flight.
    let view = latest;
    for (const call of pending) view = addApiCall(view, call.kind, call.at);
    stats = view;
    emit();
  } catch {
    pending = [...batch, ...pending];
  } finally {
    persisting = false;
    if (pending.length > 0) persistSoon();
  }
}

export function recordApiCall(kind: ApiCallKind): void {
  const at = Date.now();
  stats = addApiCall(stats, kind, at);
  pageTotal += 1;
  pageByKind[kind] += 1;
  pending.push({ kind, at });
  persistSoon();
  emit();
}

export function recordApiCallForUrl(url: string): void {
  recordApiCall(classifyApiPath(url));
}
