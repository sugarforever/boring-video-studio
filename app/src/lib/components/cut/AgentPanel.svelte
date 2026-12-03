<script lang="ts">
  // The conversation with the agent behind a 剪辑仔 project or a Production. It reuses
  // the chat's turn rendering and model selection, streams the run live, and
  // tells the page whenever the run moves so previews refresh.
  import MarkdownIt from "markdown-it";
  import { ArrowUp, Square, LoaderCircle } from "@lucide/svelte";
  import ConversationTurn from "$lib/components/ConversationTurn.svelte";
  import ModelSelector from "$lib/components/ModelSelector.svelte";
  import { conversationTurns } from "$lib/tool-activity";
  import { api } from "$lib/client";
  import type { ConversationSnapshot, PublicProvider, ProviderSelection } from "$lib/contracts";

  let {
    conversationId,
    onactivity,
    name = "剪辑仔",
  }: {
    conversationId: string;
    onactivity?: (snapshot: ConversationSnapshot) => void;
    /** What the user calls this agent in the panel. */
    name?: string;
  } = $props();

  let snapshot = $state<ConversationSnapshot>();
  let providers = $state<PublicProvider[]>([]);
  let catalog = $state<{ id: string; models: { id: string; name: string }[] }[]>([]);
  let draft = $state("");
  let sending = $state(false);
  let error = $state("");
  let connected = $state(false);
  let transcript = $state<HTMLDivElement>();

  const md = new MarkdownIt({ html: false, linkify: false });
  md.renderer.rules.image = (tokens, idx) => md.utils.escapeHtml(tokens[idx].content);
  // Only web links stay clickable; anything else renders as text.
  function render(content: string) {
    const tokens = md.parse(content, {});
    for (const token of tokens) {
      if (!token.children) continue;
      const drop = new Set<number>();
      token.children.forEach((child, index) => {
        if (child.type !== "link_open") return;
        if (/^https?:\/\//i.test(String(child.attrGet("href") ?? ""))) {
          child.attrSet("rel", "noopener noreferrer");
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

  const busy = $derived(snapshot?.status === "running" || snapshot?.status === "cancelling");
  const turns = $derived(
    conversationTurns(snapshot?.entries.filter((entry) => entry.content || entry.kind === "tool") ?? [], busy),
  );
  const noSources = new Set<string>();

  $effect(() => {
    const id = conversationId;
    let closed = false;
    let stream: EventSource | undefined;
    snapshot = undefined;
    error = "";
    connected = false;
    void (async () => {
      try {
        const [next, settings] = await Promise.all([api(`/api/conversations/${id}`), api("/api/settings")]);
        if (closed) return;
        snapshot = next;
        providers = settings.providers;
        catalog = settings.catalog;
        onactivity?.(next);
        stream = new EventSource(`/api/conversations/${id}/events`);
        stream.onopen = () => (connected = true);
        stream.onerror = () => (connected = false);
        stream.onmessage = (event) => {
          if (closed) return;
          snapshot = JSON.parse(event.data).snapshot;
          if (snapshot) onactivity?.(snapshot);
        };
      } catch (e) {
        if (!closed) error = (e as Error).message;
      }
    })();
    return () => {
      closed = true;
      stream?.close();
    };
  });

  // Keep the newest activity in view.
  $effect(() => {
    void turns.length;
    void snapshot?.revision;
    const element = transcript;
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 160)
      queueMicrotask(() => element.scrollTo({ top: element.scrollHeight }));
  });

  async function send(event: SubmitEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || sending) return;
    sending = true;
    error = "";
    try {
      await api(`/api/conversations/${conversationId}/messages`, { content, requestId: crypto.randomUUID() });
      if (draft.trim() === content) draft = "";
    } catch (e) {
      error = (e as Error).message;
    } finally {
      sending = false;
    }
  }

  async function stop() {
    try {
      await api(`/api/conversations/${conversationId}/stop`, {});
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function selectModel(selection: ProviderSelection) {
    snapshot = await api(`/api/conversations/${conversationId}`, selection, "PATCH");
  }
</script>

<aside class="agent" aria-label={`${name} assistant`}>
  <header>
    <div>
      <strong>{name}</strong>
      <span class="state" class:live={busy}>
        {#if busy}<LoaderCircle size={12} class="animate-spin" />{snapshot?.status === "cancelling" ? "Stopping" : "Working"}{:else}Idle{/if}
      </span>
    </div>
    {#if snapshot?.selection}
      <ModelSelector {providers} {catalog} selection={snapshot.selection} onselect={selectModel} />
    {/if}
  </header>
  {#if snapshot && !connected}<p class="line muted" role="status">Reconnecting — saved messages are kept</p>{/if}
  {#if snapshot?.status === "failed"}
    <p class="error" role="status">The last run failed. Check the model and its sign-in in <a href="/settings/providers">Settings</a>, then send a message.</p>
  {:else if snapshot?.status === "interrupted"}
    <p class="notice" role="status">The last run was interrupted. Send a message to continue.</p>
  {/if}
  <div class="transcript" bind:this={transcript} role="log" aria-label={`${name} conversation`}>
    {#if !snapshot && !error}<p class="muted">Loading…</p>{/if}
    {#each turns as turn (turn.id)}
      <ConversationTurn {turn} render={(content) => render(content)} validSources={noSources} />
    {/each}
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <form class="compose" onsubmit={send}>
    <label class="sr-only" for="cut-message">Message {name}</label>
    <textarea
      id="cut-message"
      rows="2"
      bind:value={draft}
      placeholder={busy ? `Queue a note for ${name}…` : `Ask ${name} to change something…`}
      onkeydown={(event) => {
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) {
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }
      }}
    ></textarea>
    <div class="compose-actions">
      {#if busy}<button type="button" class="icon" aria-label="Stop" title="Stop" onclick={stop} disabled={snapshot?.status === "cancelling"}><Square size={12} fill="currentColor" /></button>{/if}
      <button type="submit" class="icon primary" aria-label="Send" title="Send (⌘/Ctrl+Enter)" disabled={sending || !draft.trim()}><ArrowUp size={16} /></button>
    </div>
  </form>
</aside>

<style>
  .agent {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    border-left: 1px solid var(--border);
    background: var(--sidebar);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 56px;
    padding: 8px 12px 8px 16px;
    border-bottom: 1px solid var(--border);
  }
  header > div {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: var(--muted);
  }
  .state.live {
    color: var(--accent);
  }
  .line {
    margin: 0;
    padding: 6px 16px;
  }
  .agent > .error,
  .agent > .notice {
    margin: 8px 12px 0;
  }
  .transcript {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 12px 16px;
    font-size: 13px;
  }
  .compose {
    padding: 10px 12px 12px;
    border-top: 1px solid var(--border);
    display: grid;
    gap: 6px;
  }
  textarea {
    width: 100%;
    resize: vertical;
    min-height: 56px;
    border: 1px solid var(--input);
    border-radius: 8px;
    padding: 8px 10px;
    background: white;
    font-size: 13px;
  }
  .compose-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .icon {
    min-height: 32px !important;
    width: 32px;
    padding: 0 !important;
  }
  .primary {
    background: var(--primary) !important;
    color: white !important;
    border-color: var(--primary) !important;
  }
  .primary:disabled {
    opacity: 0.4;
  }
</style>
