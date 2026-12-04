import { expect, test, vi } from "vitest";
import type { GateState, ProductionArtifact, Review, ReviewRequest, Thread } from "../src/lib/productions";
import {
  articleBrief,
  articleStartMessage,
  commentMessage,
  openMessage,
  replyMessage,
  reviewHelperCommand,
  reviewMessage,
  topicBrief,
  topicStartMessage,
} from "../src/lib/server/productions/messages";

// The wording of everything a Production tells its agent and writes into the
// Brief. The agent acts on these words, so a change is a deliberate one:
// update the snapshot only after reading the difference.

vi.stubEnv("BORING_VIDEO_SKILLS_DIR", "/skills");
/** The helper command names this machine's Node; show it as a placeholder. */
const pin = (text: string) => text.replaceAll(reviewHelperCommand(), "<review-helper>");

const topic: ProductionArtifact = {
  id: "topic",
  declaredId: "topic",
  label: "Topic",
  path: "content/TOPIC.md",
  kind: "text",
  inputs: [],
  reviewPoint: "topic",
  digest: "d1",
};
const article: ProductionArtifact = { ...topic, id: "article", declaredId: "article", label: "Article", path: "content/ARTICLE.md", inputs: ["topic"], reviewPoint: "article", digest: "d2" };
const anchored: Thread = {
  id: "t1",
  artifactId: "topic",
  path: "content/TOPIC.md",
  status: "open",
  anchor: { quote: "reusable\nprocedure", prefix: "A ", suffix: "." },
  version: "d1",
  createdAt: "2026-12-01T10:00:00.000Z",
  comments: [{ author: "user", at: "2026-12-01T10:00:00.000Z", body: "Say why." }],
};
const whole: Thread = { ...anchored, id: "t2", anchor: undefined, comments: [{ author: "user", at: "2026-12-01T10:01:00.000Z", body: "Shorter." }] };
const gates: GateState[] = [
  { id: "topic", label: "Topic", passed: true, passedAt: "2026-12-01T10:02:00.000Z", artifacts: [{ id: "topic", path: "content/TOPIC.md", approval: "current" }], missing: [] },
  { id: "article", label: "Article", passed: false, artifacts: [{ id: "article", path: "content/ARTICLE.md", approval: "stale" }], missing: ["storyline"] },
];
const labels = { topic: "Topic", article: "Article", storyline: "Storyline" };
const request: ReviewRequest = { id: "q1", artifacts: [{ id: "topic", path: "content/TOPIC.md", digest: "d1" }], createdAt: "2026-12-01T09:00:00.000Z" };
const review = (verdict: Review["verdict"], summary?: string): Review => ({
  id: "r1",
  verdict,
  ...(summary ? { summary } : {}),
  artifacts: [{ id: "topic", path: "content/TOPIC.md", digest: "d1" }],
  threads: ["t1", "t2"],
  submittedAt: "2026-12-01T10:02:00.000Z",
});

test("Briefs", () => {
  expect(topicBrief({ title: "Skills", topic: "  Skills beat prompts\n", createdAt: "2026-12-01T09:00:00.000Z" })).toMatchSnapshot();
  expect(articleBrief({ title: "Skills", createdAt: "2026-12-01T09:00:00.000Z", path: "content/ARTICLE.md", choice: "use-as-is" })).toMatchSnapshot();
  expect(articleBrief({ title: "Skills", createdAt: "2026-12-01T09:00:00.000Z", path: "content/ARTICLE.md", choice: "adapt-first" })).toMatchSnapshot();
});

test("starting and opening a Production", () => {
  expect(topicStartMessage("Skills")).toMatchSnapshot();
  expect(pin(articleStartMessage("Skills", "content/ARTICLE.md", "use-as-is"))).toMatchSnapshot();
  expect(pin(articleStartMessage("Skills", "content/ARTICLE.md", "adapt-first"))).toMatchSnapshot();
  expect(openMessage("Skills")).toMatchSnapshot();
});

test("a Comment and a reply sent on their own", () => {
  expect(pin(commentMessage(topic, anchored, "Say why."))).toMatchSnapshot();
  expect(pin(commentMessage(topic, whole, "Shorter."))).toMatchSnapshot();
  expect(pin(replyMessage(anchored, "Still unclear."))).toMatchSnapshot();
});

test("a submitted Review, by Verdict", () => {
  const context = { gates, answers: [request], labels };
  expect(pin(reviewMessage(review("request_changes", "Tighten it.\nThen send it back."), [topic, article], [anchored, whole], context))).toMatchSnapshot();
  expect(pin(reviewMessage(review("approve"), [topic], [], { gates, answers: [], labels }))).toMatchSnapshot();
  expect(pin(reviewMessage(review("comment"), [topic], [whole], context))).toMatchSnapshot();
});
