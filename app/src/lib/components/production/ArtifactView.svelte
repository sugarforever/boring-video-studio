<script lang="ts">
  // One Artifact, shown by its kind's viewer, with its Threads. Selecting in
  // the viewer, or "Comment on the whole Artifact", opens the Comment composer.
  // Every Artifact can be exported as its own file.
  import { Download, MessageSquarePlus } from "@lucide/svelte";
  import { api } from "$lib/client";
  import type { DraftComment, ProductionArtifact, TextAnchor, Thread } from "$lib/productions";
  import CommentComposer from "./CommentComposer.svelte";
  import ThreadList from "./ThreadList.svelte";
  import { viewerFor } from "./viewers";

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

  const fileUrl = $derived(
    `/api/productions/${productionId}/files/${artifact.path.split("/").map(encodeURIComponent).join("/")}`,
  );
  const Viewer = $derived(viewerFor(artifact.kind));
  let error = $state("");
  let threads = $state<Thread[]>([]);
  let filter = $state<"open" | "resolved" | "outdated" | "all">("open");
  let focused = $state<string>();
  /** Anchored Threads found in the Artifact as shown; undefined until the viewer shows it. */
  let located = $state<Set<string>>();
  /** A Comment being written: on selected words, or on the whole Artifact. */
  let composer = $state<{ anchor?: TextAnchor } | undefined>();

  /** Threads whose quoted words are no longer in the Artifact as shown. */
  const isOutdated = (t: Thread) => !!t.anchor && located !== undefined && !located.has(t.id);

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
    located = undefined;
    error = "";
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

  function focusThread(id: string) {
    focused = id;
    document.getElementById(`thread-${id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /** Send the Comment to the agent now, or keep it as a Draft Comment in the pending Review. */
  async function send(mode: "now" | "review", body: string) {
    if (!composer) return;
    error = "";
    try {
      const comment = { artifactId: artifact.id, body, ...(composer.anchor ? { anchor: composer.anchor } : {}) };
      if (mode === "review") await api(`/api/productions/${productionId}/review/drafts`, comment);
      else await api(`/api/productions/${productionId}/threads`, comment);
      composer = undefined;
      if (mode === "review") await onreviewchange?.();
      else {
        filter = filter === "resolved" ? "open" : filter;
        await loadThreads();
      }
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function act(threadId: string, action: Record<string, unknown>) {
    await api(`/api/productions/${productionId}/threads/${threadId}`, action);
    await loadThreads();
  }

  async function discard(draftId: string) {
    try {
      await api(`/api/productions/${productionId}/review/drafts/${draftId}`, undefined, "DELETE");
      await onreviewchange?.();
    } catch (e) {
      error = (e as Error).message;
    }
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
      <button type="button" class="ghost" onclick={() => (composer = {})}><MessageSquarePlus size={14} />Comment on the whole Artifact</button>
      <a class="export" href={`${fileUrl}?download=1`} download>
        <Download size={14} />Export{artifact.kind === "text" ? " Markdown" : ""}
      </a>
    </div>
  </header>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="columns">
    <div class="doc">
      <Viewer
        {productionId}
        {artifact}
        {fileUrl}
        {threads}
        {drafts}
        {filter}
        {focused}
        composing={!!composer}
        oncompose={(anchor) => (composer = { anchor })}
        onfocus={focusThread}
        onlocate={(found) => (located = found)}
        onerror={(message) => (error = message)}
      />
    </div>

    <aside class="threads" aria-label="Threads">
      {#if composer}
        {#key composer}
          <CommentComposer anchor={composer.anchor} onsend={send} oncancel={() => (composer = undefined)} />
        {/key}
      {/if}
      <ThreadList {threads} {drafts} bind:filter bind:focused {isOutdated} onact={act} ondiscard={discard} />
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
  .threads {
    display: grid;
    gap: 10px;
    align-content: start;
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
</style>
