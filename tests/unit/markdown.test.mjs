import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { markdownToHtml, htmlToMarkdown } from "../../cockpit-app/src/core/markdown.js";

describe("core/markdown", () => {
  it("markdownToHtml handles empty, headings, lists, inline styles, links, and Label lines", () => {
    assert.equal(markdownToHtml(""), "");
    assert.equal(markdownToHtml("   \n  "), "");

    const md = [
      "# Main Heading",
      "## Sub Heading",
      "### Third Heading",
      "",
      "Summary: **Bold** and *italic* and ~~old~~",
      "EmptyLabel:",
      "https://example.com should not bold scheme",
      "- Item one",
      "- Item two",
      "1. First",
      "2. Second",
      "",
      "Plain [safe](https://example.com/a?x=1&y=2) and [unsafe](javascript:void)",
    ].join("\n");

    const html = markdownToHtml(md);
    assert.match(html, /<h1>Main Heading<\/h1>/);
    assert.match(html, /<h2>Sub Heading<\/h2>/);
    assert.match(html, /<h3>Third Heading<\/h3>/);
    assert.match(html, /<p><strong>Summary:<\/strong> <strong>Bold<\/strong> and <em>italic<\/em> and <s>old<\/s><\/p>/);
    assert.match(html, /<p><strong>EmptyLabel:<\/strong><\/p>/);
    assert.match(html, /<p>https:\/\/example\.com should not bold scheme<\/p>/);
    assert.match(html, /<ul><li>Item one<\/li><li>Item two<\/li><\/ul>/);
    assert.match(html, /<ol><li>First<\/li><li>Second<\/li><\/ol>/);
    assert.match(html, /<a href="https:\/\/example\.com\/a\?x=1&amp;y=2" target="_blank" rel="noopener noreferrer"/);
    assert.ok(!html.includes("javascript:"));
    assert.match(html, /and unsafe<\/p>/);
  });

  it("markdownToHtml escapes raw HTML tags safely", () => {
    const html = markdownToHtml("<script>alert(1)</script>");
    assert.equal(html, "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
  });

  it("htmlToMarkdown converts formatted contentEditable HTML to clean Markdown", () => {
    assert.equal(htmlToMarkdown(""), "");
    assert.equal(htmlToMarkdown("   "), "");

    const html = [
      "<script>evil()</script>",
      "<h1>Title</h1>",
      "<h2>Section</h2>",
      "<p><strong>Bold</strong> and <b>also</b> and <strong>   </strong></p>",
      "<p><em>Italic</em> and <i>also</i> and <em></em></p>",
      "<p><s>Gone</s> and <del></del></p>",
      "<p><a href=\"https://example.com?a=1&amp;b=2\">Docs</a> and <a href=\"https://example.com\"></a> and <a href=\"javascript:alert(1)\">Bad</a></p>",
      "<ul><li>Alpha</li><li>Beta</li></ul>",
      "<ol><li>One</li><li>Two</li></ol>",
      "<div>Line 1<br>Line 2 &amp; &lt;more&gt;</div>",
    ].join("");

    const md = htmlToMarkdown(html);
    assert.ok(!md.includes("evil()"));
    assert.ok(md.includes("# Title"));
    assert.ok(md.includes("## Section"));
    assert.ok(md.includes("**Bold** and **also**"));
    assert.ok(md.includes("*Italic* and *also*"));
    assert.ok(md.includes("~~Gone~~"));
    assert.ok(md.includes("[Docs](https://example.com?a=1&b=2)"));
    assert.ok(md.includes("[https://example.com](https://example.com)"));
    assert.ok(md.includes("Bad"));
    assert.ok(!md.includes("javascript:"));
    assert.ok(md.includes("- Alpha\n- Beta"));
    assert.ok(md.includes("1. One\n2. Two"));
    assert.ok(md.includes("Line 1\nLine 2 & <more>"));
  });

  it("round-trips common Markdown cleanly through markdownToHtml and htmlToMarkdown", () => {
    const md = "## Notes\n\n- **Key quote:** Users need sorting\n- *Follow up* with [team](https://example.com)\n\n1. Ship v2\n2. Measure";
    assert.equal(htmlToMarkdown(markdownToHtml(md)), md);
  });
});
