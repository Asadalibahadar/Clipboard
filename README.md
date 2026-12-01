# Clipboard Buddy

**Created by [Asad Ali Bahadar](https://instagram.com/asadalibahadar)**

## About

**Clipboard Buddy** is a lightweight, privacy-first Chrome extension (Manifest V3) designed to make copying, finding, and reusing text effortless. Inspired by the clean, high-contrast iOS 27 light-mode aesthetic, it automatically captures every text you copy across the web, keeps your history organized locally in your browser, and lets you create instant text-expansion shortcuts (**Quick Snippets**) that auto-fill with zero delay.

- **100% Local & Private**: All clipboard history and snippets are stored locally via `chrome.storage.local`—nothing is ever sent to external servers.
- **Fast & Minimal**: Built with vanilla HTML, CSS, and JavaScript for instant popup load times and smooth animations.
- **Developer**: [Asad Ali Bahadar](https://instagram.com/asadalibahadar)

## One-Click Download

**[Download Clipboard Buddy (.zip)](clipboard-buddy.zip?raw=true)**

## How to Install in Chrome

1. Click **Download Clipboard Buddy (.zip)** above and unzip the downloaded file.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the unzipped folder (the folder containing `manifest.json`).
5. Pin **Clipboard Buddy** to your Chrome toolbar for instant one-click access.

## Features

- **Automatic Clipboard History**: Saves every text you copy or cut from any website in chronological order (newest at the top), persisted locally across browser sessions.
- **One-Click Copy**: Click any saved clip card to copy it back to your clipboard immediately.
- **Search & Pinning**: Instant search (`/` or `⌘K` / `Ctrl+K`) and pinning to keep important snippets at the top and protected when clearing history.
- **Quick Snippets Auto-Fill**: Assign a short key (e.g. `A11`) to any text (e.g. `Allow to Open`) in the **Snippets** tab, then type that key in any website input to auto-fill instantly with zero delay.
- **Safe Select Mode**: Toggle **Safe Select** on to select and copy text (such as tracking IDs or links) without triggering clicks or opening pages.
- **Multi-Copy Mode**: Toggle **Multi-Copy** on to stack multiple copied items line by line (1st copy on row 1, 2nd on row 2, 3rd on row 3, etc.) ready to paste together; turn it off for normal individual copy.
