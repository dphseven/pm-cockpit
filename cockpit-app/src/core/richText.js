/**
 * @fileoverview Shared `contentEditable` rich-text behaviors and HTML sanitization for
 * To-Dos and Meeting Notes (bold/italic shortcuts, `- ` / `* ` / `1. ` list auto-convert,
 * Tab indent/outdent, URL-on-selection paste linking, and optional image paste/drop).
 *
 * Guidelines & Agent Considerations:
 * - `sanitizeTodoHtml()` is the security boundary for persisted `contentEditable` HTML:
 *   only allowlisted tags, safe `http(s)://` links, and validated `data-media-id` images survive.
 * - `allowImages: true` is intended for Notes; To-Dos keep `allowImages: false`.
 * - Be cautious when modifying `keydown` list conversion—DOM range handling avoids
 *   `execCommand("insertUnorderedList")` merging adjacent blocks.
 */

import { isSafeUrl } from "./utils.js";
import { saveAndSyncMedia, openMediaLightbox } from "./media.js";

export function sanitizeTodoHtml(rawHtml) {
  if (!rawHtml) return "";
  const tmp = document.createElement("div");
  tmp.innerHTML = rawHtml;
  if (!tmp.childNodes || typeof tmp.childNodes[Symbol.iterator] !== "function") {
    return String(rawHtml);
  }
  const allowedTags = new Set([
    "B",
    "STRONG",
    "I",
    "EM",
    "U",
    "S",
    "STRIKE",
    "DEL",
    "H1",
    "H2",
    "H3",
    "A",
    "BR",
    "DIV",
    "P",
    "UL",
    "OL",
    "LI",
    "IMG",
  ]);

  function walk(node) {
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) return;
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.remove();
        return;
      }
      if (!allowedTags.has(child.tagName)) {
        const text = document.createTextNode(child.textContent || "");
        child.replaceWith(text);
        return;
      }
      if (child.tagName === "IMG") {
        const mediaId = child.getAttribute("data-media-id") || "";
        if (!/^[a-zA-Z0-9._-]+$/.test(mediaId)) {
          child.remove();
          return;
        }
        const alt = child.getAttribute("alt") || "Pasted image";
        const rawWidth = parseInt(child.getAttribute("data-width") || "", 10);
        const hasValidWidth = Number.isFinite(rawWidth) && rawWidth >= 60 && rawWidth <= 2000;
        Array.from(child.attributes).forEach((attr) => child.removeAttribute(attr.name));
        child.setAttribute("data-media-id", mediaId);
        child.setAttribute("alt", alt);
        if (hasValidWidth) {
          child.setAttribute("data-width", String(rawWidth));
          child.style.width = `${rawWidth}px`;
        }
        return;
      }
      // Strip all attributes except safe href on <a>
      Array.from(child.attributes).forEach((attr) => {
        if (child.tagName === "A" && attr.name === "href") return;
        child.removeAttribute(attr.name);
      });
      if (child.tagName === "A") {
        const href = child.getAttribute("href") || "";
        if (!isSafeUrl(href)) {
          const text = document.createTextNode(child.textContent || "");
          child.replaceWith(text);
          return;
        }
        child.setAttribute("target", "_blank");
        child.setAttribute("rel", "noopener noreferrer");
        child.setAttribute("title", `Ctrl+Click to open ${href}`);
      }
      walk(child);
    });
  }

  walk(tmp);
  return tmp.innerHTML;
}

export function stripHtml(html) {
  const str = String(html || "");
  if (!str) return "";
  const tmp = document.createElement("div");
  tmp.innerHTML = str;
  if (tmp.textContent) return tmp.textContent;
  return str.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Converts legacy plain text (with `\n` newlines) into sanitized HTML for `contentEditable`
 * editors and rich card previews. Already-HTML strings pass through `sanitizeTodoHtml()`.
 * @param {string} raw
 * @returns {string}
 */
export function plainTextToHtml(raw) {
  const str = String(raw || "");
  if (!str) return "";
  if (/<\/?[a-z][\s\S]*?>/i.test(str)) {
    return sanitizeTodoHtml(str);
  }
  const escaped = str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r?\n/g, "<br>");
  return sanitizeTodoHtml(escaped);
}

export async function insertImageFileIntoEditor(editor, file, onChange) {
  try {
    const { mediaId, objectUrl } = await saveAndSyncMedia(file);
    const img = document.createElement("img");
    img.setAttribute("data-media-id", mediaId);
    img.setAttribute("data-width", "220");
    img.style.width = "220px";
    img.setAttribute("alt", file.name || "Pasted image");
    img.src = objectUrl;

    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(img);
      const after = document.createRange();
      after.setStartAfter(img);
      after.collapse(true);
      selection.removeAllRanges();
      selection.addRange(after);
    } else {
      editor.appendChild(img);
    }
    onChange();
  } catch (err) {
    console.warn("Failed to paste image into note:", err);
  }
}

const BLOCK_LINE_TAGS = new Set([
  "DIV",
  "P",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "HR",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TABLE",
]);

/**
 * Extracts all inline content from `startRange` to the end of the current visual line
 * (stopping at `<br>`, a newline `"\n"`, a block element, or the end of `container`),
 * and removes any single trailing `<br>` or `"\n"` that separated the line from the next.
 * @param {Range} startRange
 * @param {HTMLElement} container
 * @returns {DocumentFragment}
 */
function extractRestOfLine(startRange, container) {
  const range = document.createRange();
  const startNode = startRange.startContainer;
  const startOffset = startRange.startOffset;
  range.setStart(startNode, startOffset);

  if (startNode.nodeType === Node.TEXT_NODE) {
    const nlIdx = startNode.textContent.indexOf("\n", startOffset);
    if (nlIdx >= 0) {
      range.setEnd(startNode, nlIdx);
      const frag = range.extractContents();
      if (startNode.textContent.charAt(startOffset) === "\n") {
        const delNl = document.createRange();
        delNl.setStart(startNode, startOffset);
        delNl.setEnd(startNode, startOffset + 1);
        delNl.deleteContents();
      }
      return frag;
    }
  }

  function nextNodeAfter(n) {
    while (n && n !== container) {
      if (n.nextSibling) return n.nextSibling;
      n = n.parentNode;
    }
    return null;
  }

  let trailingBr = null;
  let trailingNlNode = null;
  let probe = nextNodeAfter(startNode);
  let endSet = false;

  while (probe) {
    if (probe.nodeType === Node.ELEMENT_NODE) {
      if (probe.nodeName === "BR") {
        range.setEndBefore(probe);
        trailingBr = /** @type {HTMLElement} */ (probe);
        endSet = true;
        break;
      }
      if (BLOCK_LINE_TAGS.has(probe.nodeName)) {
        range.setEndBefore(probe);
        endSet = true;
        break;
      }
      if (probe.firstChild) {
        probe = probe.firstChild;
        continue;
      }
    } else if (probe.nodeType === Node.TEXT_NODE) {
      const nlIdx = probe.textContent.indexOf("\n");
      if (nlIdx >= 0) {
        range.setEnd(probe, nlIdx);
        trailingNlNode = probe;
        endSet = true;
        break;
      }
    }
    probe = nextNodeAfter(probe);
  }

  if (!endSet) {
    range.setEnd(container, container.childNodes.length);
  }

  const frag = range.extractContents();
  if (trailingBr && trailingBr.parentNode) {
    trailingBr.remove();
  } else if (trailingNlNode && trailingNlNode.parentNode && trailingNlNode.textContent.charAt(0) === "\n") {
    const delNl = document.createRange();
    delNl.setStart(trailingNlNode, 0);
    delNl.setEnd(trailingNlNode, 1);
    delNl.deleteContents();
  }
  return frag;
}

function isCaretAtStartOfElement(sel, el) {
  if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return false;
  const preRange = document.createRange();
  preRange.selectNodeContents(el);
  preRange.setEnd(range.startContainer, range.startOffset);
  return preRange.toString().length === 0 && !preRange.cloneContents().querySelector("img, ul, ol");
}

function createSafeAnchor(href, content) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.title = `Ctrl+Click to open ${href}`;
  anchor.appendChild(content);
  return anchor;
}

function insertNodeAndCollapseAfter(sel, range, node) {
  range.deleteContents();
  range.insertNode(node);
  const after = document.createRange();
  after.setStartAfter(node);
  after.collapse(true);
  sel.removeAllRanges();
  sel.addRange(after);
}

export function attachRichTextBehaviors(editor, onChange, options = {}) {
  const { allowImages = false } = options;
  editor.addEventListener("input", onChange);

  editor.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();
    if (mod && !e.shiftKey && keyLower === "b") {
      e.preventDefault();
      document.execCommand("bold");
    } else if (mod && !e.shiftKey && keyLower === "i") {
      e.preventDefault();
      document.execCommand("italic");
    } else if (mod && !e.shiftKey && keyLower === "u") {
      e.preventDefault();
      document.execCommand("underline");
    } else if (mod && e.shiftKey && keyLower === "x") {
      e.preventDefault();
      document.execCommand("strikeThrough");
    } else if (mod && !e.shiftKey && keyLower === "k") {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) return;
      e.preventDefault();
      const anchorEl = (sel.anchorNode.nodeType === Node.ELEMENT_NODE
        ? sel.anchorNode
        : sel.anchorNode.parentElement
      )?.closest("a");
      const existingHref = anchorEl && editor.contains(anchorEl) ? anchorEl.getAttribute("href") || "" : "";
      const entered = window.prompt("Enter URL (https://...):", existingHref || "https://");
      const url = (entered || "").trim();
      if (!isSafeUrl(url)) return;
      if (anchorEl && editor.contains(anchorEl)) {
        anchorEl.href = url;
        anchorEl.title = `Ctrl+Click to open ${url}`;
      } else {
        const range = sel.getRangeAt(0);
        const content = sel.isCollapsed ? document.createTextNode(url) : range.extractContents();
        const anchor = createSafeAnchor(url, content);
        insertNodeAndCollapseAfter(sel, range, anchor);
      }
      onChange();
    } else if (e.key === "Backspace") {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const li = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement)?.closest("li") : null;
      if (li && editor.contains(li) && isCaretAtStartOfElement(sel, li)) {
        const list = li.closest("ul, ol");
        if (list && editor.contains(list)) {
          const isNested = Boolean(list.parentElement && list.parentElement !== editor && list.parentElement.closest("ul, ol, li"));
          if (isNested) {
            e.preventDefault();
            document.execCommand("outdent");
            onChange();
          } else if (!li.previousElementSibling) {
            e.preventDefault();
            const div = document.createElement("div");
            while (li.firstChild) {
              div.appendChild(li.firstChild);
            }
            if (!div.textContent && !div.querySelector("img, br")) {
              div.appendChild(document.createElement("br"));
            }
            list.parentNode?.insertBefore(div, list);
            li.remove();
            if (list.children.length === 0) {
              list.remove();
            }
            const caretRange = document.createRange();
            if (div.firstChild && div.firstChild.nodeType === Node.TEXT_NODE) {
              caretRange.setStart(div.firstChild, 0);
            } else {
              caretRange.setStart(div, 0);
            }
            caretRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(caretRange);
            onChange();
          }
        }
      }
    } else if (e.key === "Tab") {
      const sel = window.getSelection();
      const anchor = sel?.anchorNode;
      const li = anchor ? (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement)?.closest("li") : null;
      if (li && editor.contains(li)) {
        e.preventDefault();
        document.execCommand(e.shiftKey ? "outdent" : "indent");
        onChange();
      }
    } else if (e.key === " ") {
      const sel = window.getSelection();
      if (sel && sel.isCollapsed && sel.anchorNode && sel.anchorNode.nodeType === Node.TEXT_NODE) {
        const parentEl = sel.anchorNode.parentElement;
        if (parentEl && !parentEl.closest("li")) {
          const before = sel.anchorNode.textContent.slice(0, sel.anchorOffset);
          const lastNl = before.lastIndexOf("\n");
          const linePrefix = before.slice(lastNl + 1);

          const isListPrefix = linePrefix === "-" || linePrefix === "*" || linePrefix === "1.";
          const headingLevel = linePrefix === "#" ? "h1" : linePrefix === "##" ? "h2" : linePrefix === "###" ? "h3" : "";
          if (isListPrefix || headingLevel) {
            e.preventDefault();
            const node = sel.anchorNode;
            const prefixStart = sel.anchorOffset - linePrefix.length;
            const delRange = document.createRange();
            delRange.setStart(node, prefixStart);
            delRange.setEnd(node, sel.anchorOffset);
            delRange.deleteContents();
            sel.removeAllRanges();
            sel.addRange(delRange);

            let prevSib = node.previousSibling;
            while (prevSib && prevSib.nodeType === Node.TEXT_NODE && prevSib.textContent === "") {
              const toRemove = prevSib;
              prevSib = prevSib.previousSibling;
              toRemove.remove();
            }

            const hasPrecedingBr = prefixStart === 0 && prevSib && prevSib.nodeName === "BR";
            if (lastNl >= 0 && node.textContent.charAt(lastNl) === "\n") {
              const nlRange = document.createRange();
              nlRange.setStart(node, lastNl);
              nlRange.setEnd(node, lastNl + 1);
              nlRange.deleteContents();
            } else if (hasPrecedingBr) {
              prevSib.remove();
            }

            const blockEl = parentEl !== editor ? parentEl.closest("div, p") : null;
            const lineContainer = blockEl && blockEl.parentElement === editor ? blockEl : editor;
            const insertRange = sel.getRangeAt(0);
            const lineFrag = extractRestOfLine(insertRange, lineContainer);

            let insertedEl;
            let caretTarget;
            if (isListPrefix) {
              const list = document.createElement(linePrefix === "1." ? "ol" : "ul");
              const li = document.createElement("li");
              li.appendChild(lineFrag);
              if (!li.textContent && !li.querySelector("img, br")) {
                li.appendChild(document.createElement("br"));
              }
              list.appendChild(li);
              insertedEl = list;
              caretTarget = li;
            } else {
              const heading = document.createElement(headingLevel);
              heading.appendChild(lineFrag);
              if (!heading.textContent && !heading.querySelector("img, br")) {
                heading.appendChild(document.createElement("br"));
              }
              insertedEl = heading;
              caretTarget = heading;
            }

            const blockIsEmptyLine =
              blockEl &&
              blockEl.parentElement === editor &&
              blockEl.textContent.trim() === "" &&
              !blockEl.querySelector("img, ul, ol");

            if (blockIsEmptyLine) {
              blockEl.replaceWith(insertedEl);
            } else {
              insertRange.insertNode(insertedEl);
              if (node.nodeType === Node.TEXT_NODE && node.textContent === "") {
                node.remove();
              }
            }

            const caretRange = document.createRange();
            caretRange.setStart(caretTarget, 0);
            caretRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(caretRange);
            onChange();
          }
        }
      }
    }
  });

  editor.addEventListener("paste", (e) => {
    if (allowImages && e.clipboardData?.items) {
      const imageItems = Array.from(e.clipboardData.items).filter(
        (item) => item.kind === "file" && item.type.startsWith("image/")
      );
      if (imageItems.length > 0) {
        e.preventDefault();
        imageItems.forEach((item) => {
          const file = item.getAsFile();
          if (file) insertImageFileIntoEditor(editor, file, onChange);
        });
        return;
      }
    }

    const pasted = (e.clipboardData?.getData("text/plain") || "").trim();
    const selection = window.getSelection();
    if (isSafeUrl(pasted) && selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
      e.preventDefault();
      const range = selection.getRangeAt(0);
      const content = selection.isCollapsed ? document.createTextNode(pasted) : range.extractContents();
      const anchor = createSafeAnchor(pasted, content);
      insertNodeAndCollapseAfter(selection, range, anchor);
      onChange();
      return;
    }

    const html = e.clipboardData?.getData("text/html") || "";
    if (html && selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode)) {
      const cleanHtml = sanitizeTodoHtml(html);
      e.preventDefault();
      const range = selection.getRangeAt(0);
      const tmp = document.createElement("div");
      tmp.innerHTML = cleanHtml;
      const frag = document.createDocumentFragment();
      let lastInserted = null;
      while (tmp.firstChild) {
        lastInserted = tmp.firstChild;
        frag.appendChild(lastInserted);
      }
      range.deleteContents();
      range.insertNode(frag);
      if (lastInserted) {
        const after = document.createRange();
        after.setStartAfter(lastInserted);
        after.collapse(true);
        selection.removeAllRanges();
        selection.addRange(after);
      }
      onChange();
    }
  });

  if (allowImages) {
    editor.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes("Files")) {
        e.preventDefault();
      }
    });

    editor.addEventListener("drop", (e) => {
      const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      const imageFiles = files.filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length > 0) {
        e.preventDefault();
        imageFiles.forEach((file) => insertImageFileIntoEditor(editor, file, onChange));
      }
    });
  }

  editor.addEventListener("click", (e) => {
    const img = e.target.closest("img[data-media-id]");
    if (img && img.src) {
      e.preventDefault();
      openMediaLightbox(img.src, img.alt);
      return;
    }
    const link = e.target.closest("a");
    if (link && (e.ctrlKey || e.metaKey) && isSafeUrl(link.href)) {
      e.preventDefault();
      window.open(link.href, "_blank", "noopener,noreferrer");
    }
  });
}
