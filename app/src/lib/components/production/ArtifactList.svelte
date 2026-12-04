<script lang="ts">
  // A Production's Artifacts, grouped by Review Point, with Intermediate
  // Artifacts apart (docs/contexts/production/GLOSSARY.md).
  import { FileText, Film, Clapperboard, AudioLines, Image, Braces } from "@lucide/svelte";
  import type { ArtifactKind, ProductionArtifacts } from "$lib/productions";

  let {
    catalog,
    selected,
    onselect,
  }: { catalog: ProductionArtifacts; selected?: string; onselect: (id: string) => void } = $props();

  const icons = { text: FileText, composition: Clapperboard, video: Film, audio: AudioLines, image: Image, record: Braces } satisfies Record<ArtifactKind, unknown>;
  const groups = $derived([
    ...catalog.reviewPoints.map((point) => ({
      id: point.id,
      label: point.label,
      artifacts: catalog.artifacts.filter((artifact) => artifact.reviewPoint === point.id),
    })),
    { id: "intermediate", label: "Intermediate", artifacts: catalog.artifacts.filter((artifact) => !artifact.reviewPoint) },
  ]);
</script>

<nav class="artifacts" aria-label="Artifacts">
  {#each groups as group (group.id)}
    <section aria-label={group.label}>
      <h3>
        {group.label}
        {#if catalog.gates?.[group.id]}
          {@const gate = catalog.gates[group.id]}
          <span class="gate" class:passed={gate.passed} title={gate.passed ? "The agent may move past this Review Point" : "The agent stops here until you approve all of it"}>
            {gate.passed ? "Passed" : "Not passed"}
          </span>
        {/if}
      </h3>
      {#if !group.artifacts.length}
        <p class="muted">Nothing yet</p>
      {/if}
      {#each group.artifacts as artifact (artifact.id)}
        {@const Icon = icons[artifact.kind]}
        <button
          type="button"
          class:active={artifact.id === selected}
          aria-current={artifact.id === selected ? "true" : undefined}
          title={artifact.path}
          onclick={() => onselect(artifact.id)}
        >
          <Icon size={14} aria-hidden="true" />
          <span class="label">{artifact.label}</span>
          {#if artifact.review?.approval}
            <span class="state" class:stale={artifact.review.approval.stale}>{artifact.review.approval.stale ? "Stale" : "Approved"}</span>
          {/if}
        </button>
      {/each}
    </section>
  {/each}
</nav>

<style>
  .artifacts {
    display: grid;
    gap: 14px;
    align-content: start;
  }
  section {
    display: grid;
    gap: 2px;
  }
  h3 {
    margin: 0 0 4px;
    padding: 0 8px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  p {
    margin: 0;
    padding: 2px 8px;
    font-size: 12px;
  }
  button {
    display: flex !important;
    align-items: center;
    justify-content: flex-start !important;
    gap: 8px;
    width: 100%;
    min-height: 30px !important;
    padding: 4px 8px !important;
    border: 0 !important;
    border-radius: 7px !important;
    background: none !important;
    color: var(--text) !important;
    font-size: 13px;
    text-align: left;
  }
  button span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button:hover,
  button.active {
    background: #efefec !important;
  }
  h3 .gate {
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 999px;
    background: #efefec;
    color: var(--muted);
    font-size: 10px;
    letter-spacing: 0;
    text-transform: none;
  }
  h3 .gate.passed {
    background: #e6f4ea;
    color: #1e6b34;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
  }
  .state {
    padding: 0 6px;
    border-radius: 999px;
    background: #e6f4ea;
    color: #1e6b34;
    font-size: 10.5px;
    font-weight: 600;
  }
  .state.stale {
    background: #fdf1dc;
    color: #8a5a00;
  }
</style>
