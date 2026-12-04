<script lang="ts">
  // An Artifact's Threads beside it: filtered by state, with the Draft
  // Comments of the pending Review first.
  import { X } from "@lucide/svelte";
  import type { DraftComment, Thread } from "$lib/productions";
  import ThreadCard from "./ThreadCard.svelte";

  type Filter = "open" | "resolved" | "outdated" | "all";
  let {
    threads,
    drafts,
    filter = $bindable(),
    focused = $bindable(),
    isOutdated,
    onact,
    ondiscard,
  }: {
    threads: Thread[];
    drafts: DraftComment[];
    filter: Filter;
    focused?: string;
    /** Whether a Thread's quoted words are no longer in the Artifact as shown. */
    isOutdated: (thread: Thread) => boolean;
    onact: (threadId: string, action: Record<string, unknown>) => Promise<void>;
    ondiscard: (draftId: string) => Promise<void>;
  } = $props();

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
</script>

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
        onclick={() => ondiscard(pendingDraft.id)}><X size={13} /></button
      >
    </div>
    {#if pendingDraft.anchor}<blockquote>{pendingDraft.anchor.quote}</blockquote>{:else}<p class="muted whole">On the whole Artifact</p>{/if}
    <p>{pendingDraft.body}</p>
  </article>
{/each}
{#each shown as thread (thread.id)}
  <ThreadCard {thread} focused={focused === thread.id} outdated={isOutdated(thread)} {onact} onfocus={(id) => (focused = id)} />
{/each}

<style>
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
</style>
