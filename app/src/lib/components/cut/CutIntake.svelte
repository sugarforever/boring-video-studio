<script lang="ts">
  // Start a 剪辑仔 project: what the cut should explain, its format and the
  // footage it is cut from. In the desktop app, dropped or chosen files resolve
  // to their paths; elsewhere, paste absolute paths or links.
  import { Scissors, Upload } from "@lucide/svelte";
  import { ASPECT_RATIOS, type AspectRatio } from "$lib/cut/manifest";

  let {
    oncreate,
    disabled = false,
  }: {
    oncreate: (input: { title: string; brief: string; aspectRatio: AspectRatio; length: string; sources: string[] }) => Promise<void>;
    disabled?: boolean;
  } = $props();

  type Bridge = { pathForFile?: (file: File) => string };
  const bridge = typeof window === "undefined" ? undefined : (window as unknown as { chatOllamaDesktop?: Bridge }).chatOllamaDesktop;
  const canResolveFiles = !!bridge?.pathForFile;

  let title = $state("");
  let brief = $state("");
  let aspectRatio = $state<AspectRatio>("16:9");
  let length = $state("");
  let sources = $state("");
  let dragging = $state(false);
  let pending = $state(false);
  let error = $state("");
  let picker = $state<HTMLInputElement>();

  function addFiles(files: FileList | null | undefined) {
    if (!files?.length) return;
    const paths = [...files].map((file) => bridge?.pathForFile?.(file) ?? "").filter(Boolean);
    if (!paths.length) {
      error = "This window cannot read file paths. Paste absolute paths instead.";
      return;
    }
    const existing = sources.split("\n").map((line) => line.trim()).filter(Boolean);
    sources = [...new Set([...existing, ...paths])].join("\n");
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!brief.trim() || pending) return;
    pending = true;
    error = "";
    try {
      await oncreate({
        title,
        brief,
        aspectRatio,
        length,
        sources: sources.split("\n").map((line) => line.trim()).filter(Boolean),
      });
    } catch (e) {
      error = (e as Error).message;
    } finally {
      pending = false;
    }
  }
</script>

<form class="intake" onsubmit={submit}>
  <span class="eyebrow">剪辑仔 · VIDEO CUT</span>
  <h1>Cut your footage into an explainer.</h1>
  <p class="muted lead">
    Bring recordings and say what viewers should understand. 剪辑仔 finds the key shots and original audio, writes the
    narration and builds the cut. You review the theme and every scene here.
  </p>

  <label for="cut-brief">What should the cut explain?</label>
  <textarea id="cut-brief" rows="5" bind:value={brief} required placeholder="e.g. Explain the new scheduler from the keynote for engineers who run batch jobs. Keep the speaker's own words for the design goal. About 2 minutes."></textarea>

  <div class="row-fields">
    <div>
      <label for="cut-title">Title <span class="muted">(optional)</span></label>
      <input id="cut-title" bind:value={title} placeholder="Taken from the brief if empty" />
    </div>
    <div>
      <label for="cut-aspect">Format</label>
      <select id="cut-aspect" bind:value={aspectRatio}>
        {#each Object.entries(ASPECT_RATIOS) as [ratio, size] (ratio)}
          <option value={ratio}>{ratio} · {size.width}×{size.height}</option>
        {/each}
      </select>
    </div>
    <div>
      <label for="cut-length">Length <span class="muted">(optional)</span></label>
      <input id="cut-length" bind:value={length} placeholder="e.g. 90 seconds" />
    </div>
  </div>

  <label for="cut-sources">Sources</label>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="drop"
    class:dragging
    ondragover={(event) => {
      event.preventDefault();
      dragging = true;
    }}
    ondragleave={() => (dragging = false)}
    ondrop={(event) => {
      event.preventDefault();
      dragging = false;
      addFiles(event.dataTransfer?.files);
    }}
  >
    <textarea id="cut-sources" rows="4" bind:value={sources} placeholder={"One per line: an absolute file path or an https link\n/Users/you/Movies/keynote.mp4\nhttps://www.youtube.com/watch?v=…"}></textarea>
    <div class="drop-actions">
      {#if canResolveFiles}
        <button type="button" onclick={() => picker?.click()}><Upload size={14} />Choose files</button>
        <span class="muted">or drop video and audio files here</span>
        <input bind:this={picker} type="file" multiple accept="video/*,audio/*,image/*" hidden onchange={(event) => addFiles(event.currentTarget.files)} />
      {:else}
        <span class="muted">Paste absolute paths or links. Dropping files works in the desktop app.</span>
      {/if}
    </div>
  </div>

  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button type="submit" class="start" disabled={disabled || pending || !brief.trim()}>
    <Scissors size={16} />{pending ? "Starting…" : "Start the cut"}
  </button>
</form>

<style>
  .intake {
    width: min(720px, 100%);
    margin: 0 auto;
    padding: 40px 24px 64px;
    display: grid;
    gap: 10px;
  }
  .eyebrow {
    letter-spacing: 0.18em;
    font-size: 10px;
  }
  h1 {
    margin: 4px 0 0;
    font-size: clamp(26px, 3.4vw, 38px);
    font-weight: 500;
    letter-spacing: -0.04em;
  }
  .lead {
    font-size: 13.5px;
    margin: 0 0 18px;
  }
  label {
    font-size: 12.5px;
    font-weight: 500;
    margin-top: 8px;
  }
  input,
  select,
  textarea {
    width: 100%;
    border: 1px solid var(--input);
    border-radius: 8px;
    padding: 8px 10px;
    background: white;
  }
  textarea {
    resize: vertical;
    line-height: 1.5;
  }
  .row-fields {
    display: grid;
    grid-template-columns: 1.4fr 1fr 1fr;
    gap: 12px;
  }
  .row-fields > div {
    display: grid;
    gap: 6px;
  }
  .drop {
    display: grid;
    gap: 8px;
    padding: 8px;
    border: 1px dashed var(--input);
    border-radius: 10px;
  }
  .drop.dragging {
    border-color: var(--accent);
    background: var(--accent-subtle);
  }
  .drop textarea {
    font-family: var(--font-mono);
    font-size: 12px;
  }
  .drop-actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .start {
    margin-top: 16px;
    justify-self: start;
    background: var(--primary) !important;
    color: white !important;
    border-color: var(--primary) !important;
  }
  .start:disabled {
    opacity: 0.4;
  }
  @media (max-width: 700px) {
    .row-fields {
      grid-template-columns: 1fr;
    }
  }
</style>
