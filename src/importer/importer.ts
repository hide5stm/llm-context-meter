import { formatNumber } from '../shared/format';
import {
  addImportReport,
  clearImportReports,
  type ImportReport,
  loadImportReports,
  MAX_REPORT_TITLE_LENGTH,
  removeImportReport,
} from '../shared/import-reports';
import { loadSettings } from '../shared/settings';
import type { ProviderId } from '../shared/types';
import type { ImportAnalysisResult, ImportedConversationSummary } from './parsers/types';

const MAX_FILE_BYTES = 200 * 1024 * 1024;

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

const fileInput = byId<HTMLInputElement>('file-input');
const chooseFile = byId<HTMLButtonElement>('choose-file');
const dropzone = byId<HTMLElement>('dropzone');
const statusEl = byId<HTMLElement>('status');
const fileMeta = byId<HTMLElement>('file-meta');
const providerBadge = byId<HTMLElement>('provider-badge');
const conversationList = byId<HTMLElement>('conversation-list');
const conversationEmpty = byId<HTMLElement>('conversation-empty');
const chatGptModelRow = byId<HTMLElement>('chatgpt-model-row');
const chatGptModel = byId<HTMLInputElement>('chatgpt-model');
const claudeModelRow = byId<HTMLElement>('claude-model-row');
const claudeModel = byId<HTMLSelectElement>('claude-model');
const claudeWindowRow = byId<HTMLElement>('claude-window-row');
const claudeWindow = byId<HTMLInputElement>('claude-window');
const analyzeButton = byId<HTMLButtonElement>('analyze-button');
const analysis = byId<HTMLElement>('analysis');
const analysisEmpty = byId<HTMLElement>('analysis-empty');
const analysisTitle = byId<HTMLElement>('analysis-title');
const analysisMeta = byId<HTMLElement>('analysis-meta');
const analysisProvider = byId<HTMLElement>('analysis-provider');
const analysisUsed = byId<HTMLElement>('analysis-used');
const analysisSoft = byId<HTMLElement>('analysis-soft');
const analysisHard = byId<HTMLElement>('analysis-hard');
const analysisPercent = byId<HTMLElement>('analysis-percent');
const analysisBar = byId<HTMLElement>('analysis-percent-bar');
const analysisBreakdown = byId<HTMLElement>('analysis-breakdown');
const analysisWarnings = byId<HTMLElement>('analysis-warnings');
const saveReportButton = byId<HTMLButtonElement>('save-report');
const copyJsonButton = byId<HTMLButtonElement>('copy-json');
const copyMarkdownButton = byId<HTMLButtonElement>('copy-markdown');
const clearReportsButton = byId<HTMLButtonElement>('clear-reports');
const reportsList = byId<HTMLElement>('reports-list');
const reportsEmpty = byId<HTMLElement>('reports-empty');

type WorkerResponse =
  | {
      type: 'loaded';
      provider: ProviderId;
      summaries: ImportedConversationSummary[];
      warnings: string[];
    }
  | { type: 'analyzed'; result: ImportAnalysisResult }
  | { type: 'error'; message: string };

let provider: ProviderId | null = null;
let summaries: ImportedConversationSummary[] = [];
let selected: ImportedConversationSummary | null = null;
let currentResult: ImportAnalysisResult | null = null;
let reports: ImportReport[] = [];

const worker = new Worker(chrome.runtime.getURL('importer-worker.js'));

function providerLabel(value: ProviderId): string {
  return value === 'claude' ? 'Claude' : 'ChatGPT';
}

function setStatus(message: string, kind: 'error' | 'ok' | '' = ''): void {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', kind === 'error');
}

function formatDate(value: number | null): string {
  if (!value) return '日時不明';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '日時不明' : date.toLocaleDateString('ja-JP');
}

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function updateAnalyzeButton(): void {
  let disabled = !selected;
  if (selected?.provider === 'claude') {
    if (!claudeModel.value) disabled = true;
    if (claudeModel.value === 'custom' && !(Number(claudeWindow.value) > 0)) disabled = true;
  }
  analyzeButton.disabled = disabled;
}

function selectConversation(summary: ImportedConversationSummary): void {
  selected = summary;
  currentResult = null;
  analysis.hidden = true;
  analysisEmpty.hidden = false;
  analysisEmpty.textContent = '「選択した会話を解析」を押してください。';

  if (summary.provider === 'chatgpt') {
    chatGptModelRow.hidden = false;
    chatGptModel.value = summary.modelSlug;
    claudeModelRow.hidden = true;
    claudeWindowRow.hidden = true;
  } else {
    chatGptModelRow.hidden = true;
    claudeModelRow.hidden = false;
    claudeWindowRow.hidden = claudeModel.value !== 'custom';
  }

  renderConversations();
  updateAnalyzeButton();
}

function renderConversations(): void {
  conversationList.replaceChildren();
  conversationEmpty.hidden = summaries.length > 0;

  const sorted = [...summaries].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  for (const summary of sorted) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `conversation${selected?.id === summary.id ? ' selected' : ''}`;

    const title = document.createElement('span');
    title.className = 'conversation-title';
    title.textContent = summary.title;

    const meta = document.createElement('span');
    meta.className = 'conversation-meta';
    meta.textContent = `${providerLabel(summary.provider)} · ${
      summary.modelSlug || 'モデル未記録'
    } · ${formatDate(summary.updatedAt)} · ${formatNumber(summary.messageCount)} メッセージ`;

    button.append(title, meta);
    button.addEventListener('click', () => selectConversation(summary));
    conversationList.append(button);
  }
}

function renderProvider(): void {
  if (!provider) {
    providerBadge.hidden = true;
    return;
  }
  providerBadge.hidden = false;
  providerBadge.textContent = providerLabel(provider);
}

function renderAnalysis(result: ImportAnalysisResult): void {
  analysis.hidden = false;
  analysisEmpty.hidden = true;

  analysisTitle.textContent = result.title;
  analysisMeta.textContent = `${providerLabel(result.provider)} · ${result.model}${
    result.modelSlug ? ` (${result.modelSlug})` : ''
  } · ${formatNumber(result.messageCount)} メッセージ · ハード: ${result.hardLabel}`;
  analysisProvider.textContent = providerLabel(result.provider);

  analysisUsed.textContent = `${formatNumber(result.used)} tokens`;
  analysisSoft.textContent = `${formatNumber(result.softLimit)}（${result.softLabel}）`;
  analysisHard.textContent = result.hardLimit
    ? `${formatNumber(result.hardLimit)}（${result.hardLabel}）`
    : '不明';
  const percent = Number.isFinite(result.percent) ? result.percent : 0;
  analysisPercent.textContent = percent > 100 ? '100%+' : `${Math.round(percent)}%`;
  analysisBar.style.width = `${Math.min(100, Math.max(0, percent))}%`;
  analysisBar.className = `bar-fill${
    percent >= result.dangerThreshold ? ' danger' : percent >= result.warnThreshold ? ' warn' : ''
  }`;

  analysisBreakdown.replaceChildren();
  for (const item of result.breakdown) {
    if (item.tokens <= 0) continue;
    const row = document.createElement('div');
    row.className = 'bd-row';
    const label = document.createElement('span');
    label.textContent = item.label;
    const tokens = document.createElement('span');
    tokens.textContent = formatNumber(item.tokens);
    row.append(label, tokens);
    analysisBreakdown.append(row);
  }

  analysisWarnings.replaceChildren();
  if (result.warnings.length > 0) {
    const list = document.createElement('ul');
    for (const warning of result.warnings) {
      const item = document.createElement('li');
      item.textContent = warning;
      list.append(item);
    }
    analysisWarnings.append(list);
  } else {
    analysisWarnings.hidden = true;
  }
  analysisWarnings.hidden = result.warnings.length === 0;
}

function analysisToJson(result: ImportAnalysisResult): string {
  return JSON.stringify(
    {
      note: 'LLM Context Meter export analysis (snapshot; no conversation text)',
      provider: result.provider,
      title: result.title.slice(0, MAX_REPORT_TITLE_LENGTH),
      model: result.model,
      modelSlug: result.modelSlug,
      used: result.used,
      softLimit: result.softLimit,
      softLabel: result.softLabel,
      hardLimit: result.hardLimit,
      hardSource: result.hardSource,
      hardLabel: result.hardLabel,
      percent: result.percent,
      messageCount: result.messageCount,
      breakdown: result.breakdown,
      warnings: result.warnings,
      compactionDetected: result.compactionDetected,
      exportedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

function analysisToMarkdown(result: ImportAnalysisResult): string {
  const lines = [
    '# LLM Context Meter — Export Analysis',
    '',
    `- Provider: ${providerLabel(result.provider)}`,
    `- Title: ${result.title}`,
    `- Model: ${result.model}${result.modelSlug ? ` (${result.modelSlug})` : ''}`,
    `- Used: ${formatNumber(result.used)} tokens`,
    `- Soft limit: ${formatNumber(result.softLimit)} (${result.softLabel})`,
    `- Hard limit: ${result.hardLimit ? `${formatNumber(result.hardLimit)} (${result.hardLabel})` : 'unknown'}`,
    `- Percent: ${Math.round(result.percent)}%`,
    `- Messages: ${formatNumber(result.messageCount)}`,
    `- Compaction detected: ${result.compactionDetected ? 'yes' : 'no'}`,
    `- Exported at: ${new Date().toISOString()}`,
    '',
    '## Breakdown',
    '',
    '| Role | Tokens |',
    '| --- | ---: |',
    ...result.breakdown.map((item) => `| ${item.label} | ${formatNumber(item.tokens)} |`),
    '',
    '## Warnings',
    '',
    ...result.warnings.map((warning) => `- ${warning}`),
    '',
    '> Snapshot analysis. No conversation text is included in this report.',
  ];
  return lines.join('\n');
}

function reportToJson(report: ImportReport): string {
  return JSON.stringify(
    {
      note: 'LLM Context Meter saved report (no conversation text)',
      ...report,
      exportedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

function reportToMarkdown(report: ImportReport): string {
  return [
    '# LLM Context Meter — Saved Report',
    '',
    `- Provider: ${providerLabel(report.provider)}`,
    `- Title: ${report.title}`,
    `- Model: ${report.model}${report.modelSlug ? ` (${report.modelSlug})` : ''}`,
    `- Used: ${formatNumber(report.used)} tokens`,
    `- Soft limit: ${formatNumber(report.softLimit)}`,
    `- Hard limit: ${report.hardLimit ? formatNumber(report.hardLimit) : 'unknown'}`,
    `- Messages: ${formatNumber(report.messageCount)}`,
    `- Saved at: ${new Date(report.createdAt).toISOString()}`,
    '',
    '## Breakdown',
    '',
    '| Role | Tokens |',
    '| --- | ---: |',
    ...report.breakdown.map((item) => `| ${item.label} | ${formatNumber(item.tokens)} |`),
    '',
    '> Saved locally. No conversation text is included.',
  ].join('\n');
}

async function copyText(text: string, button: HTMLButtonElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } catch {
      // Ignore clipboard failures.
    }
    textarea.remove();
  }

  const original = button.textContent;
  button.textContent = 'コピー済み';
  window.setTimeout(() => {
    button.textContent = original;
  }, 1200);
}

function renderReports(): void {
  reportsList.replaceChildren();
  reportsEmpty.hidden = reports.length > 0;

  for (const report of reports) {
    const row = document.createElement('div');
    row.className = 'report';

    const main = document.createElement('div');
    main.className = 'report-main';
    const title = document.createElement('div');
    title.className = 'report-title';
    title.textContent = report.title || '(無題)';
    const meta = document.createElement('div');
    meta.className = 'report-meta';
    meta.textContent = `${providerLabel(report.provider)} · ${report.model} · ${formatNumber(
      report.used,
    )} / ${formatNumber(report.softLimit)} / ${
      report.hardLimit ? formatNumber(report.hardLimit) : '—'
    } · ${formatDate(report.createdAt)}`;
    main.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'report-actions';
    const copyJson = document.createElement('button');
    copyJson.type = 'button';
    copyJson.textContent = 'JSON';
    copyJson.addEventListener('click', () => void copyText(reportToJson(report), copyJson));
    const copyMarkdown = document.createElement('button');
    copyMarkdown.type = 'button';
    copyMarkdown.textContent = 'MD';
    copyMarkdown.addEventListener(
      'click',
      () => void copyText(reportToMarkdown(report), copyMarkdown),
    );
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '削除';
    remove.addEventListener('click', () => {
      void removeImportReport(report.id).then((next) => {
        reports = next;
        renderReports();
      });
    });
    actions.append(copyJson, copyMarkdown, remove);

    row.append(main, actions);
    reportsList.append(row);
  }
}

async function loadFile(file: File): Promise<void> {
  if (file.size > MAX_FILE_BYTES) {
    setStatus('ファイルが大きすぎます（200MB以下にしてください）', 'error');
    return;
  }

  fileMeta.textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
  setStatus('読み込み中…');
  selected = null;
  currentResult = null;
  analysis.hidden = true;
  analysisEmpty.hidden = false;
  analyzeButton.disabled = true;

  const buffer = await file.arrayBuffer();
  worker.postMessage({ type: 'load', fileName: file.name, buffer }, [buffer]);
}

chooseFile.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void loadFile(file);
  fileInput.value = '';
});

dropzone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropzone.classList.remove('dragover');
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadFile(file);
});

claudeModel.addEventListener('change', () => {
  claudeWindowRow.hidden = claudeModel.value !== 'custom';
  updateAnalyzeButton();
});
claudeWindow.addEventListener('input', updateAnalyzeButton);
chatGptModel.addEventListener('input', updateAnalyzeButton);

analyzeButton.addEventListener('click', () => {
  if (!selected) return;
  const current = selected;

  void (async () => {
    const settings = await loadSettings();
    let modelSlug = '';
    let modelWindow: number | undefined;

    if (current.provider === 'claude') {
      if (claudeModel.value === 'custom') {
        modelWindow = Number(claudeWindow.value);
        if (!(modelWindow > 0)) {
          setStatus('モデル窓を入力してください', 'error');
          return;
        }
      } else {
        modelSlug = claudeModel.value;
      }
    } else {
      modelSlug = chatGptModel.value.trim();
    }

    setStatus('解析中…');
    worker.postMessage({
      type: 'analyze',
      conversationId: current.id,
      provider: current.provider,
      modelSlug,
      modelWindow,
      settings,
    });
  })();
});

saveReportButton.addEventListener('click', () => {
  if (!currentResult) return;
  const result = currentResult;
  const report: ImportReport = {
    id: makeId(),
    createdAt: Date.now(),
    provider: result.provider,
    title: result.title.slice(0, MAX_REPORT_TITLE_LENGTH),
    model: result.model,
    modelSlug: result.modelSlug,
    used: result.used,
    softLimit: result.softLimit,
    hardLimit: result.hardLimit,
    messageCount: result.messageCount,
    breakdown: result.breakdown,
  };

  void addImportReport(report).then((next) => {
    reports = next;
    renderReports();
    saveReportButton.textContent = '保存しました';
    window.setTimeout(() => {
      saveReportButton.textContent = 'レポートを保存';
    }, 1200);
  });
});

copyJsonButton.addEventListener('click', () => {
  if (currentResult) void copyText(analysisToJson(currentResult), copyJsonButton);
});
copyMarkdownButton.addEventListener('click', () => {
  if (currentResult) void copyText(analysisToMarkdown(currentResult), copyMarkdownButton);
});

clearReportsButton.addEventListener('click', () => {
  if (!window.confirm('保存済みレポートをすべて削除しますか？')) return;
  void clearImportReports().then(() => {
    reports = [];
    renderReports();
  });
});

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const message = event.data;
  if (message.type === 'loaded') {
    provider = message.provider;
    summaries = message.summaries;
    selected = null;
    currentResult = null;
    renderProvider();
    renderConversations();
    renderReports();
    setStatus(message.warnings.join(' / ') || '読み込み完了', 'ok');
    analysis.hidden = true;
    analysisEmpty.hidden = false;
    analysisEmpty.textContent = '会話を選択して「選択した会話を解析」を押してください。';
    analyzeButton.disabled = true;
    return;
  }

  if (message.type === 'analyzed') {
    currentResult = message.result;
    renderAnalysis(message.result);
    setStatus('解析完了', 'ok');
    return;
  }

  if (message.type === 'error') {
    setStatus(message.message, 'error');
  }
};

worker.onerror = () => {
  setStatus('Workerの起動に失敗しました。ページを再読み込みしてください', 'error');
};

void loadImportReports()
  .then((loaded) => {
    reports = loaded;
    renderReports();
  })
  .catch(() => {
    reports = [];
    renderReports();
  });
