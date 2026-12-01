<script lang="ts">
  // THROWAWAY: three artifact-review layouts on /?prototype=review&variant=A|B|C.
  // Question: where should review live, and how should one-click feedback return to an agent?
  // All revisions below are scripted, in-memory demonstrations. No model or file writes.
  import { onMount, tick, untrack } from "svelte";
  import { page } from "$app/stores";
  import { goto } from "$app/navigation";
  import { dev } from "$app/environment";
  import { ArrowLeft, ArrowRight, Check, CheckCheck, ChevronDown, FileText, MessageSquare, Send, Play, Pause, RotateCcw, MapPin, Pencil, GitCompareArrows, X, BookOpen, Sparkles, CornerDownLeft, Circle, CircleCheck, LoaderCircle, PanelRightClose, Code, AudioLines, Film, Layers, ExternalLink } from "@lucide/svelte";
  import VariantWorkbench from "./VariantWorkbench.svelte";
  import VariantInbox from "./VariantInbox.svelte";
  import VariantCanvas from "./VariantCanvas.svelte";
  import { stages, initialBlocks, previewHTML, type Stage } from "./review-prototype-data";

  type Feedback = { id: number; stage: Stage; block: string; quote: string; text: string; kind: "comment" | "edit" | "pin"; revision: number; status: "draft" | "submitted" | "review" | "resolved"; replacement?: string; x?: number; y?: number; time?: number };
  let stage = $state<Stage>("article");
  let ready = $state(false);
  let blocks = $state(structuredClone(initialBlocks));
  let before = $state(structuredClone(initialBlocks));
  let versions = $state<Record<Stage, number>>({ topic: 1, article: 1, beats: 1, narration: 1, scenes: 1, storyboard: 1, video: 1 });
  let comments = $state<Feedback[]>([
    { id: 1, stage: "article", block: "opening", quote: "就能自动完成研究、写稿、设计和制作", text: "这里别承诺全自动，强调用户确认内容后才进入画面制作。", kind: "comment", revision: 1, status: "draft" },
    { id: 2, stage: "scenes", block: "s02", quote: "S02 · 00:01.8 · 画面标题", text: "标题再大一点。先让人读清楚，不要一下出现所有节点。", kind: "pin", revision: 1, status: "draft", x: 61, y: 38, time: 1.8 },
    { id: 3, stage: "narration", block: "b02-p01", quote: "产物审阅机制能够有效提升", text: "这句太书面了，拆成能直接读出来的短句。", kind: "comment", revision: 1, status: "draft", time: 2.4 },
  ]);
  let activeBlock = $state("opening");
  let selection = $state("");
  let selectionPosition = $state({ x: 0, y: 0 });
  let composing = $state(false);
  let draft = $state("");
  let editMode = $state(false);
  let editText = $state("");
  let notice = $state("");
  let agentState = $state<"idle" | "working" | "review">("idle");
  let workingStage = $state<Stage | null>(null);
  let agentStep = $state(0);
  let showDiff = $state(false);
  let showState = $state(false);
  let showImpact = $state(false);
  let approved = $state<Stage[]>(["topic"]);
  let stale = $state<Stage[]>([]);
  let impact = $state<Stage[]>([]);
  let pinMode = $state(false);
  let pin = $state<{ x: number; y: number } | null>(null);
  let time = $state(1.8);
  let playing = $state(false);
  let audioMode = $state(false);
  let previewFrame = $state<HTMLIFrameElement>();
  let lastAction = $state("打开演示");
  let activity = $state<string[]>([]);
  let activityFor = $state<Stage | null>(null);
  let composer = $state<HTMLTextAreaElement>();
  const variants = [{ id: "A", name: "文档工作台", detail: "产物居中，评论常驻" }, { id: "B", name: "待审收件箱", detail: "智能体送审，你逐项判断" }, { id: "C", name: "画面审片台", detail: "先看片，再落点与标时间" }];
  const variant = $derived(["A", "B", "C"].includes($page.url.searchParams.get("variant") || "") ? $page.url.searchParams.get("variant")! : "A");
  const current = $derived(stages.find(item => item.id === stage)!);
  const currentComments = $derived(comments.filter(comment => comment.stage === stage));
  const pending = $derived(currentComments.filter(comment => comment.status === "draft"));
  const awaiting = $derived(currentComments.filter(comment => comment.status === "review"));
  const unresolved = $derived(currentComments.filter(comment => comment.status !== "resolved"));
  const mediaStage = $derived(["scenes", "storyboard", "video"].includes(stage));
  const active = $derived(blocks[stage].find(block => block.id === activeBlock) ?? blocks[stage][0]);
  const isWorking = $derived(agentState === "working");
  const approvalGate = $derived(stage === "topic" || stage === "article");
  const serialized = $derived(JSON.stringify({ variant, artifact: current.file, owner: current.owner, revision: versions[stage], target: { block: activeBlock, quote: selection, time: mediaStage || audioMode ? time : null, pin }, composer: { open: composing, draft, editMode, editText }, agent: { state: agentState, workingStage, activityFor, step: agentStep }, feedback: comments, approved, stale, impacted: impact, lastAction }, null, 2));
  $effect(() => { previewFrame?.contentWindow?.postMessage({ type: "seek", time, revised: versions[stage] > 1 }, "*"); });
  $effect(() => { variant; lastAction; console.info("[review prototype state]", JSON.parse(untrack(() => serialized))); });
  onMount(() => {
    ready = true;
    if (variant === "C") selectStage("scenes");
    const timer = setInterval(() => { if (playing) time = (time + .08) % 5; }, 80);
    return () => clearInterval(timer);
  });
  function selectStage(id: Stage) {
    stage = id; activeBlock = blocks[id][0].id; selection = ""; composing = false; editMode = false; pinMode = false; pin = null; playing = false; audioMode = false; notice = "";
    lastAction = `打开 ${stages.find(item => item.id === id)!.file}`;
  }
  function switchVariant(direction: number) {
    const next = variants[(variants.findIndex(item => item.id === variant) + direction + 3) % 3];
    const url = new URL($page.url); url.searchParams.set("variant", next.id);
    void goto(url.pathname + url.search, { replaceState: true, noScroll: true, keepFocus: true });
    if (next.id === "C" && !mediaStage) selectStage("scenes");
    lastAction = `切换方案 ${next.id}，反馈保留`;
  }
  function keyboard(event: KeyboardEvent) {
    if ((event.target as HTMLElement)?.closest('input, textarea, [contenteditable="true"]')) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); switchVariant(event.key === "ArrowLeft" ? -1 : 1); }
    if (event.key === "Escape") { selection = ""; composing = false; pinMode = false; showState = false; }
  }
  function selectText(event: MouseEvent | KeyboardEvent) {
    const selected = window.getSelection();
    if (!selected?.toString().trim() || !selected.rangeCount) return;
    const node = selected.anchorNode?.parentElement?.closest<HTMLElement>("[data-block-id]");
    if (!node) return;
    activeBlock = node.dataset.blockId!;
    selection = selected.toString().trim();
    const rect = selected.getRangeAt(0).getBoundingClientRect();
    selectionPosition = { x: Math.min(Math.max(rect.left, 20), window.innerWidth - 290), y: Math.max(rect.top - 48, 72) };
    lastAction = `选中 ${activeBlock} 的文字`;
  }
  async function startComment(id = activeBlock, quote = selection) {
    activeBlock = id; selection = quote || blocks[stage].find(block => block.id === id)?.text.slice(0, 48) || current.file;
    composing = true; editMode = false; selectionPosition.y = -1;
    await tick(); composer?.focus(); composer?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  async function startEdit() {
    editMode = true; composing = true; editText = active.text; selectionPosition.y = -1;
    await tick(); composer?.focus();
  }
  function addComment(dispatch = false) {
    if (!(editMode ? editText.trim() : draft.trim())) return;
    comments.push({ id: Date.now(), stage, block: active.id, quote: selection || active.heading || current.file, text: editMode ? "采用我的改写，检查前后衔接。" : draft.trim(), kind: editMode ? "edit" : pin ? "pin" : "comment", replacement: editMode ? editText : undefined, revision: versions[stage], status: "draft", ...(pin ? { ...pin } : {}), ...(mediaStage || audioMode ? { time } : {}) });
    composing = false; draft = ""; editMode = false; pin = null; selection = "";
    lastAction = "添加反馈，尚未提交";
    if (dispatch) void dispatchFeedback();
    else notice = "已加入这一轮反馈。可以继续批注，或一键交给智能体。";
  }
  async function dispatchFeedback() {
    if (isWorking || !pending.length) return;
    const own = stage;
    const batch = pending.map(comment => comment.id);
    before[own] = structuredClone($state.snapshot(blocks[own]));
    comments = comments.map(comment => batch.includes(comment.id) ? { ...comment, status: "submitted" } : comment);
    agentState = "working"; workingStage = own; activityFor = own; agentStep = 0; notice = ""; activity = [];
    lastAction = `一键提交 ${batch.length} 条反馈，绑定 ${current.file} @ r${versions[own]}`;
    const steps = ["已收到反馈与定位信息", "回到对应产物，调整目标段落或场景", "保留稳定 ID，检查受影响的下游", "修订已就绪，等待你复核"];
    for (let index = 0; index < steps.length; index++) {
      await new Promise(resolve => setTimeout(resolve, 600));
      agentStep = index; activity = [...activity, steps[index]];
    }
    const targets = comments.filter(comment => batch.includes(comment.id));
    blocks[own] = blocks[own].map(block => {
      const feedback = targets.filter(comment => comment.block === block.id);
      return feedback.length ? { ...block, text: feedback.findLast(comment => comment.replacement)?.replacement || block.revised } : block;
    });
    versions[own]++;
    comments = comments.map(comment => batch.includes(comment.id) ? { ...comment, status: "review" } : comment);
    const downstream: Record<Stage, Stage[]> = { topic: ["article", "beats", "narration", "scenes", "storyboard", "video"], article: ["beats", "narration", "scenes", "storyboard", "video"], beats: ["narration", "scenes", "storyboard", "video"], narration: ["scenes", "storyboard", "video"], scenes: ["storyboard", "video"], storyboard: ["video"], video: [] };
    impact = downstream[own]; stale = [...new Set([...stale, ...impact])];
    approved = approved.filter(id => id !== own);
    agentState = "review"; workingStage = null; showDiff = true; showImpact = true;
    notice = "已按演示规则生成修订。评论保留，等待你确认修改是否解决问题。";
    lastAction = `修订 r${versions[own]} 待复核，未自动批准`;
  }
  function acceptRevision() {
    comments = comments.map(comment => comment.stage === stage && comment.status === "review" ? { ...comment, status: "resolved" } : comment);
    showDiff = false; agentState = "idle"; notice = approvalGate ? "本次反馈已解决。内容仍需你明确批准后才能推进。" : "本次反馈已解决。可以复核受影响的下游。";
    lastAction = `用户确认 r${versions[stage]} 的修订`;
  }
  function approveStage() {
    if (isWorking || unresolved.length) return;
    approved = [...new Set([...approved, stage])];
    stale = stale.filter(id => id !== stage);
    notice = `已明确批准 ${current.file} 的 r${versions[stage]}。可以进入下一阶段。`;
    lastAction = `用户批准 ${current.file}@r${versions[stage]}`;
  }
  function rejectComment(id: number) {
    comments = comments.map(comment => comment.id === id ? { ...comment, status: "draft", revision: versions[stage], text: `${comment.text} 请进一步调整，当前修改还没有解决。` } : comment);
    notice = "这条反馈已重新打开。补充意见后可再次提交。"; lastAction = `重新打开反馈 ${id}`;
  }
  function placePin(event: MouseEvent) {
    const bounds = event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null;
    if (!bounds) return;
    pin = { x: Math.round((event.clientX - bounds.left) / bounds.width * 100), y: Math.round((event.clientY - bounds.top) / bounds.height * 100) };
    pinMode = false; playing = false; activeBlock = stage === "scenes" ? "s02" : blocks[stage][0].id;
    void startComment(activeBlock, `${stage === "video" ? "成片" : "S02"} · ${formatTime(time)} · 画面落点`);
  }
  function formatTime(value: number) { return `00:${value.toFixed(1).padStart(4, "0")}`; }
  function reset() {
    if (isWorking) return;
    blocks = structuredClone(initialBlocks); before = structuredClone(initialBlocks);
    versions = { topic: 1, article: 1, beats: 1, narration: 1, scenes: 1, storyboard: 1, video: 1 };
    comments = [
      { id: 1, stage: "article", block: "opening", quote: "就能自动完成研究、写稿、设计和制作", text: "这里别承诺全自动，强调用户确认内容后才进入画面制作。", kind: "comment", revision: 1, status: "draft" },
      { id: 2, stage: "scenes", block: "s02", quote: "S02 · 00:01.8 · 画面标题", text: "标题再大一点。先让人读清楚，不要一下出现所有节点。", kind: "pin", revision: 1, status: "draft", x: 61, y: 38, time: 1.8 },
      { id: 3, stage: "narration", block: "b02-p01", quote: "产物审阅机制能够有效提升", text: "这句太书面了，拆成能直接读出来的短句。", kind: "comment", revision: 1, status: "draft", time: 2.4 },
    ];
    approved = ["topic"]; stale = []; impact = []; activity = []; activityFor = null; agentState = "idle"; showDiff = false; showImpact = false; composing = false; selection = ""; notice = "演示已重置。"; lastAction = "重置内存状态";
  }
</script>

<svelte:window onkeydown={keyboard} />
<div class="review-prototype" data-ready={ready} inert={!ready}>
  <header class="studio-header">
    <a class="studio-brand" href="/?prototype=review&variant=A"><img src="/studio.svg" alt="" /><span>Boring Video<span class="studio-small">STUDIO</span></span></a>
    <span class="header-divider"></span><span class="project-name">把想法，做成一条视频 <ChevronDown size={12} /></span>
    <span class="prototype-tag">交互原型 · 不写入项目</span>
    <div class="header-actions"><button class="quiet" onclick={() => showState = !showState}><Code size={14} />{showState ? "收起状态" : "查看状态"}</button><button class="quiet" onclick={reset} disabled={isWorking}><RotateCcw size={13} />重置演示</button><span class="avatar">W</span></div>
  </header>
  {#if variant === "A"}<VariantWorkbench navigation={projectNavigation} artifact={artifactView} feedback={feedbackView} activity={agentActivity} />
  {:else if variant === "B"}<VariantInbox queue={reviewQueue} artifact={artifactView} feedback={feedbackView} activity={agentActivity} />
  {:else}<VariantCanvas media={mediaView} artifact={artifactView} showDocument={!mediaStage} strip={filmstrip} feedback={feedbackView} activity={agentActivity} />{/if}
  {#if selection && !composing && selectionPosition.y > 0}
    <div class="selection-toolbar" style:left={`${selectionPosition.x}px`} style:top={`${selectionPosition.y}px`}>
      <button onclick={() => startComment()}><MessageSquare size={14} />评论</button><button onclick={startEdit}><Pencil size={14} />直接改文</button><button class="toolbar-close" aria-label="取消选择" onclick={() => selection = ""}><X size={13} /></button>
    </div>
  {/if}
  {#if showState}<aside class="state-drawer"><header><div><strong>原型当前状态</strong><p>仅内存 · 智能体行为为预设演示</p></div><button class="quiet" onclick={() => showState = false} aria-label="关闭状态"><X size={17} /></button></header><pre>{serialized}</pre></aside>{/if}
  {#if dev}<div class="prototype-switcher"><span class="switcher-label">PROTOTYPE</span><button onclick={() => switchVariant(-1)} aria-label="上一个方案"><ArrowLeft size={16} /></button><div><strong>{variant} · {variants.find(item => item.id === variant)!.name}</strong><small>{variants.find(item => item.id === variant)!.detail}</small></div><button onclick={() => switchVariant(1)} aria-label="下一个方案"><ArrowRight size={16} /></button><span class="switcher-count">{variants.findIndex(item => item.id === variant) + 1} / 3</span></div>{/if}
</div>

{#snippet projectNavigation()}
  <div class="rail-label">PROJECT / 001</div><h2 class="project-title">把想法，做成<br />一条视频。</h2><p class="rail-subtitle">内容驱动 · 约 3 分钟</p>
  <div class="rail-section">制作阶段 <span>7</span></div>
  <nav class="stage-navigation" aria-label="产物阶段">
    {#each stages as item, index}<button class:stage-active={stage === item.id} onclick={() => selectStage(item.id)}><span class="step-index" class:step-approved={approved.includes(item.id)}>{#if approved.includes(item.id)}<Check size={12} />{:else}{String(index + 1).padStart(2, "0")}{/if}</span><span><strong>{item.name}</strong><small>{stale.includes(item.id) ? "上游已改，待复核" : item.time}</small></span>{#if comments.some(comment => comment.stage === item.id && comment.status !== "resolved")}<span class="nav-dot"></span>{/if}</button>{/each}
  </nav>
  <div class="project-note"><Layers size={16} /><p>文件保持原位。<br />反馈、版本与修改一起走。</p></div>
{/snippet}

{#snippet artifactToolbar()}
  <div class="artifact-toolbar"><span class="file-crumb"><FileText size={14} />{current.file}<span class="revision">r{versions[stage]}</span></span><div class="artifact-tools"><button class:tool-active={showDiff} disabled={versions[stage] === 1} onclick={() => showDiff = !showDiff}><GitCompareArrows size={14} />{showDiff ? "查看正文" : "对照修订"}</button><button onclick={() => showState = !showState} aria-label="查看定位与版本"><Code size={14} /></button></div></div>
{/snippet}

{#snippet artifactView()}
  {@render artifactToolbar()}
  <div class="document-content">
    <div class="document-topline"><span class="document-eyebrow">{current.kind}</span><span class="document-status" class:status-approved={approved.includes(stage)}>{approved.includes(stage) ? "已批准" : awaiting.length ? "修改待复核" : stale.includes(stage) ? "需复核" : "草稿 · 待审阅"}</span></div>
    <h1 class="document-title">{stage === "article" ? "好视频，从一份好内容开始。" : stage === "topic" ? "让一个想法，有据可依。" : stage === "beats" ? "观众会怎样一步步理解？" : stage === "narration" ? "把书面内容，说给人听。" : stage === "scenes" ? "让内容，变成看得见的事件。" : stage === "storyboard" ? "安排每一个变化发生的时刻。" : "最后一次，像观众一样看。"}</h1>
    <div class="document-meta"><span>智能体提交</span><span>·</span><span>{stage === "article" ? "约 2 分钟阅读" : current.owner}</span><span>·</span><span>{unresolved.length ? `${unresolved.length} 处待讨论` : "暂无未解决评论"}</span></div>
    {#if stale.includes(stage)}<div class="stale-note"><Layers size={14} />上游产物已更新。这份内容需要复核，不能直接当作最新版继续。</div>{/if}
    {#if stage === "narration"}<div class="view-tabs"><button class:tab-active={!audioMode} onclick={() => audioMode = false}><FileText size={13} />口播稿</button><button class:tab-active={audioMode} onclick={() => audioMode = true}><AudioLines size={14} />录音与字幕对照</button></div>{/if}
    {#if mediaStage}{@render mediaView()}{/if}
    {#if audioMode}<div class="audio-preview"><div><AudioLines size={18} /><strong>旁白与字幕</strong><small>示意波形 · 未播放真实音频</small></div><div class="waveform">{#each Array.from({ length: 68 }, (_, i) => 10 + Math.sin(i * 1.7) ** 2 * 42) as height, index}<button class:wave-past={index / 68 < time / 5} style:height={`${height}px`} aria-label={`定位到 ${(index / 68 * 5).toFixed(1)} 秒`} onclick={() => time = index / 68 * 5}></button>{/each}</div><div class="audio-time"><span>{formatTime(time)}</span><button class="text-action" onclick={() => startComment(activeBlock, `旁白 ${formatTime(time)} · ${active.id}`)}>给这里留反馈</button><span>00:05.0</span></div></div>{/if}
    <div class="prose" data-review-document onmouseup={selectText} onkeyup={selectText} role="presentation">
      {#each blocks[stage] as block}<section class="prose-block" class:block-selected={activeBlock === block.id && composing} class:block-changed={showDiff && block.text !== before[stage].find(item => item.id === block.id)?.text} data-block-id={block.id}>
        <button class="block-comment" title="评论这段" aria-label={`评论 ${block.heading}`} onclick={() => startComment(block.id)}><MessageSquare size={14} /></button>
        {#if block.label}<div class="block-label">{block.label}</div>{/if}
        <h2>{block.heading}</h2>
        {#if showDiff && block.text !== before[stage].find(item => item.id === block.id)?.text}<div class="diff-before"><span>修改前</span><p>{before[stage].find(item => item.id === block.id)?.text}</p></div><div class="diff-after"><span>修改后</span><p>{block.text}</p></div>{:else}<p>{block.text}</p>{/if}
        {#if currentComments.some(comment => comment.block === block.id && comment.status !== "resolved")}<button class="inline-comment" onclick={() => { activeBlock = block.id; void startComment(block.id); }}><span class="comment-count">{currentComments.filter(comment => comment.block === block.id && comment.status !== "resolved").length}</span>处反馈 <ArrowRight size={12} /></button>{/if}
      </section>{/each}
    </div>
    <div class="document-end"><span>◆</span><p>选中文字留下评论，或直接改写。<br />反馈会自动带上文件、位置和当前版本。</p></div>
    {#if awaiting.length}<div class="accept-revision"><div><strong>这版修改，解决了你的反馈吗？</strong><p>确认后才关闭对应讨论，不自动批准整个阶段。</p></div><button class="review-primary" onclick={acceptRevision}><CheckCheck size={15} />确认本次修改</button></div>{/if}
    {#if approvalGate}<div class="approval-footer"><span>{approved.includes(stage) ? "这一版内容已经获得你的批准。" : "内容批准是独立决定，提交评论不会推进阶段。"}</span><button class="approve-button" disabled={isWorking || unresolved.length > 0 || approved.includes(stage)} onclick={approveStage}><Check size={14} />{approved.includes(stage) ? "已批准这一版" : stage === "topic" ? "批准选题与范围" : "批准这版文章"}</button></div>{/if}
  </div>
{/snippet}

{#snippet feedbackView()}
  <section class="feedback-panel">
    <div class="panel-heading"><div><span class="panel-eyebrow">REVIEW</span><h2>在这里，把它改好。</h2></div><span class="panel-count">{unresolved.length}</span></div>
    <p class="feedback-intro">{mediaStage ? "在画面上落点，或指定时间。反馈会带上镜头、版本和预览上下文。" : "不用复制内容回聊天。选中一句话，或者直接改写这一段。"}</p>
    <div class="feedback-tabs"><span>这一轮反馈</span><small>{current.file.split("/").at(-1)} · r{versions[stage]}</small></div>
    {#each currentComments as comment}<article class="feedback-thread" class:thread-resolved={comment.status === "resolved"} class:thread-review={comment.status === "review"}>
      <div class="thread-top"><span class="mini-avatar">W</span><strong>你</strong><small>{comment.status === "draft" ? "尚未提交" : comment.status === "submitted" ? "智能体处理中" : comment.status === "review" ? "等待你复核" : "已解决"}</small><span class="thread-version">r{comment.revision}</span></div>
      <button class="thread-anchor" onclick={() => { activeBlock = comment.block; if (comment.time !== undefined) time = comment.time; }}>
        {#if comment.kind === "pin"}<MapPin size={12} />{:else if comment.kind === "edit"}<Pencil size={12} />{:else}<span class="quote-mark">“</span>{/if}<span>{comment.quote}</span>
      </button>
      <p>{comment.text}</p>
      {#if comment.status === "review"}<div class="agent-reply"><Sparkles size={13} /><span>已调整对应内容。<button onclick={() => showDiff = true}>查看前后差异</button></span></div><div class="thread-actions"><button onclick={() => rejectComment(comment.id)}>仍需调整</button><button onclick={() => { comments = comments.map(item => item.id === comment.id ? { ...item, status: "resolved" } : item); }}><Check size={12} />这条已解决</button></div>{/if}
      {#if comment.status === "resolved"}<div class="resolved-label"><CircleCheck size={12} />由你确认解决</div>{/if}
    </article>{:else}<div class="empty-feedback"><MessageSquare size={25} /><p>你的第一条反馈<br />可以从一句话开始。</p></div>{/each}
    {#if composing}
      <div class="comment-composer"><div class="composer-heading"><strong>{editMode ? "直接改写" : pin ? "画面批注" : "添加评论"}</strong><button class="icon-quiet" aria-label="取消评论" onclick={() => { composing = false; selection = ""; pin = null; }}><X size={13} /></button></div><blockquote>{selection.slice(0, 140)}</blockquote>
        {#if editMode}<textarea bind:this={composer} bind:value={editText} rows="5" aria-label="改写内容" onkeydown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); addComment(true); } }}></textarea>{:else}<textarea bind:this={composer} bind:value={draft} rows="3" placeholder="哪里不对？希望怎么改？" aria-label="评论内容" onkeydown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); addComment(true); } }}></textarea>{/if}
        <div class="composer-buttons"><button class="text-action" onclick={() => addComment(false)} disabled={isWorking || !(editMode ? editText.trim() : draft.trim())}>先加入反馈</button><button class="review-primary small" onclick={() => addComment(true)} disabled={isWorking || !(editMode ? editText.trim() : draft.trim())}><Send size={12} />提交并修改</button></div><small class="shortcut-hint">⌘ / Ctrl + Enter 直接提交，不再回聊天发送</small>
      </div>
    {:else}<button class="add-feedback" disabled={isWorking} onclick={() => startComment(active.id)}><MessageSquare size={14} />补充一条反馈</button>{/if}
    <div class="dispatch-area"><button class="dispatch-button" disabled={!pending.length || isWorking} onclick={dispatchFeedback}>{#if isWorking}<LoaderCircle size={15} class="spin" />正在调整…{:else}<Sparkles size={15} />交给智能体修改{#if pending.length}<span>{pending.length}</span>{/if}{/if}</button><p>只提交这一产物的反馈，自动附上定位与版本。</p></div>
    {#if notice}<div class="review-notice" role="status">{notice}</div>{/if}
    {#if variant === "C" && awaiting.length}<button class="review-primary full" onclick={acceptRevision}><CheckCheck size={14} />确认本次修改</button>{/if}
  </section>
{/snippet}

{#snippet agentActivity()}
  <section class="agent-panel"><div class="agent-heading"><span class="agent-dot" class:agent-busy={isWorking}></span><strong>{isWorking ? "智能体正在处理" : awaiting.length ? "修订已交回" : "智能体在等你的反馈"}</strong><span>演示</span></div>
    {#if activity.length && activityFor === stage}<ol>{#each activity as item, index}<li><span>{index < agentStep || !isWorking ? "✓" : "·"}</span>{item}</li>{/each}</ol>{:else}<p>评论会作为结构化任务直接提交。修改后回到当前产物，保留讨论上下文。</p>{/if}
    {#if showImpact && impact.length && activityFor === stage}<div class="impact-panel"><button onclick={() => showImpact = !showImpact}><Layers size={13} />{impact.length} 个下游产物需复核<ChevronDown size={12} /></button><p>原型保守标记影响范围，尚未自动改写下游。</p>{#each stages.filter(item => impact.includes(item.id)) as item}<button class="impact-item" onclick={() => selectStage(item.id)}><span>{item.file}</span><ArrowRight size={11} /></button>{/each}</div>{/if}
  </section>
{/snippet}

{#snippet mediaView()}
  <div class="media-view" class:media-dark={variant === "C"}>
    <div class="media-top"><span><Film size={13} />{stage === "video" ? "成片预览" : "S02 · 先把内容讲清楚"}</span><span>{stale.includes(stage) ? "上游已改 · 待复核 · " : ""}r{versions[stage]} · {stage === "video" ? "交互样片，非真实导出视频" : "HTML 交互样片"}</span></div>
    <div class="preview-surface">
      <iframe bind:this={previewFrame} title="场景 HTML 交互样片" sandbox="allow-scripts" srcdoc={previewHTML} onload={() => previewFrame?.contentWindow?.postMessage({ type: "seek", time, revised: versions[stage] > 1 }, "*")}></iframe>
      {#each currentComments.filter(comment => comment.kind === "pin" && comment.status !== "resolved") as comment}<button class="frame-pin" style:left={`${comment.x}%`} style:top={`${comment.y}%`} aria-label={`画面批注 ${comment.id}`} onclick={() => { activeBlock = comment.block; time = comment.time ?? time; }}><MessageSquare size={12} />{comment.id}</button>{/each}
      {#if pin}<span class="new-pin" style:left={`${pin.x}%`} style:top={`${pin.y}%`}>+</span>{/if}
      {#if pinMode}<button class="pin-overlay" onclick={placePin} aria-label="点击画面放置批注"><span>点一下你想调整的位置</span></button>{/if}
    </div>
    <div class="playback"><button class="play-button" aria-label={playing ? "暂停预览" : "播放预览"} onclick={() => playing = !playing}>{#if playing}<Pause size={15} />{:else}<Play size={15} fill="currentColor" />{/if}</button><span class="timecode">{formatTime(time)}</span><input type="range" min="0" max="5" step="0.1" bind:value={time} aria-label="预览时间" /><span class="timecode">00:05.0</span><button class:pin-active={pinMode} class="pin-control" onclick={() => { pinMode = !pinMode; playing = false; }}><MapPin size={13} />画面批注</button></div>
    <div class="media-context"><span>关联旁白 <strong>b02-p01</strong></span><p>“这句话不顺？选中它，留一句意见。”</p><button class="text-action" onclick={() => startComment(stage === "scenes" ? "s02" : active.id, `${current.file} · ${formatTime(time)}`)}>评论这一时刻 <MessageSquare size={12} /></button></div>
  </div>
{/snippet}

{#snippet reviewQueue()}
  <div class="review-queue">
    {#each ["article", "narration", "scenes"] as id, index}{@const item = stages.find(value => value.id === id)!}<button class:queue-active={stage === id} onclick={() => selectStage(item.id)}><span class="queue-number">0{index + 1}</span><div><strong>{item.name}</strong><small>{comments.filter(comment => comment.stage === id && comment.status !== "resolved").length} 条待讨论 · r{versions[item.id]}</small></div><ArrowRight size={16} /></button>{/each}
  </div><div class="inbox-stage-links">查看其他产物：{#each stages.filter(item => !["article", "narration", "scenes"].includes(item.id)) as item}<button onclick={() => selectStage(item.id)}>{item.name}</button>{/each}</div>
{/snippet}

{#snippet filmstrip()}
  <div class="filmstrip-heading"><span>SCENES / STORYBOARD</span><button onclick={() => { selectStage("narration"); audioMode = true; }}>文稿与声音 <AudioLines size={13} /></button></div>
  <div class="filmstrip"><button onclick={() => { time = .2; }}><div class="mini-frame mini-a"><span>一个想法。</span></div><span>S01 · 00:00</span></button><button class="frame-current" onclick={() => { selectStage("scenes"); time = 1.8; }}><div class="mini-frame mini-b"><span>先把内容<br />讲清楚。</span><i>2</i></div><span>S02 · 00:24 <span>当前</span></span></button><button onclick={() => { time = 4; }}><div class="mini-frame mini-c"><span>改了什么，<br />你能看见。</span></div><span>S03 · 00:38</span></button><button class="all-scenes" onclick={() => selectStage("storyboard")}><Layers size={22} /><span>查看分镜稿</span></button></div>
  <div class="canvas-stage-links">{#each stages as item}<button class:current-stage-link={stage === item.id} onclick={() => selectStage(item.id)}>{item.name}</button>{/each}</div>
{/snippet}

<style>
  .review-prototype{--r-green:#294b38;--r-light:#e9f0e4;--r-ink:#252b24;--r-muted:#7a8276;--r-border:#e5e8df;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;color:var(--r-ink);background:#fafbf8;font-size:13px;height:100dvh;overflow:hidden}
  .review-prototype :global(button){cursor:pointer;font:inherit;letter-spacing:inherit}.review-prototype :global(button:disabled){cursor:default;opacity:.4}.review-prototype :global(button:focus-visible){outline:2px solid #6d8e5a;outline-offset:3px}.review-prototype :global(button:not([data-slot])){min-height:0;line-height:1.4}.review-prototype :global(input[type="range"]){accent-color:#90b66e;height:4px;padding:0;border:0;box-shadow:none;cursor:pointer}
  .studio-header{height:64px;display:flex;gap:20px;align-items:center;border-bottom:1px solid var(--r-border);background:#fff;padding:0 23px}.studio-brand{display:flex;align-items:center;gap:9px;text-decoration:none;color:#272d25;line-height:1.1;font-weight:600;font-size:13px}.studio-brand img{width:29px;height:29px}.studio-small{display:block;font-size:8px;letter-spacing:.25em;margin-top:4px}.header-divider{height:24px;width:1px;background:var(--r-border)}.project-name{display:flex;gap:10px;align-items:center;font-size:12px}.prototype-tag{font-size:9px;color:#9b815a;background:#f7f2e7;padding:4px 7px;border-radius:4px}.header-actions{margin-left:auto;display:flex;align-items:center;gap:18px}.quiet{border:0;background:none;color:#7e8579;padding:4px 0;display:inline-flex;align-items:center;gap:6px;font-size:10px}.avatar{width:28px;height:28px;border-radius:50%;background:#e5eadd;color:#5d7156;display:grid;place-items:center;font-size:11px;font-weight:600}
  .rail-label{font-size:9px;letter-spacing:.15em;color:#87907f}.project-title{font-size:22px;font-weight:500;letter-spacing:-.04em;line-height:1.4;margin:16px 6px 10px}.rail-subtitle{color:#8b9186;font-size:10px;margin:0 6px 32px}.rail-section{font-size:10px;color:#899280;display:flex;justify-content:space-between;padding:0 7px;margin-bottom:12px}.rail-section span{color:#a9b19f}.stage-navigation{display:grid;gap:5px}.stage-navigation button{border:0;background:none;text-align:left;display:flex;align-items:center;gap:11px;padding:12px 10px;border-radius:8px;color:#737d6e;width:100%}.stage-navigation button.stage-active{background:#e8edde;color:#2a4930}.stage-navigation button>span:nth-child(2){display:grid;gap:5px}.stage-navigation strong{font-size:11px;font-weight:500}.stage-navigation small{font-size:9px;opacity:.6}.step-index{font-size:9px;letter-spacing:.04em;color:#96a08d}.step-approved{color:#73896a}.nav-dot{height:5px;width:5px;border-radius:50%;background:#a4b783;margin-left:auto}.project-note{border-top:1px solid #e2e6dc;margin:30px 8px 0;padding-top:24px;color:#9ca58f;font-size:10px;line-height:1.8}.project-note p{margin-top:9px}
  .artifact-toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid var(--r-border);height:51px;padding:0 27px;background:#fdfdfa;position:sticky;top:0;z-index:3}.file-crumb{display:flex;align-items:center;gap:8px;font-size:10px;color:#8b9285;min-width:0}.revision{font-size:9px;border:1px solid #e6e9df;background:#f1f3ed;padding:1px 5px;border-radius:3px;color:#84917a}.artifact-tools{display:flex;gap:14px}.artifact-tools button{border:0;padding:0;background:none;font-size:10px;color:#919887;display:flex;align-items:center;gap:5px}.artifact-tools .tool-active{color:#45643c}.document-content{max-width:850px;padding:38px 48px 30px;margin:auto}.document-topline{display:flex;align-items:center;justify-content:space-between;gap:12px}.document-eyebrow{font-size:9px;letter-spacing:.04em;color:#8f9a85}.document-status{font-size:9px;color:#a1844b;background:#f5eedc;padding:3px 7px;border-radius:4px;white-space:nowrap}.status-approved{background:#e5eddf;color:#648058}.document-title{font-size:clamp(22px,2.05vw,33px);line-height:1.4;letter-spacing:-.045em;font-weight:500;margin:23px 0 14px}.document-meta{display:flex;gap:9px;color:#a3a99b;font-size:9px;margin-bottom:35px}.stale-note{display:flex;gap:7px;color:#a1854e;background:#f8f3e7;border:1px solid #eee4cd;padding:11px;font-size:10px;line-height:1.8;margin-bottom:22px;border-radius:6px}.view-tabs{display:flex;gap:8px;margin-bottom:24px}.view-tabs button{display:flex;align-items:center;gap:6px;background:none;border:1px solid #e0e5d8;border-radius:6px;padding:7px 12px;color:#85907c;font-size:10px}.view-tabs .tab-active{color:#47623b;background:#eef3e7;border-color:#d6e1c7}
  .prose{font-family:ui-serif,"Noto Serif SC","Songti SC",Georgia,serif}.prose-block{position:relative;margin:0 -12px;padding:18px 12px 22px;border-radius:6px;border:1px solid transparent}.prose-block+.prose-block{margin-top:5px}.prose-block h2{font-family:Inter,ui-sans-serif,"PingFang SC",sans-serif;letter-spacing:-.015em;font-size:16px;font-weight:500;margin:0 0 14px}.prose-block p{font-size:14px;line-height:2.15;margin:0;color:#596151;text-wrap:pretty}.block-label{font-family:ui-monospace,monospace;font-size:9px;color:#a4ac99;margin-bottom:10px}.block-comment{position:absolute;left:-25px;top:17px;border:0;background:none;color:#91a27e;padding:4px;opacity:0}.prose-block:hover .block-comment,.block-comment:focus-visible{opacity:1}.block-selected{background:#f1f4e9;border-color:#e4ead7}.block-changed{border-color:#d9e6c7;background:#fcfdf8}.inline-comment{display:flex;align-items:center;gap:5px;margin-top:12px;padding:0;border:0;background:none;color:#91a17f;font-size:9px;font-family:Inter,ui-sans-serif,sans-serif}.comment-count{width:17px;height:17px;display:grid;place-items:center;background:#e8eedc;border-radius:4px;font-size:9px}.document-end{display:flex;gap:12px;align-items:center;border-top:1px solid var(--r-border);color:#a4ad98;margin-top:28px;padding:25px 0;font-size:10px}.document-end>span{font-size:13px;color:#bbc5ad}.document-end p{margin:0;line-height:1.9}.diff-before,.diff-after{padding:13px 14px;border-radius:5px;font-family:ui-sans-serif,sans-serif}.diff-before{background:#faf0eb;margin-bottom:8px;border-left:2px solid #ddb3a5}.diff-after{background:#edf4e4;border-left:2px solid #a4bd84}.diff-before>span,.diff-after>span{font-size:9px;color:#b39280;display:block;margin-bottom:6px}.diff-after>span{color:#7f995d}.diff-before p{color:#aa8c7e}.diff-after p{color:#537140}.accept-revision{display:flex;justify-content:space-between;align-items:center;gap:20px;border:1px solid #dce7cc;background:#f1f6e9;padding:17px;border-radius:8px;margin-top:12px}.accept-revision strong{font-size:11px;font-weight:500}.accept-revision p{font-size:9px;color:#8d9b7d;margin:7px 0 0}.approval-footer{border-top:1px solid #e7e9e0;margin-top:24px;padding-top:20px;display:flex;gap:12px;align-items:center;justify-content:space-between}.approval-footer>span{font-size:9px;color:#9aa48d;max-width:230px;line-height:1.7}.approve-button{display:flex;gap:5px;align-items:center;font-size:10px;border:1px solid #d2dcc6;background:white;color:#628049;padding:8px 11px;border-radius:6px;white-space:nowrap}
  .panel-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:13px}.panel-eyebrow{font-size:8px;letter-spacing:.16em;color:#98a18e}.panel-heading h2{font-size:17px;letter-spacing:-.03em;font-weight:500;margin:9px 0 0}.panel-count{font-size:10px;border:1px solid #e1e7d7;border-radius:50%;height:22px;width:22px;display:grid;place-items:center;color:#839570}.feedback-intro{font-size:10px;line-height:1.9;color:#929c85;margin:0 0 25px}.feedback-tabs{display:flex;justify-content:space-between;gap:10px;align-items:center;border-bottom:1px solid var(--r-border);padding-bottom:12px;margin-bottom:15px;font-size:10px;color:#66795a}.feedback-tabs small{font-size:8px;color:#a6af9b;white-space:nowrap}.feedback-thread{border:1px solid #e5e8dc;border-radius:9px;background:#fff;padding:13px 12px;margin-bottom:12px}.thread-top{display:flex;align-items:center;gap:6px}.mini-avatar{display:grid;place-items:center;width:20px;height:20px;background:#ecf0e3;color:#7c8e67;border-radius:50%;font-size:8px}.thread-top strong{font-size:10px;font-weight:500}.thread-top small{font-size:8px;color:#b19c71}.thread-version{margin-left:auto;font-size:8px;color:#b8bfaa}.thread-anchor{display:flex;align-items:flex-start;gap:5px;border:0;border-left:2px solid #ccdab9;background:#f6f8f0;color:#93a080;font-size:9px;text-align:left;width:100%;padding:8px;margin:10px 0}.thread-anchor>span:last-child{line-height:1.7}.quote-mark{font-family:Georgia,serif;font-size:15px}.feedback-thread>p{font-size:11px;line-height:1.85;color:#66715d;margin:11px 0 2px}.thread-review{border-color:#cadab6}.thread-resolved{opacity:.6}.agent-reply{display:flex;gap:6px;font-size:9px;line-height:1.8;color:#80936c;border-top:1px solid #edf0e6;margin-top:12px;padding-top:10px}.agent-reply button{font-size:9px;background:none;border:0;color:#648345;padding:0;text-decoration:underline;text-underline-offset:3px}.thread-actions{display:flex;gap:15px;margin-top:12px}.thread-actions button{display:flex;align-items:center;gap:4px;border:0;background:none;font-size:9px;color:#879975;padding:0}.resolved-label{font-size:8px;color:#7a9565;display:flex;gap:4px;margin-top:10px}.empty-feedback{text-align:center;color:#b5c1a5;padding:25px;font-size:11px;line-height:1.8}.add-feedback{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;border:1px dashed #dfe6d4;border-radius:7px;background:none;padding:10px;color:#99a88a;font-size:10px}.dispatch-area{margin-top:20px}.dispatch-button{display:flex;align-items:center;justify-content:center;gap:7px;width:100%;background:var(--r-green);color:#f0f6e9;border:0;padding:12px;border-radius:7px;font-size:11px;box-shadow:0 3px 5px #1f42130e}.dispatch-button>span{background:#ffffff23;color:#d9ebc8;padding:1px 5px;border-radius:3px;font-size:9px}.dispatch-area>p{color:#acb49f;text-align:center;font-size:8px;line-height:1.7;margin-top:8px}.review-notice{font-size:10px;color:#7a8c65;background:#f1f5e9;border:1px solid #e4ebd9;line-height:1.8;padding:10px;border-radius:5px;margin-top:14px}.comment-composer{padding:12px;border:1px solid #bfcea9;border-radius:8px;background:#fcfdf9;margin-top:14px}.composer-heading{display:flex;justify-content:space-between;align-items:center}.composer-heading strong{font-weight:500;font-size:11px}.icon-quiet{background:none;border:0;padding:0;color:#9da98f}.comment-composer blockquote{margin:12px 0;padding-left:9px;border-left:2px solid #cad9b9;color:#95a482;font-size:9px;line-height:1.8}.comment-composer textarea{width:100%;resize:vertical;border:0;background:#f5f7ee;border-radius:5px;min-height:80px;padding:10px;color:#56664a;line-height:1.8;font-size:11px;box-shadow:none}.comment-composer textarea:focus{outline:1px solid #b9cc9f}.composer-buttons{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px}.text-action{font-size:9px;color:#859873;border:0;background:none;padding:0;display:flex;align-items:center;gap:5px}.review-primary{background:#35583e;color:white;border:0;border-radius:6px;padding:9px 12px;font-size:10px;display:inline-flex;gap:6px;align-items:center;white-space:nowrap}.review-primary.small{font-size:9px;padding:7px 9px}.review-primary.full{width:100%;justify-content:center;margin-top:14px}.shortcut-hint{font-size:8px;display:block;text-align:right;color:#b1bba3;margin-top:9px}
  .agent-panel{margin-top:30px;padding-top:19px;border-top:1px solid var(--r-border)}.agent-heading{display:flex;align-items:center;gap:7px}.agent-dot{width:6px;height:6px;border-radius:50%;background:#a8bd8a}.agent-busy{background:#7e9e50;animation:pulse 1s infinite}.agent-heading strong{font-size:10px;font-weight:500;color:#859772}.agent-heading>span:last-child{margin-left:auto;font-size:8px;color:#bac4ae;background:#f4f7ed;border:1px solid #e7edde;padding:2px 5px;border-radius:3px}.agent-panel>p{font-size:9px;line-height:1.9;color:#a1ae91}.agent-panel ol{list-style:none;padding:0;margin:15px 0;font-size:9px;line-height:2.2;color:#8b9c79}.agent-panel li{display:flex;gap:8px}.agent-panel li>span{color:#a6bd88}.impact-panel{border:1px solid #e4e9d9;background:#fafbf5;border-radius:7px;padding:11px;margin-top:18px}.impact-panel>button:first-child{display:flex;align-items:center;gap:5px;font-size:10px;border:0;background:none;padding:0;color:#84956c}.impact-panel p{font-size:8px;line-height:1.8;color:#acb69b}.impact-item{display:flex;justify-content:space-between;width:100%;font-size:8px;padding:5px 0;border:0;background:none;color:#a5b38e}
  .media-view{border:1px solid #dce3d2;border-radius:9px;overflow:hidden;margin-bottom:26px;background:#f4f6ee}.media-top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 15px;font-size:9px;color:#8a9b78}.media-top>span:first-child{display:flex;gap:6px;align-items:center}.media-top>span:last-child{font-size:8px;color:#a5b494}.preview-surface{position:relative;width:100%;aspect-ratio:16/9;overflow:hidden;background:#1b2821}.preview-surface iframe{border:0;width:100%;height:100%;display:block}.frame-pin{position:absolute;display:flex;align-items:center;gap:4px;transform:translate(-50%,-50%);background:#f9f2c2;color:#6b653c;box-shadow:0 2px 15px #0003;border:2px solid #fff;border-radius:15px;padding:4px 6px;font-size:9px}.new-pin{position:absolute;border:2px solid white;border-radius:50%;width:24px;height:24px;display:grid;place-items:center;background:#9bb775;color:white;transform:translate(-50%,-50%)}.pin-overlay{position:absolute;inset:0;cursor:crosshair!important;background:#afcb6d12;border:0;width:100%;height:100%;display:grid;place-items:end center;padding-bottom:18px}.pin-overlay span{background:#16291fdd;color:#e5efd7;padding:7px 12px;border-radius:6px;font-size:10px}.playback{display:flex;gap:11px;align-items:center;padding:13px 14px}.play-button{background:none;border:0;color:#6f8860;padding:0;display:flex}.timecode{font-size:9px;color:#92a47e;font-variant-numeric:tabular-nums;white-space:nowrap}.playback input{flex:1;min-width:30px}.pin-control{display:flex;gap:4px;align-items:center;white-space:nowrap;font-size:9px;border:1px solid #d3dfc3;background:none;color:#8da174;padding:5px 7px;border-radius:4px}.pin-control.pin-active{background:#dce8c7;color:#536d39}.media-context{border-top:1px solid #dfe8d2;padding:13px 15px;font-size:9px;display:grid;grid-template-columns:1fr auto;gap:8px;color:#8fa17b}.media-context>span{font-size:8px;color:#a2b190}.media-context strong{font-weight:400;margin-left:5px}.media-context p{grid-column:1;margin:0;color:#7f9668;line-height:1.7}.media-context button{grid-column:2;grid-row:1/3}.media-dark{background:#29362d;border-color:#465341;color:#bccdaf}.media-dark .preview-surface{width:min(100%,calc((100dvh - 580px) * 16 / 9));margin-inline:auto}.media-dark .media-top{color:#b4c6a5}.media-dark .media-context{border-color:#43543b}.media-dark .media-context p{color:#a7bb91}.media-dark .pin-control{border-color:#4f6342;color:#a9bf92}.media-dark .timecode{color:#a8bd91}.media-dark .play-button{color:#b4ca9e}
  .audio-preview{background:#f1f5e8;border:1px solid #e0e8d0;border-radius:8px;padding:16px;margin:20px 0}.audio-preview>div:first-child{display:flex;gap:8px;align-items:center;color:#839969}.audio-preview strong{font-size:10px;font-weight:500}.audio-preview small{margin-left:auto;font-size:8px;color:#a9b895}.waveform{height:85px;display:flex;align-items:center;gap:3px;margin-top:12px}.waveform button{flex:1;border:0;padding:0;border-radius:2px;background:#d2dfbd;min-width:1px}.waveform button.wave-past{background:#8fa86f}.audio-time{display:flex;justify-content:space-between;gap:12px;font-size:9px;color:#8fa476}
  .review-queue{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.review-queue>button{display:flex;align-items:center;gap:15px;text-align:left;border:1px solid #dce2d3;background:#fafbf7;border-radius:10px;padding:20px}.queue-number{color:#b8c3a8;font-size:11px}.review-queue strong{display:block;font-size:13px;font-weight:500;color:#697e58}.review-queue small{display:block;margin-top:8px;font-size:9px;color:#a0af8c}.review-queue>button>:global(svg){margin-left:auto;color:#a2b68a}.review-queue>button.queue-active{background:#e6eddb;border-color:#b9cca0;box-shadow:0 3px 9px #536f3210}.inbox-stage-links{display:flex;align-items:center;gap:14px;margin-top:15px;font-size:9px;color:#a8b69a}.inbox-stage-links button{padding:0;border:0;background:none;color:#8da376;font-size:9px}
  .filmstrip-heading{display:flex;justify-content:space-between;align-items:center;font-size:9px;color:#8eaa7b;letter-spacing:.1em;margin-bottom:14px}.filmstrip-heading button{border:0;background:none;padding:0;color:#adc498;font-size:10px;display:flex;gap:6px;align-items:center}.filmstrip{display:grid;grid-template-columns:1fr 1fr 1fr .75fr;gap:16px}.filmstrip>button{display:block;background:none;border:0;text-align:left;color:#96ae83;padding:0}.mini-frame{aspect-ratio:16/9;border-radius:5px;display:flex;align-items:center;justify-content:center;position:relative;font-size:15px;line-height:1.4;font-weight:500;letter-spacing:-.03em}.mini-a{background:#eeeadd;color:#334b36}.mini-b{background:#3f5b42;color:#e9eddd;border:2px solid #9cb97e}.mini-c{background:#d1ddbd;color:#3a5732}.mini-frame i{position:absolute;right:8px;top:7px;font-size:8px;background:#c5dcaa;color:#476434;padding:3px 6px;border-radius:50%;font-style:normal}.filmstrip>button>span{display:flex;justify-content:space-between;font-size:9px;margin-top:8px}.filmstrip>button>span>span{font-size:8px;color:#c9ddb3}.all-scenes{border:1px dashed #526147!important;border-radius:5px;display:flex!important;flex-direction:column;align-items:center;justify-content:center;gap:10px;align-self:start;aspect-ratio:16/9;font-size:9px}.all-scenes>span{margin:0!important}.canvas-stage-links{display:flex;gap:20px;border-top:1px solid #45523d;padding-top:20px;margin-top:26px;flex-wrap:wrap}.canvas-stage-links button{border:0;background:none;padding:0;color:#869d76;font-size:9px}.canvas-stage-links .current-stage-link{color:#c8ddb2}
  .selection-toolbar{position:fixed;z-index:25;display:flex;background:#273d2b;border-radius:7px;box-shadow:0 5px 22px #11290c30;padding:4px;gap:2px}.selection-toolbar button{display:flex;gap:6px;align-items:center;background:none;border:0;border-radius:4px;color:#e9f1df;font-size:11px;padding:8px 10px}.selection-toolbar button:hover{background:#40593b}.selection-toolbar .toolbar-close{border-left:1px solid #59744e;margin-left:3px;padding:7px}.prototype-switcher{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:30;background:#202b24;color:#f0f4e8;display:flex;align-items:center;gap:17px;border:1px solid #516547;border-radius:13px;padding:12px 15px;box-shadow:0 8px 30px #0f210a30}.switcher-label{font-size:8px;letter-spacing:.16em;color:#849b76;border-right:1px solid #4a5e40;padding-right:15px}.prototype-switcher button{background:none;border:0;padding:3px;color:#b9cda6;display:flex;align-items:center}.prototype-switcher>div{min-width:146px;text-align:center;display:grid;gap:5px}.prototype-switcher strong{font-size:11px;font-weight:500}.prototype-switcher small{font-size:8px;color:#95aa85}.switcher-count{font-size:9px;color:#90a67f;border-left:1px solid #4a5e40;padding-left:15px;white-space:nowrap}.state-drawer{position:fixed;right:18px;top:76px;bottom:100px;width:420px;background:#16241d;color:#b5cba5;z-index:40;box-shadow:0 12px 50px #0004;border-radius:10px;border:1px solid #49633b;display:flex;flex-direction:column}.state-drawer header{display:flex;justify-content:space-between;border-bottom:1px solid #3b512f;padding:20px}.state-drawer strong{font-size:12px;font-weight:500}.state-drawer p{font-size:9px;color:#759564;margin:8px 0 0}.state-drawer pre{margin:0;overflow:auto;font:10px/1.8 ui-monospace,SFMono-Regular,monospace;white-space:pre-wrap;padding:20px;user-select:text}
  :global(.review-prototype .spin){animation:rotate 1.3s linear infinite}@keyframes rotate{to{transform:rotate(360deg)}}@keyframes pulse{50%{opacity:.3}}
  @media(max-width:1100px){.document-content{padding:30px 32px}.header-actions{gap:12px}.project-name{display:none}.studio-header{gap:13px}.prototype-tag{font-size:8px}.artifact-toolbar{padding:0 18px}.prose-block p{font-size:13px}.media-context{display:block}.media-context p{margin-top:8px}.media-context button{margin-top:10px}}
</style>
