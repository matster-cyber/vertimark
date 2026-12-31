/**
 * Local bookmarks & storage service for VertiMark.
 * Reads live Firefox bookmarks via browser.bookmarks and manages
 * locally imported collections and user preferences in browser.storage.local.
 */

const api = typeof browser !== "undefined" ? browser : typeof chrome !== "undefined" ? chrome : null;

export const DEFAULT_SETTINGS = {
  popupMode: "flyout",       // "flyout" | "drilldown" | "tree"
  sidebarMode: "drilldown",  // "drilldown" | "tree"
  theme: "system",           // "system" | "light" | "dark" | "bw"
  density: "comfortable",    // "compact" | "comfortable"
  iconStyle: "monogram",     // "monogram" | "globe"
  openInNewTab: false,
  hideEmptyRoots: true,
  defaultRoot: "all",        // "all" | "menu________" | "toolbar_____" | "unfiled_____"
  activeSource: "browser",   // "browser" | "collection:<id>"
};

const STORAGE_KEYS = {
  SETTINGS: "vertimark_settings",
  COLLECTIONS: "vertimark_collections",
  EXPANDED_IDS: "vertimark_expanded_ids",
};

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
  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  }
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
  if (!api?.storage?.local) return;
  await api.storage.local.set({
    [STORAGE_KEYS.EXPANDED_IDS]: Array.from(idSet),
  });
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
      return selected.children || [];
    }
  }

  if (settings.hideEmptyRoots) {
    roots = roots.filter((r) => r.children && r.children.length > 0);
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
  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
  return entry;
}

/**
 * Delete a locally imported bookmark collection by ID.
 */
export async function deleteLocalCollection(collectionId) {
  const collections = await getLocalCollections();
  const next = collections.filter((c) => c.id !== collectionId);
  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: next });
  }
  return next;
}

/**
 * Delete a single item from a local collection recursively.
 */
export async function deleteItemFromLocalCollection(collectionId, itemId) {
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return;

  function prune(list) {
    return list
      .filter((item) => item.id !== itemId)
      .map((item) =>
        item.type === "folder" ? { ...item, children: prune(item.children || []) } : item
      );
  }

  col.children = prune(col.children || []);
  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
}

/**
 * Rename a bookmark or folder inside a local VertiMark collection recursively.
 */
export async function renameItemInLocalCollection(collectionId, itemId, newTitle) {
  const cleanTitle = (newTitle || "").trim();
  if (!cleanTitle) return;
  const collections = await getLocalCollections();
  const col = collections.find((c) => c.id === collectionId);
  if (!col) return;

  function renameIn(list) {
    for (const item of list || []) {
      if (item.id === itemId) {
        item.title = cleanTitle;
        return true;
      }
      if (item.type === "folder" && renameIn(item.children)) {
        return true;
      }
    }
    return false;
  }

  if (renameIn(col.children) && api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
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
          // Some environments restrict separators; ignore safely
        }
      } else if (node.type === "bookmark" && node.url) {
        try {
          await api.bookmarks.create({
            parentId,
            title: node.title || node.url,
            url: node.url,
          });
          createdBookmarks += 1;
        } catch {
          // Skip invalid or restricted URLs (e.g., javascript: or chrome://)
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
        items: found.children || [],
        isBrowserSource: false,
      };
    }
  }

  // Fallback to browser bookmarks if collection was removed
  return {
    source: "browser",
    title: "Browser Bookmarks",
    items: await getBrowserBookmarksTree(settings),
    isBrowserSource: true,
  };
}

/**
 * Open a bookmark URL respecting click modifiers and user settings.
 */
export async function openBookmarkUrl(url, { newTab = false, background = false, newWindow = false } = {}) {
  if (!url) return;
  if (!api?.tabs) {
    window.open(url, "_blank", "noopener");
    return;
  }

  if (newWindow && api.windows?.create) {
    await api.windows.create({ url });
    return;
  }

  if (newTab || background) {
    await api.tabs.create({ url, active: !background });
    return;
  }

  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  if (tabs && tabs[0]) {
    await api.tabs.update(tabs[0].id, { url });
  } else {
    await api.tabs.create({ url, active: true });
  }
}

/**
 * Open all direct bookmarks inside a folder in new tabs.
 */
export async function openAllInFolder(folderNode) {
  const urls = (folderNode.children || [])
    .filter((item) => item.type === "bookmark" && item.url)
    .map((item) => item.url);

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
  return api.bookmarks.create({
    parentId: parentFolderId,
    title: tab.title || tab.url,
    url: tab.url,
  });
}

/**
 * Create a new subfolder inside a Firefox bookmark folder.
 */
export async function createBrowserSubfolder(parentFolderId, title) {
  if (!api?.bookmarks?.create) return null;
  return api.bookmarks.create({
    parentId: parentFolderId,
    title: title || "New Folder",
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
    api.storage.onChanged.addListener(debounced);
    events.push([api.storage.onChanged, debounced]);
  }

  return () => {
    clearTimeout(timer);
    for (const [emitter, fn] of events) {
      emitter.removeListener(fn);
    }
  };
}

export const DEFAULT_LOCAL_COLLECTION_ID = "vertimark_default";

function generateNodeId(prefix = "vm") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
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
  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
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
  if (!url || !url.trim()) {
    throw new Error("A valid URL is required.");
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
    title: (title || url).trim(),
    url: url.trim(),
  };
  targetList.push(bookmark);

  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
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

  if (api?.storage?.local) {
    await api.storage.local.set({ [STORAGE_KEYS.COLLECTIONS]: collections });
  }
  return folder;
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
 * Check whether a URL is bookmarked in Firefox or any local VertiMark collection.
 */
export async function isUrlBookmarkedAnywhere(url) {
  if (!url) return false;
  if (await isUrlInLocalCollections(url)) return true;
  if (api?.bookmarks?.search) {
    try {
      const matches = await api.bookmarks.search({ url });
      return Array.isArray(matches) && matches.length > 0;
    } catch {
      return false;
    }
  }
  return false;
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
  if (!url || !url.trim()) {
    throw new Error("A valid URL is required.");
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
    title: (title || url).trim(),
    url: url.trim(),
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
