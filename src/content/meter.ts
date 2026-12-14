import { API_CALL_KINDS, type ApiCallKind } from '../shared/api-stats';
import { clamp, formatNumber } from '../shared/format';
import type { Position, Settings } from '../shared/settings';
import type { MeterState, ProbeField } from '../shared/types';
import type { ApiCallSnapshot } from './api-call-stats';

const HOST_ID = 'lcm-context-meter';
const RING_SIZE = 54;
const ALLOWED_PROBE_KEY = /(context|token|limit|compact|truncat|window|max|length|source|model)/i;
const ALLOWED_ENTRY_KEYS = new Set([
  'model',
  'model_slug',
  'title',
  'context_window',
  'max_context_window',
  'auto_compact_token_limit',
  'max_tokens',
  'source',
  'window_label',
]);
const API_KIND_LABELS: Record<ApiCallKind, string> = {
  conversation: '会話',
  session: 'セッション',
  plan: 'プラン',
  catalog: 'カタログ',
  organization: '組織',
  other: 'その他',
};
const SOFT_RADIUS = 22;
const HARD_RADIUS = 15.5;
const SOFT_CIRCUMFERENCE = 2 * Math.PI * SOFT_RADIUS;
const HARD_CIRCUMFERENCE = 2 * Math.PI * HARD_RADIUS;

interface MeterOptions {
  initialSettings: Settings;
  onPositionSave: (position: Position) => void;
  onRefresh: () => void;
  onProbeRefresh: () => void;
  onRecordSample: () => void;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  left: number;
  top: number;
  moved: boolean;
}

const STYLES = `
  .meter, .meter * { box-sizing: border-box; }
  .meter {
    position: relative;
    width: ${RING_SIZE}px;
    height: ${RING_SIZE}px;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Hiragino Sans", "Noto Sans JP", sans-serif;
    --accent: #22c55e;
    --soft-accent: #38bdf8;
    --track: rgba(100, 116, 139, 0.28);
    color-scheme: light dark;
  }
  .meter.warn { --accent: #f59e0b; }
  .meter.danger { --accent: #ef4444; }
  .meter.soft-warn { --soft-accent: #f59e0b; }
  .meter.soft-over { --soft-accent: #ef4444; }

  .ring {
    position: absolute;
    inset: 0;
    width: ${RING_SIZE}px;
    height: ${RING_SIZE}px;
    margin: 0;
    padding: 0;
    border-radius: 999px;
    border: 1px solid rgba(15, 23, 42, 0.14);
    background: rgba(255, 255, 255, 0.96);
    color: #0f172a;
    font: inherit;
    box-shadow: 0 2px 10px rgba(15, 23, 42, 0.18);
    cursor: grab;
    touch-action: none;
    display: grid;
    place-items: center;
    -webkit-user-select: none;
    user-select: none;
    transition: transform 0.15s ease, box-shadow 0.15s ease;
  }
  .ring:hover { transform: scale(1.05); box-shadow: 0 4px 16px rgba(15, 23, 42, 0.24); }
  .ring:active { cursor: grabbing; }
  .ring:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

  .ring-svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .ring-track, .ring-value {
    fill: none;
    stroke-width: 3.5;
    stroke-linecap: round;
  }
  .ring-track { stroke: var(--track); }
  .ring-value {
    transform: rotate(-90deg);
    transform-origin: 27px 27px;
    transition: stroke-dashoffset 0.35s ease, stroke 0.2s ease;
  }
  .ring-value.soft {
    stroke: var(--soft-accent);
    stroke-dasharray: ${SOFT_CIRCUMFERENCE};
    stroke-dashoffset: ${SOFT_CIRCUMFERENCE};
  }
  .ring-value.hard {
    stroke: var(--accent);
    stroke-dasharray: ${HARD_CIRCUMFERENCE};
    stroke-dashoffset: ${HARD_CIRCUMFERENCE};
  }
  .ring-label {
    position: relative;
    color: var(--accent);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: -0.3px;
    line-height: 1;
  }
  .meter.hard-unknown .ring-label { color: var(--soft-accent); }

  .panel {
    position: absolute;
    right: 0;
    bottom: ${RING_SIZE + 10}px;
    width: 302px;
    max-width: calc(100vw - 24px);
    max-height: min(72vh, 520px);
    overflow-y: auto;
    padding: 14px;
    border-radius: 14px;
    border: 1px solid rgba(15, 23, 42, 0.12);
    background: rgba(255, 255, 255, 0.98);
    color: #0f172a;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.24);
    font-size: 12px;
    line-height: 1.45;
  }
  .meter.panel-below .panel { bottom: auto; top: ${RING_SIZE + 10}px; }
  .meter.panel-right .panel { right: auto; left: 0; }
  .panel[hidden] { display: none; }

  .panel-head {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
  }
  .panel-title { font-size: 12px; font-weight: 700; flex: 1; }
  .icon-button {
    appearance: none;
    border: 0;
    background: transparent;
    color: inherit;
    opacity: 0.62;
    width: 22px;
    height: 22px;
    border-radius: 6px;
    cursor: pointer;
    font: inherit;
    font-size: 14px;
    line-height: 1;
    display: grid;
    place-items: center;
  }
  .icon-button:hover { opacity: 1; background: rgba(100, 116, 139, 0.14); }
  .icon-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

  .usage-line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 8px;
  }
  .big-pct { font-size: 24px; font-weight: 700; letter-spacing: -0.5px; line-height: 1; }
  .tokens { font-size: 11px; opacity: 0.72; white-space: nowrap; }

  .limit-block { margin-bottom: 10px; }
  .limit-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
  .limit-name { font-size: 11px; font-weight: 600; }
  .limit-status { font-size: 11px; font-variant-numeric: tabular-nums; }
  .limit-source {
    margin-left: 6px;
    padding: 1px 5px;
    border-radius: 999px;
    background: rgba(100, 116, 139, 0.14);
    font-size: 9px;
    font-weight: 500;
    opacity: 0.8;
  }
  .bar {
    height: 6px;
    border-radius: 999px;
    background: rgba(100, 116, 139, 0.2);
    overflow: hidden;
    margin-bottom: 4px;
  }
  .bar-fill {
    height: 100%;
    width: 0;
    border-radius: 999px;
    transition: width 0.35s ease, background 0.2s ease;
  }
  .bar-fill.soft-fill { background: var(--soft-accent); }
  .bar-fill.hard-fill { background: var(--accent); }
  .limit-foot {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 10px;
    opacity: 0.72;
    font-variant-numeric: tabular-nums;
  }

  .badges { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
  .badges:empty { display: none; }
  .badge {
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 9.5px;
    font-weight: 600;
    line-height: 1.5;
  }
  .badge.compaction { background: rgba(245, 158, 11, 0.16); color: #92400e; }
  .badge.detected { background: rgba(56, 189, 248, 0.16); color: #075985; }
  .badge.recorded { background: rgba(239, 68, 68, 0.12); color: #b91c1c; }
  .badge[hidden] { display: none; }

  .meta { margin: 0 0 10px; display: grid; gap: 3px; }
  .meta > div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
  .meta dt { margin: 0; opacity: 0.62; white-space: nowrap; }
  .meta dd { margin: 0; text-align: right; font-weight: 600; overflow-wrap: anywhere; }

  .breakdown { border-top: 1px solid rgba(100, 116, 139, 0.18); padding-top: 8px; margin-bottom: 8px; display: grid; gap: 3px; }
  .bd-row { display: flex; justify-content: space-between; gap: 12px; font-size: 11px; }
  .bd-row .bd-tokens { opacity: 0.72; font-variant-numeric: tabular-nums; }

  .over-note {
    margin: 0 0 8px;
    padding: 6px 8px;
    border-radius: 8px;
    background: rgba(245, 158, 11, 0.14);
    color: #92400e;
    font-size: 10.5px;
    line-height: 1.45;
  }
  .over-note[hidden] { display: none; }
  .over-note.danger { background: rgba(239, 68, 68, 0.12); color: #b91c1c; }
  .record-limit-main {
    width: 100%;
    margin: 0 0 8px;
    padding: 5px 8px;
    border: 1px solid rgba(245, 158, 11, 0.45);
    border-radius: 8px;
    background: rgba(245, 158, 11, 0.08);
    color: inherit;
    font: inherit;
    font-size: 10.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .record-limit-main:hover { background: rgba(245, 158, 11, 0.16); }
  .record-limit-main[hidden] { display: none; }

  .error {
    margin: 0 0 8px;
    padding: 6px 8px;
    border-radius: 8px;
    background: rgba(239, 68, 68, 0.12);
    color: #b91c1c;
    font-size: 10.5px;
    overflow-wrap: anywhere;
  }
  .error[hidden] { display: none; }

  .debug {
    border-top: 1px solid rgba(100, 116, 139, 0.18);
    padding-top: 8px;
    margin-top: 8px;
  }
  .debug summary { cursor: pointer; font-size: 11px; font-weight: 600; }
  .debug-body { margin-top: 8px; }
  .debug-actions { display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px; }
  .debug-actions button {
    padding: 3px 7px;
    border: 1px solid rgba(100, 116, 139, 0.3);
    border-radius: 6px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 10px;
    cursor: pointer;
  }
  .debug-actions button:hover { background: rgba(100, 116, 139, 0.12); }
  .debug-actions button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .api-call-stats {
    margin: 0 0 8px;
    padding: 7px 8px;
    border-radius: 7px;
    background: rgba(100, 116, 139, 0.1);
  }
  .api-call-line {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: 10px;
    font-weight: 600;
  }
  .api-call-line strong { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .api-call-kinds {
    margin: 1px 0 6px;
    font-size: 9px;
    line-height: 1.35;
    opacity: 0.58;
    overflow-wrap: anywhere;
  }
  .api-call-kinds:last-child { margin-bottom: 0; }
  .probe-list { display: grid; gap: 2px; margin-bottom: 6px; }
  .probe-field { display: flex; justify-content: space-between; gap: 8px; font-size: 10px; }
  .probe-field .k { opacity: 0.62; overflow-wrap: anywhere; }
  .probe-field .v { text-align: right; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .probe-entry {
    max-height: 150px;
    overflow: auto;
    margin: 0 0 6px;
    padding: 6px;
    border-radius: 6px;
    background: rgba(100, 116, 139, 0.1);
    font-size: 9.5px;
    white-space: pre-wrap;
    word-break: break-all;
  }
  .probe-meta { margin: 0; font-size: 9.5px; opacity: 0.62; overflow-wrap: anywhere; }

  .note { margin: 10px 0 0; font-size: 10px; line-height: 1.4; opacity: 0.55; }

  @media (prefers-color-scheme: dark) {
    .ring {
      border-color: rgba(255, 255, 255, 0.14);
      background: rgba(24, 24, 27, 0.96);
      color: #f4f4f5;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
    }
    .panel {
      border-color: rgba(255, 255, 255, 0.12);
      background: rgba(24, 24, 27, 0.98);
      color: #f4f4f5;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    }
    .icon-button:hover { background: rgba(255, 255, 255, 0.1); }
    .error { color: #fca5a5; }
    .over-note { color: #fcd34d; }
    .over-note.danger { color: #fca5a5; }
    .raw { color: #fca5a5; }
    .badge.compaction { color: #fcd34d; }
    .badge.detected { color: #7dd3fc; }
    .badge.recorded { color: #fca5a5; }
    .debug-actions button { border-color: rgba(255, 255, 255, 0.18); }
  }
`;

export class Meter {
  private readonly host: HTMLDivElement;
  private readonly root: HTMLDivElement;
  private readonly ring: HTMLButtonElement;
  private readonly softRing: SVGCircleElement;
  private readonly hardRing: SVGCircleElement;
  private readonly hardTrack: SVGCircleElement;
  private readonly ringLabel: HTMLSpanElement;
  private readonly panel: HTMLElement;
  private readonly bigPct: HTMLElement;
  private readonly tokensLine: HTMLElement;

  private readonly softFill: HTMLDivElement;
  private readonly softStatus: HTMLElement;
  private readonly softTokens: HTMLElement;
  private readonly softRemaining: HTMLElement;
  private readonly hardFill: HTMLDivElement;
  private readonly hardStatus: HTMLElement;
  private readonly hardSource: HTMLElement;
  private readonly hardTokens: HTMLElement;
  private readonly hardRemaining: HTMLElement;

  private readonly compactionBadge: HTMLElement;
  private readonly detectedBadge: HTMLElement;
  private readonly recordedBadge: HTMLElement;

  private readonly providerValue: HTMLElement;
  private readonly modelValue: HTMLElement;
  private readonly modelIdValue: HTMLElement;
  private readonly sourceValue: HTMLElement;
  private readonly messagesValue: HTMLElement;
  private readonly conversationValue: HTMLElement;
  private readonly breakdownBox: HTMLElement;
  private readonly errorBox: HTMLElement;
  private readonly overNote: HTMLElement;

  private readonly probeFields: HTMLElement;
  private readonly probeEntry: HTMLElement;
  private readonly probeHints: HTMLElement;
  private readonly probeMeta: HTMLElement;
  private readonly apiPageValue: HTMLElement;
  private readonly apiTotalValue: HTMLElement;
  private readonly apiPageKinds: HTMLElement;
  private readonly apiTotalKinds: HTMLElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly recordMainButton: HTMLButtonElement;

  private readonly onPositionSave: (position: Position) => void;
  private readonly onRefresh: () => void;
  private readonly onProbeRefresh: () => void;
  private readonly onRecordSample: () => void;

  private settings: Settings;
  private state: MeterState | null = null;
  private open = false;
  private dragging: DragState | null = null;
  private activePosition: Position | null = null;

  constructor(options: MeterOptions) {
    this.settings = options.initialSettings;
    this.onPositionSave = options.onPositionSave;
    this.onRefresh = options.onRefresh;
    this.onProbeRefresh = options.onProbeRefresh;
    this.onRecordSample = options.onRecordSample;

    this.host = document.createElement('div');
    this.host.id = HOST_ID;
    this.host.style.position = 'fixed';
    this.host.style.right = '18px';
    this.host.style.bottom = '18px';
    this.host.style.width = `${RING_SIZE}px`;
    this.host.style.height = `${RING_SIZE}px`;
    this.host.style.zIndex = '2147483647';
    this.host.style.overflow = 'visible';

    const shadow = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLES;

    const meter = document.createElement('div');
    meter.className = 'meter ok hard-unknown';
    meter.innerHTML = `
      <button class="ring" type="button" aria-label="コンテキスト使用率" aria-expanded="false">
        <svg class="ring-svg" viewBox="0 0 54 54" aria-hidden="true">
          <circle class="ring-track outer" cx="27" cy="27" r="${SOFT_RADIUS}"></circle>
          <circle class="ring-value soft" cx="27" cy="27" r="${SOFT_RADIUS}"></circle>
          <circle class="ring-track inner" cx="27" cy="27" r="${HARD_RADIUS}"></circle>
          <circle class="ring-value hard" cx="27" cy="27" r="${HARD_RADIUS}"></circle>
        </svg>
        <span class="ring-label">…</span>
      </button>
      <section class="panel" role="dialog" aria-label="コンテキスト使用量の詳細" hidden>
        <header class="panel-head">
          <span class="panel-title">Context Meter</span>
          <button class="icon-button refresh" type="button" title="再計算" aria-label="再計算">↻</button>
          <button class="icon-button close" type="button" title="閉じる" aria-label="閉じる">×</button>
        </header>
        <div class="usage-line">
          <strong class="big-pct">–</strong>
          <span class="tokens">0 / 0</span>
        </div>

        <div class="limit-block soft-block">
          <div class="limit-head">
            <span class="limit-name">圧縮開始（ソフト）</span>
            <span><span class="limit-status v-soft-status">—</span></span>
          </div>
          <div class="bar"><div class="bar-fill soft-fill"></div></div>
          <div class="limit-foot">
            <span class="v-soft-tokens">—</span>
            <span class="v-soft-remaining">—</span>
          </div>
        </div>

        <div class="limit-block hard-block">
          <div class="limit-head">
            <span class="limit-name">ハードリミット <span class="limit-source v-hard-source">—</span></span>
            <span class="limit-status v-hard-status">—</span>
          </div>
          <div class="bar"><div class="bar-fill hard-fill"></div></div>
          <div class="limit-foot">
            <span class="v-hard-tokens">—</span>
            <span class="v-hard-remaining">—</span>
          </div>
        </div>

        <div class="badges">
          <span class="badge compaction v-compaction" hidden>圧縮中</span>
          <span class="badge detected v-detected" hidden>圧縮済み</span>
          <span class="badge recorded v-recorded" hidden>上限到達を記録済み</span>
        </div>

        <dl class="meta">
          <div><dt>サービス</dt><dd class="v-provider">—</dd></div>
          <div><dt>モデル</dt><dd class="v-model">—</dd></div>
          <div><dt>モデルID</dt><dd class="v-model-id">—</dd></div>
          <div><dt>取得元</dt><dd class="v-source">—</dd></div>
          <div><dt>メッセージ</dt><dd class="v-messages">—</dd></div>
          <div><dt>会話ID</dt><dd class="v-conv">—</dd></div>
        </dl>
        <div class="breakdown"></div>
        <p class="over-note" hidden></p>
        <button class="record-limit-main" type="button" hidden>上限に達したら記録</button>
        <p class="error" hidden></p>

        <details class="debug">
          <summary>デバッグ / 上限情報</summary>
          <div class="debug-body">
            <div class="debug-actions">
              <button type="button" class="probe-refresh">再取得</button>
              <button type="button" class="probe-copy">コピー</button>
              <button type="button" class="record-limit">上限到達を記録</button>
            </div>
            <div class="api-call-stats">
              <div class="api-call-line">
                <span>API呼び出し（このページ）</span>
                <strong class="v-api-page">0回</strong>
              </div>
              <p class="api-call-kinds v-api-page-kinds">このページではまだAPIを呼んでいません</p>
              <div class="api-call-line">
                <span>今日 / 合計</span>
                <strong class="v-api-total">0回 / 0回</strong>
              </div>
              <p class="api-call-kinds v-api-total-kinds">保存済みの呼び出しはありません</p>
            </div>
            <div class="probe-list probe-fields"></div>
            <pre class="probe-entry"></pre>
            <div class="probe-list probe-hints"></div>
            <p class="probe-meta"></p>
          </div>
        </details>

        <p class="note">
          ※ 推定値です。実際の使用量とは数%〜10%程度ずれる場合があります。<br />
          ※ API取得は新しい応答の完了時・約100行スクロール時・再計算時のみ、<strong>3分に1回まで</strong>です。<br />
          ※ 429 の場合は15分間 API 取得を停止します。
        </p>
      </section>
    `;

    this.root = meter;
    this.ring = meter.querySelector('.ring') as HTMLButtonElement;
    this.softRing = meter.querySelector('.ring-value.soft') as SVGCircleElement;
    this.hardRing = meter.querySelector('.ring-value.hard') as SVGCircleElement;
    this.hardTrack = meter.querySelector('.ring-track.inner') as SVGCircleElement;
    this.ringLabel = meter.querySelector('.ring-label') as HTMLSpanElement;
    this.panel = meter.querySelector('.panel') as HTMLElement;
    this.bigPct = meter.querySelector('.big-pct') as HTMLElement;
    this.tokensLine = meter.querySelector('.tokens') as HTMLElement;

    this.softFill = meter.querySelector('.soft-fill') as HTMLDivElement;
    this.softStatus = meter.querySelector('.v-soft-status') as HTMLElement;
    this.softTokens = meter.querySelector('.v-soft-tokens') as HTMLElement;
    this.softRemaining = meter.querySelector('.v-soft-remaining') as HTMLElement;
    this.hardFill = meter.querySelector('.hard-fill') as HTMLDivElement;
    this.hardStatus = meter.querySelector('.v-hard-status') as HTMLElement;
    this.hardSource = meter.querySelector('.v-hard-source') as HTMLElement;
    this.hardTokens = meter.querySelector('.v-hard-tokens') as HTMLElement;
    this.hardRemaining = meter.querySelector('.v-hard-remaining') as HTMLElement;

    this.compactionBadge = meter.querySelector('.v-compaction') as HTMLElement;
    this.detectedBadge = meter.querySelector('.v-detected') as HTMLElement;
    this.recordedBadge = meter.querySelector('.v-recorded') as HTMLElement;

    this.providerValue = meter.querySelector('.v-provider') as HTMLElement;
    this.modelValue = meter.querySelector('.v-model') as HTMLElement;
    this.modelIdValue = meter.querySelector('.v-model-id') as HTMLElement;
    this.sourceValue = meter.querySelector('.v-source') as HTMLElement;
    this.messagesValue = meter.querySelector('.v-messages') as HTMLElement;
    this.conversationValue = meter.querySelector('.v-conv') as HTMLElement;
    this.breakdownBox = meter.querySelector('.breakdown') as HTMLElement;
    this.errorBox = meter.querySelector('.error') as HTMLElement;
    this.overNote = meter.querySelector('.over-note') as HTMLElement;

    this.probeFields = meter.querySelector('.probe-fields') as HTMLElement;
    this.probeEntry = meter.querySelector('.probe-entry') as HTMLElement;
    this.probeHints = meter.querySelector('.probe-hints') as HTMLElement;
    this.probeMeta = meter.querySelector('.probe-meta') as HTMLElement;
    this.apiPageValue = meter.querySelector('.v-api-page') as HTMLElement;
    this.apiTotalValue = meter.querySelector('.v-api-total') as HTMLElement;
    this.apiPageKinds = meter.querySelector('.v-api-page-kinds') as HTMLElement;
    this.apiTotalKinds = meter.querySelector('.v-api-total-kinds') as HTMLElement;
    this.copyButton = meter.querySelector('.probe-copy') as HTMLButtonElement;
    this.recordMainButton = meter.querySelector('.record-limit-main') as HTMLButtonElement;

    shadow.append(style, meter);
    (document.body ?? document.documentElement).append(this.host);

    this.ring.addEventListener('pointerdown', this.handlePointerDown);
    this.host.addEventListener('pointermove', this.handlePointerMove);
    this.host.addEventListener('pointerup', this.handlePointerUp);
    this.host.addEventListener('pointercancel', this.handlePointerUp);
    this.ring.addEventListener('click', this.handleRingClick);
    (meter.querySelector('.close') as HTMLButtonElement).addEventListener('click', () =>
      this.closePanel(),
    );
    (meter.querySelector('.refresh') as HTMLButtonElement).addEventListener('click', () =>
      this.onRefresh(),
    );
    (meter.querySelector('.probe-refresh') as HTMLButtonElement).addEventListener('click', () =>
      this.onProbeRefresh(),
    );
    (meter.querySelector('.record-limit') as HTMLButtonElement).addEventListener('click', () =>
      this.onRecordSample(),
    );
    this.recordMainButton.addEventListener('click', () => this.onRecordSample());
    this.copyButton.addEventListener('click', () => void this.copyProbe());

    document.addEventListener('pointerdown', this.handleDocumentPointerDown, true);
    document.addEventListener('keydown', this.handleDocumentKeyDown, true);
    window.addEventListener('resize', this.handleResize);

    this.applySettings(this.settings);
    this.render();
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    this.setVisible(settings.enabled);
    if (!this.dragging) this.applyPosition(settings.position);
    this.render();
  }

  setVisible(visible: boolean): void {
    this.host.style.display = visible ? 'block' : 'none';
    if (!visible) this.closePanel();
  }

  applyPosition(position: Position | null): void {
    this.activePosition = position;
    if (!position) {
      this.host.style.left = '';
      this.host.style.top = '';
      this.host.style.right = '18px';
      this.host.style.bottom = '18px';
      return;
    }
    const rect = this.host.getBoundingClientRect();
    const width = rect.width || RING_SIZE;
    const height = rect.height || RING_SIZE;
    const x = clamp(position.x, 4, Math.max(4, window.innerWidth - width - 4));
    const y = clamp(position.y, 4, Math.max(4, window.innerHeight - height - 4));
    this.host.style.left = `${x}px`;
    this.host.style.top = `${y}px`;
    this.host.style.right = 'auto';
    this.host.style.bottom = 'auto';
  }

  setState(state: MeterState): void {
    this.state = state;
    this.render();
  }

  setApiStats(snapshot: ApiCallSnapshot): void {
    this.apiPageValue.textContent = `${formatNumber(snapshot.pageTotal)}回`;
    this.apiTotalValue.textContent = `${formatNumber(snapshot.today)}回 / ${formatNumber(
      snapshot.total,
    )}回`;

    const formatKinds = (counts: Record<ApiCallKind, number>): string =>
      API_CALL_KINDS.filter((kind) => counts[kind] > 0)
        .map((kind) => `${API_KIND_LABELS[kind]} ${formatNumber(counts[kind])}`)
        .join(' / ');

    const pageKinds = formatKinds(snapshot.pageByKind);
    this.apiPageKinds.textContent = pageKinds
      ? `内訳: ${pageKinds}`
      : 'このページではまだAPIを呼んでいません';

    const totalKinds = formatKinds(snapshot.byKind);
    this.apiTotalKinds.textContent = totalKinds
      ? `合計内訳: ${totalKinds}`
      : '保存済みの呼び出しはありません';
  }

  setLoading(): void {
    if (!this.state) this.ringLabel.textContent = '…';
  }

  private render(): void {
    const state = this.state;
    const warn = this.settings.warnThreshold;
    const danger = this.settings.dangerThreshold;

    if (!state) {
      this.ringLabel.textContent = '…';
      this.ring.setAttribute('aria-label', 'コンテキスト使用率を計算中');
      return;
    }

    const primaryPercent = state.hardLimit ? state.hardPercent : state.softPercent;
    const displayPercent = Number.isFinite(primaryPercent) ? primaryPercent : 0;
    const clampedSoft = clamp(state.softPercent, 0, 100);
    const clampedHard = clamp(state.hardPercent, 0, 100);

    this.root.classList.toggle('warn', displayPercent >= warn && displayPercent < danger);
    this.root.classList.toggle('danger', displayPercent >= danger);
    this.root.classList.toggle('ok', displayPercent < warn);
    this.root.classList.toggle('soft-warn', state.softPercent >= warn && state.softPercent < 100);
    this.root.classList.toggle('soft-over', state.softPercent >= 100);
    this.root.classList.toggle('hard-unknown', !state.hardLimit);

    this.softRing.style.strokeDashoffset = `${SOFT_CIRCUMFERENCE * (1 - clampedSoft / 100)}`;
    this.hardRing.style.strokeDashoffset = `${HARD_CIRCUMFERENCE * (1 - clampedHard / 100)}`;
    this.hardRing.style.display = state.hardLimit ? '' : 'none';
    this.hardTrack.style.display = state.hardLimit ? '' : 'none';

    let label: string;
    if (displayPercent >= 100) label = '100%';
    else if (displayPercent > 0 && displayPercent < 1) label = '<1%';
    else label = `${Math.round(displayPercent)}%`;
    this.ringLabel.textContent = label;

    const softTitle = `圧縮開始 ${Math.round(state.softPercent)}% (${formatNumber(
      state.used,
    )} / ${formatNumber(state.limit)})`;
    const hardTitle = state.hardLimit
      ? `ハード ${Math.round(state.hardPercent)}% (${formatNumber(state.used)} / ${formatNumber(
          state.hardLimit,
        )})`
      : 'ハード 不明';
    this.ring.title = `${softTitle} · ${hardTitle}`;
    this.ring.setAttribute('aria-label', `コンテキスト使用率。${softTitle}。${hardTitle}。`);

    this.bigPct.textContent = displayPercent > 100 ? '100%+' : `${Math.round(displayPercent)}%`;
    this.tokensLine.textContent = state.hardLimit
      ? `${formatNumber(state.used)} / ${formatNumber(state.hardLimit)}`
      : `${formatNumber(state.used)} / ${formatNumber(state.limit)}`;

    this.softStatus.textContent = `${Math.round(state.softPercent)}%`;
    this.softTokens.textContent = `${formatNumber(state.used)} / ${formatNumber(state.limit)}`;
    this.softRemaining.textContent =
      state.used > state.limit
        ? `超過 +${formatNumber(state.used - state.limit)}`
        : `残り ${formatNumber(Math.max(0, state.limit - state.used))}`;
    this.softFill.style.width = `${clampedSoft}%`;

    if (state.hardLimit) {
      this.hardStatus.textContent = `${Math.round(state.hardPercent)}%`;
      this.hardSource.textContent =
        state.hardLimitSource === 'catalog'
          ? 'カタログ'
          : state.hardLimitSource === 'custom'
            ? 'カスタム'
            : state.provider === 'claude'
              ? 'モデル窓'
              : '推定';
      this.hardSource.title = state.hardLimitLabel;
      this.hardTokens.textContent = `${formatNumber(state.used)} / ${formatNumber(
        state.hardLimit,
      )}`;
      this.hardRemaining.textContent =
        state.used > state.hardLimit
          ? `超過 +${formatNumber(state.used - state.hardLimit)}`
          : `残り ${formatNumber(Math.max(0, state.hardLimit - state.used))}`;
      this.hardFill.style.width = `${clampedHard}%`;
    } else {
      this.hardStatus.textContent = '不明';
      this.hardSource.textContent = '—';
      this.hardSource.title = 'モデルカタログから取得できませんでした';
      this.hardTokens.textContent = `${formatNumber(state.used)} / —`;
      this.hardRemaining.textContent = '取得できません';
      this.hardFill.style.width = '0%';
    }

    this.compactionBadge.hidden = !state.compactionActive;
    this.detectedBadge.hidden = !state.compactionDetected;
    this.recordedBadge.hidden = !state.hardLimitReached;
    this.recordMainButton.hidden = !state.compactionActive;

    this.providerValue.textContent = state.providerLabel || '—';
    this.modelValue.textContent = state.model || '不明';
    this.modelIdValue.textContent = state.modelSlug || '—';
    this.sourceValue.textContent =
      (state.source === 'api' ? 'API' : state.source === 'dom' ? 'DOM（推定）' : '—') +
      (state.streaming ? ' · 生成中' : '');
    this.messagesValue.textContent = `${formatNumber(state.messageCount)} 件`;
    this.conversationValue.textContent = state.conversationId
      ? state.conversationId.slice(0, 8)
      : '新規チャット';

    this.breakdownBox.replaceChildren();
    for (const item of state.breakdown) {
      if (item.tokens <= 0) continue;
      const row = document.createElement('div');
      row.className = 'bd-row';
      const name = document.createElement('span');
      name.textContent = item.label;
      const tokens = document.createElement('span');
      tokens.className = 'bd-tokens';
      tokens.textContent = formatNumber(item.tokens);
      row.append(name, tokens);
      this.breakdownBox.append(row);
    }

    let note = '';
    let noteDanger = false;
    if (state.hardLimit && state.used > state.hardLimit) {
      note = 'ハードリミットを超えています。強制終了の可能性があります。';
      noteDanger = true;
    } else if (state.hardLimit && state.hardPercent >= danger) {
      note = 'ハードリミットまで残りわずかです。';
      noteDanger = true;
    } else if (state.compactionActive) {
      note = '圧縮開始を超えています。古いメッセージは圧縮されています。';
    } else if (state.compactionDetected) {
      note = 'この会話は圧縮済みです。';
    }
    this.overNote.hidden = !note;
    this.overNote.textContent = note;
    this.overNote.classList.toggle('danger', noteDanger);

    if (state.error) {
      this.errorBox.hidden = false;
      this.errorBox.textContent = state.error;
    } else {
      this.errorBox.hidden = true;
      this.errorBox.textContent = '';
    }

    this.renderProbe(state);
  }

  private renderProbe(state: MeterState): void {
    const probe = state.probe;
    if (!probe) {
      this.probeMeta.textContent = 'まだ取得していません。「再取得」を押してください。';
      this.probeFields.replaceChildren();
      this.probeHints.replaceChildren();
      this.probeEntry.textContent = '';
      return;
    }

    const timestamp = new Date(probe.fetchedAt).toLocaleTimeString('ja-JP');
    this.probeMeta.textContent = `取得: ${timestamp} · モデル数 ${probe.modelCount} · エントリ ${
      probe.entrySlug || 'なし'
    }${probe.error ? ` · ${probe.error}` : ''}`;

    this.renderProbeList(
      this.probeFields,
      probe.fields.filter((field) => ALLOWED_PROBE_KEY.test(field.key)),
      30,
    );
    this.renderProbeList(
      this.probeHints,
      probe.hints.filter((hint) => ALLOWED_PROBE_KEY.test(hint.key)),
      30,
    );

    const sanitizedEntry = Object.fromEntries(
      Object.entries(probe.entry ?? {}).filter(([key]) => ALLOWED_ENTRY_KEYS.has(key)),
    );
    this.probeEntry.textContent =
      Object.keys(sanitizedEntry).length > 0
        ? JSON.stringify(sanitizedEntry, null, 2).slice(0, 2000)
        : '(表示可能な項目なし)';
  }

  private renderProbeList(
    container: HTMLElement,
    items: Array<ProbeField | { key: string; value: string }>,
    limit: number,
  ): void {
    container.replaceChildren();
    for (const item of items.slice(0, limit)) {
      const row = document.createElement('div');
      row.className = 'probe-field';
      const key = document.createElement('span');
      key.className = 'k';
      key.textContent = item.key;
      const value = document.createElement('span');
      value.className = 'v';
      value.textContent = item.value;
      row.append(key, value);
      container.append(row);
    }
  }

  private async copyProbe(): Promise<void> {
    const state = this.state;
    if (!state) return;

    const probe = state.probe;
    const allowedFields = (probe?.fields ?? []).filter((field) =>
      ALLOWED_PROBE_KEY.test(field.key),
    );
    const allowedHints = (probe?.hints ?? []).filter((hint) => ALLOWED_PROBE_KEY.test(hint.key));
    const sanitizedEntry = Object.fromEntries(
      Object.entries(probe?.entry ?? {}).filter(([key]) => ALLOWED_ENTRY_KEYS.has(key)),
    );

    const text = [
      'LLM Context Meter debug',
      `provider: ${state.provider} (${state.providerLabel})`,
      `model: ${state.model} (${state.modelSlug || '-'})`,
      `used: ${state.used}`,
      `soft: ${state.limit} (${state.softPercent.toFixed(1)}%)`,
      `hard: ${state.hardLimit ?? 'unknown'} (${state.hardPercent.toFixed(1)}%)`,
      `hard source: ${state.hardLimitSource} / ${state.hardLimitLabel}`,
      `compaction: active=${state.compactionActive} detected=${state.compactionDetected}`,
      `hard limit reached: ${state.hardLimitReached}`,
      '',
      'probe fields:',
      ...allowedFields.map((field) => `${field.key}=${field.value}`),
      '',
      'limit hints:',
      ...allowedHints.map((hint) => `${hint.key}=${hint.value}`),
      '',
      'catalog entry (allowlisted):',
      Object.keys(sanitizedEntry).length > 0 ? JSON.stringify(sanitizedEntry, null, 2) : '(none)',
      '',
      `probe error: ${probe?.error ?? '-'}`,
    ].join('\n');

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
        // Ignore clipboard failures; the text is still visible in the panel.
      }
      textarea.remove();
    }

    const original = this.copyButton.textContent;
    this.copyButton.textContent = 'コピー済み';
    window.setTimeout(() => {
      this.copyButton.textContent = original;
    }, 1200);
  }

  private openPanel(): void {
    if (this.open) return;
    this.open = true;

    const rect = this.host.getBoundingClientRect();
    const below = rect.top < 420;
    this.root.classList.toggle('panel-below', below);
    this.root.classList.toggle('panel-right', rect.left < 320);

    const available = below ? window.innerHeight - rect.bottom - 70 : rect.top - 70;
    this.panel.style.maxHeight = `${Math.max(200, Math.min(window.innerHeight * 0.72, available))}px`;

    this.panel.hidden = false;
    this.ring.setAttribute('aria-expanded', 'true');
  }

  private closePanel(): void {
    if (!this.open) return;
    this.open = false;
    this.panel.hidden = true;
    this.ring.setAttribute('aria-expanded', 'false');
  }

  private togglePanel(): void {
    if (this.open) this.closePanel();
    else this.openPanel();
  }

  private handleRingClick = (event: MouseEvent): void => {
    // Pointer-driven clicks are handled in handlePointerUp: setPointerCapture
    // retargets pointerup to the host, so the ring never receives their click.
    // Keyboard activation produces a click with detail === 0.
    if (event.detail !== 0) return;
    this.togglePanel();
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const rect = this.host.getBoundingClientRect();
    this.dragging = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    };
    try {
      this.host.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail if the pointer is already gone.
    }
    event.preventDefault();
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const drag = this.dragging;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) <= 4) return;
    drag.moved = true;

    const x = clamp(drag.left + dx, 4, Math.max(4, window.innerWidth - RING_SIZE - 4));
    const y = clamp(drag.top + dy, 4, Math.max(4, window.innerHeight - RING_SIZE - 4));

    this.host.style.left = `${x}px`;
    this.host.style.top = `${y}px`;
    this.host.style.right = 'auto';
    this.host.style.bottom = 'auto';
    this.activePosition = { x, y };
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const drag = this.dragging;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.dragging = null;

    if (drag.moved) {
      const rect = this.host.getBoundingClientRect();
      const position = { x: Math.round(rect.left), y: Math.round(rect.top) };
      this.activePosition = position;
      this.onPositionSave(position);
      return;
    }

    this.togglePanel();
  };

  private handleDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.open) return;
    if (event.composedPath().includes(this.host)) return;
    this.closePanel();
  };

  private handleDocumentKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.open) this.closePanel();
  };

  private handleResize = (): void => {
    if (!this.dragging) this.applyPosition(this.activePosition);
  };

  destroy(): void {
    document.removeEventListener('pointerdown', this.handleDocumentPointerDown, true);
    document.removeEventListener('keydown', this.handleDocumentKeyDown, true);
    window.removeEventListener('resize', this.handleResize);
    this.host.remove();
  }
}
