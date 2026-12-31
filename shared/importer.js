/**
 * 100% local bookmark parser and serializer.
 * Supports Netscape Bookmark HTML (Firefox, Chrome, Edge, Safari)
 * and JSON bookmark backups (Firefox native JSON & generic tree JSON).
 */

let idCounter = 0;

function generateLocalId(prefix = "local") {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}`;
}

/**
 * Parse a Netscape Bookmark HTML string into a normalized VertiMark tree.
 * Uses the browser's built-in DOMParser (completely local, no external libs).
 */
export function parseBookmarksHtml(htmlText, fallbackTitle = "Imported Bookmarks") {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, "text/html");

  const topDl = doc.querySelector("dl");
  if (!topDl) {
    throw new Error("No bookmark list (<DL>) found in HTML file.");
  }

  const h1 = doc.querySelector("h1");
  const rootTitle = (h1 && h1.textContent.trim()) || fallbackTitle;

  const children = parseDlElement(topDl);
  return {
    id: generateLocalId("col"),
    title: rootTitle,
    type: "folder",
    children,
  };
}

function parseDlElement(dl) {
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
      // HTML5 parsers sometimes wrap nested items inside <p>; unwrap if it contains DT/DL/HR
      const nestedDl = el.querySelector(":scope > dl");
      if (nestedDl) {
        items.push(...parseDlElement(nestedDl));
      } else {
        const innerNodes = Array.from(el.children);
        for (const inner of innerNodes) {
          if (inner.tagName.toUpperCase() === "HR") {
            items.push({ id: generateLocalId("sep"), type: "separator", title: "" });
          } else if (inner.tagName.toUpperCase() === "DT") {
            const parsed = parseDtElement(inner, null);
            if (parsed) items.push(parsed);
          }
        }
      }
      continue;
    }

    if (tag === "DT") {
      // Check if a <DL> is inside this <DT>, or is the immediate next sibling
      let nestedDl = el.querySelector(":scope > dl");
      if (!nestedDl) {
        const next = childNodes[i + 1];
        if (next && next.tagName.toUpperCase() === "DL") {
          nestedDl = next;
          i += 1; // consume the sibling DL
        } else if (next && next.tagName.toUpperCase() === "P") {
          const pDl = next.querySelector(":scope > dl");
          if (pDl && next.children.length === 1) {
            nestedDl = pDl;
            i += 1;
          }
        }
      }

      const parsed = parseDtElement(el, nestedDl);
      if (parsed) {
        items.push(parsed);
      }
    }
  }

  return items;
}

function parseDtElement(dt, nestedDl) {
  const heading = dt.querySelector(":scope > h3, :scope > h1, :scope > h2");
  if (heading) {
    const title = heading.textContent.trim() || "Untitled Folder";
    const children = nestedDl ? parseDlElement(nestedDl) : [];
    return {
      id: generateLocalId("fld"),
      type: "folder",
      title,
      children,
    };
  }

  const anchor = dt.querySelector(":scope > a");
  if (anchor) {
    const url = (anchor.getAttribute("href") || "").trim();
    const title = anchor.textContent.trim() || url || "Untitled Bookmark";
    if (!url) return null;
    return {
      id: generateLocalId("bmk"),
      type: "bookmark",
      title,
      url,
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
 */
export function parseBookmarksJson(jsonText, fallbackTitle = "Imported Bookmarks") {
  let raw;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`Invalid JSON file: ${err.message}`);
  }

  if (Array.isArray(raw)) {
    return {
      id: generateLocalId("col"),
      title: fallbackTitle,
      type: "folder",
      children: raw.map(normalizeJsonNode).filter(Boolean),
    };
  }

  if (raw && typeof raw === "object") {
    const normalized = normalizeJsonNode(raw);
    if (normalized && normalized.type === "folder") {
      if (!normalized.title || normalized.title === "Untitled Folder") {
        normalized.title = fallbackTitle;
      }
      return normalized;
    }
    if (normalized) {
      return {
        id: generateLocalId("col"),
        title: fallbackTitle,
        type: "folder",
        children: [normalized],
      };
    }
  }

  throw new Error("Unrecognized JSON bookmark structure.");
}

function normalizeJsonNode(node) {
  if (!node || typeof node !== "object") return null;

  // Separator detection (Firefox typeCode 3 or type "separator" or text/x-moz-place-separator)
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

  // Bookmark detection
  const url = typeof node.url === "string" ? node.url : typeof node.uri === "string" ? node.uri : null;
  if (url && !Array.isArray(node.children)) {
    // Skip Firefox smart place: queries when importing as plain links
    if (url.startsWith("place:")) return null;
    return {
      id: generateLocalId("bmk"),
      type: "bookmark",
      title: (node.title || url).trim(),
      url: url.trim(),
    };
  }

  // Folder detection
  if (
    Array.isArray(node.children) ||
    node.type === "folder" ||
    node.type === "text/x-moz-place-container" ||
    node.typeCode === 2
  ) {
    const children = Array.isArray(node.children)
      ? node.children.map(normalizeJsonNode).filter(Boolean)
      : [];
    return {
      id: generateLocalId("fld"),
      type: "folder",
      title: (node.title || "Untitled Folder").trim(),
      children,
    };
  }

  return null;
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
        lines.push(`${pad}<DT><A HREF="${escapeHtml(item.url)}">${escapeHtml(item.title || item.url)}</A>`);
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
