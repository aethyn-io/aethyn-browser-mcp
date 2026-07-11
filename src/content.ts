// Page content extraction, accessibility snapshot, and soft-block detection.

import type { Page } from "playwright";

export type ContentFormat = "text" | "html" | "markdown";

const MAX_CHARS = 20_000;

function cap(s: string): string {
  return s.length > MAX_CHARS ? s.slice(0, MAX_CHARS) + `\n\n…[truncated at ${MAX_CHARS} chars]` : s;
}

export async function getContent(page: Page, format: ContentFormat): Promise<string> {
  if (format === "html") return cap(await page.content());
  if (format === "text") return cap(await page.evaluate(() => document.body?.innerText ?? ""));
  return cap(await page.evaluate(domToMarkdown));
}

/** Structured accessibility tree with [ref=..] handles, for the model to act on. */
export async function snapshot(page: Page): Promise<string> {
  const snap = await page.locator("body").ariaSnapshot({ mode: "ai" });
  return cap(snap);
}

// Runs inside the page. Compact DOM -> markdown-ish text for the model; skips
// script/style/nav/footer chrome. Self-contained (no external references).
function domToMarkdown(): string {
  const skip = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "NAV", "FOOTER", "HEADER", "FORM", "IFRAME", "TEMPLATE"]);
  const parts: string[] = [];

  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (t) parts.push(t);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (skip.has(el.tagName)) return;
    const tag = el.tagName;

    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = (el.innerText || "").trim();
      if (text) parts.push(`\n${"#".repeat(level)} ${text}\n`);
      return;
    }
    if (tag === "A") {
      const href = (el as HTMLAnchorElement).href;
      const text = (el.innerText || "").trim();
      if (text) parts.push(href ? `[${text}](${href})` : text);
      return;
    }
    if (tag === "LI") {
      const text = (el.innerText || "").trim();
      if (text) parts.push(`\n- ${text}`);
      return;
    }
    if (tag === "BR") {
      parts.push("\n");
      return;
    }
    if (["P", "DIV", "SECTION", "ARTICLE", "UL", "OL", "TABLE", "TR", "MAIN"].includes(tag)) {
      el.childNodes.forEach(walk);
      parts.push("\n");
      return;
    }
    el.childNodes.forEach(walk);
  };

  if (document.body) walk(document.body);
  return parts
    .join(" ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
