# Contributing

Context Meter for ChatGPT へのコントリビュートありがとうございます。

## 開発環境

- Node.js 20 以上（CI は Node 22）
- Chrome（Manifest V3）
- npm

```bash
npm install
npm run verify
```

`npm run verify` は以下をまとめて実行します。

- TypeScript の型チェック
- 会話パーサー・使用量計算・上限のユニットテスト
- ビルド
- jsdom によるコンテンツスクリプトのスモークテスト
- 設定画面のスモークテスト

## 拡張機能の読み込み

```bash
npm run build
```

`chrome://extensions/` → デベロッパーモード → 「パッケージ化されていない拡張機能を読み込む」→ `dist/` を選択します。

## パッケージ作成

```bash
npm run package
```

`artifacts/llm-context-meter-v<version>.zip` が作成されます。Chrome ウェブストアへの提出や GitHub Release に利用できます。

## プルリクエスト

- `npm run verify` が通ることを確認してください。
- `dist/` や `artifacts/` はコミットしないでください（`.gitignore` 済み）。
- 会話データを外部へ送信する変更は受け付けません。
- UI やロジックを変更した場合は、README / CHANGELOG の更新もお願いします。
- ChatGPT の DOM / API 変更で壊れやすいため、再現手順や「デバッグ / 上限情報」の内容があると助かります。

## ライセンス

MIT
