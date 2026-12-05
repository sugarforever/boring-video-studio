import { join, resolve } from "node:path";
import { VERDICT_LABELS, type ArticleImport, type GateState, type ProductionArtifact, type Review, type ReviewRequest, type Thread, type Verdict } from "$lib/productions";
import { MANIFEST } from "./review";
import { threadPath } from "./threads";

// What a Production writes for people and tells its agent: the Brief, and
// every message the app sends the conversation. Pure text, pinned by
// snapshot tests (tests/production-messages.spec.ts).

export function topicBrief(input: { title: string; topic: string; createdAt: string }) {
  return [
    `# ${input.title}`,
    "",
    "Starting Point: Topic",
    `Started: ${input.createdAt}`,
    "",
    "## Request",
    "",
    input.topic.trim(),
    "",
  ].join("\n");
}

export function articleStartMessage(title: string, path: string, choice: ArticleImport) {
  const instructions =
    choice === "use-as-is"
      ? "I chose Use as is. Keep the approved Article verbatim and continue to Narration via the Storyline. Raise a Review Request for the Narration and wait there."
      : `I chose Adapt first. Read the Article and adapt it for video in place while preserving its claims. Then raise a Review Request for the Article with ${reviewHelperCommand()} request article and wait for Approval before writing the Storyline and Narration.`;
  return [
    `$boring-video Production: "${title}"`,
    "",
    "Your working folder is this Production's folder. Keep every file for this video in it.",
    `My Article is in ${path}. It is the content master: ground every later claim in the Article.`,
    instructions,
    "Read BRIEF.md and the Article import reference in the boring-video skill, then stop at each Review Point.",
  ].join("\n");
}

export function openMessage(title: string) {
  return [
    `$boring-video Production: "${title}"`,
    "",
    "Your working folder is this Production's folder, opened in Boring Video Studio with its existing files.",
    "Read them to recover where the Production stands, tell me in a few lines, and wait for my request.",
  ].join("\n");
}

/** The review helper the agent answers Threads with, as a ready-to-run command. */
export function reviewHelperCommand() {
  const helper = join(resolve(process.env.BORING_VIDEO_SKILLS_DIR || "resources/skills"), "boring-video", "scripts", "review.mjs");
  return `"${process.execPath}" "${helper}"`;
}

const quoteBlock = (text: string) =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

export function commentMessage(artifact: ProductionArtifact, thread: Thread, body: string) {
  return [
    `[Review] Comment on ${artifact.label} (${artifact.path})`,
    `Thread: ${threadPath(thread.id)}`,
    "",
    thread.anchor ? quoteBlock(thread.anchor.quote) : "On the whole Artifact.",
    "",
    body,
    "",
    `Answer in the Thread from this Production's folder: ${reviewHelperCommand()} reply ${thread.id} "<your reply>"`,
    "Revise the Artifact if the Comment asks for a change. Only the user resolves Threads.",
  ].join("\n");
}

export function replyMessage(thread: Thread, body: string) {
  return [
    `[Review] The user replied in Thread ${thread.id} on ${thread.path}`,
    `Thread: ${threadPath(thread.id)}`,
    "",
    body,
    "",
    `Answer in the Thread from this Production's folder: ${reviewHelperCommand()} reply ${thread.id} "<your reply>"`,
  ].join("\n");
}

const VERDICT_INSTRUCTIONS: Record<Verdict, string> = {
  approve:
    "The user approved these Artifacts as reviewed. Boring Video Studio recorded the Approval; never write approvals yourself. Apply any small notes below and reply in their Threads.",
  request_changes:
    "Revise these Artifacts to address every Comment and the summary, reply in each Thread, then stop for review again.",
  comment: "Comments only, with no Verdict: reply in each Thread, and revise only where a Comment asks for it.",
};

/** One line per Review Point: passed, or what still holds it back. */
export function gateSummary(gates: GateState[], labels: Record<string, string>) {
  return gates.map((gate) => {
    if (gate.passed) return `- ${gate.label}: passed`;
    const waiting = [
      ...gate.missing.map((id) => `${labels[id] ?? id} (missing)`),
      ...gate.artifacts
        .filter((a) => a.approval !== "current")
        .map((a) => `${labels[a.id] ?? a.id} (${a.approval === "stale" ? "Approval Stale" : "not approved"})`),
    ];
    return `- ${gate.label}: closed${waiting.length ? `, waiting for ${waiting.join(", ")}` : ""}`;
  });
}

export function reviewMessage(
  review: Review,
  artifacts: ProductionArtifact[],
  threads: Thread[],
  context: { gates: GateState[]; answers: ReviewRequest[]; labels: Record<string, string> },
) {
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const lines = [
    `[Review] ${VERDICT_LABELS[review.verdict]}: ${count(threads.length, "Comment")} on ${count(artifacts.length, "Artifact")}`,
    "",
  ];
  if (review.summary) lines.push("Summary:", quoteBlock(review.summary), "");
  for (const artifact of artifacts) {
    lines.push(`## ${artifact.label} (${artifact.path})`, "");
    const on = threads.filter((t) => t.artifactId === artifact.id);
    if (!on.length) lines.push("No Comments.", "");
    for (const thread of on)
      lines.push(
        `Thread: ${threadPath(thread.id)}`,
        thread.anchor ? quoteBlock(thread.anchor.quote) : "On the whole Artifact.",
        "",
        thread.comments[0].body,
        "",
      );
  }
  for (const request of context.answers) lines.push(`This Review answers Review Request ${request.id}.`);
  lines.push(
    "",
    "Gates (move past a Review Point for the first time only when it has passed; Revisions are always allowed):",
    ...gateSummary(context.gates, context.labels),
    "",
    VERDICT_INSTRUCTIONS[review.verdict],
  );
  if (threads.length)
    lines.push(`Answer in each Thread from this Production's folder: ${reviewHelperCommand()} reply <thread-id> "<your reply>"`);
  lines.push(`The Review is recorded in ${MANIFEST}.`);
  return lines.join("\n");
}

export function topicStartMessage(title: string) {
  return [
    `$boring-video Production: "${title}"`,
    "",
    "Your working folder is this Production's folder. Keep every file for this video in it.",
    "BRIEF.md records the request and the Starting Point: a Topic. Develop the Topic first.",
    "Stop at each Review Point so I can review in Boring Video Studio.",
  ].join("\n");
}

export function articleBrief(input: { title: string; createdAt: string; path: string; choice: ArticleImport }) {
  return [
    `# ${input.title}`,
    "",
    "Starting Point: Article",
    `Started: ${input.createdAt}`,
    "",
    `Article: ${input.path}`,
    `Import choice: ${input.choice === "use-as-is" ? "Use as is" : "Adapt first"}`,
    "",
  ].join("\n");
}
