<script lang="ts">
  // Writing a Comment on selected words or the whole Artifact: keep it in the
  // pending Review, or send it to the agent on its own now.
  import { onMount } from "svelte";
  import type { TextAnchor } from "$lib/productions";

  let {
    anchor,
    onsend,
    oncancel,
  }: {
    anchor?: TextAnchor;
    /** Resolves once the Comment is kept or sent; the composer then closes. */
    onsend: (mode: "now" | "review", body: string) => Promise<void>;
    oncancel: () => void;
  } = $props();

  let body = $state("");
  let sending = $state(false);
  let textarea = $state<HTMLTextAreaElement>();
  onMount(() => textarea?.focus());

  async function send(mode: "now" | "review") {
    sending = true;
    try {
      await onsend(mode, body);
    } finally {
      sending = false;
    }
  }
</script>

<form
  class="composer"
  onsubmit={(event) => {
    event.preventDefault();
    void send("review");
  }}
>
  {#if anchor}<blockquote>{anchor.quote}</blockquote>{:else}<p class="muted">On the whole Artifact</p>{/if}
  <textarea id="comment-composer" bind:this={textarea} bind:value={body} rows="3" placeholder="Your Comment…" aria-label="Comment"></textarea>
  <div class="composer-actions">
    <button type="submit" class="primary" disabled={sending || !body.trim()}>Add to Review</button>
    <button type="button" disabled={sending || !body.trim()} onclick={() => send("now")}>Send Comment</button>
    <button type="button" onclick={oncancel}>Cancel</button>
  </div>
  <p class="muted hint">Add to Review keeps it until you submit your Review. Send Comment sends it to the agent on its own now.</p>
</form>

<style>
  .composer {
    display: grid;
    gap: 8px;
    padding: 12px;
    border: 1px solid #d9b44a;
    border-radius: 10px;
    background: white;
  }
  .composer blockquote {
    margin: 0;
    padding: 2px 8px;
    border-left: 3px solid #f2c94c;
    color: var(--muted);
    font-size: 13px;
    white-space: pre-wrap;
  }
  .composer p {
    margin: 0;
    font-size: 12px;
  }
  .composer textarea {
    width: 100%;
    box-sizing: border-box;
  }
  .composer-actions {
    display: flex;
    gap: 6px;
  }
  .hint {
    font-size: 11.5px;
  }
</style>
