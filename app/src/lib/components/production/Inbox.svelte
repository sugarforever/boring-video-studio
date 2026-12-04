<script lang="ts">
  // Everything in the Production waiting on the user: the Review Requests the
  // agent raised. Each stays until a Review covers what it names.
  import { Inbox as InboxIcon } from "@lucide/svelte";
  import type { ProductionArtifact, ReviewRequest } from "$lib/productions";

  let {
    requests,
    artifacts,
    onselect,
  }: { requests: ReviewRequest[]; artifacts: ProductionArtifact[]; onselect: (artifactId: string) => void } = $props();

  const label = (id: string) => artifacts.find((a) => a.id === id)?.label ?? id;
  const time = (at: string) => new Date(at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
</script>

<section class="inbox" aria-label="Inbox">
  <h3><InboxIcon size={12} aria-hidden="true" />Inbox{#if requests.length}<span class="count">{requests.length}</span>{/if}</h3>
  {#if !requests.length}
    <p class="muted">Nothing waiting on you.</p>
  {/if}
  {#each requests as request (request.id)}
    <button type="button" class="request" onclick={() => onselect(request.artifacts[0].id)}>
      <span class="what">Review {request.artifacts.map((a) => label(a.id)).join(", ")}</span>
      {#if request.note}<span class="note">{request.note}</span>{/if}
      <span class="when muted">{time(request.createdAt)}</span>
    </button>
  {/each}
</section>

<style>
  .inbox {
    display: grid;
    gap: 4px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 4px;
    padding: 0 8px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .count {
    padding: 0 6px;
    border-radius: 999px;
    background: #f2c94c;
    color: #3d3000;
    font-size: 10.5px;
  }
  p {
    margin: 0;
    padding: 2px 8px;
    font-size: 12px;
  }
  .request {
    display: grid !important;
    justify-content: stretch !important;
    justify-items: start;
    gap: 2px;
    width: 100%;
    min-height: 0 !important;
    padding: 6px 8px !important;
    border: 1px solid #f0dca0 !important;
    border-radius: 8px !important;
    background: #fffaf0 !important;
    color: var(--text) !important;
    text-align: left;
  }
  .request:hover {
    background: #fff3d6 !important;
  }
  .what {
    font-size: 12.5px;
    font-weight: 600;
  }
  .note {
    font-size: 12px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .when {
    font-size: 11px;
  }
</style>
