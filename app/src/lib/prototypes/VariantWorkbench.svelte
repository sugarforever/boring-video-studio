<script lang="ts">
  import type { Snippet } from "svelte";
  let { navigation, artifact, feedback, activity }: { navigation: Snippet; artifact: Snippet; feedback: Snippet; activity: Snippet } = $props();
</script>
<div class="workbench-layout">
  <aside class="project-rail">{@render navigation()}</aside>
  <main class="document-column">{@render artifact()}</main>
  <aside class="feedback-rail">{@render feedback()}{@render activity()}</aside>
</div>
<style>
  .workbench-layout{display:grid;grid-template-columns:218px minmax(380px,1fr) 330px;height:calc(100dvh - 64px);min-height:0}
  .project-rail{background:#f6f6f2;border-right:1px solid #e6e7e0;overflow:auto;padding:24px 14px 110px}
  .document-column{overflow:auto;background:#fbfbf8;padding-bottom:100px}
  .feedback-rail{overflow:auto;border-left:1px solid #e6e7e0;padding:22px 20px 100px;background:white}
  @media(max-width:1100px){.workbench-layout{grid-template-columns:180px minmax(300px,1fr) 290px}.feedback-rail{padding:18px 14px 100px}}
</style>
