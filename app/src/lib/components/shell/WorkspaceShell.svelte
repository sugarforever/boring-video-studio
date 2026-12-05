<script lang="ts">
  // The frame of a mode that works on one item at a time with an agent (a
  // 剪辑仔 project, a Production): a rail with the modes, a New button and the
  // items, the page's own content, and the agent beside it, or in a drawer in
  // narrow windows. Pages place their own button that opens the drawer, with
  // the class `agent-toggle`; it shows only when the agent is a drawer.
  import type { Snippet } from "svelte";
  import { base } from "$app/paths";
  import { Plus, Settings, X } from "@lucide/svelte";
  import ModeSwitcher from "./ModeSwitcher.svelte";
  import AgentPanel from "$lib/components/agent/AgentPanel.svelte";
  import type { ConversationSnapshot } from "$lib/contracts";

  let {
    newLabel,
    onnew,
    listLabel,
    emptyText,
    loading,
    items,
    selectedId,
    hrefFor,
    onselect,
    agent,
    agentOpen = $bindable(false),
    container,
    children,
  }: {
    newLabel: string;
    onnew: () => void;
    /** The item list's accessible name. */
    listLabel: string;
    /** Shown when there are no items yet. */
    emptyText: string;
    loading: boolean;
    items: { id: string; title: string; createdAt: string }[];
    selectedId?: string;
    hrefFor: (id: string) => string;
    onselect: (id: string) => void;
    /** The selected item's agent, when it has one. */
    agent?: { conversationId: string; name: string; closeLabel: string; onactivity: (snapshot: ConversationSnapshot) => void };
    /** Whether the agent drawer is open in a narrow window. */
    agentOpen?: boolean;
    /** A CSS container for the main area, so its panels lay out by the width they get. */
    container?: string;
    children: Snippet;
  } = $props();
</script>

<div class="workspace" class:with-agent={!!agent}>
  <aside class="rail">
    <div class="rail-head">
      <a href="/" class="brand">
        <img src={`${base}/studio.svg`} alt="" width="26" height="26" />
        <span>Boring Video<span class="brand-subtitle">STUDIO</span></span>
      </a>
    </div>
    <div class="rail-modes"><ModeSwitcher /></div>
    <button type="button" class="new" onclick={onnew} aria-pressed={!selectedId}><Plus size={15} />{newLabel}</button>
    <nav aria-label={listLabel} class="list">
      {#if loading}<p class="muted">Loading…</p>{:else if !items.length}<p class="muted">{emptyText}</p>{/if}
      {#each items as item (item.id)}
        <a
          href={hrefFor(item.id)}
          class:active={item.id === selectedId}
          aria-current={item.id === selectedId ? "page" : undefined}
          onclick={(event) => {
            event.preventDefault();
            onselect(item.id);
          }}
        >
          <span>{item.title}</span>
          <span class="muted">{new Date(item.createdAt).toLocaleDateString()}</span>
        </a>
      {/each}
    </nav>
    <div class="rail-foot"><a href="/settings/providers"><Settings size={15} />Models & sign-in</a></div>
  </aside>

  <main style:container>
    {@render children()}
  </main>

  {#if agent}
    <div class="agent-slot" class:open={agentOpen}>
      <button type="button" class="agent-close" onclick={() => (agentOpen = false)} aria-label={agent.closeLabel}><X size={16} /></button>
      {#key agent.conversationId}
        <AgentPanel conversationId={agent.conversationId} name={agent.name} onactivity={agent.onactivity} />
      {/key}
    </div>
  {/if}
</div>

<style>
  .workspace {
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr);
    height: 100dvh;
  }
  .workspace.with-agent {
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
    justify-content: flex-start;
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
  .agent-slot {
    display: contents;
  }
  .agent-close,
  .workspace :global(.agent-toggle) {
    display: none;
  }
  @media (max-width: 1100px) {
    .workspace.with-agent {
      grid-template-columns: 200px minmax(0, 1fr) 300px;
    }
  }
  /* Narrow windows: the agent becomes a drawer. */
  @media (max-width: 1000px) {
    .workspace.with-agent {
      grid-template-columns: 200px minmax(0, 1fr);
    }
    .workspace :global(.agent-toggle) {
      display: inline-flex;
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
      display: inline-flex;
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 1;
      width: 30px;
      min-height: 30px;
      padding: 0;
      align-items: center;
      justify-content: center;
    }
  }
  @media (max-width: 640px) {
    .workspace,
    .workspace.with-agent {
      grid-template-columns: minmax(0, 1fr);
    }
    .rail {
      display: none;
    }
  }
</style>
