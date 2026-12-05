<script lang="ts">
  import ConversationTurn from "$lib/components/ConversationTurn.svelte";
  import { conversationTurns } from "$lib/tool-activity";
  import ChatNavigation from "$lib/components/shell/ChatNavigation.svelte";
  import Button from "$lib/components/ui/button/button.svelte";
  import Textarea from "$lib/components/ui/textarea/textarea.svelte";
  import { SquarePen, ArrowUp, Square, LoaderCircle } from "@lucide/svelte";
  import AppIcon from "$lib/AppIcon.svelte";
  import ConversationSkills from "$lib/components/ConversationSkills.svelte";
  import ModelSelector from "$lib/components/ModelSelector.svelte";
  import { onMount, tick } from "svelte";
  import { goto, pushState, replaceState } from "$app/navigation";
  import { renderMarkdown } from "$lib/markdown";
  import { api } from "$lib/client";
  import { ConversationStream } from "$lib/conversation.svelte";
  import type { ConversationSnapshot, ProviderSelection, PublicProvider } from "$lib/contracts";

  type Settings = { providers: PublicProvider[]; catalog: typeof catalog; defaultProviderId?: string };
  let conversations = $state<{ id: string }[]>([]);
  let catalog = $state<{ id: string; models: { id: string; name: string }[] }[]>([]);
  let providers = $state<PublicProvider[]>([]);
  /** The conversation shown; a new one for each conversation opened. */
  let conversation = $state<ConversationStream>();
  let draft = $state("");
  let sending = $state(false);
  let error = $state("");
  let steering = $state("");
  let creating = $state(false);
  let loading = $state(true);
  let source = $state<any>();
  let validSources = $state(new Set<string>());
  let disposed = false;

  const current = $derived(conversation?.id ?? "");
  const snapshot = $derived(conversation?.snapshot);
  const busy = $derived(!!conversation?.busy);
  const connection = $derived(
    conversation?.connection === "connected"
      ? "Connected"
      : conversation?.connection === "reconnecting"
        ? "Reconnecting — confirmed messages are saved"
        : "Connecting",
  );
  const render = (content: string, allowed: Set<string>) => renderMarkdown(content, { allowedLinks: allowed });
  const configured = $derived(providers.some((provider) => provider.id !== "legacy" || provider.modelId !== "local"));
  const turns = $derived(conversationTurns(snapshot?.entries.filter((e) => e.content || e.kind === "tool") ?? [], busy));

  /** Whether `own` is still the conversation shown: answers for any other are dropped. */
  const active = (own: ConversationStream | undefined) => !disposed && own === conversation && !own?.closed;

  async function refresh() {
    const nextConversations = await api<{ id: string }[]>("/api/conversations");
    if (!disposed) conversations = nextConversations;
  }

  async function open(id: string, navigation: "push" | "replace" | "none" = "push") {
    if (disposed) return;
    const changed = current !== id;
    let own = conversation;
    if (changed || !own) {
      own?.close();
      own = conversation = new ConversationStream(id, { onsnapshot: () => void validateCitations() });
      source = undefined;
      validSources = new Set();
    }
    const url = `/?conversation=${encodeURIComponent(id)}`;
    if (navigation === "replace") replaceState(url, {});
    else if (navigation === "push" && changed) pushState(url, {});
    try {
      await own.connect();
    } catch (e) {
      if (active(own)) error = (e as Error).message;
    }
  }

  async function validateCitations() {
    const own = conversation;
    if (!own) return;
    const urls = [
      ...new Set((own.snapshot?.entries.map((e) => e.content).join("\n") ?? "").match(/\/sources\/[a-zA-Z0-9_-]+/g) ?? []),
    ];
    for (const url of urls) {
      if (!active(own)) return;
      if (validSources.has(url)) continue;
      try {
        await api(`/api${url}?conversationId=${encodeURIComponent(own.id)}`);
        if (!active(own)) return;
        validSources = new Set([...validSources, url]);
      } catch {
        /* Invalid citations stay inert. */
      }
    }
  }

  async function startCreation() {
    if (creating || loading) return;
    if (!configured) {
      await goto("/settings/providers/new");
      return;
    }
    creating = true;
    const own = conversation;
    error = "";
    try {
      const settings = await api<Settings>("/api/settings");
      if (disposed || conversation !== own) return;
      providers = settings.providers.filter((p) => p.capabilities.includes("chat"));
      catalog = settings.catalog;
      const provider = settings.providers.find((provider) => provider.id === settings.defaultProviderId);
      if (!provider?.modelId) throw new Error("Choose a default provider and model in Settings → Providers.");
      const c = await api<{ id: string }>("/api/conversations", {
        providerId: provider.id,
        modelId: provider.modelId,
        knowledgeBaseIds: [],
        mcpServerIds: [],
      });
      if (disposed || conversation !== own) return;
      await refresh();
      if (!disposed && conversation === own) {
        await open(c.id);
        await tick();
        document.getElementById("message")?.focus();
      }
    } catch (e) {
      if (!disposed && conversation === own) error = (e as Error).message;
    } finally {
      creating = false;
    }
  }

  async function selectModel(selection: ProviderSelection) {
    const own = conversation;
    if (!own) return;
    await own.selectModel(selection);
    const list = await api<{ id: string }[]>("/api/conversations");
    if (active(own)) conversations = list;
  }

  async function send(event: SubmitEvent) {
    event.preventDefault();
    const own = conversation;
    if (!own || sending || snapshot?.status === "cancelling" || snapshot?.mcpUncertainty || !draft.trim()) return;
    sending = true;
    const content = draft;
    error = "";
    try {
      await own.send(content);
      if (active(own) && draft === content) draft = "";
    } catch (e) {
      if (active(own)) error = (e as Error).message;
    } finally {
      sending = false;
    }
  }

  async function steer(submissionId: string) {
    const own = conversation;
    if (!own) return;
    steering = submissionId;
    error = "";
    try {
      await own.steer(submissionId);
    } catch (e) {
      if (active(own)) {
        error = (e as Error).message;
        await own.refresh().catch(() => {});
      }
    } finally {
      steering = "";
    }
  }

  async function action(name: "stop" | "acknowledge") {
    const own = conversation;
    try {
      await own?.action(name);
    } catch (e) {
      if (active(own)) error = (e as Error).message;
    }
  }

  async function clickCitation(event: MouseEvent) {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (href === "#" || href.startsWith("/sources/")) event.preventDefault();
    const own = conversation;
    if (own && validSources.has(href)) {
      try {
        const next = await api(`/api${href}?conversationId=${encodeURIComponent(own.id)}`);
        if (active(own)) source = next;
      } catch (e) {
        if (!active(own)) return;
        error = (e as Error).message;
        validSources = new Set([...validSources].filter((x) => x !== href));
      }
    }
  }

  onMount(() => {
    const offline = () => conversation?.pause();
    const online = () => {
      if (!disposed && current) void open(current, "none");
    };
    const navigateHistory = () => {
      const selected = new URLSearchParams(location.search).get("conversation");
      if (selected && selected !== current) void open(selected, "none");
      else if (!selected) {
        conversation?.close();
        conversation = undefined;
        source = undefined;
      }
    };
    window.addEventListener("popstate", navigateHistory);
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    void (async () => {
      const initial = conversation;
      try {
        await refresh();
        if (disposed || conversation !== initial) return;
        const settings = await api<Settings>("/api/settings");
        if (disposed || conversation !== initial) return;
        providers = settings.providers.filter((p) => p.capabilities.includes("chat"));
        catalog = settings.catalog;
        if (conversations.length) {
          const selected = new URLSearchParams(location.search).get("conversation");
          await open(conversations.find((c) => c.id === selected)?.id ?? conversations[conversations.length - 1].id, "replace");
        }
      } catch (e) {
        if (!disposed && conversation === initial) error = (e as Error).message;
      } finally {
        if (!disposed) loading = false;
      }
    })();
    return () => {
      disposed = true;
      conversation?.close();
      window.removeEventListener("popstate", navigateHistory);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  });
</script>

<svelte:head><title>Chat · Boring Video Studio</title></svelte:head>
<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") {
      source = undefined;
    }
  }}
/>
<div class="shell">
  <ChatNavigation
    {conversations}
    {current}
    onselect={(id) => {
      void open(id);
    }}
    onnew={startCreation}
    creating={creating || loading}
  />
  <main class="main">
    <header class="topbar">
      <h1 class="top-title">
        {current
          ? `Conversation ${conversations.findIndex((c) => c.id === current) + 1}`
          : "Boring Video Studio"}
      </h1>
      {#if snapshot}{#key current}<ConversationSkills conversationId={current} busy={busy || !!snapshot.queue?.length} />{/key}{/if}
      {#if snapshot?.selection}
        {#key current}<ModelSelector
            {providers}
            {catalog}
            selection={snapshot.selection}
            onselect={selectModel}
          />{/key}
      {/if}
      <Button
        variant="ghost"
        size="icon"
        class="mobile-new"
        aria-label="New conversation"
        title="New conversation"
        disabled={creating || loading}
        onclick={startCreation}><SquarePen size={18} /></Button
      >
    </header>
    {#if current && connection !== "Connected"}<p
        class="connection-line"
        role="status"
      >
        <LoaderCircle size={14} class="animate-spin" />{connection}
      </p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if snapshot}
      {#if snapshot.status === "failed"}
        <p class="error" role="status">
          Run failed. Check your provider authentication and model settings,
          then send a new message.
        </p>
      {:else if snapshot.status === "interrupted" && !snapshot.mcpUncertainty}
        <p class="notice" role="status">
          The previous run was interrupted. You can send a new message.
        </p>
      {/if}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
      <div
        class="transcript"
        onclick={clickCitation}
        role="log"
        aria-label="Conversation messages"
      >
        {#each turns as turn (turn.id)}
          <ConversationTurn {turn} {render} {validSources} />
        {/each}{#if !snapshot.entries.length}<div class="empty">
            <h1>What would you like to make?</h1>
            <p class="muted">
              Bring a topic, an article, or a script. Your video starts here.
            </p>
            <div class="starter-prompts">
              {#each ["$boring-video 帮我把一个想法做成视频，先和我讨论选题。", "$boring-video 我有一篇文章，想把它做成讲解视频。", "$setup-boring-video-skills 检查视频制作环境。"] as prompt}
                <button type="button" onclick={() => { draft = prompt; document.getElementById("message")?.focus(); }}>{prompt}</button>
              {/each}
            </div>
          </div>{/if}
      </div>
      {#if snapshot.mcpUncertainty}<div class="notice">
          <strong>An external action has an uncertain outcome.</strong>
          <p>{snapshot.mcpUncertainty}</p>
          <p>
            Check the external system before continuing. Acknowledging does not
            repeat the action.
          </p>
          <Button disabled={busy} onclick={() => action("acknowledge")}
            >I checked the outcome — acknowledge</Button
          >
        </div>{/if}
      <form class="composer-wrap" onsubmit={send}>
        {#if snapshot.queue?.length}
          <section class="message-queue" aria-label="Queued messages">
            <div class="queue-heading"><strong>Queued messages · {snapshot.queue.length}</strong>{#if !busy}<span>Paused — send a message to resume</span>{/if}</div>
            <ul>{#each snapshot.queue as message (message.id)}
              <li><p>{message.content}</p>
                {#if message.mode === "steer"}<span class="queue-status" role="status">Steering…</span>
                {:else}<Button type="button" variant="outline" size="sm" disabled={!busy || !!steering || snapshot.status === "cancelling" || !!snapshot.mcpUncertainty} onclick={() => steer(message.id)}>Steer</Button>{/if}
              </li>
            {/each}</ul>
            {#if !busy}<Button type="button" variant="outline" size="sm" onclick={() => action("stop")}>Clear queue</Button>{/if}
            <p class="queue-hint">Steer guides the next step. Stop clears the queue.</p>
          </section>
        {/if}
        {#if busy}<div class="composer-progress" role="status"><LoaderCircle size={14} class="animate-spin" aria-hidden="true" /><span>{snapshot.status === "cancelling" ? "Stopping…" : "Responding… You can queue another message."}</span></div>{/if}
        <div class="composer" class:working={busy}>
          <label for="message" class="composer-label">Message</label><Textarea
            id="message"
            bind:value={draft}
            placeholder={busy ? "Queue a message, or steer the response…" : "Message"}
            rows={1}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            onkeydown={(event) => {
              if (
                event.key !== "Enter" ||
                event.isComposing ||
                event.keyCode === 229 ||
                event.shiftKey ||
                event.altKey ||
                !(event.metaKey || event.ctrlKey)
              )
                return;
              event.preventDefault();
              if (!event.repeat) event.currentTarget.form?.requestSubmit();
            }}
            disabled={snapshot.status === "cancelling" || !!snapshot.mcpUncertainty}
          ></Textarea>
          {#if busy}<Button
              variant="outline"
              size="icon"
              type="button"
              class="stop-button"
              aria-label="Stop"
              title="Stop"
              onclick={() => action("stop")}
              disabled={snapshot.status === "cancelling"}
              ><Square size={12} fill="currentColor" /></Button
            >
          {/if}<Button
              type="submit"
              class="send-button"
              aria-label={busy ? "Queue message" : "Send message"}
              title={busy ? "Queue message (⌘/Ctrl+Enter)" : "Send message (⌘/Ctrl+Enter)"}
              disabled={sending || snapshot.status === "cancelling" || !draft.trim() || !!snapshot.mcpUncertainty}
              ><ArrowUp size={20} /></Button
            >
        </div>
      </form>{:else}<div class="workspace-empty">
        <span class="studio-eyebrow">BORING VIDEO STUDIO</span>
        <h1>Good videos start<br />with a conversation.</h1>
        <p class="muted">Bring an idea. Research it, write it, and turn it into a video.<br />Your Boring Video skills are ready.</p>
        <Button
          class="primary"
          disabled={creating || loading}
          onclick={startCreation}
          >{configured ? "Start a conversation" : "Connect a model"}<AppIcon name="arrow" size={16} /></Button
        ><a href="/settings" class="empty-settings"
          >Connect a model or subscription</a
        >
        <div class="workflow-preview" aria-label="Video workflow"><span>Research</span><span>Write</span><span>Plan</span><span>Produce</span></div>
      </div>{/if}
  </main>
</div>
<style>
  .studio-eyebrow { font-size: 10px; letter-spacing: .2em; color: var(--muted); }
  .workspace-empty h1 { font-size: clamp(30px, 4vw, 48px); line-height: 1.12; letter-spacing: -.045em; margin: 20px 0 12px; font-weight: 500; }
  .workspace-empty > p { line-height: 1.8; margin-bottom: 24px; }
  .workflow-preview { display: flex; gap: 24px; margin-top: 64px; color: var(--muted); font-size: 11px; }
  .workflow-preview span + span::before { content: "→"; margin-right: 24px; opacity: .45; }
  .starter-prompts { display: grid; gap: 8px; width: min(520px, 100%); margin: 24px auto; }
  .starter-prompts button { text-align: left; justify-content: flex-start; font-size: 12px; color: var(--muted); background: var(--sidebar); border: 1px solid var(--border); }
</style>
{#if source}<aside class="source" aria-label="Source excerpt">
    <div class="source-header">
      <span class="eyebrow">KNOWLEDGE / SOURCE</span><Button
        variant="ghost"
        class="subtle"
        onclick={() => (source = undefined)}
        ><AppIcon name="close" size={16} />Close source</Button
      >
    </div>
    <h2>{source.title}</h2>
    {#if source.page}<p class="muted">Page {source.page}</p>{/if}
    <p style="white-space:pre-wrap">{source.text}</p>
  </aside>{/if}
