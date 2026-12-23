# Platform submission

Fill a platform's upload page and stop at its review page; the user publishes.

1. **Package.** Write `publishing/package.json` from the approved outputs in `PUBLISHING.md`: per platform, the video file, title, description, tags, chapters, cover, subtitles, and requested options.
2. **Load.** Read `publishing-ui/<platform>.md` if it exists. Without it, explore live.
3. **Fill.** Follow the note's entry, order, and waits; run its fill scripts with package values; hand native dialogs the tools cannot handle to the user. If a recorded locator fails, finish the step live.
4. **Verify.** One screenshot or page read: every field set, platform rules hold.
5. **Stop.** Never click publish, post, submit, or schedule. Report fields set, steps left, and the page.
6. **Learn.** Run `learn-publishing-ui` for the platform if installed.
