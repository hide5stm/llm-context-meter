import type { ProviderId } from './types';

export const IMPORT_REPORTS_KEY = 'importReports';
const MAX_REPORTS = 50;
export const MAX_REPORT_TITLE_LENGTH = 80;

export interface ImportReport {
  id: string;
  createdAt: number;
  provider: ProviderId;
  title: string;
  model: string;
  modelSlug: string;
  used: number;
  softLimit: number;
  hardLimit: number | null;
  messageCount: number;
  breakdown: Array<{ label: string; tokens: number }>;
}

function normalizeReport(value: unknown): ImportReport | null {
  if (!value || typeof value !== 'object') return null;
  const report = value as Partial<ImportReport>;
  if (
    typeof report.id !== 'string' ||
    typeof report.createdAt !== 'number' ||
    (report.provider !== 'chatgpt' && report.provider !== 'claude') ||
    typeof report.used !== 'number' ||
    typeof report.softLimit !== 'number'
  ) {
    return null;
  }

  return {
    id: report.id,
    createdAt: report.createdAt,
    provider: report.provider,
    title: typeof report.title === 'string' ? report.title.slice(0, MAX_REPORT_TITLE_LENGTH) : '',
    model: typeof report.model === 'string' ? report.model : '',
    modelSlug: typeof report.modelSlug === 'string' ? report.modelSlug : '',
    used: report.used,
    softLimit: report.softLimit,
    hardLimit: typeof report.hardLimit === 'number' ? report.hardLimit : null,
    messageCount: typeof report.messageCount === 'number' ? report.messageCount : 0,
    breakdown: Array.isArray(report.breakdown) ? report.breakdown : [],
  };
}

export async function loadImportReports(): Promise<ImportReport[]> {
  const stored = await chrome.storage.local.get(IMPORT_REPORTS_KEY);
  const value = stored[IMPORT_REPORTS_KEY];
  if (!Array.isArray(value)) return [];
  return value
    .map(normalizeReport)
    .filter((report): report is ImportReport => report !== null)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_REPORTS);
}

export async function addImportReport(report: ImportReport): Promise<ImportReport[]> {
  const existing = await loadImportReports();
  const next = [report, ...existing]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_REPORTS);
  await chrome.storage.local.set({ [IMPORT_REPORTS_KEY]: next });
  return next;
}

export async function removeImportReport(id: string): Promise<ImportReport[]> {
  const existing = await loadImportReports();
  const next = existing.filter((report) => report.id !== id);
  await chrome.storage.local.set({ [IMPORT_REPORTS_KEY]: next });
  return next;
}

export async function clearImportReports(): Promise<void> {
  await chrome.storage.local.remove(IMPORT_REPORTS_KEY);
}
