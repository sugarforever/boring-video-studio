# Providers and Models

Which outside model services the app uses, how it holds the secrets for them,
and which model and Voice a feature speaks or listens with. Production and
Narration Recording consume these choices; they do not define them.

## Language

**Provider**:
A vendor account the app uses for models, held with one Credential and offering
one or more Capabilities. Where a vendor runs separate platforms whose keys and
Voices do not carry over (MiniMax and MiniMax (China)), each platform is its own
Provider.
_Avoid_: Service, Vendor, Backend, Endpoint

**Capability**:
A kind of work a Provider offers: Chat, Synthesis or Transcription. The app
knows the Capabilities of its built-in Providers; the user declares them for a
custom Provider.
_Avoid_: Feature, Model type, Modality

**Synthesis**:
Turning text into spoken audio.
_Avoid_: TTS, Speech generation, Voicing

**Transcription**:
Turning spoken audio into timed text.
_Avoid_: STT, ASR, Recognition, Captioning

**Speech Model**:
One model that does Synthesis or Transcription. It belongs to a Provider, except
a local model such as Whisper, which runs on the user's machine and needs none.
_Avoid_: Voice model, Engine, TTS model

**Voice**:
A speaker a Synthesis Speech Model can speak as. A Voice belongs to one
Provider and means nothing to another. The user can audition a Voice before
choosing it.
_Avoid_: Speaker, Timbre, Voice ID

**Credential**:
The secret that lets the app use a Provider: an API key or a sign-in. Held only
in the app's secure store; when none is saved, the app reads the Provider's
conventional environment variable. Never shown to the agent.
_Avoid_: Key (unqualified), Token, Secret, Auth

## Relationships

- A **Provider** has one **Credential** and one or more **Capabilities**.
- A **Speech Model** offers Synthesis or Transcription; a Synthesis Speech Model
  offers many **Voices**.
- The default **Voice** is a Production **Preference**; each Production's
  **Brief** records the Voice it uses and where the choice came from.
