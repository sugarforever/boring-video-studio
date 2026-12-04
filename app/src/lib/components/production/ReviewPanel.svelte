<script lang="ts">
  // The user's pending Review: Draft Comments across Artifacts, a summary and
  // one Verdict. Submitting turns the drafts into Threads, records the Review,
  // and sends the agent one message. Only Approve records an Approval.
  import { ClipboardCheck, X } from "@lucide/svelte";
  import { api } from "$lib/client";
  import { VERDICT_LABELS, type DraftComment, type ProductionArtifact, type Verdict } from "$lib/productions";

  let {
    productionId,
    artifacts,
    current,
    drafts,
    onchange,
  }: {
    productionId: string;
    artifacts: ProductionArtifact[];
    /** The Artifact on screen: a Review always covers it. */
    current?: ProductionArtifact;
    drafts: DraftComment[];
    onchange: () => Promise<void>;
  } = $props();

  let open = $state(false);
  let verdict = $state<Verdict>("comment");
  let summary = $state("");
  let busy = $state(false);
  let error = $state("");

  /** What the Review covers: the Artifact on screen, then every Artifact with a Draft Comment. */
  const covered = $derived.by(() => {
    const ids = [...(current ? [current.id] : []), ...drafts.map((d) => d.artifactId)];
    return [...new Set(ids)].map((id) => artifacts.find((a) => a.id === id)).filter((a): a is ProductionArtifact => !!a);
  });
  const groups = $derived(
    covered.map((artifact) => ({ artifact, drafts: drafts.filter((d) => d.artifactId === artifact.id) })).filter((g) => g.drafts.length),
  );
  const canSubmit = $derived(covered.length > 0 && (verdict === "approve" || drafts.length > 0 || summary.trim().length > 0));

  async function run(work: () => Promise<unknown>) {
    busy = true;
    error = "";
    try {
      await work();
      await onchange();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const submit = () =>
    run(async () => {
      await api(`/api/productions/${productionId}/review`, {
        verdict,
        ...(summary.trim() ? { summary } : {}),
        // The version shown when the user submits is the version they reviewed.
        artifacts: covered.map((a) => ({ id: a.id, digest: a.digest })),
      });
      summary = "";
      verdict = "comment";
      open = false;
    });
  const discard = (id: string) => run(() => api(`/api/productions/${productionId}/review/drafts/${id}`, undefined, "DELETE"));
  const discardAll = () => run(() => api(`/api/productions/${productionId}/review/drafts`, undefined, "DELETE"));
</script>

<div class="review">
  <button type="button" class="toggle" class:pending={drafts.length > 0} aria-expanded={open} onclick={() => (open = !open)}>
    <ClipboardCheck size={14} />Review{#if drafts.length}<span class="count" aria-label={`${drafts.length} Draft Comments`}>{drafts.length}</span>{/if}
  </button>
  {#if open}
    <section class="panel" aria-label="Finish your Review">
      <header>
        <h2>Finish your Review</h2>
        <button type="button" class="close" aria-label="Close" onclick={() => (open = false)}><X size={14} /></button>
      </header>
      <p class="muted covers">Covers {covered.map((a) => a.label).join(", ") || "nothing yet"}</p>
      {#each groups as group (group.artifact.id)}
        <div class="group">
          <h3>{group.artifact.label}</h3>
          <ul>
            {#each group.drafts as draft (draft.id)}
              <li>
                <div>
                  {#if draft.anchor}<blockquote>{draft.anchor.quote}</blockquote>{:else}<p class="muted whole">On the whole Artifact</p>{/if}
                  <p>{draft.body}</p>
                </div>
                <button type="button" class="discard" aria-label={`Discard Draft Comment ${draft.id}`} disabled={busy} onclick={() => discard(draft.id)}>
                  <X size={13} />
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/each}
      <textarea bind:value={summary} rows="3" placeholder="Leave a summary (optional)" aria-label="Review summary"></textarea>
      <fieldset>
        <legend class="sr-only">Verdict</legend>
        {#each ["comment", "approve", "request_changes"] as const as option (option)}
          <label>
            <input type="radio" name="verdict" value={option} bind:group={verdict} />
            <span>{VERDICT_LABELS[option]}</span>
          </label>
        {/each}
      </fieldset>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" class="primary" disabled={busy || !canSubmit} onclick={submit}>Submit Review</button>
        {#if drafts.length}
          <button type="button" disabled={busy} onclick={discardAll}>Discard Review</button>
        {/if}
      </div>
      <p class="muted hint">The agent sees nothing until you submit. Approve records your Approval of exactly these versions.</p>
    </section>
  {/if}
</div>

<style>
  .review {
    position: relative;
  }
  .toggle {
    display: inline-flex !important;
    align-items: center;
    gap: 6px;
    min-height: 0 !important;
    padding: 5px 12px !important;
    font-size: 12.5px;
    border-radius: 8px !important;
  }
  .toggle.pending {
    border-color: #d9b44a !important;
  }
  .count {
    min-width: 18px;
    padding: 0 5px;
    border-radius: 999px;
    background: #f2c94c;
    color: #3d3000;
    font-size: 11px;
    font-weight: 700;
    text-align: center;
  }
  .panel {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 20;
    display: grid;
    gap: 10px;
    width: min(420px, 80vw);
    max-height: 70vh;
    overflow: auto;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.14);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 14px;
  }
  h3 {
    margin: 0 0 4px;
    font-size: 12px;
    color: var(--muted);
  }
  .close,
  .discard {
    min-height: 0 !important;
    padding: 3px !important;
    border: 0 !important;
    background: transparent !important;
  }
  .covers {
    margin: 0;
    font-size: 12px;
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 8px;
    border: 1px dashed #d9b44a;
    border-radius: 8px;
    font-size: 13px;
  }
  li p {
    margin: 2px 0 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  blockquote {
    margin: 0;
    padding: 0 6px;
    border-left: 3px solid #f2c94c;
    color: var(--muted);
    white-space: pre-wrap;
  }
  .whole {
    font-size: 12px;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
  }
  fieldset {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  fieldset label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .actions {
    display: flex;
    gap: 6px;
  }
  .hint {
    margin: 0;
    font-size: 11.5px;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
