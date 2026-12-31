/**
 * Shared UI controllers for:
 *  1. One-click Light/Dark Theme toggle button inside popup & sidebar
 *  2. Inline "Bookmark to VertiMark" drawer (saves current page to VertiMark-only local storage)
 */

import { createSvgIcon } from "./icons.js";
import {
  resolveEffectiveTheme,
  toggleLightDarkTheme,
  getActiveTabInfo,
  getLocalCollections,
  ensureDefaultVertiMarkCollection,
  listCollectionFolders,
  addBookmarkToLocalCollection,
  isUrlInLocalCollections,
  saveSettings,
  DEFAULT_LOCAL_COLLECTION_ID,
} from "./bookmarks-service.js";

/**
 * Sync the theme toggle button's icon and tooltip with the current effective theme.
 */
export function renderThemeToggleButton(btn, settings) {
  const effective = resolveEffectiveTheme(settings?.theme || "system");
  btn.innerHTML = "";
  if (effective === "dark") {
    btn.appendChild(createSvgIcon("sun", "vm-icon"));
    btn.title = "Switch to Light Mode";
    btn.setAttribute("aria-label", "Switch to Light Mode");
  } else {
    btn.appendChild(createSvgIcon("moon", "vm-icon"));
    btn.title = "Switch to Dark Mode";
    btn.setAttribute("aria-label", "Switch to Dark Mode");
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
 * Controller for the inline "Bookmark to VertiMark" drawer.
 */
export class QuickBookmarkController {
  constructor({ triggerBtn, drawerEl, getSettings, onSaved, showToast }) {
    this.triggerBtn = triggerBtn;
    this.drawerEl = drawerEl;
    this.getSettings = getSettings;
    this.onSaved = onSaved;
    this.showToast = showToast;

    this.isOpen = false;
    this.collections = [];

    this._buildDrawerDom();
    this.triggerBtn.addEventListener("click", () => this.toggle());
  }

  _buildDrawerDom() {
    this.drawerEl.innerHTML = "";
    this.drawerEl.hidden = true;

    const header = document.createElement("div");
    header.className = "vm-drawer-header";

    const title = document.createElement("span");
    title.className = "vm-drawer-title";
    title.textContent = "Bookmark to VertiMark";

    const pill = document.createElement("span");
    pill.className = "vm-drawer-pill";
    pill.textContent = "VertiMark Only";

    header.append(title, pill);

    // Title field
    const titleField = document.createElement("div");
    titleField.className = "vm-drawer-field";
    const titleLabel = document.createElement("label");
    titleLabel.textContent = "Title";
    this.titleInput = document.createElement("input");
    this.titleInput.type = "text";
    this.titleInput.className = "vm-drawer-input";
    this.titleInput.placeholder = "Page title";
    titleField.append(titleLabel, this.titleInput);

    // URL field
    const urlField = document.createElement("div");
    urlField.className = "vm-drawer-field";
    const urlLabel = document.createElement("label");
    urlLabel.textContent = "URL";
    this.urlInput = document.createElement("input");
    this.urlInput.type = "url";
    this.urlInput.className = "vm-drawer-input";
    this.urlInput.placeholder = "https://...";
    urlField.append(urlLabel, this.urlInput);

    // Collection + Folder pickers
    const row = document.createElement("div");
    row.className = "vm-drawer-row";

    const colField = document.createElement("div");
    colField.className = "vm-drawer-field";
    const colLabel = document.createElement("label");
    colLabel.textContent = "Collection";
    this.colSelect = document.createElement("select");
    this.colSelect.className = "vm-drawer-select";
    colField.append(colLabel, this.colSelect);

    const folderField = document.createElement("div");
    folderField.className = "vm-drawer-field";
    const folderLabel = document.createElement("label");
    folderLabel.textContent = "Folder";
    this.folderSelect = document.createElement("select");
    this.folderSelect.className = "vm-drawer-select";
    folderField.append(folderLabel, this.folderSelect);

    row.append(colField, folderField);

    // Optional new subfolder field
    const newFolderField = document.createElement("div");
    newFolderField.className = "vm-drawer-field";
    const newFolderLabel = document.createElement("label");
    newFolderLabel.textContent = "New Subfolder (optional)";
    this.newFolderInput = document.createElement("input");
    this.newFolderInput.type = "text";
    this.newFolderInput.className = "vm-drawer-input";
    this.newFolderInput.placeholder = "Leave blank to save in selected folder";
    newFolderField.append(newFolderLabel, this.newFolderInput);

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
    this.saveBtn.textContent = "Save to VertiMark";
    this.saveBtn.addEventListener("click", () => this.save());

    actions.append(cancelBtn, this.saveBtn);

    this.colSelect.addEventListener("change", () => this._populateFolders());

    // Enter key submits from inputs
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

    this.drawerEl.append(header, titleField, urlField, row, newFolderField, actions);
  }

  async updateIndicator() {
    const tab = await getActiveTabInfo();
    const saved = tab ? await isUrlInLocalCollections(tab.url) : false;
    this.triggerBtn.innerHTML = "";
    this.triggerBtn.appendChild(createSvgIcon(saved ? "bookmarkSaved" : "bookmarkAdd", "vm-icon"));
    this.triggerBtn.classList.toggle("is-bookmarked", saved);
    this.triggerBtn.title = saved
      ? "Saved in VertiMark — click to add again or organize"
      : "Bookmark current page to VertiMark only";
  }

  async toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      await this.open();
    }
  }

  async open() {
    const tab = await getActiveTabInfo();
    this.titleInput.value = tab?.title || "";
    this.urlInput.value = tab?.url || "";
    this.newFolderInput.value = "";

    await ensureDefaultVertiMarkCollection();
    this.collections = await getLocalCollections();

    this.colSelect.innerHTML = "";
    for (const col of this.collections) {
      const opt = document.createElement("option");
      opt.value = col.id;
      opt.textContent = col.title;
      this.colSelect.appendChild(opt);
    }

    // Default to currently viewed local collection, or VertiMark Bookmarks
    const settings = this.getSettings();
    const activeSource = settings?.activeSource || "";
    if (activeSource.startsWith("collection:")) {
      const activeId = activeSource.slice("collection:".length);
      if (this.collections.some((c) => c.id === activeId)) {
        this.colSelect.value = activeId;
      }
    } else if (this.collections.some((c) => c.id === DEFAULT_LOCAL_COLLECTION_ID)) {
      this.colSelect.value = DEFAULT_LOCAL_COLLECTION_ID;
    }

    this._populateFolders();

    this.isOpen = true;
    this.drawerEl.hidden = false;
    this.triggerBtn.classList.add("is-active");
    this.titleInput.focus();
    this.titleInput.select();
  }

  close() {
    this.isOpen = false;
    this.drawerEl.hidden = true;
    this.triggerBtn.classList.remove("is-active");
  }

  _populateFolders() {
    const col = this.collections.find((c) => c.id === this.colSelect.value);
    const folders = listCollectionFolders(col);
    this.folderSelect.innerHTML = "";
    for (const f of folders) {
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = f.label;
      this.folderSelect.appendChild(opt);
    }
  }

  async save() {
    const url = this.urlInput.value.trim();
    const title = this.titleInput.value.trim() || url;
    if (!url) {
      this.urlInput.focus();
      return;
    }

    this.saveBtn.disabled = true;
    try {
      const { collection } = await addBookmarkToLocalCollection(this.colSelect.value, {
        title,
        url,
        folderId: this.folderSelect.value,
        newFolderName: this.newFolderInput.value,
      });

      // If user is currently viewing a local collection or just created VertiMark Bookmarks, keep UI fresh
      const currentSettings = this.getSettings();
      if (currentSettings?.activeSource === "browser") {
        // Switch view to the VertiMark collection so the user immediately sees their saved bookmark
        await saveSettings({ activeSource: `collection:${collection.id}` });
      }

      this.close();
      await this.updateIndicator();
      if (this.showToast) this.showToast(`Saved to ${collection.title}`);
      if (this.onSaved) await this.onSaved();
    } catch (err) {
      if (this.showToast) this.showToast(err.message || "Could not save bookmark");
    } finally {
      this.saveBtn.disabled = false;
    }
  }
}
