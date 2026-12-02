<script lang="ts">
  // 主题 — the identity of the whole cut, shown natively: what it argues and for
  // whom, its palette and type rendered as specimens, its style frames and its
  // sources, beside the full film playing in the native player.
  import HyperframesPlayer, { type PlayerInfo } from "./HyperframesPlayer.svelte";
  import type { CutSessionDetail } from "$lib/cut/manifest";

  let {
    detail,
    fileUrl,
    previewSrc,
    onscene,
    onready,
  }: {
    detail: CutSessionDetail;
    fileUrl: (path: string) => string;
    previewSrc?: string;
    onscene: (id: string) => void;
    onready?: (info: PlayerInfo) => void;
  } = $props();

  const project = $derived(detail.project);
  const theme = $derived(project?.theme);
  const markers = $derived(
    (project?.scenes ?? [])
      .filter((scene) => scene.startSeconds !== undefined)
      .map((scene) => ({ id: scene.id, label: `${scene.id} · ${scene.title}`, start: scene.startSeconds! })),
  );
  const sourcesById = $derived(new Map(detail.sources.map((source) => [source.id, source])));

  function readable(hex: string) {
    const value = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#1b1b19" : "#ffffff";
  }
  function duration(seconds?: number) {
    if (seconds === undefined) return "";
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }
  const isVideo = (location: string) => /\.(mp4|m4v|mov|webm|mkv)$/i.test(location);
  const isAudio = (location: string) => /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(location);
</script>

<div class="theme">
  <section class="film" aria-label="Full cut">
    {#if project?.composition && previewSrc}
      <HyperframesPlayer
        src={previewSrc}
        fps={project.format.fps}
        width={project.format.width}
        height={project.format.height}
        {markers}
        label="Full cut preview"
        onmarker={onscene}
        {onready}
      />
    {:else}
      <div class="placeholder" style:aspect-ratio={project ? `${project.format.width} / ${project.format.height}` : "16 / 9"}>
        <p><strong>No playable cut yet.</strong></p>
        <p class="muted">The preview appears here once 剪辑仔 builds the HyperFrames project and records its entry in cut-project.json.</p>
      </div>
    {/if}
  </section>

  <section class="identity" aria-label="Theme">
    <p class="eyebrow">THEME</p>
    <h2>{theme?.summary || "剪辑仔 is still shaping the argument."}</h2>
    <dl class="facts">
      {#if theme?.audience}<div><dt>Audience</dt><dd>{theme.audience}</dd></div>{/if}
      {#if theme?.angle}<div><dt>Through-line</dt><dd>{theme.angle}</dd></div>{/if}
      {#if project}<div><dt>Format</dt><dd>{project.format.width}×{project.format.height} · {project.format.fps} fps{#if project.composition?.durationSeconds}{" · "}{duration(project.composition.durationSeconds)}{/if}</dd></div>{/if}
    </dl>
  </section>

  <section class="look" aria-label="Look">
    <p class="eyebrow">LOOK</p>
    {#if theme?.look}<p class="look-text">{theme.look}</p>{/if}
    {#if theme?.palette?.length}
      <ul class="palette" aria-label="Palette">
        {#each theme.palette as colour, index (index)}
          <li style:background={colour.hex} style:color={readable(colour.hex)}>
            <span>{colour.name ?? ""}</span><code>{colour.hex.toUpperCase()}</code>
          </li>
        {/each}
      </ul>
    {/if}
    {#if theme?.typography?.length}
      <ul class="type" aria-label="Typography">
        {#each theme.typography as face, index (index)}
          <li>
            <span class="eyebrow">{face.role} · {face.family}{face.weight ? ` ${face.weight}` : ""}</span>
            <span class="specimen" style:font-family={`"${face.family}", ${face.role === "mono" ? "monospace" : "sans-serif"}`} style:font-weight={face.weight ?? 400}>
              {face.sample || project?.title || "Aa"}
            </span>
          </li>
        {/each}
      </ul>
      <p class="muted">Specimens use fonts installed on this Mac; renders use the fonts the project ships.</p>
    {/if}
    {#if theme?.styleFrames?.length}
      <div class="frames">
        {#each theme.styleFrames as still (still)}<img src={fileUrl(still)} alt={`Style frame ${still}`} loading="lazy" />{/each}
      </div>
    {/if}
    {#if theme?.continuity}<p><span class="eyebrow">CONTINUITY</span><br />{theme.continuity}</p>{/if}
    {#if !theme?.look && !theme?.palette?.length && !theme?.typography?.length}
      <p class="muted">The look appears once 剪辑仔 chooses it in the plan stage.</p>
    {/if}
  </section>

  <section class="sources" aria-label="Sources">
    <p class="eyebrow">SOURCES</p>
    {#if !(project?.sources.length || detail.sources.length)}<p class="muted">No sources yet.</p>{/if}
    <ul>
      {#each project?.sources ?? [] as source (source.id)}
        {@const local = sourcesById.get(source.id)}
        <li>
          <div class="source-head">
            <strong>{source.label ?? source.id}</strong>
            {#if source.durationSeconds}<span class="muted">{duration(source.durationSeconds)}</span>{/if}
          </div>
          <span class="location muted">{source.location}</span>
          {#if source.captions}<span class="muted">Captions: {source.captions}</span>{/if}
          {#if local?.kind === "file" && local.location === source.location}
            {#if isVideo(local.location)}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video controls preload="metadata" src={`/api/cut/sessions/${detail.id}/sources/${local.id}`}></video>
            {:else if isAudio(local.location)}
              <audio controls preload="metadata" src={`/api/cut/sessions/${detail.id}/sources/${local.id}`}></audio>
            {/if}
          {:else if /^https?:\/\//i.test(source.location)}
            <a href={source.location} target="_blank" rel="noopener noreferrer">Open link</a>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
</div>

<style>
  .theme {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(260px, 1fr);
    gap: 20px 28px;
    align-items: start;
  }
  .film {
    grid-row: span 2;
  }
  .placeholder {
    display: grid;
    place-content: center;
    gap: 4px;
    padding: 24px;
    text-align: center;
    border: 1px dashed var(--input);
    border-radius: 10px;
    background: var(--inset);
  }
  .placeholder p {
    margin: 0;
  }
  h2 {
    margin: 6px 0 14px;
    font-size: 22px;
    line-height: 1.3;
    font-weight: 500;
    letter-spacing: -0.02em;
  }
  .facts {
    display: grid;
    gap: 10px;
    margin: 0;
  }
  .facts dt {
    font-size: 11px;
    color: var(--muted);
  }
  .facts dd {
    margin: 2px 0 0;
    line-height: 1.5;
  }
  .look,
  .sources {
    grid-column: 1 / -1;
  }
  .look-text {
    margin: 6px 0 12px;
    line-height: 1.6;
  }
  .palette {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 0;
    margin: 0 0 16px;
    list-style: none;
  }
  .palette li {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    width: 120px;
    height: 88px;
    padding: 10px;
    border-radius: 8px;
    border: 1px solid rgb(0 0 0 / 0.08);
    font-size: 12px;
  }
  .palette code {
    font-family: var(--font-mono);
    font-size: 11px;
  }
  .type {
    display: grid;
    gap: 14px;
    padding: 0;
    margin: 0 0 6px;
    list-style: none;
  }
  .type li {
    display: grid;
    gap: 2px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }
  .specimen {
    font-size: 34px;
    line-height: 1.2;
    overflow-wrap: anywhere;
  }
  .frames {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 10px;
    margin: 12px 0;
  }
  .frames img {
    width: 100%;
    border-radius: 8px;
    border: 1px solid var(--border);
  }
  .sources ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: 12px;
    padding: 0;
    margin: 6px 0 0;
    list-style: none;
  }
  .sources li {
    display: grid;
    gap: 4px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    align-content: start;
  }
  .source-head {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .location {
    overflow-wrap: anywhere;
  }
  .sources video,
  .sources audio {
    width: 100%;
    margin-top: 6px;
    border-radius: 6px;
  }
  @container cut-main (max-width: 760px) {
    .theme {
      grid-template-columns: minmax(0, 1fr);
    }
    .film {
      grid-row: auto;
    }
  }
</style>
