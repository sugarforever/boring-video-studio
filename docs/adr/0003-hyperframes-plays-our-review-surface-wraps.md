---
status: accepted
---

# HyperFrames plays the picture; our own code draws the review around it

Previews of Scenes and the Video use HyperFrames' official open-source runtime
and player, so what the user reviews matches what renders. Comments, regions,
Threads and the rest of the review surface are our own Svelte code around that
player. This replaces the custom preview runtime that the Existing Footage
(剪辑仔) mode shipped with, which re-implemented HyperFrames playback and could
drift from real renders. The exact package (`@hyperframes/player` or the
`studio-server` preview routes) is chosen at implementation, once we have checked
that it can be used on its own and inside our sandbox.

## Considered options

- **Official player for playback, our code for review (chosen).**
- **Keep our own player.** It fits the Svelte app and we control its sandbox, but
  we would have to track every change in HyperFrames' rendering behaviour.
- **Adopt HyperFrames' editor components whole.** They are React and need their
  own project server, and they bring an editor we do not want in place of our
  review surface.
