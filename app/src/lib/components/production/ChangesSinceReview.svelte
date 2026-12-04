<script lang="ts">
  // What changed in a text Artifact since the user's Reviewed Version, shown
  // before the Artifact itself: the line difference, and the user's open
  // Threads the Revision addressed, so they can be resolved quickly.
  import { ChevronDown, ChevronRight, GitCompare } from "@lucide/svelte";
  import { api } from "$lib/client";
  import type { ArtifactChanges, ProductionArtifact, Thread } from "$lib/productions";

  let {
    productionId,
    artifact,
    threads,
    onfocus,
  }: {
    productionId: string;
    artifact: ProductionArtifact;
    /** The Artifact's Threads, to show what each addressed Thread was about. */
    threads: Thread[];
    onfocus: (threadId: string) => void;
  } = $props();

  let changes = $state<ArtifactChanges>();
  let open = $state(true);

  // Replies and resolutions change what is addressed; follow them as Threads update.
  const threadsKey = $derived(threads.map((t) => `${t.id}:${t.status}:${t.comments.length}:${t.outdated}`).join(","));
  $effect(() => {
    const url = `/api/productions/${productionId}/artifacts/${encodeURIComponent(artifact.id)}/changes`;
    void artifact.digest;
    void artifact.review?.reviewedVersion;
    void threadsKey;
    let cancelled = false;
    void api(url)
      .then((next: ArtifactChanges) => {
        if (!cancelled) changes = next;
      })
      .catch(() => {});
    return () => (cancelled = true);
  });
  // A different Artifact starts expanded.
  $effect(() => {
    void artifact.id;
    open = true;
    changes = undefined;
  });

  const thread = (id: string) => threads.find((t) => t.id === id);
  const when = (at: string) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const counts = $derived({
    added: changes?.hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === "add").length, 0) ?? 0,
    removed: changes?.hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === "del").length, 0) ?? 0,
  });
</script>

{#if changes?.changed && changes.reviewedVersion}
  <section class="changes" aria-label="Changes since your Review">
    <button type="button" class="head" aria-expanded={open} onclick={() => (open = !open)}>
      {#if open}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
      <GitCompare size={14} />
      <span class="title">Changes since your Review</span>
      {#if changes.kept}
        <span class="stat add">+{counts.added}</span><span class="stat del">−{counts.removed}</span>
      {/if}
      <span class="muted when">Reviewed {when(changes.reviewedVersion.at)}</span>
    </button>
    {#if open}
      {#if changes.addressed.length}
        <div class="addressed" aria-label="Threads addressed">
          <h4>Addressed in this Revision</h4>
          {#each changes.addressed as item (item.threadId)}
            {@const t = thread(item.threadId)}
            <button type="button" class="thread" onclick={() => onfocus(item.threadId)}>
              <span class="quote">{t?.anchor ? `“${t.anchor.quote}”` : "On the whole Artifact"}</span>
              <span class="tags">
                {#if item.replied}<span class="tag">Agent replied</span>{/if}
                {#if item.outdated}<span class="tag outdated">Outdated</span>{/if}
              </span>
            </button>
          {/each}
        </div>
      {/if}
      {#if !changes.kept}
        <p class="muted note">The version you reviewed was not kept, so the difference cannot be shown.</p>
      {:else}
        <div class="diff" role="table" aria-label="Difference from the Reviewed Version">
          {#each changes.hunks as hunk, index (index)}
            <div class="hunk" role="row">
              <span role="cell">@@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@</span>
            </div>
            {#each hunk.lines as line, i (i)}
              <div class={`line ${line.kind}`} role="row">
                <span class="num" role="cell">{line.kind !== "add" ? line.old : ""}</span>
                <span class="num" role="cell">{line.kind !== "del" ? line.new : ""}</span>
                <span class="sign" role="cell" aria-hidden="true">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
                <span class="text" role="cell"
                  >{#if line.kind !== "same"}<span class="sr-only">{line.kind === "add" ? "Added: " : "Removed: "}</span>{/if}{line.text}</span
                >
              </div>
            {/each}
          {/each}
        </div>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .changes {
    display: grid;
    gap: 10px;
    margin-bottom: 14px;
    padding: 10px 12px 12px;
    border: 1px solid #c9d7f2;
    border-radius: 12px;
    background: #f6f9ff;
  }
  .head {
    display: flex !important;
    align-items: center;
    gap: 6px;
    min-height: 0 !important;
    padding: 0 !important;
    border: 0 !important;
    background: none !important;
    color: var(--text) !important;
    font-size: 13px;
    text-align: left;
  }
  .title {
    font-weight: 600;
  }
  .stat {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .stat.add {
    color: #1a7f37;
  }
  .stat.del {
    color: #cf222e;
  }
  .when {
    margin-left: auto;
    font-size: 11.5px;
  }
  .addressed {
    display: grid;
    gap: 4px;
  }
  h4 {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .thread {
    display: flex !important;
    align-items: center;
    justify-content: space-between !important;
    gap: 8px;
    min-height: 0 !important;
    padding: 5px 8px !important;
    border: 1px solid var(--border) !important;
    border-radius: 8px !important;
    background: white !important;
    color: var(--text) !important;
    font-size: 12.5px;
    text-align: left;
  }
  .thread:hover {
    background: #f4f4f1 !important;
  }
  .quote {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tags {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }
  .tag {
    padding: 0 6px;
    border-radius: 999px;
    background: #e6efff;
    color: #1f4fa8;
    font-size: 10.5px;
  }
  .tag.outdated {
    background: #f2f2ee;
    color: #5f5f58;
  }
  .note {
    margin: 0;
    font-size: 12.5px;
  }
  .diff {
    display: grid;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: white;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    line-height: 1.6;
  }
  .hunk {
    padding: 2px 10px;
    background: #f0f4fb;
    color: #57606a;
  }
  .line {
    display: grid;
    grid-template-columns: 3.2em 3.2em 1.4em minmax(0, 1fr);
  }
  .line.add {
    background: #e6ffec;
  }
  .line.del {
    background: #ffebe9;
  }
  .num {
    padding-right: 8px;
    color: #8c959f;
    text-align: right;
    user-select: none;
  }
  .sign {
    color: #57606a;
    user-select: none;
  }
  .text {
    padding-right: 10px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
