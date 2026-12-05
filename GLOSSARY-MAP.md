# Glossary Map

## Contexts

- [Narration Recording](./GLOSSARY.md): recording a script aloud card by card and exporting one spoken-audio file
- [Production](./docs/contexts/production/GLOSSARY.md): making one video with the Boring Video skills on HyperFrames, from its Starting Point to delivery
- [Providers and Models](./docs/contexts/providers/GLOSSARY.md): the model services the app uses, their Credentials, and the Speech Models and Voices features choose from

## Relationships

- **Narration Recording ↔ Production**: separate Modes of the same app.
- **Production → Narration Recording**: a Production records its Narration through
  Narration Recording, one Card per Narration paragraph, each Card tied to its
  Scene. The Selections are processed into the Production's Voiceover.
- **Production → Providers and Models**: a Production synthesizes its Voiceover
  with a Synthesis Speech Model and a Voice, and transcribes audio with a
  Transcription Speech Model; it never holds a Credential.
- **Narration Recording → Providers and Models**: processing Takes transcribes
  them with the chosen Transcription Speech Model.
