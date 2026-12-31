/**
 * 100% local bookmark parser and serializer with security hardening:
 *  - Strict URL scheme allowlist (blocks javascript:, data:, file:, etc.)
 *  - File size & recursion depth guards against malformed / malicious inputs
 *  - Safe plain-object normalization & optional duplicate URL removal
 */

import { sanitizeBookmarkUrl } from "./url-safety.js";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_TREE_DEPTH = 32;

let idCounter = 0;

function generateLocalId(prefix = "local") {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

function assertSafeSize(text) {
  if (typeof text !== "string") {
    throw new Error("Import payload must be text.");
  }
  if (text.length > MAX_IMPORT_BYTES) {
    throw new Error(`Import file exceeds the ${(MAX_IMPORT_BYTES / (1024 * 1024)).toFixed(0)} MB safety limit.`);
  }
}

/**
 * Parse a Netscape Bookmark HTML string into a normalized VertiMark tree.
 * Uses the browser's built-in DOMParser (completely local, no external libs).
 */
export function parseBookmarksHtml(htmlText, fallbackTitle = "Imported Bookmarks") {
  assertSafeSize(htmlText);

  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, "text/html");

  const topDl = doc.querySelector("dl");
  if (!topDl) {
    throw new Error("No bookmark list (<DL>) found in HTML file.");
  }

  const h1 = doc.querySelector("h1");
  const rootTitle = (h1 && h1.textContent.trim()) || fallbackTitle;
  const ctx = { skippedUnsafe: 0 };

  const children = parseDlElement(topDl, 0, ctx);
  return {
    id: generateLocalId("col"),
    title: rootTitle,
    type: "folder",
    children,
    skippedUnsafe: ctx.skippedUnsafe,
  };
}

function parseDlElement(dl, depth, ctx) {
  if (depth > MAX_TREE_DEPTH) return [];

  const items = [];
  const childNodes = Array.from(dl.children);

  for (let i = 0; i < childNodes.length; i++) {
    const el = childNodes[i];
    const tag = el.tagName.toUpperCase();

    if (tag === "HR") {
      items.push({
        id: generateLocalId("sep"),
        type: "separator",
        title: "",
      });
      continue;
    }

    if (tag === "P") {
      const nestedDl = el.querySelector(":scope > dl");
      if (nestedDl) {
        items.push(...parseDlElement(nestedDl, depth, ctx));
      } else {
        const innerNodes = Array.from(el.children);
        for (const inner of innerNodes) {
          if (inner.tagName.toUpperCase() === "HR") {
            items.push({ id: generateLocalId("sep"), type: "separator", title: "" });
          } else if (inner.tagName.toUpperCase() === "DT") {
            const parsed = parseDtElement(inner, null, depth, ctx);
            if (parsed) items.push(parsed);
          }
        }
      }
      continue;
    }

    if (tag === "DT") {
      let nestedDl = el.querySelector(":scope > dl");
      if (!nestedDl) {
        const next = childNodes[i + 1];
        if (next && next.tagName.toUpperCase() === "DL") {
          nestedDl = next;
          i += 1;
        } else if (next && next.tagName.toUpperCase() === "P") {
          const pDl = next.querySelector(":scope > dl");
          if (pDl && next.children.length === 1) {
            nestedDl = pDl;
            i += 1;
          }
        }
      }

      const parsed = parseDtElement(el, nestedDl, depth, ctx);
      if (parsed) {
        items.push(parsed);
      }
    }
  }

  return items;
}

function parseDtElement(dt, nestedDl, depth, ctx) {
  const heading = dt.querySelector(":scope > h3, :scope > h1, :scope > h2");
  if (heading) {
    const title = heading.textContent.trim() || "Untitled Folder";
    const children = nestedDl ? parseDlElement(nestedDl, depth + 1, ctx) : [];
    return {
      id: generateLocalId("fld"),
      type: "folder",
      title,
      children,
    };
  }

  const anchor = dt.querySelector(":scope > a");
  if (anchor) {
    const rawUrl = (anchor.getAttribute("href") || "").trim();
    if (!rawUrl) return null;
    const safeUrl = sanitizeBookmarkUrl(rawUrl, { allowAbout: true });
    if (!safeUrl) {
      ctx.skippedUnsafe += 1;
      return null;
    }
    const title = anchor.textContent.trim() || safeUrl || "Untitled Bookmark";
    return {
      id: generateLocalId("bmk"),
      type: "bookmark",
      title,
      url: safeUrl,
    };
  }

  const hr = dt.querySelector(":scope > hr");
  if (hr) {
    return {
      id: generateLocalId("sep"),
      type: "separator",
      title: "",
    };
  }

  return null;
}

/**
 * Parse a JSON bookmark export (supports Firefox native JSON backup & generic tree JSON).
 * Strips unexpected keys (preventing prototype pollution) and enforces URL & depth safety.
 */
export function parseBookmarksJson(jsonText, fallbackTitle = "Imported Bookmarks") {
  assertSafeSize(jsonText);

  let raw;
  try {
    raw = JSON.parse(jsonText, (key, value) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        return undefined;
      }
      return value;
    });
  } catch (err) {
    throw new Error(`Invalid JSON file: ${err.message}`);
  }

  const ctx = { skippedUnsafe: 0 };

  if (Array.isArray(raw)) {
    return {
      id: generateLocalId("col"),
      title: fallbackTitle,
      type: "folder",
      children: raw.map((n) => normalizeJsonNode(n, 0, ctx)).filter(Boolean),
      skippedUnsafe: ctx.skippedUnsafe,
    };
  }

  if (raw && typeof raw === "object") {
    const normalized = normalizeJsonNode(raw, 0, ctx);
    if (normalized && normalized.type === "folder") {
      if (!normalized.title || normalized.title === "Untitled Folder") {
        normalized.title = fallbackTitle;
      }
      normalized.skippedUnsafe = ctx.skippedUnsafe;
      return normalized;
    }
    if (normalized) {
      return {
        id: generateLocalId("col"),
        title: fallbackTitle,
        type: "folder",
        children: [normalized],
        skippedUnsafe: ctx.skippedUnsafe,
      };
    }
  }

  throw new Error("Unrecognized JSON bookmark structure.");
}

function normalizeJsonNode(node, depth, ctx) {
  if (!node || typeof node !== "object" || depth > MAX_TREE_DEPTH) return null;

  if (
    node.type === "separator" ||
    node.type === "text/x-moz-place-separator" ||
    node.typeCode === 3
  ) {
    return {
      id: generateLocalId("sep"),
      type: "separator",
      title: "",
    };
  }

  const rawUrl =
    typeof node.url === "string"
      ? node.url
      : typeof node.uri === "string"
        ? node.uri
        : null;
  if (rawUrl && !Array.isArray(node.children)) {
    if (rawUrl.startsWith("place:")) return null;
    const safeUrl = sanitizeBookmarkUrl(rawUrl, { allowAbout: true });
    if (!safeUrl) {
      ctx.skippedUnsafe += 1;
      return null;
    }
    const rawTitle = typeof node.title === "string" ? node.title : safeUrl;
    return {
      id: generateLocalId("bmk"),
      type: "bookmark",
      title: rawTitle.trim() || safeUrl,
      url: safeUrl,
    };
  }

  if (
    Array.isArray(node.children) ||
    node.type === "folder" ||
    node.type === "text/x-moz-place-container" ||
    node.typeCode === 2
  ) {
    const children = Array.isArray(node.children)
      ? node.children.map((child) => normalizeJsonNode(child, depth + 1, ctx)).filter(Boolean)
      : [];
    const rawTitle = typeof node.title === "string" ? node.title : "Untitled Folder";
    return {
      id: generateLocalId("fld"),
      type: "folder",
      title: rawTitle.trim() || "Untitled Folder",
      children,
    };
  }

  return null;
}

/**
 * Remove duplicate bookmark URLs within a tree (keeps first occurrence).
 * Returns { children, removedCount }.
 */
export function deduplicateTree(nodes) {
  const seen = new Set();
  let removedCount = 0;

  function filterList(list) {
    const out = [];
    for (const item of list || []) {
      if (item.type === "bookmark" && item.url) {
        const key = item.url.trim();
        if (seen.has(key)) {
          removedCount += 1;
          continue;
        }
        seen.add(key);
        out.push(item);
      } else if (item.type === "folder") {
        out.push({
          ...item,
          children: filterList(item.children),
        });
      } else {
        out.push(item);
      }
    }
    return out;
  }

  return { children: filterList(nodes), removedCount };
}

/**
 * Count total bookmarks and folders in a normalized tree.
 */
export function countTreeStats(nodes) {
  let bookmarks = 0;
  let folders = 0;

  function walk(list) {
    for (const item of list || []) {
      if (item.type === "bookmark") {
        bookmarks += 1;
      } else if (item.type === "folder") {
        folders += 1;
        walk(item.children);
      }
    }
  }

  walk(Array.isArray(nodes) ? nodes : [nodes]);
  return { bookmarks, folders };
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Serialize a normalized bookmark tree to standard Netscape Bookmark HTML.
 */
export function exportToNetscapeHtml(nodes, title = "VertiMark Bookmarks") {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- Exported locally by VertiMark -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    `<TITLE>${escapeHtml(title)}</TITLE>`,
    `<H1>${escapeHtml(title)}</H1>`,
    "<DL><p>",
  ];

  function writeList(list, indent) {
    const pad = "    ".repeat(indent);
    for (const item of list || []) {
      if (item.type === "separator") {
        lines.push(`${pad}<HR>`);
      } else if (item.type === "bookmark" && item.url) {
        const safeUrl = sanitizeBookmarkUrl(item.url, { allowAbout: true });
        if (!safeUrl) continue;
        lines.push(`${pad}<DT><A HREF="${escapeHtml(safeUrl)}">${escapeHtml(item.title || safeUrl)}</A>`);
      } else if (item.type === "folder") {
        lines.push(`${pad}<DT><H3>${escapeHtml(item.title || "Folder")}</H3>`);
        lines.push(`${pad}<DL><p>`);
        writeList(item.children, indent + 1);
        lines.push(`${pad}</DL><p>`);
      }
    }
  }

  writeList(Array.isArray(nodes) ? nodes : [nodes], 1);
  lines.push("</DL><p>");
  return lines.join("\n");
}

/**
 * Serialize a normalized bookmark tree to clean JSON.
 */
export function exportToJson(nodes, title = "VertiMark Bookmarks") {
  return JSON.stringify(
    {
      title,
      exportedAt: new Date().toISOString(),
      source: "VertiMark",
      type: "folder",
      children: Array.isArray(nodes) ? nodes : [nodes],
    },
    null,
    2
  );
}
