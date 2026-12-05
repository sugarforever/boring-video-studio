import MarkdownIt from "markdown-it";

// Agent-written Markdown, shown safely: raw HTML is escaped, images show their
// text instead of fetching from wherever the agent pointed them, and only web
// links stay clickable; anything else renders as its text.

const md = new MarkdownIt({ html: false, linkify: false });
md.renderer.rules.image = (tokens, index) => md.utils.escapeHtml(tokens[index].content);

const WEB = /^https?:\/\//i;

export function renderMarkdown(
  content: string,
  options: {
    /** Open web links in a new tab. */
    newTab?: boolean;
    /** Exact non-web hrefs that also stay clickable, such as the chat's knowledge sources. */
    allowedLinks?: ReadonlySet<string>;
  } = {},
) {
  const tokens = md.parse(content, {});
  for (const token of tokens) {
    const children = token.children;
    if (!children) continue;
    const drop = new Set<number>();
    children.forEach((child, index) => {
      if (child.type !== "link_open") return;
      const href = String(child.attrGet("href") ?? "");
      if (WEB.test(href)) {
        child.attrSet("rel", "noopener noreferrer");
        if (options.newTab) child.attrSet("target", "_blank");
        return;
      }
      if (options.allowedLinks?.has(href)) return;
      drop.add(index);
      const end = children.findIndex((c, j) => j > index && c.type === "link_close");
      if (end >= 0) drop.add(end);
    });
    token.children = children.filter((_, index) => !drop.has(index));
  }
  return md.renderer.render(tokens, md.options, {});
}

/** Escape text for HTML, as the renderer does. */
export const escapeHtml = (text: string) => md.utils.escapeHtml(text);
