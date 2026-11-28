<script lang="ts">
  import type { Snippet } from "svelte";
  let { media, artifact, showDocument, strip, feedback, activity }: { media: Snippet; artifact: Snippet; showDocument: boolean; strip: Snippet; feedback: Snippet; activity: Snippet } = $props();
</script>
<div class="canvas-layout">
  <main class="screen-room"><div class="screen-heading"><div><span>SCREENING ROOM</span><h1>在画面上，说清楚哪里需要改。</h1></div><span class="version-tag">HTML 场景预览 · 演示样片</span></div>{#if showDocument}<div class="canvas-document">{@render artifact()}</div>{:else}{@render media()}{/if}<div class="strip">{@render strip()}</div></main>
  <aside class="canvas-feedback">{@render feedback()}{@render activity()}</aside>
</div>
<style>
  .canvas-layout{display:grid;grid-template-columns:minmax(560px,1fr) 350px;height:calc(100dvh - 64px)}.screen-room{background:#202924;color:#eceee7;overflow:auto;padding:28px 32px 110px}.screen-heading{display:flex;justify-content:space-between;align-items:center;margin-bottom:24px}.screen-heading>div>span{font-size:9px;letter-spacing:.2em;color:#9eae9c}.screen-heading h1{font-size:19px;font-weight:400;margin:10px 0}.version-tag{font-size:10px;color:#a9b4a6;border:1px solid #475247;padding:6px 10px;border-radius:20px}.canvas-feedback{padding:24px 22px 110px;overflow:auto;background:#fcfcf8;border-left:1px solid #dfe3d8}.strip{margin-top:26px}
  .canvas-document{background:#fcfcf8;color:#273527;border-radius:8px;overflow:hidden}
</style>
