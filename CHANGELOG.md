# Changelog

All notable changes to **VertiMark** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
