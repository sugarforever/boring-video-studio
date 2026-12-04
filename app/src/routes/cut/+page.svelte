<script lang="ts">
  // 剪辑仔 mode: cut existing footage into a narrated explainer with the
  // video-cut skill. The agent edits in its own workspace; this page shows what
  // it builds, natively — the theme, each scene and each export — from the
  // project's cut-project.json, and sends the user's reviews back to it.
  import { onMount } from "svelte";
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import { base } from "$app/paths";
  import { Plus, Settings, CircleCheck, TriangleAlert, Play, MessageSquare, X } from "@lucide/svelte";
  import ModeSwitcher from "$lib/components/shell/ModeSwitcher.svelte";
  import CutIntake from "$lib/components/cut/CutIntake.svelte";
  import ThemePanel from "$lib/components/cut/ThemePanel.svelte";
  import ScenesPanel from "$lib/components/cut/ScenesPanel.svelte";
  import VideoPanel from "$lib/components/cut/VideoPanel.svelte";
  import AgentPanel from "$lib/components/agent/AgentPanel.svelte";
  import { api } from "$lib/client";
  import { STAGES, type AspectRatio, type CutSessionDetail, type CutSessionSummary } from "$lib/cut/manifest";
  import type { ConversationSnapshot } from "$lib/contracts";

  type Tab = "theme" | "scenes" | "video";
  const TABS: { id: Tab; label: string; hint: string }[] = [
    { id: "theme", label: "Theme", hint: "主题" },
    { id: "scenes", label: "Scenes", hint: "场景" },
    { id: "video", label: "Video", hint: "成片" },
  ];
  const STEPS = STAGES.filter((stage) => stage !== "intake");
  const STEP_LABELS: Record<string, string> = {
    sources: "Sources",
    plan: "Plan",
    build: "Build",
    review: "Review",
    export: "Export",
    delivered: "Delivered",
  };

  let projects = $state<CutSessionSummary[]>([]);
  let selectedId = $state<string>();
  let detail = $state<CutSessionDetail>();
  let tab = $state<Tab>("theme");
  let selectedScene = $state<string>();
  let error = $state("");
  let loading = $state(true);
  let agentBusy = $state(false);
  /** In a narrow window the assistant is a drawer. */
  let agentOpen = $state(false);
  let generation = 0;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;

  const project = $derived(detail?.project);
  const errors = $derived(detail?.issues.filter((issue) => issue.level === "error") ?? []);
  const warnings = $derived(detail?.issues.filter((issue) => issue.level === "warning") ?? []);
  const stageIndex = $derived(project ? STEPS.indexOf(project.stage as (typeof STEPS)[number]) : -1);

  const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");
  function fileUrl(path: string) {
    return `${base}/api/cut/sessions/${detail?.id}/files/${encodePath(path)}?rev=${detail?.previewRevision}`;
  }
  const previewSrc = $derived(project?.composition && detail ? fileUrl(project.composition.entry) : undefined);

  function syncUrl() {
    const url = new URL(page.url);
    if (selectedId) url.searchParams.set("project", selectedId);
    else url.searchParams.delete("project");
    if (selectedId && tab !== "theme") url.searchParams.set("tab", tab);
    else url.searchParams.delete("tab");
    replaceState(url, {});
  }

  async function loadList() {
    projects = await api("/api/cut/sessions");
  }

  async function refresh() {
    const id = selectedId;
    const own = generation;
    if (!id) return;
    try {
      const next: CutSessionDetail = await api(`/api/cut/sessions/${id}`);
      if (own !== generation || id !== selectedId) return;
      detail = next;
      error = "";
    } catch (e) {
      if (own === generation) error = (e as Error).message;
    }
  }

  // Refresh soon after the agent moves; poll while it works, slowly otherwise.
  function scheduleRefresh(delay: number) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      await refresh();
      scheduleRefresh(agentBusy ? 3000 : 12000);
    }, delay);
  }

  async function open(id: string | undefined) {
    generation++;
    selectedId = id;
    detail = undefined;
    selectedScene = undefined;
    agentBusy = false;
    syncUrl();
    if (id) {
      await refresh();
      scheduleRefresh(3000);
    } else clearTimeout(refreshTimer);
  }

  async function create(input: { title: string; brief: string; aspectRatio: AspectRatio; length: string; sources: string[] }) {
    const created: CutSessionDetail = await api("/api/cut/sessions", input);
    await loadList();
    await open(created.id);
    detail = created;
  }

  async function act(body: Record<string, unknown>) {
    if (!selectedId) return;
    detail = await api(`/api/cut/sessions/${selectedId}`, body);
  }

  function onactivity(snapshot: ConversationSnapshot) {
    const busy = snapshot.status === "running" || snapshot.status === "cancelling";
    const finished = agentBusy && !busy;
    agentBusy = busy;
    scheduleRefresh(finished ? 100 : 700);
  }

  async function askToFix() {
    if (!detail || !detail.issues.length) return;
    const list = detail.issues.map((issue) => `- ${issue.level}: ${issue.message}`).join("\n");
    await api(`/api/conversations/${detail.conversationId}/messages`, {
      requestId: crypto.randomUUID(),
      content: `[剪辑仔] The app found these problems in ./cut/cut-project.json and the project it describes:\n${list}\n\nFix them, then run cut_project.py sync and check.`,
    });
  }

  onMount(() => {
    const initialTab = page.url.searchParams.get("tab");
    if (initialTab === "scenes" || initialTab === "video") tab = initialTab;
    void (async () => {
      try {
        await loadList();
        const wanted = page.url.searchParams.get("project");
        const id = projects.find((p) => p.id === wanted)?.id;
        if (id) await open(id);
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

<svelte:head><title>剪辑仔 · Boring Video Studio</title></svelte:head>

<div class="cut-shell" class:with-agent={!!detail}>
  <aside class="rail">
    <div class="rail-head">
      <a href="/" class="brand">
        <img src={`${base}/studio.svg`} alt="" width="26" height="26" />
        <span>Boring Video<span class="brand-subtitle">STUDIO</span></span>
      </a>
    </div>
    <div class="rail-modes"><ModeSwitcher /></div>
    <button type="button" class="new" onclick={() => open(undefined)} aria-pressed={!selectedId}><Plus size={15} />New cut</button>
    <nav aria-label="Cut projects" class="projects">
      {#if loading}<p class="muted">Loading…</p>{:else if !projects.length}<p class="muted">Your cuts appear here.</p>{/if}
      {#each [...projects].reverse() as item (item.id)}
        <a
          href={`?project=${item.id}`}
          class:active={item.id === selectedId}
          aria-current={item.id === selectedId ? "page" : undefined}
          onclick={(event) => {
            event.preventDefault();
            void open(item.id);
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
      <CutIntake oncreate={create} disabled={loading} />
    {:else if !detail}
      <p class="muted pad">Loading the project…</p>
    {:else}
      <header class="project-head">
        <div class="title-line">
          <h1>{project?.title ?? detail.title}</h1>
          {#if errors.length || warnings.length}
            <details class="conformance">
              <summary class:bad={errors.length}>
                <TriangleAlert size={14} />{errors.length ? `${errors.length} record ${errors.length === 1 ? "error" : "errors"}` : `${warnings.length} ${warnings.length === 1 ? "note" : "notes"}`}
              </summary>
              <div class="conformance-body">
                <p class="muted">Differences between <code>cut-project.json</code> and the files it describes. Previews may not match the cut until they are fixed.</p>
                <ul>{#each detail.issues as issue}<li class={issue.level}>{issue.message}</li>{/each}</ul>
                <button type="button" onclick={askToFix}>Ask 剪辑仔 to fix</button>
              </div>
            </details>
          {:else if project}
            <span class="conforms"><CircleCheck size={14} />Record conforms</span>
          {/if}
        </div>
        <ol class="stages" aria-label="Stage">
          {#each STEPS as step, index (step)}
            <li class:done={index < stageIndex} class:current={index === stageIndex}>{STEP_LABELS[step]}</li>
          {/each}
        </ol>
        <div class="head-actions">
          <div class="tabs" role="tablist" aria-label="Previews">
            {#each TABS as item (item.id)}
              <button
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                class:active={tab === item.id}
                onclick={() => {
                  tab = item.id;
                  syncUrl();
                }}
              >
                {item.label}<span class="hint">{item.hint}</span>
                {#if item.id === "scenes" && project?.scenes.length}<span class="count">{project.scenes.length}</span>{/if}
                {#if item.id === "video" && project?.exports.length}<span class="count">{project.exports.length}</span>{/if}
              </button>
            {/each}
          </div>
          <div class="head-buttons">
          <button type="button" class="agent-toggle" onclick={() => (agentOpen = true)} aria-expanded={agentOpen} title="Show 剪辑仔">
            <MessageSquare size={14} />剪辑仔{#if agentBusy}<span class="busy-dot" aria-label="working"></span>{/if}
          </button>
          <button type="button" class="continue" onclick={() => act({ op: "continue" })} disabled={agentBusy} title="Ask 剪辑仔 to continue to the next stage">
            <Play size={14} />Continue
          </button>
          </div>
        </div>
      </header>

      <section class="tab-body" role="tabpanel">
        {#if !project}
          <div class="notice">
            <strong>No readable project record yet.</strong>
            <p>{detail.issues[0]?.message ?? "cut-project.json is missing"}. 剪辑仔 creates and updates it as it works.</p>
          </div>
        {:else if tab === "theme"}
          <ThemePanel
            {detail}
            {fileUrl}
            {previewSrc}
            onscene={(id) => {
              selectedScene = id;
              tab = "scenes";
              syncUrl();
            }}
          />
        {:else if tab === "scenes"}
          <ScenesPanel
            {detail}
            bind:selected={selectedScene}
            {previewSrc}
            {fileUrl}
            onreview={(sceneId, decision, notes) => act({ op: "review", sceneId, decision, notes })}
          />
        {:else}
          <VideoPanel {detail} {fileUrl} {agentBusy} onexport={(kind) => act({ op: "export", kind })} />
        {/if}
      </section>
    {/if}
  </main>

  {#if detail}
    <div class="agent-slot" class:open={agentOpen}>
      <button type="button" class="agent-close" onclick={() => (agentOpen = false)} aria-label="Hide 剪辑仔"><X size={16} /></button>
      {#key detail.conversationId}
        <AgentPanel conversationId={detail.conversationId} {onactivity} />
      {/key}
    </div>
  {/if}
</div>

<style>
  .cut-shell {
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr);
    height: 100dvh;
  }
  .cut-shell.with-agent {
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
  .projects {
    flex: 1;
    overflow: auto;
    padding: 0 8px;
  }
  .projects p {
    padding: 8px;
  }
  .projects a {
    display: grid;
    gap: 2px;
    padding: 8px 10px;
    border-radius: 8px;
    color: var(--text);
    text-decoration: none;
  }
  .projects a span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .projects a:hover,
  .projects a.active {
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
    /* Panels lay out by the width they get, not the window's. */
    container: cut-main / inline-size;
  }
  .agent-slot {
    display: contents;
  }
  .head-buttons {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
  .agent-toggle,
  .agent-close {
    display: none !important;
  }
  .busy-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }
  .pad {
    padding: 24px;
  }
  .page-error {
    margin: 12px 24px 0;
  }
  .project-head {
    position: sticky;
    top: 0;
    z-index: 2;
    display: grid;
    gap: 10px;
    padding: 14px 24px 0;
    background: var(--canvas);
    border-bottom: 1px solid var(--border);
  }
  .title-line {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 18px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .conforms {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--success);
    white-space: nowrap;
  }
  .conformance {
    position: relative;
    font-size: 12px;
  }
  .conformance summary {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    color: var(--warning);
    white-space: nowrap;
    list-style: none;
  }
  .conformance summary.bad {
    color: var(--destructive);
  }
  .conformance-body {
    position: absolute;
    top: 24px;
    left: 0;
    width: min(520px, 70vw);
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: white;
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.12);
    z-index: 5;
  }
  .conformance-body ul {
    margin: 8px 0;
    padding-left: 18px;
    display: grid;
    gap: 4px;
  }
  .conformance-body li.error {
    color: var(--destructive);
    background: none;
    padding: 0;
  }
  .conformance-body li.warning {
    color: var(--warning);
  }
  .stages {
    display: flex;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 11.5px;
    color: var(--muted);
  }
  .stages li {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .stages li + li::before {
    content: "→";
    opacity: 0.4;
    margin-right: 2px;
  }
  .stages li.done {
    color: var(--success);
  }
  .stages li.current {
    color: var(--text);
    font-weight: 600;
  }
  .head-actions {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px;
  }
  .tabs {
    display: flex;
    gap: 4px;
  }
  .tabs button {
    border: 0 !important;
    border-bottom: 2px solid transparent !important;
    border-radius: 0 !important;
    background: none !important;
    padding: 8px 10px !important;
    color: var(--muted) !important;
    gap: 6px !important;
  }
  .tabs button.active {
    color: var(--text) !important;
    border-bottom-color: var(--text) !important;
  }
  .hint {
    font-size: 11px;
    opacity: 0.7;
  }
  .count {
    font-size: 11px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--inset);
  }
  .continue,
  .agent-toggle {
    gap: 6px;
    align-items: center;
    margin-bottom: 6px;
    min-height: 30px !important;
    padding: 4px 12px !important;
    font-size: 12.5px;
  }
  .continue:disabled {
    opacity: 0.45;
  }
  .tab-body {
    padding: 20px 24px 48px;
  }
  @media (max-width: 1100px) {
    .cut-shell.with-agent {
      grid-template-columns: 200px minmax(0, 1fr) 300px;
    }
  }
  /* Narrow windows: the assistant becomes a drawer over the preview. */
  @media (max-width: 1000px) {
    .cut-shell.with-agent {
      grid-template-columns: 200px minmax(0, 1fr);
    }
    .agent-toggle {
      display: inline-flex !important;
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
    .cut-shell,
    .cut-shell.with-agent {
      grid-template-columns: minmax(0, 1fr);
    }
    .rail {
      display: none;
    }
  }
</style>
