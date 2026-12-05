<script lang="ts">
  import { page } from "$app/state";
  import { Clapperboard, MessagesSquare, Mic, Scissors } from "@lucide/svelte";
  import { MODES, modeFor, type ModeId } from "$lib/modes";

  let { compact = false }: { compact?: boolean } = $props();
  const current = $derived(modeFor(page.url.pathname));
  const icons = { chat: MessagesSquare, production: Clapperboard, narration: Mic, cut: Scissors } satisfies Record<ModeId, unknown>;
</script>

<nav class="modes" class:compact aria-label="Modes">
  {#each MODES as mode (mode.id)}
    {@const Icon = icons[mode.id]}
    <a href={mode.href} aria-current={mode.id === current ? "page" : undefined} title={mode.description}>
      <Icon size={15} aria-hidden="true" />
      <span>{mode.label}</span>
    </a>
  {/each}
</nav>

<style>
  /* Two by two, so four labels stay readable in a 200px sidebar. */
  .modes {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px;
    padding: 3px;
    border-radius: 9px;
    background: var(--inset);
    border: 1px solid var(--border);
  }
  a {
    flex: 1 1 0;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 30px;
    padding: 4px 6px;
    border-radius: 6px;
    font-size: 11.5px;
    line-height: 1.2;
    color: var(--muted);
    text-decoration: none;
    white-space: nowrap;
  }
  a:hover {
    color: var(--text);
  }
  a[aria-current="page"] {
    background: white;
    color: var(--text);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);
    font-weight: 500;
  }
  .compact {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .compact a span {
    display: none;
  }
</style>
