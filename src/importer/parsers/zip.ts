import { unzipSync } from 'fflate';

export interface ExportFile {
  payload: unknown;
  warnings: string[];
  sourceName: string;
}

const MAX_BYTES = 200 * 1024 * 1024;

function isZip(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 4) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function parseJson(text: string, sourceName: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${sourceName} のJSONを解析できませんでした`);
  }
}

function readZip(buffer: ArrayBuffer): ExportFile {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(buffer));
  } catch {
    throw new Error('ZIPを展開できませんでした。壊れていないか確認してください');
  }

  const names = Object.keys(entries);
  const conversationName =
    names.find((name) => /(^|\/)conversations\.json$/i.test(name)) ??
    names.find((name) => /conversations.*\.json$/i.test(name));

  if (!conversationName) {
    throw new Error('ZIP内に conversations.json が見つかりませんでした');
  }

  const text = new TextDecoder().decode(entries[conversationName]);
  const payload = parseJson(text, conversationName);
  const warnings: string[] = [];
  if (/export_url/.test(text) && !/chat_messages|mapping/.test(text)) {
    throw new Error(
      'エクスポートのmanifestのみが含まれています。メールのリンクからZIPをダウンロードしてください',
    );
  }
  if (names.length > 1) {
    warnings.push(`ZIP内の ${names.length} ファイルのうち ${conversationName} を使用しました`);
  }

  return { payload, warnings, sourceName: conversationName };
}

export function readExportBuffer(fileName: string, buffer: ArrayBuffer): ExportFile {
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error('ファイルが大きすぎます（200MB以下にしてください）');
  }

  if (isZip(buffer) || /\.zip$/i.test(fileName)) {
    return readZip(buffer);
  }

  const text = new TextDecoder().decode(new Uint8Array(buffer));
  if (/export_url/.test(text) && !/chat_messages|mapping/.test(text)) {
    throw new Error(
      'エクスポートのmanifestのみが含まれています。メールのリンクからZIPをダウンロードしてください',
    );
  }
  return { payload: parseJson(text, fileName), warnings: [], sourceName: fileName };
}
