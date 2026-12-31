<script lang="ts">
  // The conversation with the agent behind a 剪辑仔 project or a Production. It reuses
  // the chat's turn rendering and model selection, streams the run live, and
  // tells the page whenever the run moves so previews refresh.
  import { renderMarkdown } from "$lib/markdown";
  import { ArrowUp, Square, LoaderCircle } from "@lucide/svelte";
  import ConversationTurn from "$lib/components/ConversationTurn.svelte";
  import ModelSelector from "$lib/components/ModelSelector.svelte";
  import { conversationTurns } from "$lib/tool-activity";
  import { api } from "$lib/client";
  import { ConversationStream } from "$lib/conversation.svelte";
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

  let providers = $state<PublicProvider[]>([]);
  let catalog = $state<{ id: string; models: { id: string; name: string }[] }[]>([]);
  let draft = $state("");
  let sending = $state(false);
  let error = $state("");
  let transcript = $state<HTMLDivElement>();

  let conversation = $state<ConversationStream>();
  const snapshot = $derived(conversation?.snapshot);
  const connected = $derived(conversation?.connection === "connected");
  const busy = $derived(!!conversation?.busy);
  const turns = $derived(
    conversationTurns(snapshot?.entries.filter((entry) => entry.content || entry.kind === "tool") ?? [], busy),
  );
  const noSources = new Set<string>();

  // Pages pass a fresh agent object on every refresh; only a different id may
  // reconnect, or each reconnect reads as activity and refreshes the page again.
  const id = $derived(conversationId);
  $effect(() => {
    const stream = new ConversationStream(id, { onsnapshot: (next) => onactivity?.(next) });
    conversation = stream;
    error = "";
    void Promise.all([stream.connect(), api<{ providers: PublicProvider[]; catalog: typeof catalog }>("/api/settings")])
      .then(([, settings]) => {
        if (stream.closed) return;
        providers = settings.providers.filter((p) => p.capabilities.includes("chat"));
        catalog = settings.catalog;
      })
      .catch((e) => {
        if (!stream.closed) error = (e as Error).message;
      });
    return () => stream.close();
  });

  // Keep the newest activity in view.
  $effect(() => {
    void turns.length;
    void snapshot?.revision;
    const element = transcript;
    if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 160)
      queueMicrotask(() => element.scrollTo({ top: element.scrollHeight }));
  });

  /** The server refused the last send because the provider cannot sign in. */
  const SIGN_IN_REFUSALS = new Set(["AUTH_REQUIRED", "AUTH_UNREACHABLE"]);
  let signInRefused = $state(false);

  async function send(event: SubmitEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || sending || !conversation) return;
    sending = true;
    error = "";
    signInRefused = false;
    try {
      await conversation.send(content);
      if (draft.trim() === content) draft = "";
    } catch (e) {
      error = (e as Error).message;
      signInRefused = SIGN_IN_REFUSALS.has((e as { code?: string }).code ?? "");
    } finally {
      sending = false;
    }
  }

  async function stop() {
    try {
      await conversation?.action("stop");
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /** The model picked since the last run failed; the next message runs on it. */
  let switchedAfterFailure = $state<string>();
  $effect(() => {
    if (snapshot?.status !== "failed") switchedAfterFailure = undefined;
  });

  async function selectModel(selection: ProviderSelection) {
    const failed = snapshot?.status === "failed";
    await conversation?.selectModel(selection);
    if (failed) switchedAfterFailure = selection.modelId;
    // A sign-in refusal was about the model just replaced.
    if (signInRefused) {
      signInRefused = false;
      error = "";
    }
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
  <!-- After a sign-in refusal, the refusal below says what to do; a retry would only be refused again. -->
  {#if snapshot?.status === "failed" && !signInRefused}
    {#if switchedAfterFailure}
      <p class="error" role="status">The last run failed. Switched to {switchedAfterFailure}. Send a message to try again.</p>
    {:else}
      <p class="error" role="status">The last run failed. Send a message to try again; if the model was the cause, pick another in the menu above first. This conversation keeps its own model: the default in <a href="/settings/providers">Settings</a> applies to new ones.</p>
    {/if}
  {:else if snapshot?.status === "interrupted"}
    <p class="notice" role="status">The last run was interrupted. Send a message to continue.</p>
  {/if}
  <div class="transcript" bind:this={transcript} role="log" aria-label={`${name} conversation`}>
    {#if !snapshot && !error}<p class="muted">Loading…</p>{/if}
    {#each turns as turn (turn.id)}
      <ConversationTurn {turn} render={(content) => renderMarkdown(content)} validSources={noSources} />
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
    min-height: 32px;
    width: 32px;
    padding: 0;
  }
  .primary {
    background: var(--primary);
    color: white;
    border-color: var(--primary);
  }
  .primary:disabled {
    opacity: 0.4;
  }
</style>
