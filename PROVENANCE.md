# Provenance

This repository is an independent implementation of an LLM context-usage meter, built from the requirements discussed in this project.

## What was not used

- No source code, bundled JavaScript, images, icons, or description text from AI Toolbox (or any other similar extension) was copied into this repository.
- The README's mention of AI Toolbox is a functional comparison ("a similar kind of tool"), not a claim of derivation or replication. The UI is implemented independently with plain HTML/CSS/SVG.
- The extension icon was generated locally for this project. The screenshots in `docs/` use mock data and do not contain real conversations.

## Runtime third-party code

The extension bundles the following runtime dependencies:

- **gpt-tokenizer 4.1.2** (MIT, Copyright (c) 2023-2024 Bazyli Brzoska), which is a port of OpenAI's **tiktoken** (MIT, Copyright (c) 2022 OpenAI, Shantanu Jain). The BPE data is included in the bundle.
- **fflate 0.8.4** (MIT, Copyright (c) 2026 Arjun Barrett), used by the Export Analyzer to read ZIP files locally.

The full license texts are in [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt) and are copied into the built package.

Development tools (esbuild, TypeScript, Biome, jsdom, @types/chrome) are not distributed in the extension package.

## Data access approach

- The live meter uses each site's own same-origin API with the user's existing session. This is documented in the README and privacy policy, and is separate from the Export Analyzer.
- The Export Analyzer only reads a file that the user explicitly selected from an official data export. It makes no network requests and does not use login tokens.
- No data is sent to the developer or any third-party server.

## Maintenance

If additional third-party code or assets are added, update this file and `THIRD_PARTY_LICENSES.txt` together, and verify that the built package includes the required notices.
