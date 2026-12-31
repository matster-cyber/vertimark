# Changelog

All notable changes to **VertiMark** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.1] - 2026-12-31

### Fixed
- Replaced the Settings button icon with a proper cogwheel gear icon so it is visually distinct from the Sun (Light/Dark mode) toggle icon.

## [1.1.0] - 2026-12-30

### Added
- **In-extension Light / Dark mode switch**: Added a one-click Sun/Moon theme toggle directly in both the Toolbar Popup and Vertical Sidebar headers, synced live across popup, sidebar, and options.
- **"Bookmark to VertiMark" (VertiMark-only bookmarking)**:
  - Added a quick Bookmark button in the Popup and Sidebar headers that opens an inline drawer pre-filled with the active tab's title and URL.
  - Saves bookmarks exclusively to VertiMark's local collections (`VertiMark Bookmarks` by default, or any local collection/folder, with optional inline subfolder creation) without modifying Firefox's built-in bookmarks.
  - Highlights the bookmark icon automatically when visiting a page already saved in VertiMark.
- Enabled right-click **"Bookmark Current Tab Here"** and **"New Subfolder..."** actions on folders inside local VertiMark collections.

### Fixed
- Added CSS `color-scheme: light` / `color-scheme: dark` rules so Firefox's native `<select>` dropdowns, scrollbars, and form controls match the selected theme properly.

## [1.0.1] - 2026-12-30

### Changed
- **Click-to-open folders**: Flyout folder submenus now open only when clicked (or activated via keyboard `Enter` / `ArrowRight`) instead of opening automatically on hover.
- Clicking an already-open flyout folder now toggles its submenu closed.
- Removed the unused `hoverOpenDelay` preference.

## [1.0.0] - 2026-12-30

### Added
- Initial release of **VertiMark**, a 100% local Firefox Manifest V3 vertical bookmarks addon (`connect-src 'none'`).
- **Toolbar Popup** (`Alt+Shift+B`) with Cascading Flyout Submenus, Drill-Down Submenus, and Collapsible Tree modes.
- **Native Vertical Sidebar** (`Alt+Shift+V`) with Drill-Down Submenus and Collapsible Tree modes.
- Live sync with Firefox's built-in bookmarks (`browser.bookmarks`).
- Local Netscape Bookmark HTML (`bookmarks.html`) and JSON importer/exporter (import as a local VertiMark collection or directly into Firefox Bookmarks).
- Local-only SVG icons and deterministic domain monogram badges (zero external network requests).
- Instant recursive search (`/`), keyboard navigation, and right-click context menu.
- Local unit test suite and interactive preview (`tests/test.html`).
