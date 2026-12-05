---
status: accepted
---

# The agent reaches Speech Models through app tools, never through Credentials

The agent lists Voices, synthesizes and transcribes by calling tools the app
provides (`list_voices`, `synthesize_speech`, `transcribe_audio`). The backend
resolves the chosen Provider, Speech Model and Voice, uses the Credential, and
writes the result into the Production folder. Credentials never enter the
agent's shell environment or context. The skills prefer these tools when they
exist and keep their scripts and environment variables for runs outside the app.

## Considered options

- **App tools (chosen).** The secure store means something only if the agent
  cannot read the Credential back.
- **Inject the Credential into the agent's shell environment.** No skill
  changes, but `echo $MINIMAX_API_KEY` puts the Credential into the conversation
  and so in front of the chat Provider.

## Consequences

- Each Speech Model needs an adapter in the backend, behind one interface per
  Capability. MiniMax is the first Synthesis adapter. The first Transcription
  adapters are local faster-whisper and an OpenAI-compatible endpoint used for
  Groq `whisper-large-v3` and `whisper-large-v3-turbo`.
- Only Transcription Speech Models that return word timings are offered, because
  narration editing and subtitles need them. OpenAI is left out for now: its only
  such model, `whisper-1`, shuts down on 2027-02-26.
- `synthesize_speech` takes the whole text, handles long text inside the
  adapter, and writes the audio with sentence subtitles from the vendor's own
  timings; `transcribe_audio` writes one transcript format whichever model ran.
- The tools use the Speech Model and Voice the user chose (Settings, or the
  Production's Brief); the agent does not pick them.
- `minimax-tts`, `record-narration` and `video-cut` gain an in-app branch that
  calls the tools.
- Vendor-specific Voice parameters travel opaquely in `extra` until a second
  vendor shows which ones are common.
