<script lang="ts">
  // Production mode: make one video with the Boring Video skills. Each
  // Production is a folder that is also its agent's working folder; this page
  // starts or opens one, talks to its agent, and shows the Artifacts the agent
  // writes as the skill package declares them. Review arrives in later tickets
  // (.scratch/production-review).
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import { base } from "$app/paths";
  import { Plus, Settings, FolderOpen, MessageSquare, X } from "@lucide/svelte";
  import ModeSwitcher from "$lib/components/shell/ModeSwitcher.svelte";
  import AgentPanel from "$lib/components/agent/AgentPanel.svelte";
  import ArtifactList from "$lib/components/production/ArtifactList.svelte";
  import ArtifactView from "$lib/components/production/ArtifactView.svelte";
  import ReviewPanel from "$lib/components/production/ReviewPanel.svelte";
  import Inbox from "$lib/components/production/Inbox.svelte";
  import { api } from "$lib/client";
  import type { ArticleImport, DraftComment, ProductionArtifacts, ProductionSummary, ReviewRequest, StartingPoint } from "$lib/productions";
  import type { ConversationSnapshot } from "$lib/contracts";

  let productions = $state<ProductionSummary[]>([]);
  let selectedId = $state<string>();
  let loading = $state(true);
  let error = $state("");
  let agentOpen = $state(false);

  // The start form.
  let startingPoint = $state<StartingPoint>("topic");
  let topic = $state("");
  let article = $state("");
  let articleFiles = $state<FileList>();
  let articleImport = $state<ArticleImport | "">("");
  let title = $state("");
  let openPath = $state("");
  let rootFolder = $state("");
  let editingRoot = $state(false);
  let rootDraft = $state("");
  let working = $state(false);

  const selected = $derived(productions.find((p) => p.id === selectedId));

  // The selected Production's Artifacts, kept current while the agent writes.
  let catalog = $state<ProductionArtifacts>();
  let artifactId = $state<string>();
  let agentBusy = false;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const artifact = $derived(catalog?.artifacts.find((a) => a.id === artifactId));
  /** The user's pending Review, across every Artifact of the Production. */
  let drafts = $state<DraftComment[]>([]);
  /** Review Requests waiting on the user. */
  let requests = $state<ReviewRequest[]>([]);

  async function loadReview() {
    const id = selectedId;
    if (!id) return;
    const next: { drafts: DraftComment[] } = await api(`/api/productions/${id}/review`);
    if (id === selectedId) drafts = next.drafts;
  }

  /** After a Draft Comment is added or discarded, or a Review submitted. */
  async function reviewChanged() {
    await Promise.all([loadReview(), refreshArtifacts()]);
  }

  async function refreshArtifacts() {
    const id = selectedId;
    const own = generation;
    if (!id) return;
    try {
      const [next, inbox]: [ProductionArtifacts, { requests: ReviewRequest[] }] = await Promise.all([
        api(`/api/productions/${id}/artifacts`),
        api(`/api/productions/${id}/inbox`),
      ]);
      if (own !== generation || id !== selectedId) return;
      catalog = next;
      requests = inbox.requests;
      if (!artifactId || !next.artifacts.some((a) => a.id === artifactId)) artifactId = next.artifacts[0]?.id;
    } catch (e) {
      if (own === generation) error = (e as Error).message;
    }
  }

  /** Poll quickly while the agent works and slowly otherwise, so files appear without a reload. */
  function scheduleRefresh(delay: number) {
    clearTimeout(refreshTimer);
    if (!selectedId) return;
    refreshTimer = setTimeout(async () => {
      await refreshArtifacts();
      scheduleRefresh(agentBusy ? 1500 : 4000);
    }, delay);
  }

  function onactivity(snapshot: ConversationSnapshot) {
    agentBusy = snapshot.status === "running" || snapshot.status === "cancelling";
    scheduleRefresh(300);
  }

  function syncUrl() {
    const url = new URL(page.url);
    if (selectedId) url.searchParams.set("production", selectedId);
    else url.searchParams.delete("production");
    replaceState(url, {});
  }

  async function loadList() {
    productions = await api("/api/productions");
  }

  function select(id: string | undefined) {
    generation++;
    selectedId = id;
    catalog = undefined;
    artifactId = undefined;
    drafts = [];
    requests = [];
    agentOpen = false;
    error = "";
    syncUrl();
    if (id) {
      scheduleRefresh(0);
      loadReview().catch((e) => (error = (e as Error).message));
    }
    else clearTimeout(refreshTimer);
  }

  async function run(action: () => Promise<void>) {
    working = true;
    error = "";
    try {
      await action();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      working = false;
    }
  }

  const start = () =>
    run(async () => {
      const file = articleFiles?.[0];
      const input = startingPoint === "topic"
        ? { startingPoint, topic }
        : { startingPoint, article: file ? await readMarkdown(file) : article, articleImport };
      const created: ProductionSummary = await api("/api/productions", {
        ...input,
        ...(title.trim() ? { title } : {}),
      });
      topic = "";
      article = "";
      articleFiles = undefined;
      articleImport = "";
      title = "";
      await loadList();
      select(created.id);
    });

  async function readMarkdown(file: File) {
    const bytes = await file.arrayBuffer();
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error("Choose a UTF-8 Markdown file.");
    }
  }

  // Opening a known folder again also starts a conversation for a Production
  // found again from its folder after the app's index was rebuilt.
  const openFolder = (folder: string) =>
    run(async () => {
      const opened: ProductionSummary = await api("/api/productions/open", { folder });
      openPath = "";
      await loadList();
      select(opened.id);
    });

  const saveRoot = () =>
    run(async () => {
      rootFolder = (await api("/api/productions/folder", { folder: rootDraft }, "PUT")).folder;
      editingRoot = false;
    });

  onMount(() => {
    void (async () => {
      try {
        const [, folder] = await Promise.all([loadList(), api("/api/productions/folder")]);
        rootFolder = folder.folder;
        const wanted = page.url.searchParams.get("production");
        if (productions.some((p) => p.id === wanted)) select(wanted!);
      } catch (e) {
        error = (e as Error).message;
      } finally {
        loading = false;
      }
    })();
    return () => {
      generation++;
      clearTimeout(refreshTimer);
    };
  });
</script>

<svelte:head><title>Production · Boring Video Studio</title></svelte:head>

<div class="production-shell" class:with-agent={!!selected?.conversationId}>
  <aside class="rail">
    <div class="rail-head">
      <a href="/" class="brand">
        <img src={`${base}/studio.svg`} alt="" width="26" height="26" />
        <span>Boring Video<span class="brand-subtitle">STUDIO</span></span>
      </a>
    </div>
    <div class="rail-modes"><ModeSwitcher /></div>
    <button type="button" class="new" onclick={() => select(undefined)} aria-pressed={!selectedId}><Plus size={15} />New Production</button>
    <nav aria-label="Productions" class="list">
      {#if loading}<p class="muted">Loading…</p>{:else if !productions.length}<p class="muted">Your Productions appear here.</p>{/if}
      {#each productions as item (item.id)}
        <a
          href={`?production=${item.id}`}
          class:active={item.id === selectedId}
          aria-current={item.id === selectedId ? "page" : undefined}
          onclick={(event) => {
            event.preventDefault();
            select(item.id);
          }}
        >
          <span>{item.title}</span>
          <span class="muted">{new Date(item.createdAt).toLocaleDateString()}</span>
        </a>
      {/each}
    </nav>
    <div class="rail-foot"><a href="/settings/providers"><Settings size={15} />Models & sign-in</a></div>
  </aside>

  <main>
    {#if error}<p class="error page-error" role="alert">{error}</p>{/if}
    {#if !selectedId}
      <div class="start">
        <h1>New Production</h1>
        <form
          class="card"
          onsubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <label>
            <span>Start from</span>
            <select bind:value={startingPoint} disabled={working}>
              <option value="topic">Topic</option>
              <option value="article">Article</option>
            </select>
          </label>
          {#if startingPoint === "topic"}
            <label>
              <span>Topic</span>
              <textarea bind:value={topic} rows="6" placeholder="What the video should argue, and for whom" required></textarea>
            </label>
          {:else}
            <label>
              <span>Paste Article</span>
              <textarea bind:value={article} rows="6" disabled={!!articleFiles?.length} required={!articleFiles?.length}></textarea>
            </label>
            <label>
              <span>Or choose a Markdown file</span>
              <input type="file" accept=".md,.markdown,text/markdown" bind:files={articleFiles} disabled={working} />
            </label>
            {#if articleFiles?.length}
              <button type="button" disabled={working} onclick={() => (articleFiles = new DataTransfer().files)}>Clear file</button>
            {/if}
            <label>
              <span>How to use the Article</span>
              <select bind:value={articleImport} disabled={working} required>
                <option value="" disabled>Choose an import option</option>
                <option value="use-as-is">Use as is</option>
                <option value="adapt-first">Adapt first</option>
              </select>
            </label>
            {#if articleImport === "use-as-is"}
              <p class="muted">Approve this version and start the Narration.</p>
            {:else if articleImport === "adapt-first"}
              <p class="muted">Review the adapted Article before the agent writes the Narration.</p>
            {/if}
          {/if}
          <label>
            <span>Title <span class="muted">(optional)</span></span>
            <input bind:value={title} maxlength="120" />
          </label>
          <button type="submit" class="primary" disabled={working || (startingPoint === "topic" ? !topic.trim() : !articleImport || (!article.trim() && !articleFiles?.length))}>Start Production</button>
        </form>

        <form
          class="card"
          onsubmit={(event) => {
            event.preventDefault();
            void openFolder(openPath);
          }}
        >
          <h2>Open an existing folder</h2>
          <p class="muted">A folder you started elsewhere, for example with Claude Code or Codex. Its files stay as they are.</p>
          <label>
            <span>Folder path</span>
            <input bind:value={openPath} placeholder="/Users/you/Movies/my-video" required />
          </label>
          <button type="submit" disabled={working || !openPath.trim()}><FolderOpen size={15} />Open</button>
        </form>

        <section class="card root">
          <h2>Productions folder</h2>
          {#if editingRoot}
            <form
              onsubmit={(event) => {
                event.preventDefault();
                void saveRoot();
              }}
            >
              <input bind:value={rootDraft} aria-label="Productions folder" required />
              <button type="submit" disabled={working}>Save</button>
              <button type="button" onclick={() => (editingRoot = false)}>Cancel</button>
            </form>
            <p class="muted">New Productions are created here. Existing ones stay where they are.</p>
          {:else}
            <p><code>{rootFolder}</code></p>
            <button
              type="button"
              onclick={() => {
                rootDraft = rootFolder;
                editingRoot = true;
              }}>Change</button
            >
          {/if}
        </section>
      </div>
    {:else if selected}
      <header class="head">
        <div class="title-line">
          <h1>{selected.title}</h1>
          {#if selected.conversationId && catalog}
            <ReviewPanel productionId={selected.id} artifacts={catalog.artifacts} current={artifact} {drafts} onchange={reviewChanged} />
          {/if}
          <button type="button" class="agent-toggle" onclick={() => (agentOpen = true)} aria-expanded={agentOpen}>
            <MessageSquare size={14} />Agent
          </button>
        </div>
        <p class="muted folder"><code>{selected.folder}</code></p>
      </header>
      <section class="body">
        {#if !selected.conversationId}
          <div class="notice">
            <p>This Production was found again in its folder. Open it to start a new conversation that reads where it stands.</p>
            <button type="button" class="primary" disabled={working} onclick={() => openFolder(selected.folder)}>Open with the agent</button>
          </div>
        {:else if !catalog}
          <p class="muted">Loading the Artifacts…</p>
        {:else}
          <div class="workspace">
            <div class="side">
              <Inbox {requests} artifacts={catalog.artifacts} onselect={(id) => (artifactId = id)} />
              <ArtifactList {catalog} selected={artifactId} onselect={(id) => (artifactId = id)} />
            </div>
            {#if artifact}
              <ArtifactView
                productionId={selected.id}
                {artifact}
                drafts={drafts.filter((d) => d.artifactId === artifact.id)}
                onreviewchange={reviewChanged}
              />
            {:else}
              <p class="muted">The Artifacts the agent writes appear here as it writes them.</p>
            {/if}
          </div>
        {/if}
      </section>
    {/if}
  </main>

  {#if selected?.conversationId}
    <div class="agent-slot" class:open={agentOpen}>
      <button type="button" class="agent-close" onclick={() => (agentOpen = false)} aria-label="Hide the agent"><X size={16} /></button>
      {#key selected.conversationId}
        <AgentPanel conversationId={selected.conversationId} name="Agent" {onactivity} />
      {/key}
    </div>
  {/if}
</div>

<style>
  .production-shell {
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr);
    height: 100dvh;
  }
  .production-shell.with-agent {
    grid-template-columns: 232px minmax(0, 1fr) minmax(300px, 360px);
  }
  .rail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--sidebar);
    border-right: 1px solid var(--border);
  }
  .rail-head {
    height: 56px;
    display: flex;
    align-items: center;
    padding: 0 16px;
  }
  .rail-modes {
    padding: 0 10px 10px;
  }
  .new {
    margin: 0 10px 8px;
    justify-content: flex-start !important;
  }
  .list {
    flex: 1;
    overflow: auto;
    padding: 0 8px;
  }
  .list p {
    padding: 8px;
  }
  .list a {
    display: grid;
    gap: 2px;
    padding: 8px 10px;
    border-radius: 8px;
    color: var(--text);
    text-decoration: none;
  }
  .list a span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .list a:hover,
  .list a.active {
    background: #efefec;
  }
  .rail-foot {
    border-top: 1px solid var(--border);
    padding: 8px;
  }
  .rail-foot a {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    color: var(--muted);
    text-decoration: none;
    border-radius: 8px;
  }
  .rail-foot a:hover {
    background: #efefec;
  }
  main {
    min-width: 0;
    min-height: 0;
    overflow: auto;
  }
  .page-error {
    margin: 12px 24px 0;
  }
  .start {
    display: grid;
    gap: 16px;
    max-width: 640px;
    padding: 32px 24px 48px;
  }
  h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  .card {
    display: grid;
    gap: 12px;
    padding: 18px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
  }
  .card p {
    margin: 0;
  }
  label {
    display: grid;
    gap: 6px;
    font-size: 13px;
  }
  textarea,
  input,
  select {
    width: 100%;
    box-sizing: border-box;
  }
  .card button {
    justify-self: start;
    gap: 6px;
  }
  .root form {
    display: flex;
    gap: 8px;
  }
  .root code,
  .folder code {
    word-break: break-all;
  }
  .head {
    display: grid;
    gap: 4px;
    padding: 16px 24px 12px;
    border-bottom: 1px solid var(--border);
  }
  .title-line {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .side {
    display: grid;
    gap: 14px;
    align-content: start;
    min-width: 0;
  }
  .title-line h1 {
    flex: 1;
    min-width: 0;
  }
  .folder {
    margin: 0;
    font-size: 12px;
  }
  .body {
    padding: 20px 24px 48px;
  }
  .workspace {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
  .notice {
    display: grid;
    gap: 12px;
    justify-items: start;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
  }
  .notice p {
    margin: 0;
  }
  .agent-slot {
    display: contents;
  }
  .agent-toggle,
  .agent-close {
    display: none !important;
  }
  /* Narrow windows: the agent becomes a drawer. */
  @media (max-width: 1000px) {
    .production-shell.with-agent {
      grid-template-columns: 200px minmax(0, 1fr);
    }
    .agent-toggle {
      display: inline-flex !important;
      margin-left: auto;
      gap: 6px;
    }
    .agent-slot {
      display: none;
      position: fixed;
      inset: 0 0 0 auto;
      width: min(380px, 100vw);
      z-index: 20;
      box-shadow: -12px 0 32px rgb(0 0 0 / 0.16);
    }
    .agent-slot.open {
      display: block;
    }
    .agent-close {
      display: inline-flex !important;
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 1;
      width: 30px;
      min-height: 30px !important;
      padding: 0 !important;
      align-items: center;
      justify-content: center;
    }
  }
  @media (max-width: 640px) {
    .production-shell,
    .production-shell.with-agent {
      grid-template-columns: minmax(0, 1fr);
    }
    .rail {
      display: none;
    }
  }
</style>
