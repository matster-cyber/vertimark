/**
 * Local bookmarks & storage service for VertiMark.
 * Reads live Firefox bookmarks via browser.bookmarks and manages
 * locally imported collections, preferences, navigation state, and undo snapshots
 * in browser.storage.local with strict URL validation and quota error handling.
 */

import { sanitizeBookmarkUrl } from "./url-safety.js";

const api = typeof browser !== "undefined" ? browser : typeof chrome !== "undefined" ? chrome : null;

export const DEFAULT_LOCAL_COLLECTION_ID = "vertimark_default";
export const BULK_OPEN_WARN_THRESHOLD = 12;

export const DEFAULT_SETTINGS = {
  popupMode: "flyout",       // "flyout" | "drilldown" | "tree"
  sidebarMode: "drilldown",  // "drilldown" | "tree"
  theme: "system",           // "system" | "light" | "dark" | "bw"
  density: "comfortable",    // "compact" | "comfortable"
  iconStyle: "monogram",     // "monogram" | "globe"
  sortOrder: "manual",       // "manual" | "folders_first" | "name_asc"
  openInNewTab: false,
  hideEmptyRoots: true,
  rememberLocation: true,
  defaultRoot: "all",        // "all" | "menu________" | "toolbar_____" | "unfiled_____"
  activeSource: "browser",   // "browser" | "collection:<id>"
};

const STORAGE_KEYS = {
  SETTINGS: "vertimark_settings",
  COLLECTIONS: "vertimark_collections",
  EXPANDED_IDS: "vertimark_expanded_ids",
  NAV_STATE: "vertimark_nav_state",
};

function generateNodeId(prefix = "vm") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Safely write to browser.storage.local with friendly quota error reporting.
 */
async function safeStorageSet(payload) {
  if (!api?.storage?.local) return;
  try {
    await api.storage.local.set(payload);
  } catch (err) {
    const msg = String(err?.message || err || "");
    if (/quota/i.test(msg)) {
      throw new Error(
        "Local storage quota exceeded (~5 MB limit). Delete unused local collections or import into Firefox Bookmarks."
      );
    }
    throw new Error(`Could not save locally: ${msg || "unknown storage error"}`);
  }
}

/**
 * Load user settings merged with defaults.
 */
export async function getSettings() {
  if (!api?.storage?.local) return { ...DEFAULT_SETTINGS };
  try {
    const res = await api.storage.local.get(STORAGE_KEYS.SETTINGS);
    return { ...DEFAULT_SETTINGS, ...(res[STORAGE_KEYS.SETTINGS] || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Save partial or full settings locally.
 */
export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await safeStorageSet({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

/**
 * Load expanded folder IDs for tree mode.
 */
export async function getExpandedIds() {
  if (!api?.storage?.local) return new Set();
  try {
    const res = await api.storage.local.get(STORAGE_KEYS.EXPANDED_IDS);
    const arr = res[STORAGE_KEYS.EXPANDED_IDS];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

/**
 * Persist expanded folder IDs for tree mode.
 */
export async function saveExpandedIds(idSet) {
  await safeStorageSet({
    [STORAGE_KEYS.EXPANDED_IDS]: Array.from(idSet),
  });
}

/**
 * Load persisted folder navigation state (flyout / drilldown path IDs) for a source.
 */
export async function getSavedNavState(sourceKey) {
  if (!api?.storage?.local || !sourceKey) return { flyoutIds: [], drillIds: [] };
  try {
    const res = await api.storage.local.get(STORAGE_KEYS.NAV_STATE);
    const map = res[STORAGE_KEYS.NAV_STATE] || {};
    const entry = map[sourceKey];
    return {
      flyoutIds: Array.isArray(entry?.flyoutIds) ? entry.flyoutIds : [],
      drillIds: Array.isArray(entry?.drillIds) ? entry.drillIds : [],
    };
  } catch {
    return { flyoutIds: [], drillIds: [] };
  }
}

/**
 * Persist folder navigation state for a source.
 */
export async function saveNavState(sourceKey, state) {
  if (!api?.storage?.local || !sourceKey) return;
  try {
    const res = await api.storage.local.get(STORAGE_KEYS.NAV_STATE);
    const map = { ...(res[STORAGE_KEYS.NAV_STATE] || {}) };
    map[sourceKey] = {
      flyoutIds: Array.isArray(state?.flyoutIds) ? state.flyoutIds : [],
      drillIds: Array.isArray(state?.drillIds) ? state.drillIds : [],
    };
    await safeStorageSet({ [STORAGE_KEYS.NAV_STATE]: map });
  } catch {
    // Non-critical state persistence; ignore silently
  }
}

/**
 * Normalize a Firefox BookmarkTreeNode into a consistent internal shape.
 */
function normalizeBrowserNode(node) {
  if (!node) return null;
  if (node.type === "separator") {
    return {
      id: node.id,
      parentId: node.parentId,
      type: "separator",
      title: "",
      isBrowserNode: true,
    };
  }
  if (node.url) {
    if (node.url.startsWith("place:")) return null;
    return {
      id: node.id,
      parentId: node.parentId,
      type: "bookmark",
      title: node.title || node.url,
      url: node.url,
      isBrowserNode: true,
    };
  }
  const children = Array.isArray(node.children)
    ? node.children.map(normalizeBrowserNode).filter(Boolean)
    : [];
  return {
    id: node.id,
    parentId: node.parentId,
    type: "folder",
    title: node.title || "Untitled Folder",
    children,
    isBrowserNode: true,
  };
}

/**
 * Non-mutating recursive sort according to user preference.
 * Supports "manual" (unchanged), "folders_first", and "name_asc".
 */
export function applySortOrder(items, sortOrder = "manual") {
  if (!Array.isArray(items) || sortOrder === "manual") return items;

  const cmp = (a, b) => {
    // Keep separators in place relative to neighbors as best effort
    if (a.type === "separator" || b.type === "separator") return 0;
    if (sortOrder === "folders_first") {
      if (a.type === "folder" && b.type !== "folder") return -1;
      if (a.type !== "folder" && b.type === "folder") return 1;
    }
    return (a.title || "").localeCompare(b.title || "", undefined, {
      sensitivity: "base",
      numeric: true,
    });
  };

  return items
    .map((item) =>
      item.type === "folder"
        ? { ...item, children: applySortOrder(item.children || [], sortOrder) }
        : item
    )
    .sort(cmp);
}

/**
 * Fetch the live Firefox bookmark tree.
 */
export async function getBrowserBookmarksTree(settings = DEFAULT_SETTINGS) {
  if (!api?.bookmarks?.getTree) {
    return [];
  }
  const tree = await api.bookmarks.getTree();
  const root = tree[0];
  if (!root || !Array.isArray(root.children)) return [];

  let roots = root.children.map(normalizeBrowserNode).filter(Boolean);

  if (settings.defaultRoot && settings.defaultRoot !== "all") {
    const selected = roots.find((r) => r.id === settings.defaultRoot);
    if (selected) {
      return applySortOrder(selected.children || [], settings.sortOrder);
    }
  }

  if (settings.hideEmptyRoots) {
    roots = roots.filter((r) => r.children && r.children.length > 0);
  }

  // Only sort inside each root container when showing all Firefox built-in roots
  if (settings.sortOrder && settings.sortOrder !== "manual") {
    return roots.map((r) => ({
      ...r,
      children: applySortOrder(r.children || [], settings.sortOrder),
    }));
  }

  return roots;
}

/**
 * List available browser root folders for settings/import target selection.
 */
export async function getBrowserRoots() {
  if (!api?.bookmarks?.getTree) return [];
  const tree = await api.bookmarks.getTree();
  const root = tree[0];
  if (!root || !Array.isArray(root.children)) return [];
  return root.children.map((r) => ({
    id: r.id,
    title: r.title || r.id,
  }));
}

/**
 * Retrieve all locally imported bookmark collections.
 */
export async function getLocalCollections() {
  if (!api?.storage?.local) return [];
  try {
    const res = await api.storage.local.get(STORAGE_KEYS.COLLECTIONS);
    const list = res[STORAGE_KEYS.COLLECTIONS];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Save a newly imported bookmark tree as a local VertiMark collection.
 */
export async function saveLocalCollection(tree) {
  const collections = await getLocalCollections();
  const entry = {
    id: tree.id || `col_${Date.now().toString(36)}`,
    title: tree.title || "Imported Bookmarks",
    importedAt: new Date().toISOString(),
    children: tree.children || [],
  };
  collections.push(entry);
  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return entry;
}

/**
 * Rename a local VertiMark collection.
 */
export async function renameLocalCollection(collectionId, newTitle) {
  const cleanTitle = (newTitle || "").trim();
  if (!cleanTitle) return null;
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return null;
  col.title = cleanTitle;
  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return col;
}

/**
 * Delete a locally imported bookmark collection by ID.
 */
export async function deleteLocalCollection(collectionId) {
  const collections = await getLocalCollections();
  const next = collections.filter((c) => c.id !== collectionId);
  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: next });
  return next;
}

/**
 * Delete a single item from a local collection recursively and return a snapshot for Undo.
 */
export async function deleteItemFromLocalCollection(collectionId, itemId) {
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return null;

  let removedSnapshot = null;

  function removeFrom(list, parentId) {
    for (let i = 0; i < (list || []).length; i++) {
      const item = list[i];
      if (item.id === itemId) {
        removedSnapshot = { parentId, index: i, item };
        list.splice(i, 1);
        return true;
      }
      if (item.type === "folder" && removeFrom(item.children, item.id)) {
        return true;
      }
    }
    return false;
  }

  if (removeFrom(col.children, "")) {
    await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
  return removedSnapshot;
}

/**
 * Restore a previously deleted item snapshot back into a local collection (Undo).
 */
export async function restoreItemToLocalCollection(collectionId, snapshot) {
  if (!snapshot?.item) return false;
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return false;

  let targetList = col.children;
  if (snapshot.parentId) {
    const parent = findFolderById(col.children, snapshot.parentId);
    if (parent) {
      if (!Array.isArray(parent.children)) parent.children = [];
      targetList = parent.children;
    }
  }

  const idx = Math.max(0, Math.min(snapshot.index ?? targetList.length, targetList.length));
  targetList.splice(idx, 0, snapshot.item);
  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return true;
}

/**
 * Rename a bookmark or folder inside a local VertiMark collection recursively.
 */
export async function renameItemInLocalCollection(collectionId, itemId, newTitle) {
  return updateItemInLocalCollection(collectionId, itemId, { title: newTitle });
}

/**
 * Update a bookmark's title and/or URL (or folder title) inside a local VertiMark collection.
 */
export async function updateItemInLocalCollection(collectionId, itemId, { title, url } = {}) {
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return null;

  let updatedNode = null;

  function updateIn(list) {
    for (const item of list || []) {
      if (item.id === itemId) {
        if (typeof title === "string" && title.trim()) {
          item.title = title.trim();
        }
        if (item.type === "bookmark" && typeof url === "string") {
          const safeUrl = sanitizeBookmarkUrl(url, { allowAbout: true, autoPrefixHttps: true });
          if (!safeUrl) {
            throw new Error("Unsupported or invalid URL. Only http://, https://, and safe about: URLs are allowed.");
          }
          item.url = safeUrl;
        }
        updatedNode = item;
        return true;
      }
      if (item.type === "folder" && updateIn(item.children)) {
        return true;
      }
    }
    return false;
  }

  if (updateIn(col.children)) {
    await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
  return updatedNode;
}

function isDescendantOf(folderNode, candidateId) {
  if (!folderNode || folderNode.type !== "folder") return false;
  for (const child of folderNode.children || []) {
    if (child.id === candidateId) return true;
    if (child.type === "folder" && isDescendantOf(child, candidateId)) return true;
  }
  return false;
}

/**
 * Move/reorder an item within a local VertiMark collection.
 * Prevents moving a folder into itself or one of its own descendants.
 */
export async function moveItemInLocalCollection(collectionId, itemId, targetParentId = "", targetIndex = null) {
  if (!itemId || itemId === targetParentId) return false;
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return false;

  // Locate and detach the item first (after verifying no cycle)
  let sourceList = null;
  let sourceIdx = -1;
  let movingItem = null;

  function locate(list) {
    for (let i = 0; i < (list || []).length; i++) {
      if (list[i].id === itemId) {
        sourceList = list;
        sourceIdx = i;
        movingItem = list[i];
        return true;
      }
      if (list[i].type === "folder" && locate(list[i].children)) {
        return true;
      }
    }
    return false;
  }

  if (!locate(col.children) || !movingItem) return false;

  // Cycle check: cannot move a folder into itself or any of its descendants
  if (movingItem.type === "folder" && targetParentId && isDescendantOf(movingItem, targetParentId)) {
    throw new Error("Cannot move a folder into one of its own subfolders.");
  }

  let destList = col.children;
  if (targetParentId) {
    const destFolder = findFolderById(col.children, targetParentId);
    if (!destFolder) return false;
    if (!Array.isArray(destFolder.children)) destFolder.children = [];
    destList = destFolder.children;
  }

  // Remove from original list
  sourceList.splice(sourceIdx, 1);

  // Adjust index if moving downward within the same list
  let insertIdx = typeof targetIndex === "number" ? targetIndex : destList.length;
  if (sourceList === destList && typeof targetIndex === "number" && sourceIdx < targetIndex) {
    insertIdx -= 1;
  }
  insertIdx = Math.max(0, Math.min(insertIdx, destList.length));

  destList.splice(insertIdx, 0, movingItem);
  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return true;
}

/**
 * Import a normalized bookmark tree directly into Firefox's native bookmarks.
 */
export async function importTreeIntoBrowser(tree, parentFolderId = "unfiled_____") {
  if (!api?.bookmarks?.create) {
    throw new Error("Firefox bookmarks API is not available.");
  }

  const rootFolder = await api.bookmarks.create({
    parentId: parentFolderId,
    title: tree.title || "Imported Bookmarks",
  });

  let createdBookmarks = 0;
  let createdFolders = 1;

  async function insertChildren(children, parentId) {
    for (const node of children || []) {
      if (node.type === "separator") {
        try {
          await api.bookmarks.create({ parentId, type: "separator" });
        } catch {
          // Ignore if environment restricts separators
        }
      } else if (node.type === "bookmark" && node.url) {
        const safeUrl = sanitizeBookmarkUrl(node.url, { allowAbout: false });
        if (!safeUrl) continue;
        try {
          await api.bookmarks.create({
            parentId,
            title: node.title || safeUrl,
            url: safeUrl,
          });
          createdBookmarks += 1;
        } catch {
          // Skip URLs rejected by Firefox
        }
      } else if (node.type === "folder") {
        const created = await api.bookmarks.create({
          parentId,
          title: node.title || "Folder",
        });
        createdFolders += 1;
        await insertChildren(node.children, created.id);
      }
    }
  }

  await insertChildren(tree.children, rootFolder.id);
  return { rootFolderId: rootFolder.id, createdBookmarks, createdFolders };
}

/**
 * Load the active bookmark list based on settings.activeSource.
 */
export async function loadActiveBookmarks(settings) {
  const source = settings.activeSource || "browser";
  if (source === "browser") {
    return {
      source: "browser",
      title: "Browser Bookmarks",
      items: await getBrowserBookmarksTree(settings),
      isBrowserSource: true,
    };
  }

  if (source.startsWith("collection:")) {
    const id = source.slice("collection:".length);
    const collections = await getLocalCollections();
    const found = collections.find((c) => c.id === id);
    if (found) {
      return {
        source,
        collectionId: found.id,
        title: found.title,
        items: applySortOrder(found.children || [], settings.sortOrder),
        isBrowserSource: false,
      };
    }
  }

  return {
    source: "browser",
    title: "Browser Bookmarks",
    items: await getBrowserBookmarksTree(settings),
    isBrowserSource: true,
  };
}

/**
 * Open a bookmark URL safely (strict scheme allowlist) respecting click modifiers and settings.
 */
export async function openBookmarkUrl(url, { newTab = false, background = false, newWindow = false } = {}) {
  const safeUrl = sanitizeBookmarkUrl(url, { allowAbout: true });
  if (!safeUrl) {
    throw new Error("Blocked unsafe or unsupported URL.");
  }

  if (!api?.tabs) {
    window.open(safeUrl, "_blank", "noopener,noreferrer");
    return;
  }

  if (newWindow && api.windows?.create) {
    await api.windows.create({ url: safeUrl });
    return;
  }

  if (newTab || background) {
    await api.tabs.create({ url: safeUrl, active: !background });
    return;
  }

  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  if (tabs && tabs[0]) {
    await api.tabs.update(tabs[0].id, { url: safeUrl });
  } else {
    await api.tabs.create({ url: safeUrl, active: true });
  }
}

/**
 * Open all direct safe bookmarks inside a folder in new tabs.
 */
export async function openAllInFolder(folderNode) {
  const urls = (folderNode.children || [])
    .filter((item) => item.type === "bookmark" && item.url)
    .map((item) => sanitizeBookmarkUrl(item.url, { allowAbout: true }))
    .filter(Boolean);

  for (let i = 0; i < urls.length; i++) {
    await openBookmarkUrl(urls[i], { newTab: true, background: i > 0 });
  }
}

/**
 * Bookmark the currently active tab into a Firefox bookmark folder.
 */
export async function bookmarkCurrentTab(parentFolderId) {
  if (!api?.tabs || !api?.bookmarks?.create) return null;
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || !tab.url) return null;
  const safeUrl = sanitizeBookmarkUrl(tab.url, { allowAbout: true });
  if (!safeUrl) {
    throw new Error("Current page URL cannot be bookmarked.");
  }
  return api.bookmarks.create({
    parentId: parentFolderId,
    title: tab.title || safeUrl,
    url: safeUrl,
  });
}

/**
 * Create a new subfolder inside a Firefox bookmark folder.
 */
export async function createBrowserSubfolder(parentFolderId, title) {
  if (!api?.bookmarks?.create) return null;
  return api.bookmarks.create({
    parentId: parentFolderId,
    title: (title || "New Folder").trim(),
  });
}

/**
 * Rename a Firefox bookmark or folder.
 */
export async function renameBrowserNode(nodeId, newTitle) {
  const cleanTitle = (newTitle || "").trim();
  if (!api?.bookmarks?.update || !cleanTitle) return null;
  return api.bookmarks.update(nodeId, { title: cleanTitle });
}

/**
 * Update a Firefox bookmark's title and/or URL.
 */
export async function updateBrowserBookmark(nodeId, { title, url } = {}) {
  if (!api?.bookmarks?.update) return null;
  const changes = {};
  if (typeof title === "string" && title.trim()) {
    changes.title = title.trim();
  }
  if (typeof url === "string") {
    const safeUrl = sanitizeBookmarkUrl(url, { allowAbout: true, autoPrefixHttps: true });
    if (!safeUrl) {
      throw new Error("Unsupported or invalid URL. Only http://, https://, and safe about: URLs are allowed.");
    }
    changes.url = safeUrl;
  }
  return api.bookmarks.update(nodeId, changes);
}

/**
 * Move/reorder a Firefox bookmark or folder via browser.bookmarks.move.
 */
export async function moveBrowserNode(nodeId, { parentId, index } = {}) {
  if (!api?.bookmarks?.move || !nodeId) return null;
  const dest = {};
  if (parentId) dest.parentId = parentId;
  if (typeof index === "number" && index >= 0) dest.index = index;
  return api.bookmarks.move(nodeId, dest);
}

/**
 * Delete a Firefox bookmark or folder (recursively if folder).
 */
export async function deleteBrowserNode(node) {
  if (!api?.bookmarks) return;
  if (node.type === "folder" && api.bookmarks.removeTree) {
    await api.bookmarks.removeTree(node.id);
  } else {
    await api.bookmarks.remove(node.id);
  }
}

/**
 * Subscribe to live Firefox bookmark and storage changes.
 * Returns an unsubscribe function.
 */
export function subscribeToChanges(callback) {
  let timer = null;
  const debounced = () => {
    clearTimeout(timer);
    timer = setTimeout(callback, 80);
  };

  const events = [];
  if (api?.bookmarks) {
    for (const evt of ["onCreated", "onRemoved", "onChanged", "onMoved"]) {
      if (api.bookmarks[evt]) {
        api.bookmarks[evt].addListener(debounced);
        events.push([api.bookmarks[evt], debounced]);
      }
    }
  }
  if (api?.storage?.onChanged) {
    const storageListener = (changes) => {
      // Ignore pure nav-state writes so persisting open folders doesn't trigger a full menu refresh
      const keys = Object.keys(changes || {});
      if (keys.length === 1 && keys[0] === STORAGE_KEYS.NAV_STATE) return;
      debounced();
    };
    api.storage.onChanged.addListener(storageListener);
    events.push([api.storage.onChanged, storageListener]);
  }

  return () => {
    clearTimeout(timer);
    for (const [emitter, fn] of events) {
      emitter.removeListener(fn);
    }
  };
}

/**
 * Resolve the effective theme ("light", "dark", or "bw") given a theme setting.
 */
export function resolveEffectiveTheme(theme = "system") {
  if (theme === "dark") return "dark";
  if (theme === "bw") return "bw";
  if (theme === "light") return "light";
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

/**
 * Cycle through Light -> Dark -> Black & White themes and persist locally.
 */
export async function toggleLightDarkTheme(currentSettings) {
  const effective = resolveEffectiveTheme(currentSettings?.theme || "system");
  const nextTheme =
    effective === "light" ? "dark" : effective === "dark" ? "bw" : "light";
  const updated = await saveSettings({ theme: nextTheme });
  applyAppearance(updated);
  return updated;
}

/**
 * Query the currently active tab's title and URL.
 */
export async function getActiveTabInfo() {
  if (!api?.tabs?.query) return null;
  try {
    const tabs = await api.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || !tab.url) return null;
    return {
      title: tab.title || tab.url,
      url: tab.url,
    };
  } catch {
    return null;
  }
}

/**
 * Ensure the default "VertiMark Bookmarks" local collection exists.
 */
export async function ensureDefaultVertiMarkCollection() {
  const collections = await getLocalCollections();
  let found = collections.find((c) => c.id === DEFAULT_LOCAL_COLLECTION_ID);
  if (found) return found;

  found = {
    id: DEFAULT_LOCAL_COLLECTION_ID,
    title: "VertiMark Bookmarks",
    importedAt: new Date().toISOString(),
    children: [],
  };
  collections.unshift(found);
  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return found;
}

/**
 * Flatten all folders in a local collection for folder picker dropdowns.
 */
export function listCollectionFolders(collection) {
  const result = [{ id: "", label: "(Top Level)" }];
  function walk(list, prefix) {
    for (const item of list || []) {
      if (item.type === "folder") {
        const label = prefix ? `${prefix} › ${item.title}` : item.title;
        result.push({ id: item.id, label });
        walk(item.children, label);
      }
    }
  }
  walk(collection?.children || [], "");
  return result;
}

function findFolderById(list, folderId) {
  for (const item of list || []) {
    if (item.type === "folder") {
      if (item.id === folderId) return item;
      const deeper = findFolderById(item.children, folderId);
      if (deeper) return deeper;
    }
  }
  return null;
}

/**
 * Add a bookmark (and optionally create a new subfolder) into a local VertiMark collection.
 * Does NOT modify Firefox's built-in bookmarks.
 */
export async function addBookmarkToLocalCollection(
  collectionId,
  { title, url, folderId = "", newFolderName = "" }
) {
  const safeUrl = sanitizeBookmarkUrl(url, { allowAbout: true, autoPrefixHttps: true });
  if (!safeUrl) {
    throw new Error("Unsupported or invalid URL. Only http://, https://, and safe about: URLs are allowed.");
  }

  let collections = await getLocalCollections();
  let col = collections.find((c) => c.id === collectionId);
  if (!col) {
    col = await ensureDefaultVertiMarkCollection();
    collections = await getLocalCollections();
    col = collections.find((c) => c.id === col.id);
  }

  let targetList = col.children;
  if (folderId) {
    const parentFolder = findFolderById(col.children, folderId);
    if (parentFolder) {
      if (!Array.isArray(parentFolder.children)) parentFolder.children = [];
      targetList = parentFolder.children;
    }
  }

  const trimmedNewFolder = (newFolderName || "").trim();
  if (trimmedNewFolder) {
    const createdFolder = {
      id: generateNodeId("fld"),
      type: "folder",
      title: trimmedNewFolder,
      children: [],
    };
    targetList.push(createdFolder);
    targetList = createdFolder.children;
  }

  const bookmark = {
    id: generateNodeId("bmk"),
    type: "bookmark",
    title: (title || safeUrl).trim(),
    url: safeUrl,
  };
  targetList.push(bookmark);

  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return { collection: col, bookmark };
}

/**
 * Create a new subfolder inside a local VertiMark collection.
 */
export async function createSubfolderInLocalCollection(collectionId, parentFolderId, title) {
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return null;

  let targetList = col.children;
  if (parentFolderId) {
    const parentFolder = findFolderById(col.children, parentFolderId);
    if (parentFolder) {
      if (!Array.isArray(parentFolder.children)) parentFolder.children = [];
      targetList = parentFolder.children;
    }
  }

  const folder = {
    id: generateNodeId("fld"),
    type: "folder",
    title: (title || "New Folder").trim(),
    children: [],
  };
  targetList.push(folder);

  await safeStorageSet({ [STORAGE_KEYS.COLLECTIONS]: collections });
  return folder;
}

/**
 * Check whether a URL is already bookmarked inside a specific local collection.
 */
export async function isUrlInCollection(collectionId, url) {
  if (!url || !collectionId) return false;
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return false;
  function hasUrl(list) {
    for (const item of list || []) {
      if (item.type === "bookmark" && item.url === url) return true;
      if (item.type === "folder" && hasUrl(item.children)) return true;
    }
    return false;
  }
  return hasUrl(col.children);
}

/**
 * Check whether a URL is already bookmarked in any local VertiMark collection.
 */
export async function isUrlInLocalCollections(url) {
  if (!url) return false;
  const collections = await getLocalCollections();
  function hasUrl(list) {
    for (const item of list || []) {
      if (item.type === "bookmark" && item.url === url) return true;
      if (item.type === "folder" && hasUrl(item.children)) return true;
    }
    return false;
  }
  return collections.some((col) => hasUrl(col.children));
}

/**
 * Check whether a URL is already bookmarked in Firefox's built-in bookmarks.
 */
export async function isUrlInBrowserBookmarks(url) {
  if (!url || !api?.bookmarks?.search) return false;
  try {
    const matches = await api.bookmarks.search({ url });
    return Array.isArray(matches) && matches.length > 0;
  } catch {
    return false;
  }
}

/**
 * Check whether a URL is bookmarked in Firefox or any local VertiMark collection.
 */
export async function isUrlBookmarkedAnywhere(url) {
  if (!url) return false;
  if (await isUrlInLocalCollections(url)) return true;
  return isUrlInBrowserBookmarks(url);
}

/**
 * Flatten all Firefox bookmark folders for folder picker dropdowns.
 */
export async function listBrowserFolders() {
  if (!api?.bookmarks?.getTree) return [];
  const tree = await api.bookmarks.getTree();
  const root = tree[0];
  if (!root || !Array.isArray(root.children)) return [];

  const result = [];
  function walk(list, prefix) {
    for (const node of list || []) {
      if (!node.url && node.type !== "separator") {
        const name = node.title || node.id;
        const label = prefix ? `${prefix} › ${name}` : name;
        result.push({ id: node.id, label });
        if (Array.isArray(node.children)) {
          walk(node.children, label);
        }
      }
    }
  }
  walk(root.children, "");
  return result;
}

/**
 * Add a website bookmark (and optional new subfolder) into Firefox's built-in bookmarks.
 */
export async function addBookmarkToBrowser({ title, url, parentFolderId = "unfiled_____", newFolderName = "" }) {
  if (!api?.bookmarks?.create) {
    throw new Error("Firefox bookmarks API is not available.");
  }
  const safeUrl = sanitizeBookmarkUrl(url, { allowAbout: true, autoPrefixHttps: true });
  if (!safeUrl) {
    throw new Error("Unsupported or invalid URL. Only http://, https://, and safe about: URLs are allowed.");
  }

  let targetParentId = parentFolderId || "unfiled_____";
  const trimmedNewFolder = (newFolderName || "").trim();
  if (trimmedNewFolder) {
    const createdFolder = await api.bookmarks.create({
      parentId: targetParentId,
      title: trimmedNewFolder,
    });
    targetParentId = createdFolder.id;
  }

  return api.bookmarks.create({
    parentId: targetParentId,
    title: (title || safeUrl).trim(),
    url: safeUrl,
  });
}

/**
 * Create a new folder inside Firefox's built-in bookmarks.
 */
export async function addFolderToBrowser({ title, parentFolderId = "unfiled_____" }) {
  if (!api?.bookmarks?.create) {
    throw new Error("Firefox bookmarks API is not available.");
  }
  const cleanTitle = (title || "").trim();
  if (!cleanTitle) {
    throw new Error("A folder name is required.");
  }
  return api.bookmarks.create({
    parentId: parentFolderId || "unfiled_____",
    title: cleanTitle,
  });
}

/**
 * Apply theme and density attributes to document.documentElement.
 */
export function applyAppearance(settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme || "system";
  root.dataset.density = settings.density || "comfortable";
}
