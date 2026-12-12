# Changelog

All notable changes to this project are documented in this file.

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
