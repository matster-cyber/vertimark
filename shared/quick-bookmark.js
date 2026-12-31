/**
 * Shared UI controllers for:
 *  1. One-click Light / Dark / Black & White Theme toggle button inside popup & sidebar
 *  2. Unified inline drawer supporting:
 *     - "Add to Bookmarks" (current tab, with "Add to VertiMark only" checkbox)
 *     - "+" Add Website or Folder (manual website or new folder, with "Add to VertiMark only" checkbox)
 *     - Strict URL validation + live duplicate-URL warning
 */

import { createSvgIcon } from "./icons.js";
import { sanitizeBookmarkUrl } from "./url-safety.js";
import {
  resolveEffectiveTheme,
  toggleLightDarkTheme,
  getActiveTabInfo,
  getLocalCollections,
  ensureDefaultVertiMarkCollection,
  listCollectionFolders,
  listBrowserFolders,
  addBookmarkToLocalCollection,
  createSubfolderInLocalCollection,
  addBookmarkToBrowser,
  addFolderToBrowser,
  isUrlBookmarkedAnywhere,
  isUrlInCollection,
  isUrlInBrowserBookmarks,
  saveSettings,
  DEFAULT_LOCAL_COLLECTION_ID,
} from "./bookmarks-service.js";

/**
 * Sync the theme toggle button's icon and tooltip with the current effective theme.
 * Cycles: Light -> Dark -> Black & White -> Light.
 */
export function renderThemeToggleButton(btn, settings) {
  const effective = resolveEffectiveTheme(settings?.theme || "system");
  btn.replaceChildren();
  if (effective === "light") {
    btn.appendChild(createSvgIcon("moon", "vm-icon"));
    btn.title = "Theme: Light (click for Dark)";
    btn.setAttribute("aria-label", "Switch to Dark Mode");
  } else if (effective === "dark") {
    btn.appendChild(createSvgIcon("contrast", "vm-icon"));
    btn.title = "Theme: Dark (click for Black & White)";
    btn.setAttribute("aria-label", "Switch to Black & White Mode");
  } else {
    btn.appendChild(createSvgIcon("sun", "vm-icon"));
    btn.title = "Theme: Black & White (click for Light)";
    btn.setAttribute("aria-label", "Switch to Light Mode");
  }
}

/**
 * Bind click behavior on the theme toggle button.
 */
export function bindThemeToggle(btn, getCurrentSettings, onUpdated) {
  btn.addEventListener("click", async () => {
    const updated = await toggleLightDarkTheme(getCurrentSettings());
    renderThemeToggleButton(btn, updated);
    if (onUpdated) onUpdated(updated);
  });
}

/**
 * Unified controller for:
 *  - triggerBtn ("Add to Bookmarks" — current page)
 *  - addBtn ("+" — add a new website or folder)
 */
export class QuickBookmarkController {
  constructor({ triggerBtn, addBtn, drawerEl, getSettings, onSaved, showToast }) {
    this.triggerBtn = triggerBtn;
    this.addBtn = addBtn || null;
    this.drawerEl = drawerEl;
    this.getSettings = getSettings;
    this.onSaved = onSaved;
    this.showToast = showToast;

    this.isOpen = false;
    this.drawerMode = "bookmark"; // "bookmark" (current page) | "create" (+ button)
    this.createKind = "website";  // "website" | "folder"
    this.collections = [];
    this.browserFolders = [];

    this._buildDrawerDom();

    this.triggerBtn.addEventListener("click", () => {
      if (this.isOpen && this.drawerMode === "bookmark") {
        this.close();
      } else {
        this.open("bookmark");
      }
    });

    if (this.addBtn) {
      this.addBtn.replaceChildren(createSvgIcon("plus", "vm-icon"));
      this.addBtn.addEventListener("click", () => {
        if (this.isOpen && this.drawerMode === "create") {
          this.close();
        } else {
          this.open("create");
        }
      });
    }
  }

  _buildDrawerDom() {
    this.drawerEl.replaceChildren();
    this.drawerEl.hidden = true;

    const header = document.createElement("div");
    header.className = "vm-drawer-header";

    this.headerTitleEl = document.createElement("span");
    this.headerTitleEl.className = "vm-drawer-title";
    this.headerTitleEl.textContent = "Add to Bookmarks";

    this.headerPillEl = document.createElement("span");
    this.headerPillEl.className = "vm-drawer-pill";
    this.headerPillEl.textContent = "Firefox Bookmarks";

    header.append(this.headerTitleEl, this.headerPillEl);

    // Website / Folder toggle (shown in "+" create mode)
    this.kindToggleWrap = document.createElement("div");
    this.kindToggleWrap.className = "vm-segmented";

    this.kindWebsiteBtn = document.createElement("button");
    this.kindWebsiteBtn.type = "button";
    this.kindWebsiteBtn.className = "vm-seg-btn is-active";
    this.kindWebsiteBtn.textContent = "Website";

    this.kindFolderBtn = document.createElement("button");
    this.kindFolderBtn.type = "button";
    this.kindFolderBtn.className = "vm-seg-btn";
    this.kindFolderBtn.textContent = "Folder";

    this.kindWebsiteBtn.addEventListener("click", () => this._setCreateKind("website"));
    this.kindFolderBtn.addEventListener("click", () => this._setCreateKind("folder"));
    this.kindToggleWrap.append(this.kindWebsiteBtn, this.kindFolderBtn);

    // Title / Folder Name field
    this.titleField = document.createElement("div");
    this.titleField.className = "vm-drawer-field";
    this.titleLabel = document.createElement("label");
    this.titleLabel.textContent = "Title";
    this.titleInput = document.createElement("input");
    this.titleInput.type = "text";
    this.titleInput.className = "vm-drawer-input";
    this.titleInput.placeholder = "Page title";
    this.titleField.append(this.titleLabel, this.titleInput);

    // URL field
    this.urlField = document.createElement("div");
    this.urlField.className = "vm-drawer-field";
    const urlLabel = document.createElement("label");
    urlLabel.textContent = "URL";
    this.urlInput = document.createElement("input");
    this.urlInput.type = "url";
    this.urlInput.className = "vm-drawer-input";
    this.urlInput.placeholder = "https://example.com";
    this.dupWarnEl = document.createElement("div");
    this.dupWarnEl.className = "vm-drawer-warn";
    this.dupWarnEl.hidden = true;
    this.urlField.append(urlLabel, this.urlInput, this.dupWarnEl);

    // "Add to VertiMark only" checkbox
    const chkLabel = document.createElement("label");
    chkLabel.className = "vm-drawer-checkbox";
    this.vertiMarkOnlyChk = document.createElement("input");
    this.vertiMarkOnlyChk.type = "checkbox";
    const chkText = document.createElement("span");
    chkText.textContent = "Add to VertiMark only";
    chkLabel.append(this.vertiMarkOnlyChk, chkText);

    // Destination pickers row
    const destRow = document.createElement("div");
    destRow.className = "vm-drawer-row";

    this.colField = document.createElement("div");
    this.colField.className = "vm-drawer-field";
    const colLabel = document.createElement("label");
    colLabel.textContent = "Collection";
    this.colSelect = document.createElement("select");
    this.colSelect.className = "vm-drawer-select";
    this.colField.append(colLabel, this.colSelect);

    this.folderField = document.createElement("div");
    this.folderField.className = "vm-drawer-field";
    this.folderLabel = document.createElement("label");
    this.folderLabel.textContent = "Folder";
    this.folderSelect = document.createElement("select");
    this.folderSelect.className = "vm-drawer-select";
    this.folderField.append(this.folderLabel, this.folderSelect);

    destRow.append(this.colField, this.folderField);

    // Optional new subfolder (for Website mode)
    this.newFolderField = document.createElement("div");
    this.newFolderField.className = "vm-drawer-field";
    const newFolderLabel = document.createElement("label");
    newFolderLabel.textContent = "New Subfolder (optional)";
    this.newFolderInput = document.createElement("input");
    this.newFolderInput.type = "text";
    this.newFolderInput.className = "vm-drawer-input";
    this.newFolderInput.placeholder = "Leave blank to save in selected folder";
    this.newFolderField.append(newFolderLabel, this.newFolderInput);

    // Actions
    const actions = document.createElement("div");
    actions.className = "vm-drawer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "vm-btn-sm";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this.close());

    this.saveBtn = document.createElement("button");
    this.saveBtn.type = "button";
    this.saveBtn.className = "vm-btn-sm vm-btn-primary";
    this.saveBtn.textContent = "Add Bookmark";
    this.saveBtn.addEventListener("click", () => this.save());

    actions.append(cancelBtn, this.saveBtn);

    this.vertiMarkOnlyChk.addEventListener("change", () => this._syncDestinationUi());
    this.colSelect.addEventListener("change", () => {
      this._populateFolders();
      this._checkDuplicateUrl();
    });
    this.urlInput.addEventListener("input", () => this._checkDuplicateUrl());

    for (const input of [this.titleInput, this.urlInput, this.newFolderInput]) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          this.save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this.close();
        }
      });
    }

    this.drawerEl.append(
      header,
      this.kindToggleWrap,
      this.titleField,
      this.urlField,
      chkLabel,
      destRow,
      this.newFolderField,
      actions
    );
  }

  async updateIndicator() {
    const tab = await getActiveTabInfo();
    const saved = tab ? await isUrlBookmarkedAnywhere(tab.url) : false;
    this.triggerBtn.replaceChildren(createSvgIcon(saved ? "bookmarkSaved" : "bookmarkAdd", "vm-icon"));
    this.triggerBtn.classList.toggle("is-bookmarked", saved);
    this.triggerBtn.title = saved
      ? "Bookmarked — click to add to Bookmarks or VertiMark"
      : "Add to Bookmarks";
  }

  async _checkDuplicateUrl() {
    const isFolder = this.drawerMode === "create" && this.createKind === "folder";
    if (isFolder) {
      this.dupWarnEl.hidden = true;
      return;
    }
    const safeUrl = sanitizeBookmarkUrl(this.urlInput.value, { allowAbout: true, autoPrefixHttps: true });
    if (!safeUrl) {
      this.dupWarnEl.hidden = true;
      return;
    }
    const isDup = this.vertiMarkOnlyChk.checked
      ? await isUrlInCollection(this.colSelect.value, safeUrl)
      : await isUrlInBrowserBookmarks(safeUrl);

    if (isDup) {
      this.dupWarnEl.textContent = this.vertiMarkOnlyChk.checked
        ? "Note: This URL is already saved in this VertiMark collection."
        : "Note: This URL is already in your Firefox Bookmarks.";
      this.dupWarnEl.hidden = false;
    } else {
      this.dupWarnEl.hidden = true;
    }
  }

  _setCreateKind(kind) {
    this.createKind = kind;
    this.kindWebsiteBtn.classList.toggle("is-active", kind === "website");
    this.kindFolderBtn.classList.toggle("is-active", kind === "folder");

    const isFolder = this.drawerMode === "create" && kind === "folder";
    this.titleLabel.textContent = isFolder ? "Folder Name" : "Title";
    this.titleInput.placeholder = isFolder ? "New folder name" : "Website title";
    this.urlField.hidden = isFolder;
    this.newFolderField.hidden = isFolder;
    this.folderLabel.textContent = isFolder ? "Parent Folder" : "Folder";
    this._updateSaveLabel();
    this._checkDuplicateUrl();
  }

  _updateSaveLabel() {
    const isFolder = this.drawerMode === "create" && this.createKind === "folder";
    const localOnly = this.vertiMarkOnlyChk.checked;
    this.headerPillEl.textContent = localOnly ? "VertiMark Only" : "Firefox Bookmarks";
    if (isFolder) {
      this.saveBtn.textContent = localOnly ? "Add Folder to VertiMark" : "Add Folder";
    } else {
      this.saveBtn.textContent = localOnly ? "Add to VertiMark" : "Add Bookmark";
    }
  }

  async open(mode = "bookmark") {
    this.drawerMode = mode;
    this.createKind = "website";
    this.newFolderInput.value = "";
    this.dupWarnEl.hidden = true;

    const settings = this.getSettings();
    const activeSource = settings?.activeSource || "browser";
    const viewingLocal = activeSource.startsWith("collection:");

    this.vertiMarkOnlyChk.checked = viewingLocal;

    await ensureDefaultVertiMarkCollection();
    this.collections = await getLocalCollections();
    this.browserFolders = await listBrowserFolders();

    this.colSelect.replaceChildren();
    for (const col of this.collections) {
      const opt = document.createElement("option");
      opt.value = col.id;
      opt.textContent = col.title;
      this.colSelect.appendChild(opt);
    }

    if (viewingLocal) {
      const activeId = activeSource.slice("collection:".length);
      if (this.collections.some((c) => c.id === activeId)) {
        this.colSelect.value = activeId;
      }
    } else if (this.collections.some((c) => c.id === DEFAULT_LOCAL_COLLECTION_ID)) {
      this.colSelect.value = DEFAULT_LOCAL_COLLECTION_ID;
    }

    if (mode === "bookmark") {
      this.headerTitleEl.textContent = "Add to Bookmarks";
      this.kindToggleWrap.hidden = true;
      const tab = await getActiveTabInfo();
      this.titleInput.value = tab?.title || "";
      this.urlInput.value = tab?.url || "";
    } else {
      this.headerTitleEl.textContent = "Add New Item";
      this.kindToggleWrap.hidden = false;
      this.titleInput.value = "";
      this.urlInput.value = "";
    }

    this._setCreateKind("website");
    this._syncDestinationUi();

    this.isOpen = true;
    this.drawerEl.hidden = false;
    this.triggerBtn.classList.toggle("is-active", mode === "bookmark");
    if (this.addBtn) this.addBtn.classList.toggle("is-active", mode === "create");

    this.titleInput.focus();
    if (mode === "bookmark") this.titleInput.select();
  }

  close() {
    this.isOpen = false;
    this.drawerEl.hidden = true;
    this.triggerBtn.classList.remove("is-active");
    if (this.addBtn) this.addBtn.classList.remove("is-active");
  }

  _syncDestinationUi() {
    const localOnly = this.vertiMarkOnlyChk.checked;
    this.colField.hidden = !localOnly;
    this._populateFolders();
    this._updateSaveLabel();
    this._checkDuplicateUrl();
  }

  _populateFolders() {
    this.folderSelect.replaceChildren();
    if (this.vertiMarkOnlyChk.checked) {
      const col = this.collections.find((c) => c.id === this.colSelect.value);
      const folders = listCollectionFolders(col);
      for (const f of folders) {
        const opt = document.createElement("option");
        opt.value = f.id;
        opt.textContent = f.label;
        this.folderSelect.appendChild(opt);
      }
    } else {
      for (const f of this.browserFolders) {
        const opt = document.createElement("option");
        opt.value = f.id;
        opt.textContent = f.label;
        this.folderSelect.appendChild(opt);
      }
      const settings = this.getSettings();
      const preferredRoot =
        settings?.defaultRoot && settings.defaultRoot !== "all"
          ? settings.defaultRoot
          : "menu________";
      if (this.browserFolders.some((f) => f.id === preferredRoot)) {
        this.folderSelect.value = preferredRoot;
      } else if (this.browserFolders.some((f) => f.id === "unfiled_____")) {
        this.folderSelect.value = "unfiled_____";
      }
    }
  }

  async save() {
    const isFolder = this.drawerMode === "create" && this.createKind === "folder";
    const localOnly = this.vertiMarkOnlyChk.checked;

    const title = this.titleInput.value.trim();
    const rawUrl = this.urlInput.value.trim();

    if (isFolder) {
      if (!title) {
        this.titleInput.focus();
        return;
      }
    } else {
      const safeUrl = sanitizeBookmarkUrl(rawUrl, { allowAbout: true, autoPrefixHttps: true });
      if (!safeUrl) {
        if (this.showToast) {
          this.showToast("Enter a valid http:// or https:// URL");
        }
        this.urlInput.focus();
        return;
      }
    }

    this.saveBtn.disabled = true;
    try {
      if (localOnly) {
        const colId = this.colSelect.value || DEFAULT_LOCAL_COLLECTION_ID;
        if (isFolder) {
          await createSubfolderInLocalCollection(colId, this.folderSelect.value, title);
          if (this.showToast) this.showToast("Folder added to VertiMark");
        } else {
          const { collection } = await addBookmarkToLocalCollection(colId, {
            title: title || rawUrl,
            url: rawUrl,
            folderId: this.folderSelect.value,
            newFolderName: this.newFolderInput.value,
          });
          if (this.showToast) this.showToast(`Saved to ${collection.title}`);
        }
        await saveSettings({ activeSource: `collection:${colId}` });
      } else {
        const parentFolderId = this.folderSelect.value || "unfiled_____";
        if (isFolder) {
          await addFolderToBrowser({ title, parentFolderId });
          if (this.showToast) this.showToast("Folder added to Bookmarks");
        } else {
          await addBookmarkToBrowser({
            title: title || rawUrl,
            url: rawUrl,
            parentFolderId,
            newFolderName: this.newFolderInput.value,
          });
          if (this.showToast) this.showToast("Added to Bookmarks");
        }
      }

      this.close();
      await this.updateIndicator();
      if (this.onSaved) await this.onSaved();
    } catch (err) {
      if (this.showToast) this.showToast(err.message || "Could not save item");
    } finally {
      this.saveBtn.disabled = false;
    }
  }
}
