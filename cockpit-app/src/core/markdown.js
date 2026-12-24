// @ts-check
/**
 * @fileoverview Pure, zero-dependency Markdown <-> HTML converters for Discovery raw notes.
 * Keeps `rawNotes` as Markdown in storage while rendering safe HTML in `contentEditable`
 * editors and detail drawers.
 *
 * Guidelines & Agent Considerations:
 * - `core/` modules must never import from `integrations/`, `ui/`, or `planes/`.
 * - `markdownToHtml()` escapes input HTML first and validates link URLs with `isSafeUrl()`.
 * - `htmlToMarkdown()` runs cleanly in both browser and Node without DOM dependencies.
 */

import { escapeHtml, isSafeUrl } from "./utils.js";

/**
 * Unescapes common HTML entities produced by `contentEditable` serialization.
 * @param {string} text
 * @returns {string}
 */
function unescapeHtmlEntities(text) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&");
}

/**
 * Renders inline Markdown syntax on already HTML-escaped text.
 * @param {string} escapedLine
 * @returns {string}
 */
function formatInlineMarkdown(escapedLine) {
  return escapedLine
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, rawUrl) => {
      const url = unescapeHtmlEntities(rawUrl);
      if (!isSafeUrl(url)) return label;
      const safeHref = escapeHtml(url);
      return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" title="Ctrl+Click to open ${safeHref}">${label}</a>`;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>");
}

/**
 * Converts Markdown text into safe HTML suitable for display or `contentEditable` editing.
 * Escapes raw HTML first so untrusted markup is never executed.
 * @param {string} rawMarkdown
 * @returns {string}
 */
export function markdownToHtml(rawMarkdown) {
  const text = String(rawMarkdown || "").trim();
  if (!text) return "";

  const lines = text.split(/\r?\n/);
  /** @type {string[]} */
  const parts = [];
  /** @type {"ul"|"ol"|null} */
  let listType = null;

  const closeList = () => {
    if (listType) {
      parts.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      closeList();
      const level = String(headingMatch[1]).length;
      parts.push(`<h${level}>${formatInlineMarkdown(escapeHtml(String(headingMatch[2])))}</h${level}>`);
      continue;
    }

    const ulMatch = /^[-*•]\s+(.+)$/.exec(line);
    if (ulMatch) {
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        parts.push("<ul>");
      }
      parts.push(`<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(line);
    if (olMatch) {
      if (listType !== "ol") {
        closeList();
        listType = "ol";
        parts.push("<ol>");
      }
      parts.push(`<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`);
      continue;
    }

    closeList();
    const labelMatch = /^([A-Za-z][A-Za-z0-9 &/]{1,32}):\s*(.*)$/.exec(line);
    if (labelMatch && !/^https?$/i.test(String(labelMatch[1]))) {
      const rest = labelMatch[2] ? ` ${formatInlineMarkdown(escapeHtml(String(labelMatch[2])))}` : "";
      parts.push(`<p><strong>${escapeHtml(String(labelMatch[1]))}:</strong>${rest}</p>`);
    } else {
      parts.push(`<p>${formatInlineMarkdown(escapeHtml(line))}</p>`);
    }
  }

  closeList();
  return parts.join("");
}

/**
 * Converts sanitized `contentEditable` HTML into clean Markdown text.
 * Pure string processing so it works identically in browsers and Node tests.
 * @param {string} rawHtml
 * @returns {string}
 */
export function htmlToMarkdown(rawHtml) {
  let out = String(rawHtml || "").trim();
  if (!out) return "";

  out = out.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");

  out = out.replace(/<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (_m, _q, rawHref, inner) => {
    const label = inner.replace(/<[^>]+>/g, "").trim();
    const href = unescapeHtmlEntities(rawHref).trim();
    return isSafeUrl(href) ? `[${label || href}](${href})` : label;
  });

  out = out.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag, inner) => {
    const content = inner.trim();
    return content ? `**${content}**` : "";
  });
  out = out.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag, inner) => {
    const content = inner.trim();
    return content ? `*${content}*` : "";
  });
  out = out.replace(/<(s|strike|del)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _tag, inner) => {
    const content = inner.trim();
    return content ? `~~${content}~~` : "";
  });

  out = out.replace(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level, inner) => {
    const hashes = "#".repeat(Number(level));
    return `\n\n${hashes} ${inner.trim()}\n\n`;
  });

  out = out.replace(/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, listTag, inner) => {
    const isOrdered = listTag.toLowerCase() === "ol";
    let index = 0;
    const items = inner.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (/** @type {string} */ _li, /** @type {string} */ liContent) => {
      index += 1;
      const prefix = isOrdered ? `${index}. ` : "- ";
      return `${prefix}${liContent.trim()}\n`;
    });
    return `\n\n${items}\n`;
  });

  out = out.replace(/<br\s*\/?>/gi, "\n");
  out = out.replace(/<\/(p|div)>/gi, "\n\n");
  out = out.replace(/<(p|div)\b[^>]*>/gi, "");
  out = out.replace(/<[^>]+>/g, "");
  out = unescapeHtmlEntities(out);

  return out
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
