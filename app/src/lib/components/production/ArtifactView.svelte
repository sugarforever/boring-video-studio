<script lang="ts">
  // One Artifact, shown by its kind. Text renders as read-only Markdown; other
  // kinds get their viewers in later steps and meanwhile show where they are.
  // Every Artifact can be exported as its own file.
  import MarkdownIt from "markdown-it";
  import { Download } from "@lucide/svelte";
  import type { ProductionArtifact } from "$lib/productions";

  let { productionId, artifact }: { productionId: string; artifact: ProductionArtifact } = $props();

  const md = new MarkdownIt({ html: false, linkify: false });
  // Images would fetch from wherever the agent pointed them; show their text instead.
  md.renderer.rules.image = (tokens, idx) => md.utils.escapeHtml(tokens[idx].content);
  /** Only web links stay clickable; anything else renders as text. */
  function render(content: string) {
    const tokens = md.parse(content, {});
    for (const token of tokens) {
      if (!token.children) continue;
      const drop = new Set<number>();
      token.children.forEach((child, index) => {
        if (child.type !== "link_open") return;
        if (/^https?:\/\//i.test(String(child.attrGet("href") ?? ""))) {
          child.attrSet("rel", "noopener noreferrer");
          child.attrSet("target", "_blank");
          return;
        }
        drop.add(index);
        const end = token.children!.findIndex((c, j) => j > index && c.type === "link_close");
        if (end >= 0) drop.add(end);
      });
      token.children = token.children.filter((_, index) => !drop.has(index));
    }
    return md.renderer.render(tokens, md.options, {});
  }

  const fileUrl = $derived(
    `/api/productions/${productionId}/files/${artifact.path.split("/").map(encodeURIComponent).join("/")}`,
  );
  let text = $state<string>();
  let error = $state("");

  // Reload whenever the Artifact's version changes.
  $effect(() => {
    const url = fileUrl;
    const kind = artifact.kind;
    void artifact.digest;
    if (kind !== "text") return;
    let cancelled = false;
    error = "";
    void fetch(url, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw Error("This file could not be read");
        const body = await response.text();
        if (!cancelled) text = body;
      })
      .catch((e) => {
        if (!cancelled) error = (e as Error).message;
      });
    return () => (cancelled = true);
  });
</script>

<article class="view" aria-label={artifact.label}>
  <header>
    <div>
      <h2>{artifact.label}</h2>
      <p class="muted"><code>{artifact.path}</code></p>
    </div>
    <a class="export" href={`${fileUrl}?download=1`} download>
      <Download size={14} />Export{artifact.kind === "text" ? " Markdown" : ""}
    </a>
  </header>
  {#if error}
    <p class="error" role="alert">{error}</p>
  {:else if artifact.kind === "text"}
    {#if text === undefined}
      <p class="muted">Loading…</p>
    {:else}
      <div class="markdown">{@html render(text)}</div>
    {/if}
  {:else}
    <div class="notice">
      <p>The {artifact.kind} viewer arrives with Picture review. Export it to open it elsewhere.</p>
    </div>
  {/if}
</article>

<style>
  .view {
    display: grid;
    gap: 16px;
    min-width: 0;
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 600;
  }
  header p {
    margin: 2px 0 0;
    font-size: 12px;
  }
  .export {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: white;
    color: var(--text);
    font-size: 12.5px;
    text-decoration: none;
    white-space: nowrap;
  }
  .export:hover {
    background: #f4f4f1;
  }
  .markdown {
    max-width: 760px;
    padding: 24px 28px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
    line-height: 1.7;
    overflow-wrap: anywhere;
  }
  .markdown :global(h1) {
    font-size: 22px;
    margin: 0 0 12px;
  }
  .markdown :global(h2) {
    font-size: 18px;
    margin: 20px 0 8px;
  }
  .markdown :global(h3) {
    font-size: 15px;
    margin: 16px 0 6px;
  }
  .markdown :global(pre) {
    overflow: auto;
    padding: 12px;
    border-radius: 8px;
    background: var(--inset);
  }
  .markdown :global(table) {
    border-collapse: collapse;
  }
  .markdown :global(th),
  .markdown :global(td) {
    border: 1px solid var(--border);
    padding: 4px 8px;
  }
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
