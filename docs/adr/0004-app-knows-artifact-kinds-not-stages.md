---
status: accepted
---

# The app knows Artifact kinds and Review Points, not the skills' Stages

The app shows every Artifact by its kind (text, composition, audio, video, image,
plus a few structured records such as the cut plan) and gives them all one
Comment and Review model. It does not know the skill package's Stages. The skill
package declares which files it makes, what each depends on, and which Review
Point each belongs to; only Review Points gate the agent. Files can stay
fine-grained because the agent writes them and needs them to resume work and to
work out what a revision affects, while the user's attention, the scarce thing,
is spent at four Review Points: What to Say, How It Sounds, Picture and Whole
Video.

## Considered options

- **Artifact kinds plus declared Review Points (chosen).** A new skill plugs in
  without changing the app.
- **One Stage, one Artifact, every Stage gated.** Chosen earlier, then dropped:
  it made the user approve agent working files such as the Storyline and
  Storyboard, and it tied the app to the current list of Stages.

## Consequences

- The skill package needs a declaration of its Artifacts, their dependencies
  and their Review Points, read by the app.
- Stage-specific screens (such as the former 剪辑仔 panels) become views chosen
  by Artifact kind.
