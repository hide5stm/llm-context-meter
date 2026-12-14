import type { ConversationMessage } from '../../../shared/types';
import type { ProviderModelInfo } from '../types';

const USER_SELECTOR = '[data-testid="user-message"], .font-user-message, .human-turn, .HumanTurn';
const ASSISTANT_SELECTOR =
  '[data-testid="assistant-message"], .font-claude-response, .font-claude-message, .assistant-turn, .AssistantTurn';
const ASSISTANT_TEXT_SELECTOR =
  '[data-perf-reply-text], .standard-markdown, .font-claude-response, .font-claude-message';
const NOISE_SELECTOR =
  '[data-testid="message-actions"], [data-cds="TurnStatus"], [data-find-omitted], .sr-only';

interface DomMessage {
  element: HTMLElement;
  role: 'user' | 'assistant';
}

function isUserElement(element: Element): boolean {
  return element.matches(USER_SELECTOR);
}

function isAssistantElement(element: Element): boolean {
  return element.matches(ASSISTANT_SELECTOR);
}

function collectMessages(): DomMessage[] {
  const rows = document.querySelectorAll<HTMLElement>('[data-testid="transcript-row"]');
  if (rows.length > 0) {
    const messages: DomMessage[] = [];
    for (const row of rows) {
      const user = isUserElement(row) ? row : row.querySelector<HTMLElement>(USER_SELECTOR);
      const assistant = isAssistantElement(row)
        ? row
        : row.querySelector<HTMLElement>(ASSISTANT_SELECTOR);
      if (user) messages.push({ element: user, role: 'user' });
      else if (assistant) messages.push({ element: assistant, role: 'assistant' });
    }
    if (messages.length > 0) return messages;
  }

  return Array.from(
    document.querySelectorAll<HTMLElement>(`${USER_SELECTOR}, ${ASSISTANT_SELECTOR}`),
  )
    .filter((element) => !element.parentElement?.closest(`${USER_SELECTOR}, ${ASSISTANT_SELECTOR}`))
    .map(
      (element): DomMessage => ({
        element,
        role: isUserElement(element) || element.querySelector(USER_SELECTOR) ? 'user' : 'assistant',
      }),
    )
    .sort((a, b) =>
      a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
}

function extractText(element: HTMLElement, role: 'user' | 'assistant'): string {
  if (role === 'user') {
    return (element.innerText || element.textContent || '').trim();
  }

  const blocks = element.querySelectorAll<HTMLElement>(ASSISTANT_TEXT_SELECTOR);
  const parts: string[] = [];
  for (const block of blocks) {
    if (block === element) continue;
    const closest = block.parentElement?.closest(ASSISTANT_TEXT_SELECTOR);
    if (closest && closest !== element && element.contains(closest)) continue;
    if (block.closest(NOISE_SELECTOR)) continue;
    const text = (block.innerText || block.textContent || '').trim();
    if (text) parts.push(text);
  }

  if (parts.length > 0) return parts.join('\n\n').trim();
  return (element.innerText || element.textContent || '').trim();
}

function countImages(element: HTMLElement): number {
  let images = 0;
  for (const image of element.querySelectorAll('img')) {
    if (image.closest('button')) continue;
    images += 1;
    if (images >= 50) break;
  }
  return images;
}

export function getDomMessages(): ConversationMessage[] {
  const messages: ConversationMessage[] = [];
  let index = 0;

  for (const { element, role } of collectMessages()) {
    const text = extractText(element, role);
    const images = countImages(element);
    if (!text && images === 0) continue;

    messages.push({
      id:
        element.getAttribute('data-message-uuid') ||
        element.getAttribute('data-message-id') ||
        `claude-dom-${index}`,
      role,
      text,
      images,
    });
    index += 1;
  }

  return messages;
}

export function countDomMessages(): number {
  return collectMessages().length;
}

/** Count assistant transcript rows without extracting their text. */
export function countDomAssistantMessages(): number {
  return collectMessages().filter((message) => message.role === 'assistant').length;
}

function readModelLabel(element: Element | null): string {
  if (!element) return '';
  const text = (element.textContent || (element as HTMLElement).innerText || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text) return text;
  return (element.getAttribute('aria-label') || element.getAttribute('title') || '').trim();
}

function looksLikeClaudeModel(text: string): boolean {
  if (!text || text.length > 80) return false;
  return /(claude|sonnet|opus|haiku|fable|mythos)/i.test(text);
}

export function getModelInfo(): ProviderModelInfo {
  const direct = document.querySelector<HTMLElement>(
    '[data-testid*="model"], [data-testid*="model-selector"], [aria-label*="model" i]',
  );
  let label = readModelLabel(direct);
  let slug =
    direct?.getAttribute('data-model') ||
    direct?.getAttribute('data-model-slug') ||
    direct?.getAttribute('data-testid')?.match(/claude[-_a-z0-9.]+/i)?.[0] ||
    '';

  if (!looksLikeClaudeModel(label)) {
    label = '';
    const candidates = document.querySelectorAll<HTMLElement>(
      '[data-testid*="model"], [aria-label*="model" i], ' +
        'button[aria-haspopup], [role="button"][aria-haspopup], ' +
        'form button, [data-testid*="composer"] button',
    );
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const text = readModelLabel(candidates[i]);
      if (looksLikeClaudeModel(text)) {
        label = text;
        slug =
          candidates[i].getAttribute('data-model') ||
          candidates[i].getAttribute('data-model-slug') ||
          slug;
        break;
      }
    }
  }

  const hints = `${slug} ${label}`.trim();
  return {
    slug,
    label: label || slug,
    hints,
    reasoning: false,
  };
}

export function isStreaming(): boolean {
  return Boolean(
    document.querySelector(
      '[data-testid="stop-button"], button[aria-label="Stop response"], ' +
        'button[aria-label*="Stop response"], button[aria-label*="停止"]',
    ),
  );
}
