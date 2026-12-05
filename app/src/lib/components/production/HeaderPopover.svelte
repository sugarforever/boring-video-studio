<script lang="ts">
  import type { Component, Snippet } from "svelte";
  import { X } from "@lucide/svelte";

  // A button in the Production header that opens a panel beneath it: the
  // Review and the Production's Voice.

  let {
    open = $bindable(false),
    icon: Icon,
    label,
    title,
    region,
    highlight = false,
    width = 420,
    badge,
    children,
  }: {
    open?: boolean;
    icon: Component<{ size?: number }>;
    label: string;
    /** The panel's heading. */
    title: string;
    /** The panel's accessible name; the heading by default. */
    region?: string;
    /** Draws attention to the button, such as pending drafts. */
    highlight?: boolean;
    width?: number;
    badge?: Snippet;
    children: Snippet;
  } = $props();
</script>

<div class="popover">
  <button type="button" class="toggle" class:highlight aria-expanded={open} onclick={() => (open = !open)}>
    <Icon size={14} />{label}{@render badge?.()}
  </button>
  {#if open}
    <section class="panel" aria-label={region ?? title} style:width={`min(${width}px, 86vw)`}>
      <header>
        <h2>{title}</h2>
        <button type="button" class="close" aria-label="Close" onclick={() => (open = false)}><X size={14} /></button>
      </header>
      {@render children()}
    </section>
  {/if}
</div>

<style>
  .popover {
    position: relative;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 0;
    padding: 5px 12px;
    font-size: 12.5px;
    border-radius: 8px;
  }
  .toggle.highlight {
    border-color: #d9b44a;
  }
  .panel {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 20;
    display: grid;
    gap: 10px;
    max-height: 75vh;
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
  .close {
    min-height: 0;
    padding: 3px;
    border: 0;
    background: transparent;
  }
</style>
