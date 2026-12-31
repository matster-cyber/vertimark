# Changelog

All notable changes to **VertiMark** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-31

### Added — Functionality
- **Drag-and-Drop Reordering & Moving**: Drag bookmarks and folders to reorder them or drop them into another folder (in both Firefox Bookmarks and local VertiMark collections), with visual drop-line/drop-into indicators and cycle protection.
- **"Move to Folder..." Context Action**: Right-click any bookmark or folder to move it via an inline folder picker.
- **Edit Bookmark (Title + URL)**: Right-click any bookmark and choose **Edit Bookmark...** to update both title and URL inline without leaving the popup.
- **Inline New Subfolder Dialog**: Replaced `window.prompt()` with an in-extension inline dialog so creating subfolders never closes the Firefox toolbar popup.
- **Delete Confirmation, Undo & Bulk-Open Safety Guard**:
  - Deleting a non-empty folder prompts an inline confirmation dialog.
  - Deleting items from local VertiMark collections shows a 5-second **Undo** toast button to restore the item/folder immediately.
  - Opening more than 12 bookmarks at once with **Open All in Tabs** asks for inline confirmation first.
- **Collection Renaming, Sorting & Duplicate Detection**:
  - Inline **Rename** button for local collections on the Options page.
  - New **Folder Sort Order** preference (`Manual`, `Folders First (A–Z)`, `Alphabetical (A–Z)`).
  - Live duplicate-URL notice in the **Add to Bookmarks** / **`+`** drawer, plus a **Skip duplicate URLs on import** checkbox in Options.
- **Remember Last Open Folder**: Persists and restores open flyout/drill-down folders per source across popup re-opens (configurable in Options).

### Security
- **Strict URL Scheme Allowlist** (`shared/url-safety.js`): Blocks dangerous URL schemes (`javascript:`, `data:`, `vbscript:`, `file:`, etc.) across HTML/JSON import, manual creation, editing, and bookmark opening — allowing only `http:`, `https:`, and safe Firefox `about:` pages.
- **Zero `innerHTML` Sinks**: Rewrote SVG icon construction in `shared/icons.js` to use pure `document.createElementNS` DOM APIs and replaced all `.innerHTML = ""` clears with `.replaceChildren()` across the entire extension.
- **Import Size, Depth & Prototype Pollution Guards**: Enforced a 10 MB file size cap, 32-level nesting depth cap, and `__proto__`/`constructor`/`prototype` key stripping in `shared/importer.js`.
- **Hardened CSP & AMO Data-Collection Attestation**: Added `object-src 'none'; base-uri 'none'; form-action 'none';` to `manifest.json` CSP and declared `data_collection_permissions: { required: ["none"] }`.
- **Local Storage Quota Handling**: Wrapped `browser.storage.local.set` writes with clear quota-exceeded error handling instead of silent failures.

## [1.4.0] - 2026-12-31

### Added
- **Inline Rename for Bookmarks & Folders**:
  - Right-click any bookmark or folder (in either Firefox Bookmarks or local VertiMark collections) and select **Rename Bookmark** / **Rename Folder**, or press **`F2`** while an item is focused.
  - Renames inline right inside the menu item (`Enter` or click away to save, `Escape` to cancel) without closing the Firefox toolbar popup.

## [1.3.1] - 2026-12-31

### Changed
- Updated the **Black & White** theme (`data-theme="bw"`) to a dark/charcoal gray background (`#141414` / `#1c1c1c`) with pure white text, folders, icons, and monochrome bookmark badges.

## [1.3.0] - 2026-12-31

### Added
- **Black & White (Monochrome) theme**: Added a crisp high-contrast Black & White theme option (`data-theme="bw"`) with monochrome folder icons and domain badges.
- Updated the in-extension theme toggle button (Popup & Sidebar) to cycle through **Light → Dark → Black & White → Light** with Moon, Contrast, and Sun icons, and added **Black & White** to the Settings page dropdown.

## [1.2.2] - 2026-12-31

### Fixed
- **Smooth Cascading Flyout Submenus**:
  - Switched flyout folder opening/closing to **incremental in-place DOM updates** instead of rebuilding the entire menu container, keeping parent columns motionless and preserving their vertical and horizontal scroll positions.
  - Removed the CSS `width` transition on `html, body` in the popup, which caused Firefox's OS-level popup window frame to jitter/stutter while resizing.
  - Matched root column width (`340px`) and submenu column widths (`225px`) cleanly to the popup dimensions (`340px` → `565px` → `790px`) so the root column never jumps width when a submenu opens.
  - Added GPU-composited (`translate3d` + `opacity`) slide-in and slide-out animations for opening and closing flyout columns (including keyboard `Escape` / `ArrowLeft`).

## [1.2.1] - 2026-12-31

### Changed
- **Smooth folder opening animations** across all three menu modes:
  - **Flyout Submenus**: Newly opened submenu columns glide in smoothly (`210ms cubic-bezier(0.22, 1, 0.36, 1)`) without re-animating parent columns, paired with smoother popup width easing and horizontal scrolling.
  - **Drill-Down Submenus**: Directional slide-in transitions when entering a folder or navigating back via the back button, breadcrumbs, or keyboard.
  - **Collapsible Tree**: In-place CSS Grid expand/collapse animations (`0fr` ↔ `1fr`) with smoothly rotating folder chevrons that preserve scroll position.
  - Respects `prefers-reduced-motion: reduce`.

## [1.2.0] - 2026-12-31

### Added
- **`+` Add Website or Folder button**: Added a `+` button in both the Toolbar Popup and Vertical Sidebar headers to manually create a new website bookmark or folder anywhere in Firefox Bookmarks or a local VertiMark collection.
- **"Add to VertiMark only" checkbox**: Both the **Add to Bookmarks** drawer and the **`+` Add Website or Folder** drawer now include an **Add to VertiMark only** checkbox. When unchecked, items are saved to Firefox Bookmarks (with a full Firefox folder picker); when checked, items are saved exclusively to VertiMark's local storage.

### Changed
- Renamed the quick-bookmark action from "Bookmark to VertiMark" to **Add to Bookmarks** with the opt-in **Add to VertiMark only** checkbox.
- Bookmark indicator icon now reflects whether the current page is saved in either Firefox Bookmarks or VertiMark.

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
