import { apiGet } from './chatgpt';
import type { LimitHint, ProbeField, ProbeInfo } from '../shared/types';

const CATALOG_TTL_MS = 10 * 60_000;
const ENDPOINTS = [
  '/backend-api/models',
  '/backend-api/codex/models?client_version=99.0.0',
];
const INTERESTING_KEY = /(context|token|limit|compact|window|max|length|percent)/i;

let cache: { key: string; at: number; info: ProbeInfo } | null = null;
const inFlight = new Map<string, Promise<ProbeInfo>>();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readSlug(entry: Record<string, unknown>): string {
  const value = entry.slug ?? entry.id ?? entry.model ?? entry.name;
  return typeof value === 'string' ? value.trim() : '';
}

function familySlug(slug: string): string {
  return slug
    .toLowerCase()
    .replace(/[-_](thinking|instant|medium|high|extra|max|pro|low|xhigh)$/g, '');
}

function extractModels(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const record = asRecord(payload);
  if (!record) return [];
  for (const key of ['models', 'data', 'items']) {
    const value = record[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') return Object.values(value);
  }
  return [];
}

function findEntry(
  models: unknown[],
  modelSlug: string,
  modelHints: string,
): Record<string, unknown> | null {
  const candidates = models
    .map(asRecord)
    .filter((entry): entry is Record<string, unknown> => Boolean(entry));
  if (candidates.length === 0) return null;

  const wanted = [modelSlug, ...modelHints.split(/\s+/)]
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  for (const candidate of candidates) {
    const slug = readSlug(candidate).toLowerCase();
    if (slug && wanted.includes(slug)) return candidate;
  }

  const families = new Set(wanted.map(familySlug).filter(Boolean));
  for (const candidate of candidates) {
    const slug = readSlug(candidate).toLowerCase();
    if (slug && families.has(familySlug(slug))) return candidate;
  }

  for (const candidate of candidates) {
    const slug = readSlug(candidate).toLowerCase();
    if (slug && wanted.some((value) => value.startsWith(slug) || slug.startsWith(value))) {
      return candidate;
    }
  }

  return null;
}

function collectFields(
  value: unknown,
  prefix: string,
  depth: number,
  out: ProbeField[],
): void {
  if (depth > 4 || value === null || typeof value !== 'object' || out.length >= 100) return;

  if (Array.isArray(value)) {
    value.slice(0, 5).forEach((item, index) =>
      collectFields(item, `${prefix}[${index}]`, depth + 1, out),
    );
    return;
  }

  for (const [key, child] of Object.entries(value)) {
    if (child === null || child === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'string' || typeof child === 'number' || typeof child === 'boolean') {
      if (depth === 0 || INTERESTING_KEY.test(key)) {
        out.push({ key: path, value: String(child).slice(0, 300) });
      }
    } else if (typeof child === 'object') {
      if (depth === 0 || key === 'metadata' || INTERESTING_KEY.test(key)) {
        collectFields(child, path, depth + 1, out);
      }
    }
  }
}

export function probeModelCatalog(
  modelSlug: string,
  modelHints: string,
  hints: LimitHint[],
  force = false,
): Promise<ProbeInfo> {
  const key = `${modelSlug}|${modelHints}`;
  if (!force && cache && cache.key === key && Date.now() - cache.at < CATALOG_TTL_MS) {
    return Promise.resolve({ ...cache.info, hints });
  }

  const pending = inFlight.get(key);
  if (pending) {
    return pending.then((info) => ({ ...info, hints }));
  }

  const promise = runProbe(key, modelSlug, modelHints, hints)
    .then((info) => ({ ...info, hints }))
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, promise);
  return promise;
}

async function runProbe(
  key: string,
  modelSlug: string,
  modelHints: string,
  hints: LimitHint[],
): Promise<ProbeInfo> {
  let lastError = '';

  for (const endpoint of ENDPOINTS) {
    try {
      const response = await apiGet(endpoint);
      if (!response.ok) {
        lastError = `${endpoint}: HTTP ${response.status}`;
        continue;
      }

      const payload: unknown = await response.json();
      const models = extractModels(payload);
      if (models.length === 0) {
        lastError = `${endpoint}: モデル一覧が空です`;
        continue;
      }

      const entry = findEntry(models, modelSlug, modelHints);
      if (!entry) {
        lastError = `${endpoint}: 現在のモデルに対応するエントリが見つかりません`;
        continue;
      }

      const info: ProbeInfo = {
        fetchedAt: Date.now(),
        modelCount: models.length,
        entrySlug: readSlug(entry),
        entry,
        fields: collectEntryFields(entry),
        hints,
      };
      cache = { key, at: Date.now(), info };
      return info;
    } catch (cause) {
      lastError = cause instanceof Error ? cause.message : String(cause);
    }
  }

  const info: ProbeInfo = {
    fetchedAt: Date.now(),
    modelCount: 0,
    entrySlug: '',
    entry: null,
    fields: [],
    hints,
    error: lastError || 'モデルカタログを取得できませんでした',
  };
  cache = { key, at: Date.now(), info };
  return info;
}

function collectEntryFields(entry: Record<string, unknown>): ProbeField[] {
  const fields: ProbeField[] = [];
  collectFields(entry, '', 0, fields);
  return fields;
}

/**
 * The Codex catalog exposes max_context_window as the absolute ceiling. For
 * the web catalog it may be absent, in which case the caller falls back to the
 * model's documented native window.
 */
export function catalogHardLimit(probe: ProbeInfo | null): number | null {
  if (!probe) return null;

  const direct = probe.entry?.max_context_window;
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return direct;
  }

  for (const field of probe.fields) {
    if (!/(^|\.)max_context_window$/i.test(field.key)) continue;
    const value = Number(field.value);
    if (Number.isFinite(value) && value > 0) return value;
  }

  return null;
}

export function catalogField(probe: ProbeInfo | null, name: string): string | null {
  if (!probe) return null;
  const value = probe.entry?.[name];
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  const match = probe.fields.find((field) => field.key === name || field.key.endsWith(`.${name}`));
  return match ? match.value : null;
}
