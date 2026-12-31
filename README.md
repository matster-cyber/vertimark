# VertiMark — Vertical Bookmarks Menu for Firefox

**VertiMark** is a 100% local Firefox WebExtension (Manifest V3) that displays your browser bookmarks (or imported bookmark files) in a clean vertical browser-menu style with nested folder submenus.

## Features

- **Vertical Browser Menu Popup (Toolbar Icon)**
  - **Cascading Flyout Submenus**: Click any folder to open or close its vertical submenu beside it, just like a native browser menu.
  - **Drill-Down Submenus**: Firefox AppMenu-style vertical subviews with a back header and clickable breadcrumbs.
  - **Collapsible Tree**: Inline expandable folders with persistent open/closed state.
- **Vertical Sidebar Panel** (`Alt+Shift+V`)
  - Docks natively in Firefox's sidebar with Drill-Down Submenus or Collapsible Tree view.
- **Add to Bookmarks & `+` New Website / Folder**
  - Click the bookmark icon to save the current tab, or click **`+`** to add any website or new folder manually.
  - Check **Add to VertiMark only** to keep the bookmark or folder exclusively in VertiMark's local storage without modifying Firefox's built-in bookmarks.
- **One-Click Light / Dark / Black & White Themes**
  - Cycle between Light, Dark, and high-contrast Black & White themes directly inside the popup or sidebar header (or match your system theme in Options).
- **Live Firefox Bookmarks + Local Import/Export**
  - Displays your live Firefox bookmarks (`Bookmarks Menu`, `Bookmarks Toolbar`, `Other Bookmarks`, `Mobile Bookmarks`) and updates automatically when bookmarks change.
  - Import standard **Netscape Bookmark HTML** (`bookmarks.html` from Firefox/Chrome/Edge/Safari) or **JSON** bookmark backups either as a **Local VertiMark Collection** (without touching Firefox's bookmarks) or directly into Firefox Bookmarks.
  - Export bookmarks locally to HTML or JSON at any time.
- **Full Organization (Drag & Drop, Edit, Move, Sort, Undo)**
  - Drag and drop bookmarks or folders to reorder them or move them into other folders, or right-click for **Edit Bookmark**, **Rename** (`F2`), **Move to Folder**, **New Subfolder**, and **Delete** (with confirmation for non-empty folders and 5-second **Undo** for local VertiMark collections).
  - Choose between **Manual**, **Folders First (A–Z)**, or **Alphabetical (A–Z)** sorting, and optionally remember your last open folder across popup re-opens.
- **100% Local & Hardened Security**
  - Enforced by strict Content Security Policy (`connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';`) and zero telemetry (`data_collection_permissions: ["none"]`).
  - Strict URL scheme allowlist (`http:`, `https:`, and safe `about:` pages) blocks `javascript:`, `data:`, and `file:` URLs on import, creation, editing, and opening.
  - Zero `innerHTML` sinks, 10 MB / 32-level import safety caps, and zero third-party dependencies.
- **Permissions**:
  - `bookmarks`: Read, create, edit, move, and delete Firefox bookmarks.
  - `storage`: Save local VertiMark collections, preferences, and folder state locally.
  - `tabs`: Open bookmarks in current/new/background tabs and pre-fill the active tab in **Add to Bookmarks**.
- **Keyboard Navigation & Context Menu**
  - `ArrowUp` / `ArrowDown` to navigate, `ArrowRight` / `Enter` to open submenus or bookmarks, `ArrowLeft` / `Escape` to close submenus, `/` to focus search.
  - Left-click to open, Middle-click or `Ctrl+Click` to open in background tab, `Shift+Click` for new window, and Right-click for context actions (including **Open All in Tabs**, **Bookmark Current Tab Here**, **Rename**, and **Delete**).

## Installation in Firefox

### Option 1: Load Unpacked (Recommended for Local Development / Testing)
1. Open Firefox and navigate to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select the `manifest.json` file in this folder.
4. Click the **VertiMark** icon in your toolbar (or press `Alt+Shift+B` for the vertical menu popup / `Alt+Shift+V` for the vertical sidebar).

### Option 2: Install Packaged `.xpi`
A ready-to-install archive can be packaged in `dist/vertimark-<version>.xpi`.
- For **Firefox Developer Edition**, **Firefox Nightly**, or **Firefox ESR**, set `xpinstall.signatures.required` to `false` in `about:config`, then drag and drop the `.xpi` file into Firefox (or install via `about:addons` -> gear icon -> *Install Add-on From File...*).
- For standard release Firefox, you can either load temporarily via `about:debugging` or self-sign the `.xpi` for personal use on [addons.mozilla.org](https://addons.mozilla.org/developers/).

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+B` | Open VertiMark vertical bookmarks popup |
| `Alt+Shift+V` | Toggle VertiMark vertical sidebar |
| `/` | Focus bookmark search |
| `ArrowUp` / `ArrowDown` | Move through vertical menu items |
| `ArrowRight` / `Enter` | Open folder submenu or launch bookmark |
| `ArrowLeft` / `Escape` | Close current submenu / go back |
| `F2` | Inline rename focused bookmark or folder |

## Version History

See [CHANGELOG.md](CHANGELOG.md) for a full history of releases and changes.

## Project Structure

```text
vertimark/
├── manifest.json                 # Firefox Manifest V3 manifest (CSP connect-src 'none')
├── icons/
│   └── vertimark.svg             # Extension SVG icon
├── shared/
│   ├── styles.css                # Firefox-native light/dark/B&W vertical menu styling
│   ├── url-safety.js             # Strict URL scheme allowlist (blocks javascript:/data:/file:)
│   ├── icons.js                  # DOM-safe local SVG icons & deterministic domain monograms
│   ├── importer.js               # Hardened Netscape HTML & JSON parser/deduplicator/exporter
│   ├── bookmarks-service.js      # Firefox bookmarks API + local collections + move/undo/state
│   ├── quick-bookmark.js         # Theme toggle + unified Add to Bookmarks / + drawer
│   └── menu-renderer.js          # Vertical menu engine (flyout, drill-down, tree, drag-drop, inline dialogs)
├── popup/                        # Toolbar vertical menu popup
├── sidebar/                      # Native Firefox vertical sidebar panel
├── options/                      # Local import/export manager & settings UI
└── tests/
    └── test.html                 # Zero-dependency local unit tests & interactive preview
```
