# Narration Recording

The domain of the macOS pure-audio narration recorder: importing a script,
reading it aloud card by card, keeping multiple attempts, and exporting one
spoken-audio file. Distinct from the agent/chat domain served by Pi.

## Language

**Card**:
One unit of the script shown to the speaker and recorded as a single,
independently re-recordable piece. Cards keep their order.
_Avoid_: Segment, Slide, Cue, Line

**Take**:
One recorded attempt at a Card. A Card may accumulate many Takes.
_Avoid_: Version, Recording, Clip, Attempt

**Selection**:
The single Take chosen as a Card's final audio. Exactly one per Card once chosen.
_Avoid_: Chosen version, Final take, Pick

**RecordingSession**:
A distinct episode of importing a script and recording its Cards, with its own
Cards, Takes and Selections. Kept separate from the Pi conversation session.
_Avoid_: Session (unqualified), Project, Workspace

**Script**:
The imported text that is split into Cards. Never rewritten without the user's
explicit confirmation.
_Avoid_: Transcript, Manuscript, Copy

**Assembled Audio**:
The single audio produced by joining each Card's Selection in Card order, with
no added gaps. What the user previews and exports.
_Avoid_: Mix, Master, Output, Render
