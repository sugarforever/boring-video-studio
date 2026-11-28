// THROWAWAY UX fixtures. These are illustrative drafts, not production artifacts.
export type Stage = "topic" | "article" | "beats" | "narration" | "scenes" | "storyboard" | "video";
export type Block = { id: string; heading?: string; text: string; revised: string; label?: string };
export const stages: { id: Stage; name: string; file: string; kind: string; owner: string; time: string }[] = [
  { id: "topic", name: "选题与研究", file: "content/TOPIC.md", kind: "选题契约 · 研究与来源", owner: "develop-topic", time: "已确认" },
  { id: "article", name: "内容文章", file: "content/ARTICLE.md", kind: "内容母稿 · Markdown", owner: "to-article", time: "等你审阅" },
  { id: "beats", name: "视频结构", file: "BEATS.md", kind: "叙事节拍 · 结构化阅读", owner: "to-spec-beats", time: "跟随文章" },
  { id: "narration", name: "口播与声音", file: "NARRATION.md", kind: "逐段文稿 · 声音与字幕", owner: "to-narration", time: "1 条反馈" },
  { id: "scenes", name: "场景设计", file: "SCENES.md", kind: "场景意图 · HTML 画面与渲染证据", owner: "to-scenes", time: "1 条反馈" },
  { id: "storyboard", name: "分镜与节奏", file: "STORYBOARD.md", kind: "镜头与旁白 · 时间轴", owner: "to-storyboard", time: "待复核" },
  { id: "video", name: "成片审阅", file: "project / final.mp4", kind: "可播放成片 · 区间与画面批注", owner: "to-video", time: "演示样片" },
];
export const initialBlocks: Record<Stage, Block[]> = {
  topic: [
    { id: "thesis", heading: "这条视频要讲清什么", text: "一个想法可以经过研究、文章、口播和画面，逐步变成一条视频。每一步都留下能检查、能修改的产物。", revised: "从一个想法到一条视频，中间有几次重要的判断。让每次判断都有一份看得见、改得动的产物。" },
    { id: "scope", heading: "边界与证据", text: "演示一个项目如何推进，说明内容批准、视觉审阅和最终验收分别发生在哪里。不把工具演示当作真实效果承诺。", revised: "只演示一个项目的推进过程。先确认内容，再审画面，最后看带声音的成片。工具能力以实测为准。" },
    { id: "research", heading: "研究与来源", label: "content/RESEARCH.md", text: "资料与实验保留在研究记录里，选题稿引用它们。读者可以打开来源、核对事实，再批准论点和范围。", revised: "将资料、实验和不确定项分别记录。选题稿中的每个关键判断都能回到研究来源。" },
  ],
  article: [
    { id: "opening", heading: "从一个想法，到一条视频", text: "你有一个想法，想把它做成视频。把它交给智能体，就能自动完成研究、写稿、设计和制作。", revised: "你有一个想法，想把它做成视频。智能体可以先帮你研究、写稿。你确认内容之后，再一起决定怎么讲、怎么拍。" },
    { id: "review", heading: "先把内容讲清楚", text: "文章是整条视频的内容母稿。它先解决观点、事实和论证，再把内容交给视频结构。此时不必考虑每一秒的画面。", revised: "先写一篇能独立读懂的文章，把观点、事实和理由说明白。你认可这份内容，再开始安排视频怎么讲。" },
    { id: "handoff", heading: "每一步，都有可以回看的东西", text: "文章之后，视频逐步形成节拍、口播、场景和分镜。你可以在具体段落或画面上提出意见，智能体回到对应产物完成调整。", revised: "觉得一句话别扭，就选中那句话。觉得一个画面不对，就在画面上点一下。反馈跟着产物走，修改也回到同一份文件里。" },
    { id: "ending", heading: "你决定什么时候继续", text: "修改完成，并不代表内容已经获得批准。文章要由你明确确认，之后的计划才以这份内容为依据。", revised: "智能体改完，你还能看见它改了哪里。确认文章后，再进入下一步；如果文章变了，受影响的计划也要重新检查。" },
  ],
  beats: [
    { id: "b01", heading: "B01 · 想法还不是视频", label: "00:00 – 00:24 · 建立问题", text: "任务：让观众意识到，输入一个主题只是开始。依据：文章开篇。交接：从抽象想法，进入一份可讨论的内容。", revised: "任务：用一个具体的想法开场。先让观众看到空白项目，再出现第一份可读的文章。依据仍是文章开篇。" },
    { id: "b02", heading: "B02 · 审阅发生在产物上", label: "00:24 – 01:08 · 解释方法", text: "任务：解释为什么评论需要绑定到具体段落或画面。依据：文章第三节。交接：展示一次反馈到修订的过程。", revised: "任务：展示一次完整操作，选中段落、写一句评论、看见修改结果。让操作承担解释。" },
    { id: "b03", heading: "B03 · 修改之后，再确认", label: "01:08 – 01:36 · 收束", text: "任务：区分修改完成与用户批准。交接：批准后推进，修改上游后复核受影响的下游。", revised: "任务：对比修改前后，最后让用户明确确认内容。停在决定发生的一刻。" },
  ],
  narration: [
    { id: "b01-p01", heading: "B01 · 开场", label: "00:00 – 00:12", text: "你有一个想法，想把它做成视频。先别急着做画面。我们先看看，这个想法到底想说什么。", revised: "想做一条视频，你可能只有一句话。先把这句话展开，看看哪些问题值得讲。" },
    { id: "b02-p01", heading: "B02 · 一次反馈", label: "00:24 – 00:38", text: "产物审阅机制能够有效提升用户与智能体之间的协作效率，并保障反馈信息的准确传递。", revised: "这句话不顺？选中它，留一句意见。智能体知道你指的是哪一句，改完就放回这里。" },
    { id: "b03-p01", heading: "B03 · 继续之前", label: "01:08 – 01:20", text: "它改完了，你来确认。确认的是这一版内容，而不只是说一句继续。", revised: "改了什么，你能直接看到。觉得可以了，再确认这一版，然后往下走。" },
  ],
  scenes: [
    { id: "s01", heading: "S01 · 想法落在纸上", label: "B01 · 00:00 – 00:12", text: "一张写有想法的纸进入画面，逐渐展开为一份文章。视线从标题移动到第一段，最后停在评论标记上。", revised: "保留一张纸作为主体，放大标题与第一段。用一个明确的评论标记带出下一场，不再堆叠流程节点。" },
    { id: "s02", heading: "S02 · 在产物上讨论", label: "B02 · 00:24 – 00:38", text: "在文章与画面之间切换，反馈沿着版本传递。画面标题使用较小字号，与六个流程节点同时出现。", revised: "标题放大，先停留两秒。画面只保留文章与一条评论，修改前后在同一位置替换。其他节点延后出现。" },
    { id: "proof", heading: "渲染证据", label: "project/scene-02.html · render r7 · Hero", text: "此处的画面是同一 HyperFrames 项目的预览。SCENES.md 记录场景意图和证据引用，HTML 不成为另一份内容母稿。", revised: "更新同一项目的 scene-02，重新生成 Hero 画面与可播放片段。旧批注保留在 r7，新证据绑定到 r8。" },
  ],
  storyboard: [
    { id: "f01", heading: "F01 · 从想法进入内容", label: "00:00 – 00:04 · b01-p01", text: "开场保留一句想法。镜头从全景推到文章标题，文字的出现跟随旁白，不抢在前面。", revised: "镜头先停在想法上两秒，再推到标题。第一句旁白结束后，文章才展开。" },
    { id: "f02", heading: "F02 · 评论落下", label: "00:04 – 00:09 · b01-p01", text: "第一段高亮，评论从右侧出现。停留一秒后，立即切到下一帧。", revised: "第一段高亮后，给评论两秒阅读时间。修改结果出现之后，保留同一构图再切走。" },
    { id: "f03", heading: "F03 · 修改前后", label: "00:09 – 00:12 · b02-p01", text: "用一次明确的内容替换交代修改结果，旁白继续解释用户如何确认。", revised: "将删去的句子淡出，再显示改好的句子。镜头保持静止，让观众看清差异。" },
  ],
  video: [
    { id: "clip", heading: "成片 · 第 2 段", label: "00:24 – 00:38 · S02", text: "在可播放成片上审阅节奏、转场、声音和最终观感。批注可以绑定到某一帧，也可以绑定到一个时间区间。", revised: "回到拥有这个问题的场景或分镜，调整后重新输出受影响片段，再审阅完整衔接。" },
    { id: "sound", heading: "声音与字幕", label: "旁白 / 音乐 / 字幕", text: "将时间区间和反馈一起交给智能体，避免只发送一张截图却丢失声音与运动的上下文。", revised: "保留带上下文的时间区间，修改后同时对照旁白、字幕和相邻镜头。" },
  ],
};

export const previewHTML = `<!doctype html><html lang="zh"><meta charset="utf-8"><style>
*{box-sizing:border-box}body{margin:0;background:#192522;color:#f2eee4;font-family:system-ui;height:100vh;overflow:hidden}.paper{position:absolute;left:12%;top:16%;width:76%;height:68%;background:#f6f1e6;color:#22382d;border-radius:8px;padding:5% 7%;box-shadow:0 22px 70px #0005}.eyebrow{font-size:1.5vw;letter-spacing:.22em;color:#778676}.title{font-size:4.8vw;line-height:1.25;font-weight:600;letter-spacing:-.06em;margin-top:5%;max-width:90%}.line{height:.8vw;background:#dce0d0;margin-top:3%;border-radius:4px}.comment{position:absolute;right:5%;bottom:12%;font-size:1.7vw;background:#c7e5c5;border:1px solid #95b494;color:#25442c;border-radius:8px;padding:2% 3%;box-shadow:0 8px 28px #0002;transition:opacity .1s,transform .1s}.label{position:absolute;bottom:4%;left:5%;font-size:1.2vw;color:#a0b7a8;letter-spacing:.15em}.mark{display:inline-block;width:1vw;height:1vw;background:#bde2a6;border-radius:50%;margin-right:1vw}
</style><div class="paper" id="paper"><div class="eyebrow">从想法，到一条视频</div><div class="title" id="title">先把内容<br>讲清楚。</div><div class="line" style="width:84%"></div><div class="line" style="width:63%"></div></div><div class="comment" id="comment">选中这一句，留下你的想法。</div><div class="label"><span class="mark"></span>BORING VIDEO STUDIO · SCENE 02</div><script>addEventListener('message',e=>{if(e.data?.type!=='seek')return;let t=e.data.time;document.getElementById('paper').style.transform='translateY('+(1-Math.min(t/1.3,1))*35+'px)';document.getElementById('comment').style.opacity=t>1.5?'1':'0';document.getElementById('comment').style.transform='translateX('+(t>1.5?0:30)+'px)';document.getElementById('title').style.fontSize=e.data.revised?'5.7vw':'4.8vw';document.getElementById('title').innerHTML=e.data.revised?'先讲清楚，<br>再做画面。':'先把内容<br>讲清楚。';});</script></html>`;
