import { expect, test } from "vitest";
import { renderMarkdown } from "../src/lib/markdown";

// Agent-written Markdown, shown safely: no raw HTML, no fetched images, and
// only web links stay clickable.

test("renders Markdown", () => {
  expect(renderMarkdown("# Title\n\nSome **bold** words.")).toBe("<h1>Title</h1>\n<p>Some <strong>bold</strong> words.</p>\n");
});

test("raw HTML is shown as text", () => {
  expect(renderMarkdown('<img src="x" onerror="alert(1)">')).toBe("<p>&lt;img src=&quot;x&quot; onerror=&quot;alert(1)&quot;&gt;</p>\n");
});

test("images show their text instead of loading", () => {
  expect(renderMarkdown("![a chart](https://example.com/c.png)")).toBe("<p>a chart</p>\n");
});

test("web links stay clickable without passing the opener or referrer", () => {
  expect(renderMarkdown("[docs](https://example.com/docs)")).toBe(
    '<p><a href="https://example.com/docs" rel="noopener noreferrer">docs</a></p>\n',
  );
});

test("other links render as their text", () => {
  expect(renderMarkdown("[here](#top), [mail](mailto:a@example.com) and [page](notes.md)")).toBe(
    "<p>here, mail and page</p>\n",
  );
});

test("script and file links never become links", () => {
  const html = renderMarkdown("[run](javascript:alert(1)) and [file](file:///etc/passwd)");
  expect(html).not.toContain("<a");
});

test("links can open in a new tab", () => {
  expect(renderMarkdown("[docs](https://example.com)", { newTab: true })).toBe(
    '<p><a href="https://example.com" rel="noopener noreferrer" target="_blank">docs</a></p>\n',
  );
});

test("chosen non-web links can stay clickable", () => {
  expect(renderMarkdown("[source](source:abc) and [other](source:xyz)", { allowedLinks: new Set(["source:abc"]) })).toBe(
    '<p><a href="source:abc">source</a> and other</p>\n',
  );
});
