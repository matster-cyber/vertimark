import {
  getSettings,
  saveSettings,
  getBrowserRoots,
  getBrowserBookmarksTree,
  getLocalCollections,
  saveLocalCollection,
  deleteLocalCollection,
  importTreeIntoBrowser,
  subscribeToChanges,
  applyAppearance,
} from "../shared/bookmarks-service.js";
import {
  parseBookmarksHtml,
  parseBookmarksJson,
  countTreeStats,
  exportToNetscapeHtml,
  exportToJson,
} from "../shared/importer.js";

const dropZone = document.getElementById("dropZone");
const fileInput = document.getElementById("fileInput");
const importPreview = document.getElementById("importPreview");
const previewName = document.getElementById("previewName");
const previewStats = document.getElementById("previewStats");
const collectionTitleInput = document.getElementById("collectionTitleInput");
const importTargetSelect = document.getElementById("importTargetSelect");
const browserParentField = document.getElementById("browserParentField");
const browserParentSelect = document.getElementById("browserParentSelect");
const confirmImportBtn = document.getElementById("confirmImportBtn");
const cancelImportBtn = document.getElementById("cancelImportBtn");
const importStatus = document.getElementById("importStatus");

const collectionsList = document.getElementById("collectionsList");
const exportBrowserHtmlBtn = document.getElementById("exportBrowserHtmlBtn");
const exportBrowserJsonBtn = document.getElementById("exportBrowserJsonBtn");

const popupModeSelect = document.getElementById("popupModeSelect");
const sidebarModeSelect = document.getElementById("sidebarModeSelect");
const defaultRootSelect = document.getElementById("defaultRootSelect");
const themeSelect = document.getElementById("themeSelect");
const densitySelect = document.getElementById("densitySelect");
const iconStyleSelect = document.getElementById("iconStyleSelect");
const openInNewTabChk = document.getElementById("openInNewTabChk");
const hideEmptyRootsChk = document.getElementById("hideEmptyRootsChk");
const settingsStatus = document.getElementById("settingsStatus");

let pendingTree = null;

function setStatus(el, msg, isError = false) {
  el.textContent = msg;
  el.classList.toggle("is-error", isError);
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function handleSelectedFile(file) {
  if (!file) return;
  setStatus(importStatus, "");

  try {
    const text = await file.text();
    const lower = file.name.toLowerCase();
    const baseName = file.name.replace(/\.(html?|json)$/i, "") || "Imported Bookmarks";

    if (lower.endsWith(".json") || text.trim().startsWith("{") || text.trim().startsWith("[")) {
      pendingTree = parseBookmarksJson(text, baseName);
    } else {
      pendingTree = parseBookmarksHtml(text, baseName);
    }

    const stats = countTreeStats(pendingTree.children);
    previewName.textContent = file.name;
    previewStats.textContent = `${stats.bookmarks} bookmarks · ${stats.folders} folders`;
    collectionTitleInput.value = pendingTree.title || baseName;
    importPreview.hidden = false;
  } catch (err) {
    pendingTree = null;
    importPreview.hidden = true;
    setStatus(importStatus, `Could not parse file: ${err.message}`, true);
  }
}

async function renderCollections() {
  const collections = await getLocalCollections();
  collectionsList.innerHTML = "";

  if (collections.length === 0) {
    const empty = document.createElement("div");
    empty.className = "opt-desc";
    empty.textContent = "No local collections imported yet. Use the importer to add one.";
    collectionsList.appendChild(empty);
    return;
  }

  for (const col of collections) {
    const stats = countTreeStats(col.children);
    const row = document.createElement("div");
    row.className = "opt-collection-item";

    const info = document.createElement("div");
    info.className = "opt-collection-info";

    const title = document.createElement("div");
    title.className = "opt-collection-title";
    title.textContent = col.title;

    const meta = document.createElement("div");
    meta.className = "opt-collection-meta";
    meta.textContent = `${stats.bookmarks} bookmarks · ${stats.folders} folders`;

    info.appendChild(title);
    info.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "opt-collection-actions";

    const useBtn = document.createElement("button");
    useBtn.type = "button";
    useBtn.className = "opt-btn opt-btn-sm";
    useBtn.textContent = "Use";
    useBtn.addEventListener("click", async () => {
      await saveSettings({ activeSource: `collection:${col.id}` });
      setStatus(importStatus, `Switched menu source to "${col.title}".`);
    });

    const expBtn = document.createElement("button");
    expBtn.type = "button";
    expBtn.className = "opt-btn opt-btn-sm";
    expBtn.textContent = "HTML";
    expBtn.title = "Export as Netscape HTML";
    expBtn.addEventListener("click", () => {
      const html = exportToNetscapeHtml(col.children, col.title);
      downloadFile(html, `${col.title.replace(/[^a-z0-9_-]+/gi, "_")}.html`, "text/html;charset=utf-8");
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "opt-btn opt-btn-sm opt-btn-danger";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      await deleteLocalCollection(col.id);
      const current = await getSettings();
      if (current.activeSource === `collection:${col.id}`) {
        await saveSettings({ activeSource: "browser" });
      }
      await renderCollections();
      setStatus(importStatus, `Deleted local collection "${col.title}".`);
    });

    actions.append(useBtn, expBtn, delBtn);
    row.append(info, actions);
    collectionsList.appendChild(row);
  }
}

async function init() {
  const settings = await getSettings();
  applyAppearance(settings);

  // Populate Firefox root folders
  const roots = await getBrowserRoots();
  defaultRootSelect.innerHTML = '<option value="all">All Bookmark Folders</option>';
  browserParentSelect.innerHTML = "";

  for (const r of roots) {
    const opt1 = document.createElement("option");
    opt1.value = r.id;
    opt1.textContent = r.title;
    defaultRootSelect.appendChild(opt1);

    const opt2 = document.createElement("option");
    opt2.value = r.id;
    opt2.textContent = r.title;
    browserParentSelect.appendChild(opt2);
  }

  if (roots.some((r) => r.id === "unfiled_____")) {
    browserParentSelect.value = "unfiled_____";
  }

  // Hydrate settings controls
  popupModeSelect.value = settings.popupMode;
  sidebarModeSelect.value = settings.sidebarMode;
  defaultRootSelect.value = settings.defaultRoot || "all";
  themeSelect.value = settings.theme;
  densitySelect.value = settings.density;
  iconStyleSelect.value = settings.iconStyle;
  openInNewTabChk.checked = Boolean(settings.openInNewTab);
  hideEmptyRootsChk.checked = Boolean(settings.hideEmptyRoots);

  await renderCollections();

  // Drag & drop + file picker
  fileInput.addEventListener("change", () => {
    if (fileInput.files && fileInput.files[0]) {
      handleSelectedFile(fileInput.files[0]);
      fileInput.value = "";
    }
  });

  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("is-dragover");
  });

  dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("is-dragover");
  });

  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    if (file) handleSelectedFile(file);
  });

  importTargetSelect.addEventListener("change", () => {
    browserParentField.hidden = importTargetSelect.value !== "browser";
  });

  cancelImportBtn.addEventListener("click", () => {
    pendingTree = null;
    importPreview.hidden = true;
    setStatus(importStatus, "");
  });

  confirmImportBtn.addEventListener("click", async () => {
    if (!pendingTree) return;
    pendingTree.title = collectionTitleInput.value.trim() || pendingTree.title || "Imported Bookmarks";

    confirmImportBtn.disabled = true;
    try {
      if (importTargetSelect.value === "browser") {
        const parentId = browserParentSelect.value || "unfiled_____";
        const result = await importTreeIntoBrowser(pendingTree, parentId);
        setStatus(
          importStatus,
          `Imported ${result.createdBookmarks} bookmarks and ${result.createdFolders} folders into Firefox Bookmarks.`
        );
      } else {
        const saved = await saveLocalCollection(pendingTree);
        await saveSettings({ activeSource: `collection:${saved.id}` });
        await renderCollections();
        setStatus(importStatus, `Saved "${saved.title}" locally and selected it in VertiMark.`);
      }
      pendingTree = null;
      importPreview.hidden = true;
    } catch (err) {
      setStatus(importStatus, `Import failed: ${err.message}`, true);
    } finally {
      confirmImportBtn.disabled = false;
    }
  });

  // Export live browser bookmarks
  exportBrowserHtmlBtn.addEventListener("click", async () => {
    const items = await getBrowserBookmarksTree({ defaultRoot: "all", hideEmptyRoots: true });
    const html = exportToNetscapeHtml(items, "Firefox Bookmarks");
    downloadFile(html, "vertimark-bookmarks.html", "text/html;charset=utf-8");
  });

  exportBrowserJsonBtn.addEventListener("click", async () => {
    const items = await getBrowserBookmarksTree({ defaultRoot: "all", hideEmptyRoots: true });
    const json = exportToJson(items, "Firefox Bookmarks");
    downloadFile(json, "vertimark-bookmarks.json", "application/json;charset=utf-8");
  });

  // Save settings on any change
  const saveCurrentSettings = async () => {
    const updated = await saveSettings({
      popupMode: popupModeSelect.value,
      sidebarMode: sidebarModeSelect.value,
      defaultRoot: defaultRootSelect.value,
      theme: themeSelect.value,
      density: densitySelect.value,
      iconStyle: iconStyleSelect.value,
      openInNewTab: openInNewTabChk.checked,
      hideEmptyRoots: hideEmptyRootsChk.checked,
    });
    applyAppearance(updated);
    setStatus(settingsStatus, "Settings saved locally.");
  };

  for (const el of [
    popupModeSelect,
    sidebarModeSelect,
    defaultRootSelect,
    themeSelect,
    densitySelect,
    iconStyleSelect,
    openInNewTabChk,
    hideEmptyRootsChk,
  ]) {
    el.addEventListener("change", saveCurrentSettings);
  }

  subscribeToChanges(async () => {
    const latest = await getSettings();
    applyAppearance(latest);
    themeSelect.value = latest.theme;
    popupModeSelect.value = latest.popupMode;
    sidebarModeSelect.value = latest.sidebarMode;
    await renderCollections();
  });
}

init();
