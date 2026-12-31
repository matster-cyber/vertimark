import {
  getSettings,
  saveSettings,
  getBrowserRoots,
  getBrowserBookmarksTree,
  getLocalCollections,
  saveLocalCollection,
  renameLocalCollection,
  deleteLocalCollection,
  importTreeIntoBrowser,
  subscribeToChanges,
  applyAppearance,
} from "../shared/bookmarks-service.js";
import {
  MAX_IMPORT_BYTES,
  parseBookmarksHtml,
  parseBookmarksJson,
  deduplicateTree,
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
const dedupImportChk = document.getElementById("dedupImportChk");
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
const sortOrderSelect = document.getElementById("sortOrderSelect");
const openInNewTabChk = document.getElementById("openInNewTabChk");
const hideEmptyRootsChk = document.getElementById("hideEmptyRootsChk");
const rememberLocationChk = document.getElementById("rememberLocationChk");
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

  if (file.size > MAX_IMPORT_BYTES) {
    pendingTree = null;
    importPreview.hidden = true;
    setStatus(
      importStatus,
      `File is too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Max allowed size is ${(MAX_IMPORT_BYTES / (1024 * 1024)).toFixed(0)} MB.`,
      true
    );
    return;
  }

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

    if (pendingTree.skippedUnsafe > 0) {
      setStatus(
        importStatus,
        `Security notice: Skipped ${pendingTree.skippedUnsafe} unsafe/unsupported URL(s).`
      );
    }
  } catch (err) {
    pendingTree = null;
    importPreview.hidden = true;
    setStatus(importStatus, `Could not parse file: ${err.message}`, true);
  }
}

async function renderCollections() {
  const collections = await getLocalCollections();
  collectionsList.replaceChildren();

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

    info.append(title, meta);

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

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "opt-btn opt-btn-sm";
    renameBtn.textContent = "Rename";
    renameBtn.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "opt-input";
      input.value = col.title;
      input.style.height = "26px";

      title.replaceWith(input);
      input.focus();
      input.select();

      let done = false;
      const commit = async (save) => {
        if (done) return;
        done = true;
        const nextTitle = input.value.trim();
        if (save && nextTitle && nextTitle !== col.title) {
          try {
            await renameLocalCollection(col.id, nextTitle);
            setStatus(importStatus, `Renamed collection to "${nextTitle}".`);
          } catch (err) {
            setStatus(importStatus, err.message, true);
          }
        }
        await renderCollections();
      };

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          commit(false);
        }
      });
      input.addEventListener("blur", () => commit(true));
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

    actions.append(useBtn, renameBtn, expBtn, delBtn);
    row.append(info, actions);
    collectionsList.appendChild(row);
  }
}

async function init() {
  const settings = await getSettings();
  applyAppearance(settings);

  const roots = await getBrowserRoots();
  defaultRootSelect.replaceChildren();
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All Bookmark Folders";
  defaultRootSelect.appendChild(allOpt);

  browserParentSelect.replaceChildren();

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

  popupModeSelect.value = settings.popupMode;
  sidebarModeSelect.value = settings.sidebarMode;
  defaultRootSelect.value = settings.defaultRoot || "all";
  themeSelect.value = settings.theme;
  densitySelect.value = settings.density;
  iconStyleSelect.value = settings.iconStyle;
  sortOrderSelect.value = settings.sortOrder || "manual";
  openInNewTabChk.checked = Boolean(settings.openInNewTab);
  hideEmptyRootsChk.checked = Boolean(settings.hideEmptyRoots);
  rememberLocationChk.checked = settings.rememberLocation !== false;

  await renderCollections();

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
    const treeToImport = {
      ...pendingTree,
      title: collectionTitleInput.value.trim() || pendingTree.title || "Imported Bookmarks",
      children: pendingTree.children,
    };

    let dedupNote = "";
    if (dedupImportChk.checked) {
      const deduped = deduplicateTree(treeToImport.children);
      treeToImport.children = deduped.children;
      if (deduped.removedCount > 0) {
        dedupNote = ` (skipped ${deduped.removedCount} duplicate URL${deduped.removedCount === 1 ? "" : "s"})`;
      }
    }

    confirmImportBtn.disabled = true;
    try {
      if (importTargetSelect.value === "browser") {
        const parentId = browserParentSelect.value || "unfiled_____";
        const result = await importTreeIntoBrowser(treeToImport, parentId);
        setStatus(
          importStatus,
          `Imported ${result.createdBookmarks} bookmarks and ${result.createdFolders} folders into Firefox Bookmarks${dedupNote}.`
        );
      } else {
        const saved = await saveLocalCollection(treeToImport);
        await saveSettings({ activeSource: `collection:${saved.id}` });
        await renderCollections();
        setStatus(importStatus, `Saved "${saved.title}" locally and selected it in VertiMark${dedupNote}.`);
      }
      pendingTree = null;
      importPreview.hidden = true;
    } catch (err) {
      setStatus(importStatus, `Import failed: ${err.message}`, true);
    } finally {
      confirmImportBtn.disabled = false;
    }
  });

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

  const saveCurrentSettings = async () => {
    try {
      const updated = await saveSettings({
        popupMode: popupModeSelect.value,
        sidebarMode: sidebarModeSelect.value,
        defaultRoot: defaultRootSelect.value,
        theme: themeSelect.value,
        density: densitySelect.value,
        iconStyle: iconStyleSelect.value,
        sortOrder: sortOrderSelect.value,
        openInNewTab: openInNewTabChk.checked,
        hideEmptyRoots: hideEmptyRootsChk.checked,
        rememberLocation: rememberLocationChk.checked,
      });
      applyAppearance(updated);
      setStatus(settingsStatus, "Settings saved locally.");
    } catch (err) {
      setStatus(settingsStatus, err.message, true);
    }
  };

  for (const el of [
    popupModeSelect,
    sidebarModeSelect,
    defaultRootSelect,
    themeSelect,
    densitySelect,
    iconStyleSelect,
    sortOrderSelect,
    openInNewTabChk,
    hideEmptyRootsChk,
    rememberLocationChk,
  ]) {
    el.addEventListener("change", saveCurrentSettings);
  }

  subscribeToChanges(async () => {
    const latest = await getSettings();
    applyAppearance(latest);
    themeSelect.value = latest.theme;
    popupModeSelect.value = latest.popupMode;
    sidebarModeSelect.value = latest.sidebarMode;
    sortOrderSelect.value = latest.sortOrder || "manual";
    rememberLocationChk.checked = latest.rememberLocation !== false;
    await renderCollections();
  });
}

init();
