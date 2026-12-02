<script lang="ts">
  // 场景 — each scene on its own: the native player held to the scene's slot in
  // the cut, its narration and original-audio extracts (auditioned straight from
  // the source), what is on screen, and the review decision the user records.
  import { Check, PencilLine, TriangleAlert } from "@lucide/svelte";
  import HyperframesPlayer from "./HyperframesPlayer.svelte";
  import type { CutReview, CutScene, CutSessionDetail } from "$lib/cut/manifest";
  import { timecode } from "$lib/cut/preview-runtime.js";

  let {
    detail,
    selected = $bindable(),
    previewSrc,
    fileUrl,
    onreview,
  }: {
    detail: CutSessionDetail;
    selected?: string;
    previewSrc?: string;
    fileUrl: (path: string) => string;
    onreview: (sceneId: string, decision: "approve" | "revise", notes: string) => Promise<void>;
  } = $props();

  const project = $derived(detail.project);
  const scenes = $derived(project?.scenes ?? []);
  const fps = $derived(project?.format.fps ?? 30);
  const scene = $derived(scenes.find((s) => s.id === selected) ?? scenes[0]);
  const reviews = $derived(new Map(detail.reviews.map((review) => [review.sceneId, review])));
  const review = $derived(scene ? reviews.get(scene.id) : undefined);
  const sceneIssues = $derived(scene ? detail.issues.filter((issue) => issue.sceneId === scene.id) : []);
  const localSources = $derived(new Map(detail.sources.filter((s) => s.kind === "file").map((s) => [s.id, s])));
  const manifestSources = $derived(new Map((project?.sources ?? []).map((s) => [s.id, s])));
  const playable = $derived(
    !!(project?.composition && previewSrc && scene && scene.startSeconds !== undefined && scene.durationSeconds && scene.status !== "planned"),
  );

  let notes = $state("");
  let busy = $state(false);
  let error = $state("");
  let reviewedScene = $state<string>();
  $effect(() => {
    // A different scene starts with an empty note.
    if (scene?.id !== reviewedScene) {
      reviewedScene = scene?.id;
      notes = "";
      error = "";
    }
  });

  async function submit(decision: "approve" | "revise") {
    if (!scene || busy) return;
    busy = true;
    error = "";
    try {
      await onreview(scene.id, decision, notes);
      notes = "";
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  function badge(item: CutScene, decision?: CutReview) {
    if (decision && !decision.stale) return decision.decision === "approve" ? "Approved" : "Changes requested";
    if (decision?.stale) return "Changed since review";
    return { planned: "Planned", built: "Ready to review", revising: "Revising", approved: "Approved" }[item.status];
  }
  function tone(item: CutScene, decision?: CutReview) {
    if (decision && !decision.stale) return decision.decision === "approve" ? "good" : "warn";
    if (decision?.stale || item.status === "revising") return "warn";
    return item.status === "approved" ? "good" : item.status === "built" ? "info" : "";
  }
  const seconds = (value: number) => `${value.toFixed(value % 1 ? 1 : 0)}s`;
  /** A position in the source footage, as a player shows it: 13:32.2, 1:02:03.5. */
  function sourceTime(value: number) {
    const tenths = Math.round(value * 10);
    const h = Math.floor(tenths / 36000);
    const m = Math.floor((tenths % 36000) / 600);
    const s = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  }
  // Media Fragments: the browser plays only [in, out] of the source.
  const extractUrl = (sourceId: string, a: number, b: number) =>
    `/api/cut/sessions/${detail.id}/sources/${sourceId}#t=${a.toFixed(2)},${b.toFixed(2)}`;
</script>

{#if !scenes.length}
  <div class="empty">
    <p><strong>No scenes yet.</strong></p>
    <p class="muted">Scenes appear here when 剪辑仔 plans the cut. Each one becomes reviewable as soon as it is built.</p>
  </div>
{:else}
  <div class="scenes">
    <nav aria-label="Scenes">
      <ol>
        {#each scenes as item, index (item.id)}
          {@const decision = reviews.get(item.id)}
          <li>
            <button type="button" class:active={item.id === scene?.id} aria-current={item.id === scene?.id ? "true" : undefined} onclick={() => (selected = item.id)}>
              {#if item.proofs?.[0]}<img src={fileUrl(item.proofs[0])} alt="" loading="lazy" />{:else}<span class="index">{String(index + 1).padStart(2, "0")}</span>{/if}
              <span class="meta">
                <span class="title">{item.title}</span>
                <span class="muted">
                  {item.id}{#if item.startSeconds !== undefined}{" · "}{timecode(item.startSeconds, fps)}{/if}{#if item.durationSeconds}{" · "}{seconds(item.durationSeconds)}{/if}
                </span>
                <span class={`badge ${tone(item, decision)}`}>{badge(item, decision)}</span>
              </span>
            </button>
          </li>
        {/each}
      </ol>
    </nav>

    {#if scene}
      <article class="focus" aria-label={`Scene ${scene.id}`}>
        <header>
          <p class="eyebrow">SCENE {scene.id}</p>
          <h2>{scene.title}</h2>
          {#if scene.purpose}<p class="purpose">{scene.purpose}</p>{/if}
        </header>

        {#if playable}
          <HyperframesPlayer
            src={previewSrc!}
            {fps}
            width={project!.format.width}
            height={project!.format.height}
            range={{ start: scene.startSeconds!, duration: scene.durationSeconds! }}
            label={`Scene ${scene.id} preview`}
          />
        {:else if scene.proofs?.length}
          <div class="proofs">{#each scene.proofs as proof (proof)}<img src={fileUrl(proof)} alt={`Proof ${proof}`} />{/each}</div>
        {:else}
          <div class="placeholder" style:aspect-ratio={project ? `${project.format.width} / ${project.format.height}` : "16 / 9"}>
            <p class="muted">{scene.status === "planned" ? "Planned — not built yet." : "No playable slot: the scene needs timing in cut-project.json."}</p>
          </div>
        {/if}
        {#if playable && scene.proofs?.length}
          <div class="proofs small">{#each scene.proofs as proof (proof)}<img src={fileUrl(proof)} alt={`Proof ${proof}`} loading="lazy" />{/each}</div>
        {/if}

        {#if sceneIssues.length}
          <ul class="issues">{#each sceneIssues as issue}<li class={issue.level}><TriangleAlert size={14} />{issue.message}</li>{/each}</ul>
        {/if}

        <section class="copy">
          {#if scene.narration || scene.voiceover}
            <div>
              <p class="eyebrow">NARRATION</p>
              {#if scene.narration}<p class="narration">{scene.narration}</p>{/if}
              {#if scene.voiceover}
                <div class="voiceover">
                  <audio controls preload="metadata" src={fileUrl(scene.voiceover.path)}></audio>
                  <span class="muted">Recorded voiceover{scene.voiceover.durationSeconds ? ` · ${seconds(scene.voiceover.durationSeconds)}` : ""}</span>
                </div>
              {/if}
            </div>
          {/if}
          {#if scene.extracts?.length}
            <div>
              <p class="eyebrow">ORIGINAL AUDIO</p>
              <ul class="extracts">
                {#each scene.extracts as extract, index (index)}
                  {@const source = manifestSources.get(extract.sourceId)}
                  {@const local = localSources.get(extract.sourceId)}
                  <li>
                    <span class="muted">{source?.label ?? extract.sourceId} · {sourceTime(extract.inSeconds)} → {sourceTime(extract.outSeconds)} ({seconds(extract.outSeconds - extract.inSeconds)})</span>
                    {#if extract.says}<blockquote>“{extract.says}”</blockquote>{/if}
                    {#if extract.why}<span class="muted">Why: {extract.why}</span>{/if}
                    {#if local && local.location === source?.location}
                      <!-- svelte-ignore a11y_media_has_caption -->
                      <video controls preload="none" src={extractUrl(local.id, extract.inSeconds, extract.outSeconds)}></video>
                    {/if}
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
          {#if scene.visuals}<div><p class="eyebrow">ON SCREEN</p><p>{scene.visuals}</p></div>{/if}
          {#if scene.notes}<div><p class="eyebrow">EDITOR NOTES</p><p>{scene.notes}</p></div>{/if}
        </section>

        <section class="review" aria-label="Review this scene">
          <p class="eyebrow">YOUR REVIEW</p>
          {#if review}
            <p class={`decision ${review.stale ? "stale" : review.decision}`}>
              {#if review.decision === "approve"}<Check size={14} />Approved{:else}<PencilLine size={14} />Changes requested{/if}
              <span class="muted"> · {new Date(review.createdAt).toLocaleString()}</span>
              {#if review.stale}<br /><span>The scene has changed since then; review this version.</span>{/if}
              {#if review.notes}<br /><span class="muted">“{review.notes}”</span>{/if}
            </p>
          {/if}
          <label class="sr-only" for="scene-notes">Notes for 剪辑仔</label>
          <textarea id="scene-notes" rows="3" bind:value={notes} placeholder="What should change? Use cut time, e.g. “at 00:03 hold the chart longer”." disabled={scene.status === "planned"}></textarea>
          <div class="actions">
            <button type="button" onclick={() => submit("revise")} disabled={busy || !notes.trim() || scene.status === "planned"}><PencilLine size={14} />Request changes</button>
            <button type="button" class="approve" onclick={() => submit("approve")} disabled={busy || scene.status === "planned"}><Check size={14} />Approve scene</button>
          </div>
          {#if scene.status === "planned"}<p class="muted">You can review this scene once it is built.</p>{/if}
          {#if error}<p class="error" role="alert">{error}</p>{/if}
        </section>
      </article>
    {/if}
  </div>
{/if}

<style>
  .scenes {
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
  nav ol {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 6px;
    position: sticky;
    top: 0;
  }
  nav button {
    width: 100%;
    display: flex !important;
    justify-content: flex-start !important;
    align-items: flex-start !important;
    gap: 10px !important;
    text-align: left;
    padding: 8px !important;
    border-color: var(--border) !important;
  }
  nav button.active {
    border-color: var(--accent) !important;
    background: var(--accent-subtle) !important;
  }
  nav img,
  .index {
    width: 64px;
    aspect-ratio: 16 / 9;
    object-fit: cover;
    border-radius: 4px;
    flex-shrink: 0;
  }
  .index {
    display: grid;
    place-content: center;
    background: var(--inset);
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--muted);
  }
  .meta {
    display: grid;
    gap: 2px;
    min-width: 0;
  }
  .title {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    justify-self: start;
    margin-top: 2px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 11px;
    background: var(--inset);
    color: var(--muted);
  }
  .badge.good {
    background: #e7f4ec;
    color: var(--success);
  }
  .badge.warn {
    background: #fbf4e6;
    color: var(--warning);
  }
  .badge.info {
    background: var(--accent-subtle);
    color: var(--accent);
  }
  .focus {
    display: grid;
    gap: 16px;
    min-width: 0;
  }
  h2 {
    margin: 4px 0 0;
    font-size: 20px;
    font-weight: 500;
  }
  .purpose {
    margin: 4px 0 0;
    color: var(--muted);
  }
  .placeholder,
  .empty {
    display: grid;
    place-content: center;
    padding: 24px;
    text-align: center;
    border: 1px dashed var(--input);
    border-radius: 10px;
    background: var(--inset);
  }
  .empty p,
  .placeholder p {
    margin: 2px 0;
  }
  .proofs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
  }
  .proofs.small {
    grid-template-columns: repeat(auto-fill, minmax(120px, 160px));
  }
  .proofs img {
    width: 100%;
    border-radius: 6px;
    border: 1px solid var(--border);
  }
  .issues {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 4px;
    font-size: 12.5px;
  }
  .issues li {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    color: var(--warning);
  }
  .issues li.error {
    color: var(--destructive);
    background: none;
    padding: 0;
  }
  .copy {
    display: grid;
    gap: 14px;
  }
  .copy p {
    margin: 4px 0 0;
    line-height: 1.6;
  }
  .voiceover {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 8px;
    font-size: 12px;
  }
  .voiceover audio {
    height: 32px;
    max-width: 100%;
  }
  .narration {
    font-size: 15px;
  }
  .extracts {
    list-style: none;
    padding: 0;
    margin: 6px 0 0;
    display: grid;
    gap: 10px;
  }
  .extracts li {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    border-left: 3px solid var(--accent);
    background: var(--inset);
    border-radius: 0 8px 8px 0;
  }
  blockquote {
    margin: 0;
    font-size: 14px;
  }
  .extracts video {
    width: min(100%, 420px);
    border-radius: 6px;
  }
  .review {
    display: grid;
    gap: 8px;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .review textarea {
    width: 100%;
    border: 1px solid var(--input);
    border-radius: 8px;
    padding: 8px 10px;
    resize: vertical;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .approve {
    background: var(--success) !important;
    border-color: var(--success) !important;
    color: white !important;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .decision {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
  }
  .decision.approve {
    color: var(--success);
  }
  .decision.revise,
  .decision.stale {
    color: var(--warning);
  }
  @container cut-main (max-width: 760px) {
    .scenes {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
