<script lang="ts">
  // A kind without a viewer yet: say so, and offer Export.
  import type { ViewerProps } from "./index";

  let { artifact }: ViewerProps = $props();
</script>

<div class="notice">
  <p>The {artifact.kind} viewer arrives with Picture review. Export it to open it elsewhere.</p>
</div>

<style>
  .notice {
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
  }
  .notice p {
    margin: 0;
  }
</style>
