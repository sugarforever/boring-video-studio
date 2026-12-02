<script lang="ts" module>
  export type PlayerScene = { id: string; start: number; duration: number };
  export type PlayerInfo = {
    width: number;
    height: number;
    duration: number;
    rootId: string;
    scenes: PlayerScene[];
    timelines: string[];
    warnings: string[];
  };
</script>

<script lang="ts">
  // The app's native HyperFrames player. It plays a project's entry in a
  // sandboxed iframe driven by the preview runtime, and owns the transport:
  // play, pause, frame steps, scrubbing and loop. Every frame is a seek to the
  // playhead, as HyperFrames renders do, so what you scrub is what renders.
  import { onDestroy, untrack } from "svelte";
  import { Play, Pause, ChevronLeft, ChevronRight, Repeat, Volume2, VolumeX, LoaderCircle } from "@lucide/svelte";
  import { clamp, timecode } from "$lib/cut/preview-runtime.js";

  let {
    src,
    fps = 30,
    width = 1920,
    height = 1080,
    range,
    markers = [],
    label = "Preview",
    onready,
    onmarker,
  }: {
    src: string;
    fps?: number;
    width?: number;
    height?: number;
    /** Limit the transport to one scene's slot, in cut time. */
    range?: { start: number; duration: number };
    /** Scene ticks on the full-film scrubber. */
    markers?: { id: string; label: string; start: number }[];
    label?: string;
    onready?: (info: PlayerInfo) => void;
    onmarker?: (id: string) => void;
  } = $props();

  let iframe = $state<HTMLIFrameElement>();
  let stageWidth = $state(0);
  let status = $state<"loading" | "ready" | "error">("loading");
  let message = $state("");
  let info = $state<PlayerInfo>();
  let warnings = $state<string[]>([]);
  let t = $state(0);
  let playing = $state(false);
  let loop = $state(false);
  let muted = $state(false);
  let frameHandle = 0;
  let last = 0;

  const canvasWidth = $derived(info?.width ?? width);
  const canvasHeight = $derived(info?.height ?? height);
  const scale = $derived(stageWidth ? stageWidth / canvasWidth : 0);
  const start = $derived(range?.start ?? 0);
  const end = $derived(range ? range.start + range.duration : (info?.duration ?? 0));
  const frame = $derived(1 / fps);
  const lastFrame = $derived(Math.max(start, end - frame));

  function send(message: Record<string, unknown>) {
    iframe?.contentWindow?.postMessage({ source: "bvs-preview", ...message }, "*");
  }

  function seek(next: number) {
    t = clamp(next, start, lastFrame);
    send({ type: "seek", t });
  }

  function tick(now: number) {
    if (!playing) return;
    const elapsed = (now - last) / 1000;
    last = now;
    let next = t + elapsed;
    if (next >= end) {
      if (loop) {
        next = start;
      } else {
        t = lastFrame;
        pause();
        return;
      }
    }
    t = next;
    send({ type: "seek", t });
    frameHandle = requestAnimationFrame(tick);
  }

  function play() {
    if (status !== "ready" || end <= start) return;
    if (t >= lastFrame) t = start;
    playing = true;
    send({ type: "play", t });
    last = performance.now();
    cancelAnimationFrame(frameHandle);
    frameHandle = requestAnimationFrame(tick);
  }

  function pause() {
    playing = false;
    cancelAnimationFrame(frameHandle);
    send({ type: "pause", t });
  }

  function toggle() {
    if (playing) pause();
    else play();
  }

  function step(frames: number) {
    if (playing) pause();
    seek(Math.round(t * fps) / fps + frames * frame);
  }

  function onMessage(event: MessageEvent) {
    if (!iframe || event.source !== iframe.contentWindow) return;
    const data = event.data;
    if (!data || data.source !== "bvs-preview") return;
    if (data.type === "ready") {
      info = data as PlayerInfo;
      warnings = [...(data.warnings ?? [])];
      status = "ready";
      send({ type: "mute", muted });
      // A reload keeps the playhead where it was when it is still in range.
      seek(range && (t < range.start || t >= range.start + range.duration) ? range.start : t);
      onready?.(info);
    } else if (data.type === "error") {
      status = "error";
      message = String(data.message ?? "The preview could not start");
    } else if (data.type === "warning") {
      warnings = [...new Set([...warnings, String(data.message)])];
    }
  }

  // A new source (a changed project revision) reloads the preview.
  $effect(() => {
    void src;
    status = "loading";
    playing = false;
    cancelAnimationFrame(frameHandle);
    warnings = [];
  });

  // Moving to another scene stops playback and parks on its first frame.
  let rangeKey: string | undefined;
  $effect(() => {
    const key = range ? `${range.start}:${range.duration}` : undefined;
    const ready = status === "ready";
    untrack(() => {
      if (!ready || key === rangeKey) return;
      rangeKey = key;
      cancelAnimationFrame(frameHandle);
      playing = false;
      const target = range?.start ?? 0;
      send({ type: "pause", t: target });
      seek(target);
    });
  });

  onDestroy(() => cancelAnimationFrame(frameHandle));

  function keydown(event: KeyboardEvent) {
    if (event.target instanceof HTMLInputElement && event.target.type !== "range") return;
    const seconds = event.shiftKey ? fps : 1;
    if (event.key === " " || event.key === "k") toggle();
    else if (event.key === "ArrowLeft") step(-seconds);
    else if (event.key === "ArrowRight") step(seconds);
    else if (event.key === "Home") seek(start);
    else if (event.key === "End") seek(lastFrame);
    else return;
    event.preventDefault();
  }
</script>

<svelte:window onmessage={onMessage} />

<!-- The player is one focus stop whose keys drive the transport. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<section class="player" aria-label={label} tabindex="0" onkeydown={keydown}>
  <div class="stage" bind:clientWidth={stageWidth} style:aspect-ratio={`${canvasWidth} / ${canvasHeight}`}>
    {#key src}
      <iframe
        bind:this={iframe}
        {src}
        title={label}
        sandbox="allow-scripts"
        allow="autoplay"
        width={canvasWidth}
        height={canvasHeight}
        style:transform={`scale(${scale})`}
        tabindex="-1"
      ></iframe>
    {/key}
    <button type="button" class="stage-hit" aria-label={playing ? "Pause" : "Play"} onclick={toggle}></button>
    {#if status === "loading"}
      <div class="overlay" role="status"><LoaderCircle size={18} class="animate-spin" />Loading preview…</div>
    {:else if status === "error"}
      <div class="overlay error-overlay" role="alert">{message}</div>
    {/if}
  </div>

  <div class="transport">
    <button type="button" class="icon" aria-label={playing ? "Pause" : "Play"} title="Play/pause (Space)" onclick={toggle} disabled={status !== "ready"}>
      {#if playing}<Pause size={16} />{:else}<Play size={16} />{/if}
    </button>
    <button type="button" class="icon" aria-label="Previous frame" title="Previous frame (←, Shift for 1 s)" onclick={() => step(-1)} disabled={status !== "ready"}><ChevronLeft size={16} /></button>
    <button type="button" class="icon" aria-label="Next frame" title="Next frame (→, Shift for 1 s)" onclick={() => step(1)} disabled={status !== "ready"}><ChevronRight size={16} /></button>
    <div class="scrubber">
      <input
        type="range"
        aria-label="Playhead"
        min={start}
        max={lastFrame}
        step={frame}
        value={t}
        disabled={status !== "ready"}
        oninput={(event) => {
          if (playing) pause();
          seek(Number(event.currentTarget.value));
        }}
      />
      {#if !range && info && info.duration > 0}
        <div class="ticks" aria-hidden="true">
          {#each markers as marker (marker.id)}
            <button
              type="button"
              tabindex="-1"
              class="tick"
              style:left={`${(marker.start / info.duration) * 100}%`}
              title={marker.label}
              onclick={() => {
                seek(marker.start);
                onmarker?.(marker.id);
              }}
            ></button>
          {/each}
        </div>
      {/if}
    </div>
    <span class="timecode" aria-live="off">
      {timecode(t - start, fps)}<span class="muted">{" / "}{timecode(end - start, fps)}</span>
    </span>
    <button type="button" class="icon" class:on={loop} aria-pressed={loop} aria-label="Loop" title="Loop" onclick={() => (loop = !loop)}><Repeat size={15} /></button>
    <button
      type="button"
      class="icon"
      aria-pressed={muted}
      aria-label={muted ? "Unmute" : "Mute"}
      title={muted ? "Unmute" : "Mute"}
      onclick={() => {
        muted = !muted;
        send({ type: "mute", muted });
      }}>{#if muted}<VolumeX size={15} />{:else}<Volume2 size={15} />{/if}</button
    >
  </div>
  {#if range}<p class="range-note muted">Scene slot {timecode(range.start, fps)} – {timecode(range.start + range.duration, fps)} in the cut</p>{/if}
  {#if warnings.length}
    <details class="preview-warnings">
      <summary>Preview notes · {warnings.length}</summary>
      <ul>{#each warnings as warning}<li>{warning}</li>{/each}</ul>
    </details>
  {/if}
</section>

<style>
  .player {
    display: grid;
    gap: 8px;
    outline: none;
  }
  .player:focus-visible .stage {
    box-shadow: 0 0 0 2px var(--accent);
  }
  .stage {
    position: relative;
    width: 100%;
    overflow: hidden;
    border-radius: 10px;
    background: #0d0d0f;
  }
  iframe {
    position: absolute;
    left: 0;
    top: 0;
    border: 0;
    transform-origin: 0 0;
    pointer-events: none;
    background: #0d0d0f;
  }
  .stage-hit {
    position: absolute !important;
    inset: 0;
    width: 100%;
    height: 100%;
    border: 0 !important;
    border-radius: 0 !important;
    background: transparent !important;
    cursor: pointer;
  }
  .overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #d8d8d2;
    font-size: 13px;
    background: rgb(13 13 15 / 0.7);
    pointer-events: none;
    padding: 24px;
    text-align: center;
  }
  .error-overlay {
    color: #ffb4ab;
  }
  .transport {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .icon {
    min-height: 30px !important;
    width: 30px;
    padding: 0 !important;
  }
  .icon.on {
    color: var(--accent) !important;
    border-color: var(--accent) !important;
  }
  .scrubber {
    position: relative;
    flex: 1;
    min-width: 80px;
    display: flex;
    align-items: center;
  }
  .scrubber input {
    width: 100%;
    accent-color: var(--accent);
  }
  .ticks {
    position: absolute;
    left: 7px;
    right: 7px;
    top: -2px;
    height: 6px;
    pointer-events: none;
  }
  .tick {
    position: absolute !important;
    width: 2px;
    min-height: 0 !important;
    height: 8px;
    padding: 0 !important;
    border: 0 !important;
    border-radius: 1px !important;
    background: var(--muted) !important;
    transform: translateX(-1px);
    pointer-events: auto;
  }
  .timecode {
    font-family: var(--font-mono);
    font-size: 12px;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .range-note {
    margin: 0;
  }
  .preview-warnings {
    font-size: 12px;
    color: var(--warning);
  }
  .preview-warnings ul {
    margin: 6px 0 0;
    padding-left: 18px;
  }
</style>
