/**
 * Strict URL validation and allowlisting for VertiMark.
 * Blocks dangerous schemes (javascript:, data:, vbscript:, file:, etc.)
 * across import, creation, editing, and navigation.
 */

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);

const SAFE_ABOUT_PAGES = new Set([
  "about:blank",
  "about:home",
  "about:newtab",
  "about:preferences",
  "about:addons",
  "about:config",
  "about:debugging",
  "about:support",
  "about:downloads",
  "about:profiles",
  "about:memory",
  "about:performance",
  "about:processes",
]);

/**
 * Validate and normalize a bookmark URL.
 * Returns the trimmed safe URL string, or null if disallowed/invalid.
 */
export function sanitizeBookmarkUrl(rawUrl, { allowAbout = true, autoPrefixHttps = false } = {}) {
  if (typeof rawUrl !== "string") return null;
  let candidate = rawUrl.trim();
  if (!candidate) return null;

  // Reject control characters / embedded whitespace tricks (e.g. "java\tscript:")
  if (/[\u0000-\u001F\u007F]/.test(candidate)) return null;

  if (autoPrefixHttps && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  const proto = parsed.protocol.toLowerCase();
  if (ALLOWED_PROTOCOLS.has(proto)) {
    return candidate;
  }

  if (allowAbout && proto === "about:") {
    const baseAbout = `about:${(parsed.pathname || "").toLowerCase().split(/[?#]/)[0]}`;
    if (SAFE_ABOUT_PAGES.has(baseAbout)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Convenience boolean check for URL safety.
 */
export function isSafeBookmarkUrl(rawUrl, opts = {}) {
  return sanitizeBookmarkUrl(rawUrl, opts) !== null;
}
