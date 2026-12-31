/**
 * Vertical bookmark menu renderer for VertiMark.
 * Supports:
 *   1. "flyout"    — Classic cascading browser menu with click-to-open submenus
 *   2. "drilldown" — Firefox AppMenu-style vertical subviews with breadcrumbs
 *   3. "tree"      — Collapsible nested vertical tree
 * Plus instant local search, keyboard navigation, and right-click context menu.
 */

import { createSvgIcon, createBookmarkBadge, extractDomainInfo } from "./icons.js";
import {
  openBookmarkUrl,
  openAllInFolder,
  bookmarkCurrentTab,
  createBrowserSubfolder,
  renameBrowserNode,
  renameItemInLocalCollection,
  deleteBrowserNode,
  deleteItemFromLocalCollection,
  getActiveTabInfo,
  addBookmarkToLocalCollection,
  createSubfolderInLocalCollection,
  getExpandedIds,
  saveExpandedIds,
} from "./bookmarks-service.js";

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
    this.flyoutPath = [];    // Array of folder nodes currently open as cascading submenus
    this.drillStack = [];    // Array of folder nodes drilled into
    this.expandedIds = new Set();
    this._flyoutCloseTimer = null;
    this._animDrillDirection = null;
    this.contextMenuEl = null;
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

  setData(items, sourceMeta) {
    this.rootItems = Array.isArray(items) ? items : [];
    this.sourceMeta = sourceMeta || this.sourceMeta;

    // Reconcile open flyout/drill paths if folders still exist after a live update
    this.flyoutPath = this._reconcileFolderPath(this.flyoutPath, this.rootItems);
    this.drillStack = this._reconcileFolderPath(this.drillStack, this.rootItems);
    this.render();
  }

  setSearchQuery(query) {
    this.searchQuery = (query || "").trim();
    this.render();
  }

  _reconcileFolderPath(path, rootList) {
    const next = [];
    let currentList = rootList;
    for (const folder of path) {
      const match = (currentList || []).find((n) => n.type === "folder" && n.id === folder.id);
      if (!match) break;
      next.push(match);
      currentList = match.children || [];
    }
    return next;
  }

  render() {
    clearTimeout(this._flyoutCloseTimer);
    this._flyoutCloseTimer = null;
    this._closeContextMenu();
    this.stageEl.innerHTML = "";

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

    // Level 0 (root) + each open folder in flyoutPath
    const levels = [
      { folder: null, title: this.sourceMeta.title, items: this.rootItems },
      ...this.flyoutPath.map((folder) => ({
        folder,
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
          openAllInFolder(level.folder);
          if (this.onAfterOpenBookmark) this.onAfterOpenBookmark();
        });
        header.appendChild(openAllBtn);
      }

      col.appendChild(header);
    }

    if (!level.items || level.items.length === 0) {
      col.appendChild(this._createEmptyState(depth === 0 ? "No bookmarks found" : "Empty folder"));
    } else {
      const activeChildFolderId = this.flyoutPath[depth]?.id || null;
      for (const item of level.items) {
        const el = this._createMenuItem(item, {
          depth,
          isOpenFolder: item.type === "folder" && item.id === activeChildFolderId,
          onFolderActivate: (folder) => {
            this._toggleFlyoutFolder(depth, folder);
          },
        });
        if (el) col.appendChild(el);
      }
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
    return typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

    if (!wrapper) {
      this.render();
      return;
    }

    this._flushClosingFlyoutColumns(wrapper);

    // Keep parent columns untouched in DOM so scrollTop & layout stay completely stable
    const parentCol = wrapper.querySelector(`.vm-flyout-column[data-depth="${depth}"]`);
    this._syncFlyoutColumnActiveState(parentCol, folder.id);

    // Remove any previously open deeper columns before appending the newly opened one
    Array.from(wrapper.querySelectorAll(".vm-flyout-column")).forEach((col) => {
      if (Number(col.dataset.depth) > depth) {
        col.remove();
      }
    });

    const newCol = this._buildFlyoutColumn(
      { folder, title: folder.title, items: folder.children || [] },
      depth + 1
    );
    newCol.classList.add("vm-anim-flyout-in");

    // Resize popup cleanly once, then glide the new submenu column in smoothly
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
          openAllInFolder(currentFolder);
          if (this.onAfterOpenBookmark) this.onAfterOpenBookmark();
        });
        backBtn.appendChild(openAll);
      }

      backBtn.addEventListener("click", () => {
        this.drillStack.pop();
        this._animDrillDirection = "back";
        this.render();
      });
      nav.appendChild(backBtn);

      // Breadcrumb trail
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
      for (const item of currentItems) {
        const el = this._createMenuItem(item, {
          depth: 0,
          onFolderActivate: (folder) => {
            this.drillStack.push(folder);
            this._animDrillDirection = "forward";
            this.render();
          },
        });
        if (el) col.appendChild(el);
      }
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
      this._appendTreeNodes(col, this.rootItems);
    }

    this.stageEl.appendChild(col);
  }

  _appendTreeNodes(parentEl, nodes) {
    for (const item of nodes) {
      if (item.type === "separator") {
        const hr = document.createElement("hr");
        hr.className = "vm-separator";
        parentEl.appendChild(hr);
        continue;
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
            this._appendTreeNodes(childWrap, item.children);
          }
        };

        if (isExpanded) {
          populateChildren();
        }

        collapseInner.appendChild(childWrap);
        collapseWrap.appendChild(collapseInner);

        const btn = this._createMenuItem(item, {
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

            // Animate smoothly in-place without destroying scroll position
            btn.setAttribute("aria-expanded", String(nowOpen));
            btn.classList.toggle("is-tree-expanded", nowOpen);
            const oldIcon = btn.querySelector(".vm-icon-folder");
            if (oldIcon) {
              oldIcon.replaceWith(createSvgIcon(nowOpen ? "folderOpen" : "folder", "vm-icon vm-icon-folder"));
            }
            // Force layout before adding is-open so newly populated children animate smoothly from 0fr -> 1fr
            if (nowOpen) {
              void collapseWrap.offsetHeight;
            }
            collapseWrap.classList.toggle("is-open", nowOpen);
            await saveExpandedIds(this.expandedIds);
          },
        });

        parentEl.appendChild(btn);
        parentEl.appendChild(collapseWrap);
        continue;
      }

      const el = this._createMenuItem(item, {});
      if (el) parentEl.appendChild(el);
    }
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
        const el = this._createMenuItem(item, { metaText: pathLabel });
        if (el) col.appendChild(el);
      }
    }

    this.stageEl.appendChild(col);
  }

  /* ==========================
   * ITEM BUILDER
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

    return btn;
  }

  async _handleOpenBookmark(url, eventLike = {}) {
    const newWindow = Boolean(eventLike.shiftKey);
    const background = Boolean(eventLike.ctrlKey || eventLike.metaKey);
    const newTab = Boolean(this.settings.openInNewTab) && !newWindow && !background;

    await openBookmarkUrl(url, { newTab, background, newWindow });
    if (this.onAfterOpenBookmark && !background) {
      this.onAfterOpenBookmark();
    }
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
   * CONTEXT MENU & INLINE RENAME
   * ========================== */
  _isProtectedRootId(id) {
    return new Set([
      "root________",
      "menu________",
      "toolbar_____",
      "unfiled_____",
      "mobile______",
    ]).has(id);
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
          onClick: () => openBookmarkUrl(item.url, { newTab: false }),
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
          onClick: () => openAllInFolder(item),
        });
      }
      if (this.sourceMeta.isBrowserSource && item.id) {
        actions.push(
          {
            label: "Bookmark Current Tab Here",
            onClick: async () => {
              await bookmarkCurrentTab(item.id);
              this.showToast("Page bookmarked");
              if (this.onDataMutated) this.onDataMutated();
            },
          },
          {
            label: "New Subfolder...",
            onClick: async () => {
              const name = window.prompt("New folder name:", "New Folder");
              if (name && name.trim()) {
                await createBrowserSubfolder(item.id, name.trim());
                this.showToast("Folder created");
                if (this.onDataMutated) this.onDataMutated();
              }
            },
          }
        );
      } else if (!this.sourceMeta.isBrowserSource && this.sourceMeta.collectionId && item.id) {
        actions.push(
          {
            label: "Bookmark Current Tab Here",
            onClick: async () => {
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
              if (this.onDataMutated) this.onDataMutated();
            },
          },
          {
            label: "New Subfolder...",
            onClick: async () => {
              const name = window.prompt("New folder name:", "New Folder");
              if (name && name.trim()) {
                await createSubfolderInLocalCollection(this.sourceMeta.collectionId, item.id, name.trim());
                this.showToast("Folder created");
                if (this.onDataMutated) this.onDataMutated();
              }
            },
          }
        );
      }
    }

    // Rename & Delete actions (prevent modifying Firefox built-in root containers)
    if (!this._isProtectedRootId(item.id)) {
      if (actions.length > 0) actions.push({ separator: true });
      actions.push(
        {
          label: item.type === "folder" ? "Rename Folder" : "Rename Bookmark",
          onClick: () => this._startInlineRename(item, itemBtn),
        },
        {
          label: item.type === "folder" ? "Delete Folder" : "Delete Bookmark",
          danger: true,
          onClick: async () => {
            if (this.sourceMeta.isBrowserSource) {
              await deleteBrowserNode(item);
            } else if (this.sourceMeta.collectionId) {
              await deleteItemFromLocalCollection(this.sourceMeta.collectionId, item.id);
            }
            this.showToast("Deleted");
            if (this.onDataMutated) this.onDataMutated();
          },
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

    // Keep context menu inside viewport bounds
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

  showToast(message) {
    if (!this.toastEl) {
      this.toastEl = document.createElement("div");
      this.toastEl.className = "vm-toast";
      document.body.appendChild(this.toastEl);
    }
    this.toastEl.textContent = message;
    this.toastEl.classList.add("is-visible");
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastEl?.classList.remove("is-visible");
    }, 1800);
  }

  /* ==========================
   * KEYBOARD NAVIGATION
   * ========================== */
  _bindGlobalEvents() {
    document.addEventListener("click", () => this._closeContextMenu());
    document.addEventListener("keydown", (e) => this._handleKeyDown(e));
  }

  _handleKeyDown(e) {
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
