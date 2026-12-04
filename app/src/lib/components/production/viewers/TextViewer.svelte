<script lang="ts">
  // A text Artifact, read-only: rendered Markdown or its source, with the
  // highlights of every Thread and Draft Comment whose words are found.
  // Selecting words offers a Comment anchored to the Markdown source.
  import { MessageSquarePlus } from "@lucide/svelte";
  import { escapeHtml, renderMarkdown } from "$lib/markdown";
  import { anchorFor, highlight, locate, mapRendered, selectionToSource, type Segment } from "$lib/text-anchors";
  import type { TextAnchor } from "$lib/productions";
  import ChangesSinceReview from "../ChangesSinceReview.svelte";
  import type { ViewerProps } from "./index";

  let { productionId, artifact, fileUrl, threads, drafts, filter, focused, composing, oncompose, onfocus, onlocate, onerror }: ViewerProps =
    $props();

  let text = $state<string>();
  /** Rendered Markdown, or the Markdown source; both share the same Anchors. */
  let view = $state<"rendered" | "source">("rendered");
  let documentEl = $state<HTMLDivElement>();
  let segments: Segment[] = [];
  /** Where the floating "Comment" button sits, over the current selection. */
  let selection = $state<{ anchor: TextAnchor; top: number; left: number } | undefined>();

  /** The Markdown source, one numbered row per line; each line's text maps straight back to the source. */
  function sourceRows(source: string) {
    return source
      .replace(/\n$/, "")
      .split("\n")
      .map((line, index) => `<div class="line" data-line="${index + 1}">${escapeHtml(line)}</div>`)
      .join("");
  }

  // Reload the text whenever the Artifact's version changes.
  $effect(() => {
    const url = fileUrl;
    void artifact.digest;
    text = undefined;
    onlocate(undefined);
    let cancelled = false;
    void fetch(url, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error("This file could not be read");
        const body = await response.text();
        if (!cancelled) text = body;
      })
      .catch((e) => {
        if (!cancelled) onerror((e as Error).message);
      });
    return () => (cancelled = true);
  });

  // A different Artifact, or a Comment being written, drops the selection.
  $effect(() => {
    void artifact.id;
    if (!composing) return;
    selection = undefined;
    window.getSelection()?.removeAllRanges();
  });
  $effect(() => {
    void artifact.id;
    selection = undefined;
  });

  // Draw the document, then the highlights of every Thread and Draft Comment whose words are found.
  $effect(() => {
    const el = documentEl;
    const source = text;
    const all = threads;
    const pending = drafts;
    const mode = view;
    if (!el || source === undefined) return;
    el.innerHTML = mode === "source" ? sourceRows(source) : renderMarkdown(source, { newTab: true });
    segments = mapRendered(el, source);
    const ranges: { id: string; start: number; end: number }[] = [];
    const found = new Set<string>();
    for (const thread of all) {
      if (!thread.anchor) continue;
      const at = locate(source, thread.anchor);
      if (!at) continue;
      found.add(thread.id);
      if (thread.status === "open" || filter !== "open") ranges.push({ id: thread.id, ...at });
    }
    onlocate(found);
    for (const draft of pending) {
      const at = draft.anchor && locate(source, draft.anchor);
      if (at) ranges.push({ id: draft.id, ...at });
    }
    highlight(segments, ranges);
    // Marks that only Draft Comments cover show as pending.
    for (const mark of el.querySelectorAll<HTMLElement>("mark.anchor"))
      mark.classList.toggle("draft", (mark.dataset.threads ?? "").split(" ").every((id) => id.startsWith("d")));
    // highlight() split text nodes; map again for new selections.
    segments = mapRendered(el, source);
  });

  // Show which marks belong to the focused Thread.
  $effect(() => {
    const el = documentEl;
    const id = focused;
    void threads;
    if (!el) return;
    for (const mark of el.querySelectorAll<HTMLElement>("mark.anchor"))
      mark.classList.toggle("focused", !!id && (mark.dataset.threads ?? "").split(" ").includes(id));
  });

  function onSelect() {
    const current = window.getSelection();
    if (!documentEl || !current || current.isCollapsed || !current.rangeCount || text === undefined) {
      selection = undefined;
      return;
    }
    const range = current.getRangeAt(0);
    if (!documentEl.contains(range.commonAncestorContainer)) return;
    const covered = selectionToSource(range, segments, text);
    const anchor = covered && anchorFor(text, covered);
    if (!anchor) {
      selection = undefined;
      return;
    }
    const box = range.getBoundingClientRect();
    // The button is placed inside this viewer, which also holds the view switch.
    const frame = (documentEl.parentElement ?? documentEl).getBoundingClientRect();
    selection = { anchor, top: box.top - frame.top - 34, left: Math.max(0, box.left - frame.left) };
  }

  function onMarkClick(event: MouseEvent) {
    const mark = (event.target as HTMLElement).closest<HTMLElement>("mark.anchor");
    const id = mark?.dataset.threads?.split(" ")[0];
    if (id) onfocus(id);
  }

  function compose(anchor: TextAnchor) {
    selection = undefined;
    window.getSelection()?.removeAllRanges();
    oncompose(anchor);
  }
</script>

<div class="text-viewer">
  {#if artifact.review?.reviewedVersion && artifact.review.reviewedVersion !== artifact.digest}
    <ChangesSinceReview {productionId} {artifact} {threads} {onfocus} />
  {/if}
  <div class="views" role="group" aria-label="View">
    <button type="button" aria-pressed={view === "rendered"} onclick={() => (view = "rendered")}>Rendered</button>
    <button type="button" aria-pressed={view === "source"} onclick={() => (view = "source")}>Source</button>
  </div>
  {#if text === undefined}
    <p class="muted">Loading…</p>
  {/if}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="markdown"
    class:source-view={view === "source"}
    class:hidden={text === undefined}
    bind:this={documentEl}
    onmouseup={() => setTimeout(onSelect)}
    onkeyup={onSelect}
    onclick={onMarkClick}
  ></div>
  {#if selection}
    <button
      type="button"
      class="comment-on-selection"
      style={`top:${selection.top}px;left:${selection.left}px`}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => compose(selection!.anchor)}
    >
      <MessageSquarePlus size={14} />Comment
    </button>
  {/if}
</div>

<style>
  .text-viewer {
    position: relative;
    min-width: 0;
  }
  .markdown {
    padding: 24px 28px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }
  .markdown.hidden {
    display: none;
  }
  .markdown.source-view {
    padding: 16px 0;
    font-family: var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .markdown.source-view :global(.line) {
    position: relative;
    min-height: 1.6em;
    padding: 0 20px 0 56px;
    white-space: pre-wrap;
  }
  /* Line numbers live in CSS, so they are neither text nodes nor selectable. */
  .markdown.source-view :global(.line)::before {
    content: attr(data-line);
    position: absolute;
    left: 0;
    width: 40px;
    text-align: right;
    color: var(--muted);
    user-select: none;
  }
  .views {
    display: flex;
    gap: 4px;
    margin-bottom: 8px;
  }
  .views button {
    min-height: 26px !important;
    padding: 2px 10px !important;
    font-size: 12px;
    border-radius: 8px !important;
  }
  .views button[aria-pressed="true"] {
    background: var(--inset, #f0f0ec) !important;
    font-weight: 600;
  }
  .markdown :global(h1) {
    font-size: 22px;
    margin: 0 0 12px;
  }
  .markdown :global(h2) {
    font-size: 18px;
    margin: 20px 0 8px;
  }
  .markdown :global(h3) {
    font-size: 15px;
    margin: 16px 0 6px;
  }
  .markdown :global(pre) {
    overflow: auto;
    padding: 12px;
    border-radius: 8px;
    background: var(--inset);
  }
  .markdown :global(table) {
    border-collapse: collapse;
  }
  .markdown :global(th),
  .markdown :global(td) {
    border: 1px solid var(--border);
    padding: 4px 8px;
  }
  .markdown :global(mark.anchor) {
    background: rgb(242 201 76 / 0.35);
    color: inherit;
    border-radius: 2px;
    cursor: pointer;
  }
  .markdown :global(mark.anchor.overlap) {
    background: rgb(242 160 40 / 0.45);
  }
  .markdown :global(mark.anchor.draft) {
    background: transparent;
    border-bottom: 2px dashed #d9b44a;
    border-radius: 0;
  }
  .markdown :global(mark.anchor.focused) {
    background: rgb(242 201 76 / 0.8);
  }
  .comment-on-selection {
    position: absolute;
    z-index: 3;
    display: inline-flex !important;
    align-items: center;
    gap: 6px;
    min-height: 0 !important;
    padding: 4px 10px !important;
    border-radius: 8px !important;
    background: var(--text) !important;
    color: white !important;
    font-size: 12.5px;
    box-shadow: 0 4px 12px rgb(0 0 0 / 0.18);
  }
</style>
