<script lang="ts">
  // One Artifact, shown by its kind, with its Threads. Text renders read-only
  // as Markdown; selecting words starts a Comment anchored to the Markdown
  // source. Other kinds get their viewers in later steps. Every Artifact can be
  // exported as its own file.
  import { tick } from "svelte";
  import MarkdownIt from "markdown-it";
  import { Download, MessageSquarePlus, X } from "@lucide/svelte";
  import ThreadCard from "./ThreadCard.svelte";
  import ChangesSinceReview from "./ChangesSinceReview.svelte";
  import { api } from "$lib/client";
  import { anchorFor, highlight, locate, mapRendered, selectionToSource, type Segment } from "$lib/text-anchors";
  import type { DraftComment, ProductionArtifact, TextAnchor, Thread } from "$lib/productions";

  let {
    productionId,
    artifact,
    drafts = [],
    onreviewchange,
  }: {
    productionId: string;
    artifact: ProductionArtifact;
    /** Draft Comments on this Artifact in the user's pending Review. */
    drafts?: DraftComment[];
    /** A Draft Comment was added or discarded. */
    onreviewchange?: () => Promise<void>;
  } = $props();

  const md = new MarkdownIt({ html: false, linkify: false });
  // Images would fetch from wherever the agent pointed them; show their text instead.
  md.renderer.rules.image = (tokens, idx) => md.utils.escapeHtml(tokens[idx].content);
  /** Only web links stay clickable; anything else renders as text. */
  function render(content: string) {
    const tokens = md.parse(content, {});
    for (const token of tokens) {
      if (!token.children) continue;
      const drop = new Set<number>();
      token.children.forEach((child, index) => {
        if (child.type !== "link_open") return;
        if (/^https?:\/\//i.test(String(child.attrGet("href") ?? ""))) {
          child.attrSet("rel", "noopener noreferrer");
          child.attrSet("target", "_blank");
          return;
        }
        drop.add(index);
        const end = token.children!.findIndex((c, j) => j > index && c.type === "link_close");
        if (end >= 0) drop.add(end);
      });
      token.children = token.children.filter((_, index) => !drop.has(index));
    }
    return md.renderer.render(tokens, md.options, {});
  }

  const fileUrl = $derived(
    `/api/productions/${productionId}/files/${artifact.path.split("/").map(encodeURIComponent).join("/")}`,
  );
  let text = $state<string>();
  let error = $state("");
  let threads = $state<Thread[]>([]);
  let filter = $state<"open" | "resolved" | "outdated" | "all">("open");
  /** Rendered Markdown, or the Markdown source; both share the same Anchors. */
  let view = $state<"rendered" | "source">("rendered");
  let focused = $state<string>();
  let located = $state<Set<string>>(new Set());
  let documentEl = $state<HTMLDivElement>();
  let segments: Segment[] = [];

  /** A Comment being written: on selected words, or on the whole Artifact. */
  let composer = $state<{ anchor?: TextAnchor } | undefined>();
  let composerBody = $state("");
  let sending = $state(false);
  /** Where the floating "Comment" button sits, over the current selection. */
  let selection = $state<{ anchor: TextAnchor; top: number; left: number } | undefined>();

  /** Threads whose quoted words are no longer in the text shown. */
  const isOutdated = (t: Thread) => !!t.anchor && text !== undefined && !located.has(t.id);
  const shown = $derived(
    threads.filter((t) =>
      filter === "all" ? true : filter === "outdated" ? t.status === "open" && isOutdated(t) : t.status === filter,
    ),
  );
  const counts = $derived({
    open: threads.filter((t) => t.status === "open").length,
    resolved: threads.filter((t) => t.status === "resolved").length,
    outdated: threads.filter((t) => t.status === "open" && isOutdated(t)).length,
  });

  /** The Markdown source, one numbered row per line; each line's text maps straight back to the source. */
  function sourceRows(source: string) {
    return source
      .replace(/\n$/, "")
      .split("\n")
      .map((line, index) => `<div class="line" data-line="${index + 1}">${md.utils.escapeHtml(line)}</div>`)
      .join("");
  }

  // Reload the text whenever the Artifact's version changes.
  $effect(() => {
    const url = fileUrl;
    const kind = artifact.kind;
    void artifact.digest;
    text = undefined;
    if (kind !== "text") return;
    let cancelled = false;
    error = "";
    void fetch(url, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error("This file could not be read");
        const body = await response.text();
        if (!cancelled) text = body;
      })
      .catch((e) => {
        if (!cancelled) error = (e as Error).message;
      });
    return () => (cancelled = true);
  });

  async function loadThreads() {
    const id = artifact.id;
    const next: Thread[] = await api(`/api/productions/${productionId}/threads?artifact=${encodeURIComponent(id)}`);
    if (id === artifact.id) threads = next;
  }

  // Keep Threads current, so the agent's replies appear as it writes them.
  $effect(() => {
    void artifact.id;
    threads = [];
    composer = undefined;
    selection = undefined;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const poll = async () => {
      await loadThreads().catch(() => {});
      if (!stopped) timer = setTimeout(poll, 3000);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });

  // A submitted Review turns Draft Comments into Threads: show them right away.
  let draftCount = 0;
  $effect(() => {
    const count = drafts.length;
    if (count < draftCount) void loadThreads().catch(() => {});
    draftCount = count;
  });

  // Draw the document, then the highlights of every Thread and Draft Comment whose words are found.
  $effect(() => {
    const el = documentEl;
    const source = text;
    const all = threads;
    const pending = drafts;
    const mode = view;
    if (!el || source === undefined) return;
    el.innerHTML = mode === "source" ? sourceRows(source) : render(source);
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
    located = found;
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
    // The button is placed inside .doc, which also holds the view switch.
    const frame = (documentEl.parentElement ?? documentEl).getBoundingClientRect();
    selection = { anchor, top: box.top - frame.top - 34, left: Math.max(0, box.left - frame.left) };
  }

  function onMarkClick(event: MouseEvent) {
    const mark = (event.target as HTMLElement).closest<HTMLElement>("mark.anchor");
    const id = mark?.dataset.threads?.split(" ")[0];
    if (id) focusThread(id);
  }

  function focusThread(id: string) {
    focused = id;
    document.getElementById(`thread-${id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function compose(anchor?: TextAnchor) {
    composer = anchor ? { anchor } : {};
    composerBody = "";
    selection = undefined;
    window.getSelection()?.removeAllRanges();
    await tick();
    document.getElementById("comment-composer")?.focus();
  }

  /** Send the Comment to the agent now, or keep it as a Draft Comment in the pending Review. */
  async function send(mode: "now" | "review") {
    if (!composer) return;
    sending = true;
    error = "";
    try {
      const comment = {
        artifactId: artifact.id,
        body: composerBody,
        ...(composer.anchor ? { anchor: composer.anchor } : {}),
      };
      if (mode === "review") await api(`/api/productions/${productionId}/review/drafts`, comment);
      else await api(`/api/productions/${productionId}/threads`, comment);
      composer = undefined;
      composerBody = "";
      if (mode === "review") await onreviewchange?.();
      else {
        filter = filter === "resolved" ? "open" : filter;
        await loadThreads();
      }
    } catch (e) {
      error = (e as Error).message;
    } finally {
      sending = false;
    }
  }

  async function act(threadId: string, action: Record<string, unknown>) {
    await api(`/api/productions/${productionId}/threads/${threadId}`, action);
    await loadThreads();
  }
</script>

<article class="view" aria-label={artifact.label}>
  <header>
    <div>
      <h2>
        {artifact.label}
        {#if artifact.review?.approval}
          <span class="state" class:stale={artifact.review.approval.stale}>{artifact.review.approval.stale ? "Approval Stale" : "Approved"}</span>
        {/if}
      </h2>
      <p class="muted"><code>{artifact.path}</code></p>
    </div>
    <div class="head-actions">
      <button type="button" class="ghost" onclick={() => compose()}><MessageSquarePlus size={14} />Comment on the whole Artifact</button>
      <a class="export" href={`${fileUrl}?download=1`} download>
        <Download size={14} />Export{artifact.kind === "text" ? " Markdown" : ""}
      </a>
    </div>
  </header>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="columns">
    <div class="doc">
      {#if artifact.kind === "text"}
        {#if artifact.review?.reviewedVersion && artifact.review.reviewedVersion !== artifact.digest}
          <ChangesSinceReview {productionId} {artifact} {threads} onfocus={focusThread} />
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
      {:else}
        <div class="notice">
          <p>The {artifact.kind} viewer arrives with Picture review. Export it to open it elsewhere.</p>
        </div>
      {/if}
    </div>

    <aside class="threads" aria-label="Threads">
      {#if composer}
        <form
          class="composer"
          onsubmit={(event) => {
            event.preventDefault();
            void send("review");
          }}
        >
          {#if composer.anchor}<blockquote>{composer.anchor.quote}</blockquote>{:else}<p class="muted">On the whole Artifact</p>{/if}
          <textarea id="comment-composer" bind:value={composerBody} rows="3" placeholder="Your Comment…" aria-label="Comment"></textarea>
          <div class="composer-actions">
            <button type="submit" class="primary" disabled={sending || !composerBody.trim()}>Add to Review</button>
            <button type="button" disabled={sending || !composerBody.trim()} onclick={() => send("now")}>Send Comment</button>
            <button type="button" onclick={() => (composer = undefined)}>Cancel</button>
          </div>
          <p class="muted hint">Add to Review keeps it until you submit your Review. Send Comment sends it to the agent on its own now.</p>
        </form>
      {/if}
      <div class="filters" role="group" aria-label="Show Threads">
        <button type="button" aria-pressed={filter === "open"} onclick={() => (filter = "open")}>Open {counts.open}</button>
        <button type="button" aria-pressed={filter === "resolved"} onclick={() => (filter = "resolved")}>Resolved {counts.resolved}</button>
        <button type="button" aria-pressed={filter === "outdated"} onclick={() => (filter = "outdated")}>Outdated {counts.outdated}</button>
        <button type="button" aria-pressed={filter === "all"} onclick={() => (filter = "all")}>All</button>
      </div>
      {#if !shown.length}
        <p class="muted empty">{threads.length ? "No Threads here." : "Select words in the text to comment on them."}</p>
      {/if}
      {#each drafts as pendingDraft (pendingDraft.id)}
        <article class="pending" aria-label={`Draft Comment ${pendingDraft.id}`}>
          <div class="pending-head">
            <span class="badge">Pending</span>
            <button
              type="button"
              class="discard"
              aria-label={`Discard Draft Comment ${pendingDraft.id}`}
              onclick={async () => {
                try {
                  await api(`/api/productions/${productionId}/review/drafts/${pendingDraft.id}`, undefined, "DELETE");
                  await onreviewchange?.();
                } catch (e) {
                  error = (e as Error).message;
                }
              }}><X size={13} /></button
            >
          </div>
          {#if pendingDraft.anchor}<blockquote>{pendingDraft.anchor.quote}</blockquote>{:else}<p class="muted whole">On the whole Artifact</p>{/if}
          <p>{pendingDraft.body}</p>
        </article>
      {/each}
      {#each shown as thread (thread.id)}
        <ThreadCard
          {thread}
          focused={focused === thread.id}
          outdated={isOutdated(thread)}
          onact={act}
          onfocus={(id) => (focused = id)}
        />
      {/each}
    </aside>
  </div>
</article>

<style>
  .view {
    display: grid;
    gap: 16px;
    min-width: 0;
    container: artifact-view / inline-size;
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
  }
  header p {
    margin: 2px 0 0;
    font-size: 12px;
  }
  .head-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .export,
  .ghost {
    display: inline-flex !important;
    align-items: center;
    gap: 6px;
    min-height: 0 !important;
    padding: 5px 12px !important;
    border: 1px solid var(--border) !important;
    border-radius: 8px !important;
    background: white !important;
    color: var(--text) !important;
    font-size: 12.5px;
    text-decoration: none;
    white-space: nowrap;
  }
  .export:hover,
  .ghost:hover {
    background: #f4f4f1 !important;
  }
  .columns {
    display: grid;
    gap: 20px;
    align-items: start;
  }
  @container artifact-view (min-width: 820px) {
    .columns {
      grid-template-columns: minmax(0, 1fr) 280px;
    }
    .threads {
      position: sticky;
      top: 12px;
      max-height: calc(100dvh - 120px);
      overflow: auto;
    }
  }
  .doc {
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
  .notice {
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
  }
  .notice p {
    margin: 0;
  }
  .threads {
    display: grid;
    gap: 10px;
    align-content: start;
  }
  .filters {
    display: flex;
    gap: 4px;
  }
  .filters button {
    min-height: 26px !important;
    padding: 2px 10px !important;
    font-size: 12px;
    border-radius: 999px !important;
  }
  .filters button[aria-pressed="true"] {
    background: var(--text) !important;
    color: white !important;
  }
  .empty {
    margin: 0;
    font-size: 12.5px;
  }
  .state {
    margin-left: 6px;
    padding: 1px 8px;
    border-radius: 999px;
    background: #e6f4ea;
    color: #1e6b34;
    font-size: 11.5px;
    font-weight: 600;
    vertical-align: middle;
  }
  .state.stale {
    background: #fdf1dc;
    color: #8a5a00;
  }
  .pending {
    display: grid;
    gap: 6px;
    padding: 10px 12px;
    border: 1px dashed #d9b44a;
    border-radius: 10px;
    background: #fffdf5;
    font-size: 13px;
  }
  .pending p {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .pending blockquote {
    margin: 0;
    padding: 0 8px;
    border-left: 3px solid #f2c94c;
    color: var(--muted);
    white-space: pre-wrap;
  }
  .pending .whole {
    font-size: 12px;
  }
  .pending-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .badge {
    padding: 1px 8px;
    border-radius: 999px;
    background: #f2c94c;
    color: #3d3000;
    font-size: 11px;
    font-weight: 700;
  }
  .discard {
    min-height: 0 !important;
    padding: 2px !important;
    border: 0 !important;
    background: transparent !important;
  }
  .composer {
    display: grid;
    gap: 8px;
    padding: 12px;
    border: 1px solid #d9b44a;
    border-radius: 10px;
    background: white;
  }
  .composer blockquote {
    margin: 0;
    padding: 2px 8px;
    border-left: 3px solid #f2c94c;
    color: var(--muted);
    font-size: 13px;
    white-space: pre-wrap;
  }
  .composer p {
    margin: 0;
    font-size: 12px;
  }
  .composer textarea {
    width: 100%;
    box-sizing: border-box;
  }
  .composer-actions {
    display: flex;
    gap: 6px;
  }
  .hint {
    font-size: 11.5px;
  }
</style>
