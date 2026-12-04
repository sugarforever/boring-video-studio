---
name: to-article
description: Use when a content topic, research bundle, and evidence need to become a complete platform-independent article before video beats or publication adaptation.
---

# To article

Turn a complete `content/TOPIC.md` into `content/ARTICLE.md`: the readable content master for both the eventual blog post and the video plan.

## Preconditions

Read `content/TOPIC.md`, `content/RESEARCH.md`, every cited experiment report, and the source material needed to verify the selected evidence. Continue when `TOPIC.md` states its locked decisions; the Topic and the Article are reviewed together at the What to Say Review Point ([Review Points and Gates](../boring-video/references/review-points.md)).

Return to `/develop-topic` when writing exposes a missing material claim, contradictory evidence, an unsupported conclusion, or a needed change to the locked audience, thesis, scope, argument, evidence, or conclusion boundaries. Resolve the gap in `TOPIC.md` first, then draft from the revised contract. Adding evidence that changes the confidence, boundary, or interpretation is material; adding an equivalent source without changing the contract is not.

## Voice

Resolve the article voice from the topic. Read any writing profile linked from applicable `AGENTS.md` instructions, apply its matching rules, and record its path in `voice.documents`. Before drafting, inspect the available skills for a writing-style skill matching the output language and content type, then load every applicable user, project, or brand style source named in `voice.skills` or `voice.documents`.

If no reliable source exists for a publication-grade article, ask one compact question for the desired voice or a sample. When the user delegates that choice, or the article is explicitly an internal draft, use a clear explanatory default and record `voice.status: assumed`. Record unavailable named sources under `voice.unavailable`; they are not evidence that their rules were applied. An unavailable source does not block drafting when another available source resolves the voice.

## Draft

Write a complete, platform-independent article. It must stand alone for a reader, preserve the topic's argument and boundaries, distinguish fact from interpretation, and cite the original sources behind material claims. Use headings, links, tables, or notes when they help reading; site-specific SEO fields, publishing components, and platform paths belong to a later publishing adaptation.

Write `content/ARTICLE.md` with this frontmatter:

```yaml
---
source: content/TOPIC.md
source_digest: sha256:<SHA-256 of content/TOPIC.md>
voice:
  language: ...
  skills: []
  documents: []
  unavailable: []
  status: resolved | assumed
---
```

The article may improve the working title, prose, examples, and section order. It may compress or explain the topic's claims, but every material fact, viewpoint, and conclusion must trace to the topic and its evidence. New content goes upstream first.

## Review

Write no approval fields. Recompute the SHA-256 of `content/TOPIC.md` before drafting and record it as `source_digest`; when the Topic changes, revise the Article against it and refresh the digest. Continue to `/to-spec-beats` once the article is complete: What to Say is reviewed as a set after the Narration exists. When the user's Comments ask for changes, revise the Article and carry them forward before raising the next Review Request.

Before presenting `content/ARTICLE.md` or any later revision, follow [`../boring-video/references/markdown-review.md`](../boring-video/references/markdown-review.md). Keep the canonical Markdown path as the current version and apply review feedback there.

The article is complete when it reads independently, its `source_digest` matches the current Topic, every material statement traces to the content contract and sufficient evidence, a video planner can reorganize it without inventing facts, viewpoints, argument, or scope, and the Markdown review completion criterion is satisfied.
