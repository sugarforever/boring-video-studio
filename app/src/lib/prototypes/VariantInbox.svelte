<script lang="ts">
  import type { Snippet } from "svelte";
  let { queue, artifact, feedback, activity }: { queue: Snippet; artifact: Snippet; feedback: Snippet; activity: Snippet } = $props();
</script>
<main class="inbox-layout">
  <div class="inbox-page">
    <div class="inbox-heading"><span>REVIEW INBOX</span><h1>把你的判断，留给最重要的地方。</h1><p>智能体把需要你看的内容送到这里。看一处，改一处，再继续。</p></div>
    {@render queue()}
    <div class="inbox-card">{@render artifact()}<div class="inbox-conversation">{@render feedback()}{@render activity()}</div></div>
  </div>
</main>
<style>
  .inbox-layout{height:calc(100dvh - 64px);overflow:auto;background:#f0f1ec;padding:32px 36px 120px}
  .inbox-page{max-width:1000px;margin:auto}.inbox-heading>span{font-size:10px;letter-spacing:.18em;color:#7b8477}.inbox-heading h1{font-size:27px;letter-spacing:-.035em;font-weight:500;margin:12px 0}.inbox-heading p{font-size:13px;color:#71776c;margin-bottom:26px}
  .inbox-card{margin-top:22px;background:white;border:1px solid #dfe3d8;border-radius:14px;overflow:hidden;box-shadow:0 6px 24px #1e2b1110}.inbox-conversation{border-top:1px solid #e7e9e2;background:#fafbf6;padding:24px 40px;display:grid;grid-template-columns:1fr 310px;gap:36px}
</style>
