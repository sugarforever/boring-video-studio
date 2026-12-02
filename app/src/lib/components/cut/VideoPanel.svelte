<script lang="ts">
  // 成片 — the rendered files. Each export the agent records plays here with
  // its measured specification; earlier versions stay listed and playable.
  import { Download, Film } from "@lucide/svelte";
  import type { CutSessionDetail } from "$lib/cut/manifest";

  let {
    detail,
    fileUrl,
    onexport,
    agentBusy = false,
  }: {
    detail: CutSessionDetail;
    fileUrl: (path: string) => string;
    onexport: (kind: "review" | "final") => Promise<void>;
    agentBusy?: boolean;
  } = $props();

  const exports = $derived([...(detail.project?.exports ?? [])].reverse());
  const missing = $derived(new Set(detail.issues.filter((i) => /^export .* does not exist$/.test(i.message)).map((i) => i.message)));
  let chosen = $state<string>();
  const current = $derived(exports.find((item) => item.path === chosen) ?? exports[0]);
  let pending = $state(false);
  let error = $state("");
  const approved = $derived(detail.reviews.filter((r) => r.decision === "approve" && !r.stale).length);
  const sceneCount = $derived(detail.project?.scenes.length ?? 0);

  async function request(kind: "review" | "final") {
    pending = true;
    error = "";
    try {
      await onexport(kind);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      pending = false;
    }
  }
  function length(seconds?: number) {
    if (seconds === undefined) return "—";
    return `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
  }
  const isMissing = (path: string) => missing.has(`export ${path} does not exist`);
</script>

<div class="video">
  <section class="screen">
    {#if current && !isMissing(current.path)}
      {#key current.path}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video controls preload="metadata" src={fileUrl(current.path)}></video>
      {/key}
      <div class="spec">
        <strong>{current.label ?? current.path}</strong>
        <span class={`kind ${current.kind}`}>{current.kind === "final" ? "Final" : "Review cut"}</span>
        <span class="muted">
          {current.width && current.height ? `${current.width}×${current.height}` : "size unknown"} · {current.fps ? `${current.fps} fps` : "fps unknown"} · {length(current.durationSeconds)}
        </span>
        <a class="download" href={fileUrl(current.path)} download><Download size={14} />Save copy</a>
      </div>
    {:else}
      <div class="placeholder" style:aspect-ratio={detail.project ? `${detail.project.format.width} / ${detail.project.format.height}` : "16 / 9"}>
        <Film size={22} />
        <p><strong>No rendered cut yet.</strong></p>
        <p class="muted">Review the scenes, then ask 剪辑仔 for an export. Renders land in <code>cut/renders/</code>.</p>
      </div>
    {/if}
  </section>

  <aside>
    <p class="eyebrow">EXPORT</p>
    <p class="muted">{approved} of {sceneCount} scenes approved in this version.</p>
    <div class="buttons">
      <button type="button" onclick={() => request("review")} disabled={pending || !detail.project?.composition}>Export review cut</button>
      <button type="button" class="final" onclick={() => request("final")} disabled={pending || !detail.project?.composition}>Export final</button>
    </div>
    {#if agentBusy}<p class="muted">剪辑仔 is working; the request is queued after the current step.</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if exports.length}
      <p class="eyebrow versions">VERSIONS</p>
      <ul>
        {#each exports as item (item.path)}
          <li>
            <button type="button" class:active={item.path === current?.path} onclick={() => (chosen = item.path)} disabled={isMissing(item.path)}>
              <span>{item.label ?? item.path}</span>
              <span class="muted">{item.kind} · {length(item.durationSeconds)}{item.createdAt ? ` · ${new Date(item.createdAt).toLocaleString()}` : ""}{isMissing(item.path) ? " · file missing" : ""}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </aside>
</div>

<style>
  .video {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 280px;
    gap: 24px;
    align-items: start;
  }
  video {
    width: 100%;
    border-radius: 10px;
    background: #0d0d0f;
  }
  .spec {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    margin-top: 10px;
  }
  .kind {
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 11px;
    background: var(--accent-subtle);
    color: var(--accent);
  }
  .kind.final {
    background: #e7f4ec;
    color: var(--success);
  }
  .download {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
  }
  .placeholder {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 4px;
    padding: 24px;
    text-align: center;
    border: 1px dashed var(--input);
    border-radius: 10px;
    background: var(--inset);
    color: var(--muted);
  }
  .placeholder p {
    margin: 0;
  }
  .placeholder strong {
    color: var(--text);
  }
  aside p {
    margin: 4px 0;
  }
  .buttons {
    display: grid;
    gap: 8px;
    margin: 10px 0;
  }
  .final {
    background: var(--primary) !important;
    color: white !important;
    border-color: var(--primary) !important;
  }
  button:disabled {
    opacity: 0.45;
  }
  .versions {
    margin-top: 18px !important;
  }
  ul {
    list-style: none;
    padding: 0;
    margin: 6px 0 0;
    display: grid;
    gap: 6px;
  }
  ul button {
    width: 100%;
    display: grid !important;
    justify-items: start;
    gap: 2px !important;
    text-align: left;
    border-color: var(--border) !important;
  }
  ul button.active {
    border-color: var(--accent) !important;
    background: var(--accent-subtle) !important;
  }
  @container cut-main (max-width: 760px) {
    .video {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
