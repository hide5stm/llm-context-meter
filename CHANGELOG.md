# Changelog

All notable changes to this project are documented in this file.

## [0.4.3] - 2026-12-14

### Changed

- Strict API budget: all live API operations now share a **3-minute minimum interval**, including manual refresh, completed answers, scrolling, catalog probes, and plan detection.
- Removed automatic plan detection after conversation fetches. The cached plan or the configured plan is used; detection only runs when the user toggles auto-plan back on.
- Increased the ChatGPT access-token memory cache from 5 to 30 minutes to reduce session endpoint calls.
- HTTP 429 now pauses all API access for **15 minutes** (was 5), and the pause timestamp is persisted in `chrome.storage.local` so reloading a page does not bypass it.
- The API budget is no longer reset when switching conversations. The last-call timestamp is stored locally and shared across tabs/reloads, so the 3-minute interval is global for the browser profile.
- The 429 cooldown is also shared across tabs/reloads.

## [0.4.2] - 2026-12-14

### Added

- Local API call counter in the detail panel's "デバッグ / 上限情報".
  - Shows calls for the current page, today, and the cumulative total.
  - Breaks counts down by kind: conversation, session, plan, catalog, organization, other.
  - Counts only actual fetch attempts and persists aggregate counts in `chrome.storage.local`; URLs, request bodies, and conversation data are never stored.
  - Keeps a 14-day daily history for the "today" count.
- Unit tests for API classification and counter normalization.

## [0.4.1] - 2026-12-14

### Fixed

- Reduced live API traffic to avoid HTTP 429 rate limits.
  - Opening a conversation now shows a DOM-only estimate and makes no API request.
  - The conversation API is fetched once after a new answer settles, after about 100 lines (≈2,400px) of scrolling, or on manual refresh.
  - Streaming text no longer triggers API refreshes; DOM mutations only re-render the estimate.
  - DOM changes no longer trigger network requests.
  - Conversation responses are cached for 60 seconds, and automatic calls have cooldowns (10s after an answer, 30s after scrolling).
  - After an HTTP 429 response, API access is paused for 5 minutes and the error is shown.
  - Plan detection runs only once after the first successful fetch and the result is reused. The model catalog is now fetched only when "再取得" is pressed.
- Added `countDomAssistantMessages()` to both providers for cheap new-answer detection.

## [0.4.0] - 2026-12-13

### Added

- **Export Analyzer** (API-free): a dedicated `importer.html` page that analyzes official ChatGPT / Claude data exports locally.
  - Reads a ZIP (`conversations.json` via `fflate`) or a standalone `conversations.json`.
  - ChatGPT: restores the active branch from `mapping` / `current_node` and uses `default_model_slug`.
  - Claude: aggregates `chat_messages` (text, tool use/result, attachment `extracted_content`) and asks the user to pick the model.
  - Runs parsing, ZIP extraction, and tokenization in a Web Worker; no network requests.
  - Saves up to 50 local reports (title up to 80 characters, no conversation text, ID, or raw file).
  - Copy a report as JSON or Markdown; delete individual reports or all reports.
- "エクスポートを解析" button in the popup.
- `THIRD_PARTY_LICENSES.txt` with full MIT texts for gpt-tokenizer, tiktoken, and fflate; licenses are copied into the built package and checked in CI.
- `PROVENANCE.md` describing the implementation's origin and third-party code.
- Unit tests for the ChatGPT/Claude export parsers, ZIP handling, and limit analysis; importer UI smoke test.

### Changed

- Split the pure ChatGPT / Claude conversation parsers into `parse.ts` so the importer bundles contain no private API endpoints or token handling.
- Removed the Codex model-catalog probe endpoint (`/backend-api/codex/models`); only `/backend-api/models` is queried.
- Hard-limit samples now store a short non-reversible conversation hash instead of the raw conversation ID.
- Debug copy is allowlisted to model/context/compaction fields; raw conversation payloads and catalog entries are no longer copied.
- The popup can now delete all hard-limit samples.
- Build keeps license comments (`legalComments: 'eof'`) and bundles license files.
- README, privacy policy, and package metadata updated for the import workflow and the deferred store release.

## [0.3.0] - 2026-12-12

### Added

- Claude.ai web chat support (claude.ai/chat, cookie-based API + DOM fallback).
- Provider Adapter architecture (`content/providers/`) with independent ChatGPT and Claude adapters.
- Claude model-window table (1M / 500K / 200K) and soft limit at 95% by default.
- Provider tabs in the settings popup with independent ChatGPT / Claude settings.
- Provider-aware hard-limit samples and active-provider persistence.
- Claude smoke test and unit tests for the parser, model windows, and settings migration.
- Biome lint/format and CI integration.

### Changed

- Extension renamed to **LLM Context Meter**.
- Settings schema migrated to v2 (`providers.chatgpt` / `providers.claude`); v1 settings are migrated automatically.
- Claude tokens are approximated with o200k (Anthropic's tokenizer is not public).
- Host permissions now include `https://claude.ai/*`.

## [0.2.0] - 2026-12-12

### Added

- Two-tier meter: outer ring for the soft / compaction limit, inner ring for the hard limit.
- Model catalog probe (`/backend-api/models`, `/backend-api/codex/models`) with a debug section and copy button.
- Conversation metadata scan for `context`, `token`, `limit`, `compact`, `truncate`, `window`, and `max` fields.
- Hard-limit sources: catalog `max_context_window`, model-native estimate, custom value, or a measured sample.
- Automatic and manual hard-limit recording; measured samples can be applied from the popup.
- Separate soft/hard limit settings and samples list in the popup.
- CI workflow and release packaging workflow.
- Privacy policy, contribution guide, screenshots, and package/release scripts.

### Changed

- Soft limit is now the plan/model request window (compaction start); model-native windows are used for the hard-limit estimate.
- API model slugs take precedence over conflicting DOM labels.
- Panel shows model ID, soft/hard bars, compaction state, and overage.

## [0.1.2] - 2026-12-12

### Added

- Overage display (`超過 +N tokens`) and hard-limit-adjacent warning.
- Model ID row in the detail panel.

### Fixed

- API model slugs now take precedence over conflicting DOM labels.

## [0.1.1] - 2026-12-12

### Added

- Model detection from conversation API slugs and message metadata.
- Astra / GPT-6 Pro model-specific context limit.
- Broader DOM model-picker fallbacks and a model ID row.

## [0.1.0] - 2026-12-12

### Added

- Initial Chrome Manifest V3 extension.
- ChatGPT context meter with o200k tokenizer, API extraction, and DOM fallback.
- Ring meter, detail panel, drag position, and settings popup.
- Plan auto-detection and configurable thresholds.
