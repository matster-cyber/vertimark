/**
 * Vertical bookmark menu renderer for VertiMark.
 * Supports:
 *   1. "flyout"    — Classic cascading browser menu with smooth click-to-open submenus
 *   2. "drilldown" — Firefox AppMenu-style vertical subviews with breadcrumbs
 *   3. "tree"      — Collapsible nested vertical tree
 * Plus instant search, drag-and-drop move/reorder, inline rename/edit/move/confirm,
 * Undo for local deletes, keyboard navigation, and optional location persistence.
 */

import { createSvgIcon, createBookmarkBadge, extractDomainInfo } from "./icons.js";
import { countTreeStats } from "./importer.js";
import {
  BULK_OPEN_WARN_THRESHOLD,
  openBookmarkUrl,
  openAllInFolder,
  bookmarkCurrentTab,
  createBrowserSubfolder,
  renameBrowserNode,
  updateBrowserBookmark,
  moveBrowserNode,
  renameItemInLocalCollection,
  updateItemInLocalCollection,
  moveItemInLocalCollection,
  deleteBrowserNode,
  deleteItemFromLocalCollection,
  restoreItemToLocalCollection,
  getActiveTabInfo,
  addBookmarkToLocalCollection,
  createSubfolderInLocalCollection,
  listBrowserFolders,
  listCollectionFolders,
  getLocalCollections,
  getExpandedIds,
  saveExpandedIds,
  getSavedNavState,
  saveNavState,
  saveSettings,
} from "./bookmarks-service.js";

const PROTECTED_ROOT_IDS = new Set([
  "root________",
  "menu________",
  "toolbar_____",
  "unfiled_____",
  "mobile______",
]);

export class VerticalMenuController {
  constructor(options) {
    this.stageEl = options.stageEl;
    this.surface = options.surface || "sidebar"; // "popup" | "sidebar"
    this.onResizeRequest = options.onResizeRequest || null;
    this.onAfterOpenBookmark = options.onAfterOpenBookmark || null;
    this.onDataMutated = options.onDataMutated || null;

    this.mode = options.mode || (this.surface === "popup" ? "flyout" : "drilldown");
    this.settings = options.settings || {};
    this.rootItems = [];
    this.sourceMeta = { source: "browser", title: "Browser Bookmarks", isBrowserSource: true };
    this.searchQuery = "";

    // Mode-specific navigation state
    this.flyoutPath = [];
    this.drillStack = [];
    this.expandedIds = new Set();
    this._restoredForSource = null;
    this._flyoutCloseTimer = null;
    this._animDrillDirection = null;
    this._dragState = null;

    this.contextMenuEl = null;
    this.dialogEl = null;
    this.toastEl = null;
    this.toastTimer = null;

    this._bindGlobalEvents();
  }

  async init() {
    this.expandedIds = await getExpandedIds();
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.flyoutPath = [];
    this.drillStack = [];
    this.render();
  }

  setSettings(settings) {
    this.settings = settings;
    this.render();
  }

  async setData(items, sourceMeta) {
    const prevSource = this.sourceMeta?.source;
    this.rootItems = Array.isArray(items) ? items : [];
    this.sourceMeta = sourceMeta || this.sourceMeta;

    const currentSource = this.sourceMeta?.source || "browser";

    // Restore saved navigation path once per source when rememberLocation is enabled
    if (
      this.settings.rememberLocation &&
      (this._restoredForSource !== currentSource || prevSource !== currentSource)
    ) {
      this._restoredForSource = currentSource;
      const saved = await getSavedNavState(currentSource);
      this.flyoutPath = this._resolveFolderIds(saved.flyoutIds, this.rootItems);
      this.drillStack = this._resolveFolderIds(saved.drillIds, this.rootItems);
    } else if (prevSource !== currentSource) {
      this._restoredForSource = currentSource;
      this.flyoutPath = [];
      this.drillStack = [];
    } else {
      this.flyoutPath = this._reconcileFolderPath(this.flyoutPath, this.rootItems);
      this.drillStack = this._reconcileFolderPath(this.drillStack, this.rootItems);
    }

    this.render();
  }

  setSearchQuery(query) {
    this.searchQuery = (query || "").trim();
    this.render();
  }

  _persistNavState() {
    if (!this.settings.rememberLocation) return;
    const sourceKey = this.sourceMeta?.source;
    if (!sourceKey) return;
    saveNavState(sourceKey, {
      flyoutIds: this.flyoutPath.map((f) => f.id),
      drillIds: this.drillStack.map((f) => f.id),
    });
  }

  _resolveFolderIds(ids, rootList) {
    const path = [];
    let currentList = rootList;
    for (const id of ids || []) {
      const match = (currentList || []).find((n) => n.type === "folder" && n.id === id);
      if (!match) break;
      path.push(match);
      currentList = match.children || [];
    }
    return path;
  }

  _reconcileFolderPath(path, rootList) {
    return this._resolveFolderIds(
      (path || []).map((f) => f.id),
      rootList
    );
  }

  render() {
    clearTimeout(this._flyoutCloseTimer);
    this._flyoutCloseTimer = null;
    this._closeContextMenu();
    this.stageEl.replaceChildren();

    if (this.searchQuery) {
      this._renderSearchResults();
      this._notifyResize(1);
      return;
    }

    if (this.mode === "flyout") {
      this._renderFlyout();
      this._notifyResize(1 + this.flyoutPath.length);
    } else if (this.mode === "drilldown") {
      this._renderDrilldown();
      this._notifyResize(1);
    } else {
      this._renderTree();
      this._notifyResize(1);
    }
  }

  _notifyResize(columnCount) {
    if (typeof this.onResizeRequest === "function") {
      this.onResizeRequest(columnCount);
    }
  }

  /* ==========================
   * MODE 1: FLYOUT SUBMENUS
   * ========================== */
  _renderFlyout() {
    const wrapper = document.createElement("div");
    wrapper.className = "vm-flyout-wrapper";

    const rootParentId = this._getRootContainerId();
    const levels = [
      { folder: null, parentId: rootParentId, title: this.sourceMeta.title, items: this.rootItems },
      ...this.flyoutPath.map((folder) => ({
        folder,
        parentId: folder.id,
        title: folder.title,
        items: folder.children || [],
      })),
    ];

    levels.forEach((level, depth) => {
      wrapper.appendChild(this._buildFlyoutColumn(level, depth));
    });

    this.stageEl.appendChild(wrapper);

    if (wrapper.scrollWidth > wrapper.clientWidth) {
      wrapper.scrollLeft = wrapper.scrollWidth;
    }
  }

  _getRootContainerId() {
    if (!this.sourceMeta.isBrowserSource) return "";
    if (this.settings.defaultRoot && this.settings.defaultRoot !== "all") {
      return this.settings.defaultRoot;
    }
    return "root________";
  }

  _buildFlyoutColumn(level, depth) {
    const col = document.createElement("div");
    col.className = "vm-flyout-column";
    col.setAttribute("role", "menu");
    col.dataset.depth = String(depth);

    if (depth > 0 && level.folder) {
      const header = document.createElement("div");
      header.className = "vm-flyout-header";

      const titleSpan = document.createElement("span");
      titleSpan.className = "vm-flyout-header-title";
      titleSpan.textContent = level.title;
      header.appendChild(titleSpan);

      const directBookmarks = (level.items || []).filter((i) => i.type === "bookmark");
      if (directBookmarks.length > 0) {
        const openAllBtn = document.createElement("button");
        openAllBtn.type = "button";
        openAllBtn.className = "vm-icon-btn";
        openAllBtn.title = `Open all ${directBookmarks.length} bookmarks in tabs`;
        openAllBtn.appendChild(createSvgIcon("openAll", "vm-icon"));
        openAllBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this._confirmAndOpenAll(level.folder);
        });
        header.appendChild(openAllBtn);
      }

      col.appendChild(header);
    }

    if (!level.items || level.items.length === 0) {
      col.appendChild(this._createEmptyState(depth === 0 ? "No bookmarks found" : "Empty folder"));
    } else {
      const activeChildFolderId = this.flyoutPath[depth]?.id || null;
      level.items.forEach((item, index) => {
        const el = this._createMenuItem(item, {
          depth,
          parentId: level.parentId,
          index,
          isOpenFolder: item.type === "folder" && item.id === activeChildFolderId,
          onFolderActivate: (folder) => {
            this._toggleFlyoutFolder(depth, folder);
          },
        });
        if (el) col.appendChild(el);
      });
    }

    return col;
  }

  _syncFlyoutColumnActiveState(col, activeFolderId) {
    if (!col) return;
    const folderButtons = col.querySelectorAll('.vm-item[data-node-type="folder"]');
    for (const btn of folderButtons) {
      const isOpen = Boolean(activeFolderId && btn.dataset.nodeId === activeFolderId);
      const wasOpen = btn.classList.contains("is-open-folder");
      if (isOpen === wasOpen) continue;
      btn.classList.toggle("is-open-folder", isOpen);
      btn.setAttribute("aria-expanded", String(isOpen));
      const oldIcon = btn.querySelector(".vm-icon-folder");
      if (oldIcon) {
        oldIcon.replaceWith(createSvgIcon(isOpen ? "folderOpen" : "folder", "vm-icon vm-icon-folder"));
      }
    }
  }

  _prefersReducedMotion() {
    return (
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  _flushClosingFlyoutColumns(wrapper) {
    if (this._flyoutCloseTimer) {
      clearTimeout(this._flyoutCloseTimer);
      this._flyoutCloseTimer = null;
    }
    if (!wrapper) return;
    wrapper.querySelectorAll(".vm-anim-flyout-out").forEach((el) => el.remove());
  }

  _closeFlyoutFromDepth(depth) {
    const wrapper = this.stageEl.querySelector(".vm-flyout-wrapper");
    this.flyoutPath = this.flyoutPath.slice(0, depth);
    this._persistNavState();

    if (!wrapper) {
      this.render();
      return;
    }

    this._flushClosingFlyoutColumns(wrapper);
    const parentCol = wrapper.querySelector(`.vm-flyout-column[data-depth="${depth}"]`);
    this._syncFlyoutColumnActiveState(parentCol, null);

    const closingCols = Array.from(wrapper.querySelectorAll(".vm-flyout-column")).filter(
      (col) => Number(col.dataset.depth) > depth
    );

    if (closingCols.length === 0) {
      this._notifyResize(1 + this.flyoutPath.length);
      return;
    }

    if (this._prefersReducedMotion()) {
      closingCols.forEach((col) => col.remove());
      this._notifyResize(1 + this.flyoutPath.length);
      return;
    }

    closingCols.forEach((col) => {
      col.classList.remove("vm-anim-flyout-in");
      col.classList.add("vm-anim-flyout-out");
    });

    this._flyoutCloseTimer = setTimeout(() => {
      this._flyoutCloseTimer = null;
      closingCols.forEach((col) => col.remove());
      this._notifyResize(1 + this.flyoutPath.length);
    }, 145);
  }

  _toggleFlyoutFolder(depth, folder) {
    if (this.flyoutPath[depth]?.id === folder.id) {
      this._closeFlyoutFromDepth(depth);
      return;
    }

    const wrapper = this.stageEl.querySelector(".vm-flyout-wrapper");
    this.flyoutPath = [...this.flyoutPath.slice(0, depth), folder];
    this._persistNavState();

    if (!wrapper) {
      this.render();
      return;
    }

    this._flushClosingFlyoutColumns(wrapper);

    const parentCol = wrapper.querySelector(`.vm-flyout-column[data-depth="${depth}"]`);
    this._syncFlyoutColumnActiveState(parentCol, folder.id);

    Array.from(wrapper.querySelectorAll(".vm-flyout-column")).forEach((col) => {
      if (Number(col.dataset.depth) > depth) {
        col.remove();
      }
    });

    const newCol = this._buildFlyoutColumn(
      { folder, parentId: folder.id, title: folder.title, items: folder.children || [] },
      depth + 1
    );
    newCol.classList.add("vm-anim-flyout-in");

    this._notifyResize(1 + this.flyoutPath.length);
    wrapper.appendChild(newCol);

    requestAnimationFrame(() => {
      if (wrapper.scrollWidth > wrapper.clientWidth) {
        wrapper.scrollTo({ left: wrapper.scrollWidth, behavior: "smooth" });
      }
    });
  }

  /* ==========================
   * MODE 2: DRILL-DOWN SUBMENU
   * ========================== */
  _renderDrilldown() {
    const container = document.createElement("div");
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.width = "100%";
    container.style.height = "100%";

    const currentFolder = this.drillStack[this.drillStack.length - 1] || null;
    const currentItems = currentFolder ? currentFolder.children || [] : this.rootItems;
    const currentParentId = currentFolder ? currentFolder.id : this._getRootContainerId();

    if (currentFolder) {
      const nav = document.createElement("div");
      nav.className = "vm-drill-nav";

      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "vm-drill-back";
      backBtn.appendChild(createSvgIcon("chevronLeft", "vm-icon"));

      const titleSpan = document.createElement("span");
      titleSpan.className = "vm-drill-back-title";
      titleSpan.textContent = currentFolder.title;
      backBtn.appendChild(titleSpan);

      const directBookmarks = currentItems.filter((i) => i.type === "bookmark");
      if (directBookmarks.length > 0) {
        const openAll = document.createElement("span");
        openAll.className = "vm-icon-btn";
        openAll.title = `Open all ${directBookmarks.length} bookmarks in tabs`;
        openAll.appendChild(createSvgIcon("openAll", "vm-icon"));
        openAll.addEventListener("click", (e) => {
          e.stopPropagation();
          this._confirmAndOpenAll(currentFolder);
        });
        backBtn.appendChild(openAll);
      }

      backBtn.addEventListener("click", () => {
        this.drillStack.pop();
        this._animDrillDirection = "back";
        this._persistNavState();
        this.render();
      });
      nav.appendChild(backBtn);

      if (this.drillStack.length > 1) {
        const crumbs = document.createElement("div");
        crumbs.className = "vm-breadcrumbs";

        const rootCrumb = document.createElement("button");
        rootCrumb.type = "button";
        rootCrumb.className = "vm-crumb-btn";
        rootCrumb.textContent = this.sourceMeta.title || "Root";
        rootCrumb.addEventListener("click", () => {
          this.drillStack = [];
          this._animDrillDirection = "back";
          this._persistNavState();
          this.render();
        });
        crumbs.appendChild(rootCrumb);

        this.drillStack.forEach((folder, idx) => {
          const sep = document.createElement("span");
          sep.className = "vm-crumb-sep";
          sep.textContent = "›";
          crumbs.appendChild(sep);

          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "vm-crumb-btn";
          btn.textContent = folder.title;
          btn.addEventListener("click", () => {
            if (idx + 1 < this.drillStack.length) {
              this.drillStack = this.drillStack.slice(0, idx + 1);
              this._animDrillDirection = "back";
              this._persistNavState();
              this.render();
            }
          });
          crumbs.appendChild(btn);
        });

        nav.appendChild(crumbs);
      }

      container.appendChild(nav);
    }

    const col = document.createElement("div");
    col.className = "vm-menu-column";
    if (this._animDrillDirection === "forward") {
      col.classList.add("vm-anim-drill-forward");
    } else if (this._animDrillDirection === "back") {
      col.classList.add("vm-anim-drill-back");
    }
    this._animDrillDirection = null;
    col.setAttribute("role", "menu");

    if (!currentItems || currentItems.length === 0) {
      col.appendChild(this._createEmptyState(currentFolder ? "This folder is empty" : "No bookmarks found"));
    } else {
      currentItems.forEach((item, index) => {
        const el = this._createMenuItem(item, {
          depth: 0,
          parentId: currentParentId,
          index,
          onFolderActivate: (folder) => {
            this.drillStack.push(folder);
            this._animDrillDirection = "forward";
            this._persistNavState();
            this.render();
          },
        });
        if (el) col.appendChild(el);
      });
    }

    container.appendChild(col);
    this.stageEl.appendChild(container);
  }

  /* ==========================
   * MODE 3: COLLAPSIBLE TREE
   * ========================== */
  _renderTree() {
    const col = document.createElement("div");
    col.className = "vm-menu-column";
    col.setAttribute("role", "tree");

    if (!this.rootItems || this.rootItems.length === 0) {
      col.appendChild(this._createEmptyState("No bookmarks found"));
    } else {
      this._appendTreeNodes(col, this.rootItems, this._getRootContainerId());
    }

    this.stageEl.appendChild(col);
  }

  _appendTreeNodes(parentEl, nodes, parentId) {
    nodes.forEach((item, index) => {
      if (item.type === "separator") {
        const hr = document.createElement("hr");
        hr.className = "vm-separator";
        parentEl.appendChild(hr);
        return;
      }

      if (item.type === "folder") {
        const isExpanded = this.expandedIds.has(item.id);
        const collapseWrap = document.createElement("div");
        collapseWrap.className = "vm-tree-collapse" + (isExpanded ? " is-open" : "");
        const collapseInner = document.createElement("div");
        collapseInner.className = "vm-tree-collapse-inner";
        const childWrap = document.createElement("div");
        childWrap.className = "vm-tree-children";

        let childrenPopulated = false;
        const populateChildren = () => {
          if (childrenPopulated) return;
          childrenPopulated = true;
          if (!item.children || item.children.length === 0) {
            const empty = document.createElement("div");
            empty.className = "vm-item-meta";
            empty.style.padding = "4px 8px";
            empty.textContent = "(Empty)";
            childWrap.appendChild(empty);
          } else {
            this._appendTreeNodes(childWrap, item.children, item.id);
          }
        };

        if (isExpanded) {
          populateChildren();
        }

        collapseInner.appendChild(childWrap);
        collapseWrap.appendChild(collapseInner);

        const btn = this._createMenuItem(item, {
          parentId,
          index,
          isTreeFolder: true,
          isExpanded,
          onFolderActivate: async (folder) => {
            const nowOpen = !this.expandedIds.has(folder.id);
            if (nowOpen) {
              this.expandedIds.add(folder.id);
              populateChildren();
            } else {
              this.expandedIds.delete(folder.id);
            }

            btn.setAttribute("aria-expanded", String(nowOpen));
            btn.classList.toggle("is-tree-expanded", nowOpen);
            const oldIcon = btn.querySelector(".vm-icon-folder");
            if (oldIcon) {
              oldIcon.replaceWith(createSvgIcon(nowOpen ? "folderOpen" : "folder", "vm-icon vm-icon-folder"));
            }
            if (nowOpen) {
              void collapseWrap.offsetHeight;
            }
            collapseWrap.classList.toggle("is-open", nowOpen);
            await saveExpandedIds(this.expandedIds);
          },
        });

        parentEl.appendChild(btn);
        parentEl.appendChild(collapseWrap);
        return;
      }

      const el = this._createMenuItem(item, { parentId, index });
      if (el) parentEl.appendChild(el);
    });
  }

  /* ==========================
   * SEARCH RESULTS
   * ========================== */
  _renderSearchResults() {
    const col = document.createElement("div");
    col.className = "vm-menu-column";
    col.setAttribute("role", "menu");

    const q = this.searchQuery.toLowerCase();
    const matches = [];

    function walk(list, trail) {
      for (const item of list || []) {
        if (item.type === "bookmark") {
          const hayTitle = (item.title || "").toLowerCase();
          const hayUrl = (item.url || "").toLowerCase();
          if (hayTitle.includes(q) || hayUrl.includes(q)) {
            matches.push({ item, trail });
          }
        } else if (item.type === "folder") {
          walk(item.children, [...trail, item.title]);
        }
      }
    }

    walk(this.rootItems, []);

    if (matches.length === 0) {
      col.appendChild(this._createEmptyState(`No matches for "${this.searchQuery}"`));
    } else {
      const limit = Math.min(matches.length, 200);
      for (let i = 0; i < limit; i++) {
        const { item, trail } = matches[i];
        const { host } = extractDomainInfo(item.url);
        const pathLabel = trail.length > 0 ? `${trail.join(" › ")} · ${host}` : host;
        const el = this._createMenuItem(item, { metaText: pathLabel, disableDrag: true });
        if (el) col.appendChild(el);
      }
    }

    this.stageEl.appendChild(col);
  }

  /* ==========================
   * ITEM BUILDER + DRAG & DROP
   * ========================== */
  _createMenuItem(item, opts = {}) {
    if (item.type === "separator") {
      const hr = document.createElement("hr");
      hr.className = "vm-separator";
      return hr;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vm-item";
    btn.setAttribute("role", "menuitem");
    btn.dataset.nodeId = item.id || "";
    btn.dataset.nodeType = item.type;

    if (opts.isOpenFolder) {
      btn.classList.add("is-open-folder");
    }
    if (opts.isTreeFolder && opts.isExpanded) {
      btn.classList.add("is-tree-expanded");
    }

    if (item.type === "folder") {
      btn.setAttribute("aria-haspopup", "menu");
      btn.setAttribute("aria-expanded", String(Boolean(opts.isOpenFolder || opts.isExpanded)));

      const folderIcon = createSvgIcon(
        opts.isExpanded || opts.isOpenFolder ? "folderOpen" : "folder",
        "vm-icon vm-icon-folder"
      );
      btn.appendChild(folderIcon);

      const textWrap = document.createElement("span");
      textWrap.className = "vm-item-text";
      const titleSpan = document.createElement("span");
      titleSpan.className = "vm-item-title";
      titleSpan.textContent = item.title || "Untitled Folder";
      textWrap.appendChild(titleSpan);
      btn.appendChild(textWrap);

      const count = (item.children || []).filter((c) => c.type !== "separator").length;
      if (count > 0) {
        const countEl = document.createElement("span");
        countEl.className = "vm-folder-count";
        countEl.textContent = String(count);
        btn.appendChild(countEl);
      }

      btn.appendChild(createSvgIcon("chevronRight", "vm-icon vm-icon-chevron"));

      btn.addEventListener("click", (e) => {
        if (btn.dataset.renaming === "true") return;
        e.preventDefault();
        if (opts.onFolderActivate) opts.onFolderActivate(item);
      });

      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this._openContextMenu(e.clientX, e.clientY, item, btn);
      });

      if (!opts.disableDrag) {
        this._attachDragDrop(btn, item, opts);
      }

      return btn;
    }

    // Bookmark item
    btn.title = item.url ? `${item.title}\n${item.url}` : item.title;
    const badge = createBookmarkBadge(item.url, this.settings.iconStyle || "monogram");
    btn.appendChild(badge);

    const textWrap = document.createElement("span");
    textWrap.className = "vm-item-text";
    const titleSpan = document.createElement("span");
    titleSpan.className = "vm-item-title";
    titleSpan.textContent = item.title || item.url || "Untitled";
    textWrap.appendChild(titleSpan);

    if (opts.metaText) {
      const metaSpan = document.createElement("span");
      metaSpan.className = "vm-item-meta";
      metaSpan.textContent = opts.metaText;
      textWrap.appendChild(metaSpan);
    }

    btn.appendChild(textWrap);

    btn.addEventListener("click", (e) => {
      if (btn.dataset.renaming === "true") return;
      e.preventDefault();
      this._handleOpenBookmark(item.url, e);
    });

    btn.addEventListener("auxclick", (e) => {
      if (btn.dataset.renaming === "true") return;
      if (e.button === 1) {
        e.preventDefault();
        this._handleOpenBookmark(item.url, { ctrlKey: true });
      }
    });

    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this._openContextMenu(e.clientX, e.clientY, item, btn);
    });

    if (!opts.disableDrag) {
      this._attachDragDrop(btn, item, opts);
    }

    return btn;
  }

  _attachDragDrop(btn, item, opts) {
    const isProtected = this._isProtectedRootId(item.id);
    const parentId = item.parentId ?? opts.parentId ?? "";
    const index = typeof opts.index === "number" ? opts.index : 0;

    if (!isProtected) {
      btn.draggable = true;
      btn.addEventListener("dragstart", (e) => {
        if (btn.dataset.renaming === "true") {
          e.preventDefault();
          return;
        }
        this._dragState = { item, parentId, index };
        btn.classList.add("is-dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", item.id || "");
      });

      btn.addEventListener("dragend", () => {
        btn.classList.remove("is-dragging");
        this._clearDropIndicators();
        this._dragState = null;
      });
    }

    btn.addEventListener("dragover", (e) => {
      if (!this._dragState || this._dragState.item.id === item.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";

      const zone = this._computeDropZone(e, btn, item);
      this._clearDropIndicators(btn);
      btn.classList.toggle("is-drop-before", zone === "before");
      btn.classList.toggle("is-drop-after", zone === "after");
      btn.classList.toggle("is-drop-into", zone === "into");
    });

    btn.addEventListener("dragleave", () => {
      btn.classList.remove("is-drop-before", "is-drop-after", "is-drop-into");
    });

    btn.addEventListener("drop", async (e) => {
      if (!this._dragState || this._dragState.item.id === item.id) return;
      e.preventDefault();
      e.stopPropagation();

      const dragged = this._dragState;
      const zone = this._computeDropZone(e, btn, item);
      this._clearDropIndicators();
      this._dragState = null;

      await this._executeMove(dragged.item, item, parentId, index, zone);
    });
  }

  _computeDropZone(e, btn, targetItem) {
    const rect = btn.getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
    if (targetItem.type === "folder") {
      if (this._isProtectedRootId(targetItem.id)) return "into";
      if (ratio < 0.25) return "before";
      if (ratio > 0.75) return "after";
      return "into";
    }
    return ratio < 0.5 ? "before" : "after";
  }

  _clearDropIndicators(exceptBtn = null) {
    this.stageEl
      .querySelectorAll(".is-drop-before, .is-drop-after, .is-drop-into")
      .forEach((el) => {
        if (el !== exceptBtn) {
          el.classList.remove("is-drop-before", "is-drop-after", "is-drop-into");
        }
      });
  }

  async _executeMove(draggedItem, targetItem, targetParentId, targetIndex, zone) {
    const destParentId = zone === "into" ? targetItem.id : targetParentId;
    const destIndex = zone === "into" ? null : zone === "before" ? targetIndex : targetIndex + 1;

    // Cannot drop into root________ container directly in Firefox
    if (this.sourceMeta.isBrowserSource && destParentId === "root________") {
      this.showToast("Drop inside a bookmark folder");
      return;
    }

    try {
      // If reordering while sorted alphabetically, switch to manual order so the drop is visible
      if (zone !== "into" && this.settings.sortOrder && this.settings.sortOrder !== "manual") {
        this.settings = await saveSettings({ sortOrder: "manual" });
      }

      if (this.sourceMeta.isBrowserSource) {
        await moveBrowserNode(draggedItem.id, {
          parentId: destParentId,
          index: typeof destIndex === "number" ? destIndex : undefined,
        });
      } else if (this.sourceMeta.collectionId) {
        await moveItemInLocalCollection(
          this.sourceMeta.collectionId,
          draggedItem.id,
          destParentId,
          destIndex
        );
      }
      this.showToast(zone === "into" ? `Moved into ${targetItem.title}` : "Reordered");
      if (this.onDataMutated) this.onDataMutated();
    } catch (err) {
      this.showToast(err?.message || "Could not move item");
    }
  }

  async _handleOpenBookmark(url, eventLike = {}) {
    const newWindow = Boolean(eventLike.shiftKey);
    const background = Boolean(eventLike.ctrlKey || eventLike.metaKey);
    const newTab = Boolean(this.settings.openInNewTab) && !newWindow && !background;

    try {
      await openBookmarkUrl(url, { newTab, background, newWindow });
      if (this.onAfterOpenBookmark && !background) {
        this.onAfterOpenBookmark();
      }
    } catch (err) {
      this.showToast(err?.message || "Blocked unsafe URL");
    }
  }

  _confirmAndOpenAll(folderNode) {
    const directBookmarks = (folderNode.children || []).filter((c) => c.type === "bookmark" && c.url);
    if (directBookmarks.length === 0) return;

    const run = async () => {
      await openAllInFolder(folderNode);
      if (this.onAfterOpenBookmark) this.onAfterOpenBookmark();
    };

    if (directBookmarks.length <= BULK_OPEN_WARN_THRESHOLD) {
      run();
      return;
    }

    this._openInlineConfirm({
      title: "Open Many Tabs?",
      message: `Open all ${directBookmarks.length} bookmarks in "${folderNode.title}" in new tabs?`,
      confirmLabel: `Open ${directBookmarks.length} Tabs`,
      onConfirm: run,
    });
  }

  _createEmptyState(message) {
    const box = document.createElement("div");
    box.className = "vm-empty";
    const title = document.createElement("div");
    title.className = "vm-empty-title";
    title.textContent = message;
    box.appendChild(title);
    return box;
  }

  /* ==========================
   * INLINE DIALOGS (NO window.prompt / window.confirm)
   * ========================== */
  _closeInlineDialog() {
    if (this.dialogEl) {
      this.dialogEl.remove();
      this.dialogEl = null;
    }
  }

  _openInlineDialogShell(titleText) {
    this._closeInlineDialog();
    const overlay = document.createElement("div");
    overlay.className = "vm-inline-dialog";
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this._closeInlineDialog();
    });

    const card = document.createElement("div");
    card.className = "vm-inline-dialog-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");

    const title = document.createElement("div");
    title.className = "vm-inline-dialog-title";
    title.textContent = titleText;
    card.appendChild(title);

    overlay.appendChild(card);
    document.body.appendChild(overlay);
    this.dialogEl = overlay;
    return card;
  }

  _openInlineConfirm({ title, message, confirmLabel = "Confirm", danger = false, onConfirm }) {
    const card = this._openInlineDialogShell(title);

    const msg = document.createElement("div");
    msg.className = "vm-inline-dialog-msg";
    msg.textContent = message;

    const actions = document.createElement("div");
    actions.className = "vm-drawer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "vm-btn-sm";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this._closeInlineDialog());

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "vm-btn-sm " + (danger ? "vm-btn-danger" : "vm-btn-primary");
    okBtn.textContent = confirmLabel;
    okBtn.addEventListener("click", async () => {
      this._closeInlineDialog();
      await onConfirm();
    });

    actions.append(cancelBtn, okBtn);
    card.append(msg, actions);
    okBtn.focus();
  }

  _openInlineNewSubfolderDialog(parentFolder) {
    const card = this._openInlineDialogShell(`New Subfolder in "${parentFolder.title}"`);

    const field = document.createElement("div");
    field.className = "vm-drawer-field";
    const label = document.createElement("label");
    label.textContent = "Folder Name";
    const input = document.createElement("input");
    input.type = "text";
    input.className = "vm-drawer-input";
    input.placeholder = "New Folder";
    field.append(label, input);

    const actions = document.createElement("div");
    actions.className = "vm-drawer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "vm-btn-sm";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this._closeInlineDialog());

    const save = async () => {
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      try {
        if (this.sourceMeta.isBrowserSource) {
          await createBrowserSubfolder(parentFolder.id, name);
        } else if (this.sourceMeta.collectionId) {
          await createSubfolderInLocalCollection(this.sourceMeta.collectionId, parentFolder.id, name);
        }
        this._closeInlineDialog();
        this.showToast("Folder created");
        if (this.onDataMutated) this.onDataMutated();
      } catch (err) {
        this.showToast(err?.message || "Could not create folder");
      }
    };

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "vm-btn-sm vm-btn-primary";
    okBtn.textContent = "Create Folder";
    okBtn.addEventListener("click", save);

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        save();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this._closeInlineDialog();
      }
    });

    actions.append(cancelBtn, okBtn);
    card.append(field, actions);
    input.focus();
  }

  _openInlineEditBookmarkDialog(item) {
    const card = this._openInlineDialogShell("Edit Bookmark");

    const titleField = document.createElement("div");
    titleField.className = "vm-drawer-field";
    const titleLabel = document.createElement("label");
    titleLabel.textContent = "Title";
    const titleInput = document.createElement("input");
    titleInput.type = "text";
    titleInput.className = "vm-drawer-input";
    titleInput.value = item.title || "";
    titleField.append(titleLabel, titleInput);

    const urlField = document.createElement("div");
    urlField.className = "vm-drawer-field";
    const urlLabel = document.createElement("label");
    urlLabel.textContent = "URL";
    const urlInput = document.createElement("input");
    urlInput.type = "url";
    urlInput.className = "vm-drawer-input";
    urlInput.value = item.url || "";
    urlField.append(urlLabel, urlInput);

    const actions = document.createElement("div");
    actions.className = "vm-drawer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "vm-btn-sm";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this._closeInlineDialog());

    const save = async () => {
      const nextTitle = titleInput.value.trim();
      const nextUrl = urlInput.value.trim();
      if (!nextUrl) {
        urlInput.focus();
        return;
      }
      try {
        if (this.sourceMeta.isBrowserSource) {
          await updateBrowserBookmark(item.id, { title: nextTitle || nextUrl, url: nextUrl });
        } else if (this.sourceMeta.collectionId) {
          await updateItemInLocalCollection(this.sourceMeta.collectionId, item.id, {
            title: nextTitle || nextUrl,
            url: nextUrl,
          });
        }
        this._closeInlineDialog();
        this.showToast("Bookmark updated");
        if (this.onDataMutated) this.onDataMutated();
      } catch (err) {
        this.showToast(err?.message || "Could not update bookmark");
      }
    };

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "vm-btn-sm vm-btn-primary";
    okBtn.textContent = "Save";
    okBtn.addEventListener("click", save);

    for (const input of [titleInput, urlInput]) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          this._closeInlineDialog();
        }
      });
    }

    actions.append(cancelBtn, okBtn);
    card.append(titleField, urlField, actions);
    titleInput.focus();
    titleInput.select();
  }

  async _openInlineMoveDialog(item) {
    let folders = [];
    if (this.sourceMeta.isBrowserSource) {
      folders = await listBrowserFolders();
    } else if (this.sourceMeta.collectionId) {
      const cols = await getLocalCollections();
      const col = cols.find((c) => c.id === this.sourceMeta.collectionId);
      folders = listCollectionFolders(col);
    }

    // Exclude moving a folder into itself
    folders = folders.filter((f) => f.id !== item.id);
    if (folders.length === 0) {
      this.showToast("No target folders available");
      return;
    }

    const card = this._openInlineDialogShell(`Move "${item.title}"`);

    const field = document.createElement("div");
    field.className = "vm-drawer-field";
    const label = document.createElement("label");
    label.textContent = "Destination Folder";
    const select = document.createElement("select");
    select.className = "vm-drawer-select";
    for (const f of folders) {
      const opt = document.createElement("option");
      opt.value = f.id;
      opt.textContent = f.label;
      select.appendChild(opt);
    }
    field.append(label, select);

    const actions = document.createElement("div");
    actions.className = "vm-drawer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "vm-btn-sm";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this._closeInlineDialog());

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "vm-btn-sm vm-btn-primary";
    okBtn.textContent = "Move";
    okBtn.addEventListener("click", async () => {
      try {
        if (this.sourceMeta.isBrowserSource) {
          await moveBrowserNode(item.id, { parentId: select.value });
        } else if (this.sourceMeta.collectionId) {
          await moveItemInLocalCollection(this.sourceMeta.collectionId, item.id, select.value, null);
        }
        this._closeInlineDialog();
        this.showToast("Moved");
        if (this.onDataMutated) this.onDataMutated();
      } catch (err) {
        this.showToast(err?.message || "Could not move item");
      }
    });

    actions.append(cancelBtn, okBtn);
    card.append(field, actions);
    select.focus();
  }

  /* ==========================
   * CONTEXT MENU & INLINE RENAME
   * ========================== */
  _isProtectedRootId(id) {
    return PROTECTED_ROOT_IDS.has(id);
  }

  _findNodeById(list, id) {
    for (const node of list || []) {
      if (node.id === id) return node;
      if (node.type === "folder") {
        const found = this._findNodeById(node.children, id);
        if (found) return found;
      }
    }
    return null;
  }

  _startInlineRename(item, itemBtn) {
    if (!item || !itemBtn || this._isProtectedRootId(item.id)) return;
    if (itemBtn.dataset.renaming === "true") return;

    const titleSpan = itemBtn.querySelector(".vm-item-title");
    if (!titleSpan) return;

    itemBtn.dataset.renaming = "true";
    const originalTitle = item.title || "";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "vm-inline-rename";
    input.value = originalTitle;
    input.setAttribute("aria-label", `Rename ${item.type}`);

    titleSpan.replaceWith(input);

    let finished = false;
    const finish = async (shouldSave) => {
      if (finished) return;
      finished = true;
      delete itemBtn.dataset.renaming;

      const nextTitle = input.value.trim();
      const restored = document.createElement("span");
      restored.className = "vm-item-title";
      restored.textContent = shouldSave && nextTitle ? nextTitle : originalTitle;
      input.replaceWith(restored);

      if (shouldSave && nextTitle && nextTitle !== originalTitle) {
        try {
          if (this.sourceMeta.isBrowserSource) {
            await renameBrowserNode(item.id, nextTitle);
          } else if (this.sourceMeta.collectionId) {
            await renameItemInLocalCollection(this.sourceMeta.collectionId, item.id, nextTitle);
          }
          item.title = nextTitle;
          this.showToast("Renamed");
          if (this.onDataMutated) this.onDataMutated();
        } catch (err) {
          restored.textContent = originalTitle;
          this.showToast(err?.message || "Could not rename");
        }
      }
      itemBtn.focus();
    };

    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("mousedown", (e) => e.stopPropagation());
    input.addEventListener("keyup", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));

    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  _confirmAndDelete(item) {
    const performDelete = async () => {
      try {
        if (this.sourceMeta.isBrowserSource) {
          await deleteBrowserNode(item);
          this.showToast("Deleted");
        } else if (this.sourceMeta.collectionId) {
          const collectionId = this.sourceMeta.collectionId;
          const snapshot = await deleteItemFromLocalCollection(collectionId, item.id);
          if (snapshot) {
            this.showToast("Deleted", {
              actionLabel: "Undo",
              duration: 5000,
              onAction: async () => {
                await restoreItemToLocalCollection(collectionId, snapshot);
                this.showToast("Restored");
                if (this.onDataMutated) this.onDataMutated();
              },
            });
          } else {
            this.showToast("Deleted");
          }
        }
        if (this.onDataMutated) this.onDataMutated();
      } catch (err) {
        this.showToast(err?.message || "Could not delete item");
      }
    };

    // Always confirm before deleting a non-empty folder
    if (item.type === "folder" && Array.isArray(item.children) && item.children.length > 0) {
      const stats = countTreeStats(item.children);
      const total = stats.bookmarks + stats.folders;
      this._openInlineConfirm({
        title: "Delete Folder?",
        message: `Delete "${item.title}" and all ${total} item${total === 1 ? "" : "s"} inside it?`,
        confirmLabel: "Delete Folder",
        danger: true,
        onConfirm: performDelete,
      });
      return;
    }

    performDelete();
  }

  _openContextMenu(x, y, item, itemBtn = null) {
    this._closeContextMenu();

    const menu = document.createElement("div");
    menu.className = "vm-context-menu";
    menu.setAttribute("role", "menu");

    const actions = [];

    if (item.type === "bookmark") {
      actions.push(
        {
          label: "Open in Current Tab",
          onClick: () => this._handleOpenBookmark(item.url, {}),
        },
        {
          label: "Open in New Tab",
          onClick: () => openBookmarkUrl(item.url, { newTab: true }),
        },
        {
          label: "Open in New Window",
          onClick: () => openBookmarkUrl(item.url, { newWindow: true }),
        },
        { separator: true },
        {
          label: "Copy URL",
          onClick: async () => {
            try {
              await navigator.clipboard.writeText(item.url);
              this.showToast("URL copied");
            } catch {
              this.showToast("Could not copy URL");
            }
          },
        }
      );
    } else if (item.type === "folder") {
      const directBookmarks = (item.children || []).filter((c) => c.type === "bookmark");
      if (directBookmarks.length > 0) {
        actions.push({
          label: `Open All (${directBookmarks.length}) in Tabs`,
          onClick: () => this._confirmAndOpenAll(item),
        });
      }
      if (item.id) {
        actions.push(
          {
            label: "Bookmark Current Tab Here",
            onClick: async () => {
              try {
                if (this.sourceMeta.isBrowserSource) {
                  await bookmarkCurrentTab(item.id);
                  this.showToast("Page bookmarked");
                } else if (this.sourceMeta.collectionId) {
                  const tab = await getActiveTabInfo();
                  if (!tab) {
                    this.showToast("No active page to bookmark");
                    return;
                  }
                  await addBookmarkToLocalCollection(this.sourceMeta.collectionId, {
                    title: tab.title,
                    url: tab.url,
                    folderId: item.id,
                  });
                  this.showToast("Bookmarked to VertiMark");
                }
                if (this.onDataMutated) this.onDataMutated();
              } catch (err) {
                this.showToast(err?.message || "Could not bookmark page");
              }
            },
          },
          {
            label: "New Subfolder...",
            onClick: () => this._openInlineNewSubfolderDialog(item),
          }
        );
      }
    }

    if (!this._isProtectedRootId(item.id)) {
      if (actions.length > 0) actions.push({ separator: true });
      actions.push({
        label: item.type === "folder" ? "Rename Folder" : "Rename Bookmark",
        onClick: () => this._startInlineRename(item, itemBtn),
      });
      if (item.type === "bookmark") {
        actions.push({
          label: "Edit Bookmark...",
          onClick: () => this._openInlineEditBookmarkDialog(item),
        });
      }
      actions.push(
        {
          label: "Move to Folder...",
          onClick: () => this._openInlineMoveDialog(item),
        },
        {
          label: item.type === "folder" ? "Delete Folder" : "Delete Bookmark",
          danger: true,
          onClick: () => this._confirmAndDelete(item),
        }
      );
    }

    for (const act of actions) {
      if (act.separator) {
        const sep = document.createElement("div");
        sep.className = "vm-context-sep";
        menu.appendChild(sep);
        continue;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vm-context-item" + (act.danger ? " is-danger" : "");
      btn.textContent = act.label;
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        this._closeContextMenu();
        await act.onClick();
      });
      menu.appendChild(btn);
    }

    document.body.appendChild(menu);
    this.contextMenuEl = menu;

    const rect = menu.getBoundingClientRect();
    const left = Math.min(x, Math.max(4, window.innerWidth - rect.width - 6));
    const top = Math.min(y, Math.max(4, window.innerHeight - rect.height - 6));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  _closeContextMenu() {
    if (this.contextMenuEl) {
      this.contextMenuEl.remove();
      this.contextMenuEl = null;
    }
  }

  showToast(message, { actionLabel = null, onAction = null, duration = 2000 } = {}) {
    if (!this.toastEl) {
      this.toastEl = document.createElement("div");
      this.toastEl.className = "vm-toast";
      document.body.appendChild(this.toastEl);
    }
    this.toastEl.replaceChildren();
    const text = document.createElement("span");
    text.textContent = message;
    this.toastEl.appendChild(text);

    if (actionLabel && typeof onAction === "function") {
      this.toastEl.classList.add("has-action");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vm-toast-action";
      btn.textContent = actionLabel;
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        clearTimeout(this.toastTimer);
        this.toastEl?.classList.remove("is-visible", "has-action");
        await onAction();
      });
      this.toastEl.appendChild(btn);
    } else {
      this.toastEl.classList.remove("has-action");
    }

    this.toastEl.classList.add("is-visible");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl?.classList.remove("is-visible", "has-action");
    }, duration);
  }

  /* ==========================
   * KEYBOARD NAVIGATION
   * ========================== */
  _bindGlobalEvents() {
    document.addEventListener("click", () => this._closeContextMenu());
    document.addEventListener("keydown", (e) => this._handleKeyDown(e));
  }

  _handleKeyDown(e) {
    if (this.dialogEl) {
      if (e.key === "Escape") {
        this._closeInlineDialog();
        e.preventDefault();
      }
      return;
    }

    const activeTag = document.activeElement?.tagName?.toUpperCase();
    const inInput = activeTag === "INPUT" || activeTag === "SELECT" || activeTag === "TEXTAREA";

    if (e.key === "Escape") {
      if (this.contextMenuEl) {
        this._closeContextMenu();
        e.preventDefault();
        return;
      }
      if (this.mode === "flyout" && this.flyoutPath.length > 0) {
        this._closeFlyoutFromDepth(this.flyoutPath.length - 1);
        e.preventDefault();
        return;
      }
      if (this.mode === "drilldown" && this.drillStack.length > 0) {
        this.drillStack.pop();
        this._animDrillDirection = "back";
        this._persistNavState();
        this.render();
        e.preventDefault();
        return;
      }
    }

    if (inInput) {
      if (e.key === "ArrowDown") {
        const firstItem = this.stageEl.querySelector(".vm-item");
        if (firstItem) {
          firstItem.focus();
          e.preventDefault();
        }
      }
      return;
    }

    const activeEl = document.activeElement;
    const isMenuItem = activeEl && activeEl.classList.contains("vm-item");

    if (e.key === "F2" && isMenuItem && activeEl.dataset.nodeId) {
      const node = this._findNodeById(this.rootItems, activeEl.dataset.nodeId);
      if (node && !this._isProtectedRootId(node.id)) {
        e.preventDefault();
        this._startInlineRename(node, activeEl);
      }
      return;
    }

    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const col = isMenuItem
        ? activeEl.closest(".vm-flyout-column, .vm-menu-column")
        : this.stageEl.querySelector(".vm-flyout-column:last-child, .vm-menu-column");
      if (!col) return;
      const items = Array.from(col.querySelectorAll(".vm-item"));
      if (items.length === 0) return;

      const idx = isMenuItem ? items.indexOf(activeEl) : -1;
      const nextIdx =
        e.key === "ArrowDown"
          ? (idx + 1) % items.length
          : (idx - 1 + items.length) % items.length;
      items[nextIdx].focus();
      e.preventDefault();
      return;
    }

    if (e.key === "ArrowRight" && isMenuItem && activeEl.dataset.nodeType === "folder") {
      const currentCol = activeEl.closest(".vm-flyout-column");
      const nextDepth = currentCol ? Number(currentCol.dataset.depth) + 1 : null;
      if (activeEl.getAttribute("aria-expanded") !== "true") {
        activeEl.click();
      }
      requestAnimationFrame(() => {
        const targetCol =
          nextDepth !== null
            ? this.stageEl.querySelector(`.vm-flyout-column[data-depth="${nextDepth}"]`)
            : this.stageEl.querySelector(".vm-flyout-column:last-child, .vm-menu-column");
        const first = targetCol?.querySelector(".vm-item");
        if (first) first.focus();
      });
      e.preventDefault();
      return;
    }

    if (e.key === "ArrowLeft" || (e.key === "Backspace" && this.mode === "drilldown")) {
      if (this.mode === "flyout" && this.flyoutPath.length > 0) {
        const closingId = this.flyoutPath[this.flyoutPath.length - 1]?.id;
        this._closeFlyoutFromDepth(this.flyoutPath.length - 1);
        requestAnimationFrame(() => {
          const prevBtn = this.stageEl.querySelector(`.vm-item[data-node-id="${CSS.escape(closingId || "")}"]`);
          if (prevBtn) prevBtn.focus();
        });
        e.preventDefault();
      } else if (this.mode === "drilldown" && this.drillStack.length > 0) {
        this.drillStack.pop();
        this._animDrillDirection = "back";
        this._persistNavState();
        this.render();
        requestAnimationFrame(() => {
          const first = this.stageEl.querySelector(".vm-item");
          if (first) first.focus();
        });
        e.preventDefault();
      }
    }
  }
}
