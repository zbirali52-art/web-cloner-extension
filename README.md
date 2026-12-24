# web-cloner-extension

Web Cloner & Resource Extractor Suite — Chromium extension and Python CLI tools to capture, offline-bundle, and extract production HTML,...

![CI](https://github.com/zbirali52-art/web-cloner-extension/actions/workflows/ci.yml/badge.svg) ![License](https://img.shields.io/badge/License-MIT-yellow.svg) ![Stack](https://img.shields.io/badge/Stack-Browser%20Extension%20%28Manifest%20V3%29-blue)

## Problem & Use Case

Web Cloner & Resource Extractor Suite — Chromium extension and Python CLI tools to capture, offline-bundle, and extract production HTML,... Built and maintained by `zbirali52-art` as a focused, production-oriented tool — see the architecture and original notes below for the exact workflow it serves.

## Architecture & Features

- `.env.example`
- `.github`
- `.gitignore`
- `LICENSE`
- `README.md`
- `background.js`
- `content.js`

```mermaid
flowchart LR
    User[User / Operator]
    envexample[.env.example]
    github[.github]
    gitignore[.gitignore]
    LICENSE[LICENSE]
    READMEmd[README.md]
    backgroundjs[background.js]
    contentjs[content.js]
    User --> envexample
    envexample --> github
    github --> gitignore
    gitignore --> LICENSE
    LICENSE --> READMEmd
    READMEmd --> backgroundjs
    backgroundjs --> contentjs
```

## Tech Stack & Project Structure

- **Primary stack:** Browser Extension (Manifest V3)
- **License:** MIT

```
.github/
  workflows/
    ci.yml
icons/
  icon128.png
  icon16.png
  icon48.png
tests/
  structure.test.mjs
.env.example
.gitignore
background.js
content.js
hud_ui.css
hud_ui.js
injected_interceptor.js
LICENSE
manifest.json
overlay_renderer.js
overlay_renderer.ts
popup.css
popup.html
popup.js
README.md
ta_engine.js
ta_engine.ts
timeframe_buffer.js
```

## Quick Start

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder.
4. Reload the extension after any code change (no build step).

```bash
node --test tests/   # validate manifest + JS syntax
```

## Configuration

All configuration is via environment variables. Copy `.env.example` to `.env` and fill in values — real secrets are never committed.

## Roadmap / Security Notes

- Keep dependencies pinned and environment-variable driven; rotate any credential that was ever committed.
- Run the test suite and CI on every change; keep entrypoints (`index.html`, `manifest.json`, deployment configs) intact.


## Original Project Documentation

# web-cloner-extension

Web Cloner & Resource Extractor Suite — Chromium extension and Python CLI tools to capture, offline-bundle, and extract production HTML, CSS, fonts, and assets.

![CI](https://github.com/zbirali52-art/web-cloner-extension/actions/workflows/ci.yml/badge.svg) ![License](https://img.shields.io/badge/License-MIT-yellow.svg) ![Stack](https://img.shields.io/badge/Stack-Browser%20Extension%20%28Manifest%20V3%29-blue)

## Problem & Use Case

Web Cloner & Resource Extractor Suite — Chromium extension and Python CLI tools to capture, offline-bundle, and extract production HTML, CSS, fonts, and assets. Built and maintained by `zbirali52-art` as a focused, production-oriented tool — see the architecture and original notes below for the exact workflow it serves.

## Architecture & Features

- `.env.example`
- `.github`
- `.gitignore`
- `LICENSE`
- `README.md`
- `background.js`
- `content.js`

```mermaid
flowchart LR
    User[User / Operator]
    envexample[.env.example]
    github[.github]
    gitignore[.gitignore]
    LICENSE[LICENSE]
    READMEmd[README.md]
    backgroundjs[background.js]
    contentjs[content.js]
    User --> envexample
    envexample --> github
    github --> gitignore
    gitignore --> LICENSE
    LICENSE --> READMEmd
    READMEmd --> backgroundjs
    backgroundjs --> contentjs
```

## Tech Stack & Project Structure

- **Primary stack:** Browser Extension (Manifest V3)
- **License:** MIT

```
.github/
  workflows/
    ci.yml
icons/
  icon128.png
  icon16.png
  icon48.png
.env.example
.gitignore
background.js
content.js
hud_ui.css
hud_ui.js
injected_interceptor.js
LICENSE
manifest.json
overlay_renderer.js
overlay_renderer.ts
popup.css
popup.html
popup.js
README.md
ta_engine.js
ta_engine.ts
timeframe_buffer.js
```

## Quick Start

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder.
4. Reload the extension after any code change (no build step).

```bash
node --test tests/   # validate manifest + JS syntax
```

## Configuration

All configuration is via environment variables. Copy `.env.example` to `.env` and fill in values — real secrets are never committed.

## Roadmap / Security Notes

- Keep dependencies pinned and environment-variable driven; rotate any credential that was ever committed.
- Run the test suite and CI on every change; keep entrypoints (`index.html`, `manifest.json`, deployment configs) intact.


## Original Project Documentation

# 🌐 Web Cloner & Resource Extractor Suite

A Chromium extension and automated toolset designed for developers and designers to capture, extract, and cleanly package live web pages into self-contained, offline-runnable templates.

---

## ⚡ Features

- **DOM & Style Serialization**: Captures computed CSS styles, layout structures, and media assets in a single pass.
- **Resource Bundling**: Automatically resolves and packages external images, fonts, and inline SVGs into local relative paths.
- **Selective Folder Output**: Directs output bundles to designated workspace folders for instant pair-programming with AI coding agents.
- **Single-File Standalone Builds**: Generates self-contained HTML files ready for local execution and rapid redesign.

---

## 📦 Installation & Usage

1. Open Chrome / Brave and navigate to `chrome://extensions/`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the `extension/` directory.
4. Navigate to any web page and click the extension icon to extract and package assets.
