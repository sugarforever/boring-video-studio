<script lang="ts">
  // One Thread: the Comment, the replies under it (the agent's included), a
  // reply box, and Resolve or Reopen, which only the user can do.
  import type { Thread } from "$lib/productions";

  let {
    thread,
    focused = false,
    outdated = false,
    onact,
    onfocus,
  }: {
    thread: Thread;
    focused?: boolean;
    /** The quoted words are no longer in the text; the quote shows what the Comment was written against. */
    outdated?: boolean;
    onact: (threadId: string, action: Record<string, unknown>) => Promise<void>;
    onfocus?: (threadId: string | undefined) => void;
  } = $props();

  let reply = $state("");
  let busy = $state(false);
  let error = $state("");

  async function act(action: Record<string, unknown>) {
    busy = true;
    error = "";
    try {
      await onact(thread.id, action);
      if (action.op === "reply") reply = "";
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const time = (at: string) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<article
  class="thread"
  class:focused
  class:resolved={thread.status === "resolved"}
  id={`thread-${thread.id}`}
  aria-label={`Thread ${thread.id}`}
  onmouseenter={() => onfocus?.(thread.id)}
  onmouseleave={() => onfocus?.(undefined)}
>
  {#if thread.anchor}
    {#if outdated}
      <p class="outdated" title="These words were removed or rewritten; the quote shows what this Comment was written against.">Outdated</p>
    {/if}
    <blockquote class:missing={outdated}>{thread.anchor.quote}</blockquote>
  {:else}
    <p class="whole">On the whole Artifact</p>
  {/if}
  <ol>
    {#each thread.comments as comment, index (index)}
      <li class={comment.author}>
        <div class="meta"><strong>{comment.author === "user" ? "You" : "Agent"}</strong><span>{time(comment.at)}</span></div>
        <p>{comment.body}</p>
      </li>
    {/each}
  </ol>
  {#if thread.status === "open"}
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void act({ op: "reply", body: reply });
      }}
    >
      <textarea bind:value={reply} rows="2" placeholder="Reply…" aria-label={`Reply in ${thread.id}`}></textarea>
      <div class="actions">
        <button type="submit" disabled={busy || !reply.trim()}>Reply</button>
        <button type="button" disabled={busy} onclick={() => act({ op: "resolve" })}>Resolve</button>
      </div>
    </form>
  {:else}
    <div class="actions">
      <span class="muted">Resolved</span>
      <button type="button" disabled={busy} onclick={() => act({ op: "reopen" })}>Reopen</button>
    </div>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</article>

<style>
  .thread {
    display: grid;
    gap: 8px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: white;
    font-size: 13px;
    scroll-margin: 16px;
  }
  .thread.focused {
    border-color: #d9b44a;
    box-shadow: 0 0 0 2px rgb(242 201 76 / 0.35);
  }
  .thread.resolved {
    opacity: 0.7;
  }
  blockquote {
    margin: 0;
    padding: 2px 8px;
    border-left: 3px solid #f2c94c;
    color: var(--muted);
    white-space: pre-wrap;
    overflow: hidden;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
  }
  blockquote.missing {
    border-left-color: var(--border);
  }
  .outdated {
    justify-self: start;
    margin: 0;
    padding: 1px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
  }
  .whole {
    margin: 0;
    font-size: 12px;
    color: var(--muted);
  }
  ol {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li p {
    margin: 2px 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  li.agent {
    padding-left: 8px;
    border-left: 2px solid var(--border);
  }
  .meta {
    display: flex;
    gap: 8px;
    align-items: baseline;
    font-size: 12px;
  }
  .meta span {
    color: var(--muted);
  }
  form {
    display: grid;
    gap: 6px;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    font-size: 13px;
  }
  .actions {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .actions button {
    min-height: 28px !important;
    padding: 2px 10px !important;
    font-size: 12.5px;
  }
  .error {
    margin: 0;
  }
</style>
