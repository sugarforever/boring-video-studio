<script lang="ts">
  import { onMount } from "svelte";
  import { TriangleAlert } from "@lucide/svelte";
  import Button from "$lib/components/ui/button/button.svelte";
  import Input from "$lib/components/ui/input/input.svelte";
  import NativeSelect from "$lib/components/ui/native-select/native-select.svelte";
  import SaveIndicator from "$lib/components/common/SaveIndicator.svelte";
  import { api } from "$lib/client";
  import type { PublicSpeechChoice, PublicSpeechSettings } from "$lib/contracts";

  // Settings › Speech: the default Synthesis and Transcription Speech Models
  // (.scratch/speech-models/issues/04-speech-catalog-and-settings.md).

  const languages: [string, string][] = [
    ["auto", "Detect automatically"],
    ["zh", "Chinese"],
    ["en", "English"],
    ["ja", "Japanese"],
    ["ko", "Korean"],
    ["es", "Spanish"],
    ["fr", "French"],
    ["de", "German"],
    ["pt", "Portuguese"],
    ["ru", "Russian"],
  ];
  // Options carry provider and model in one value; this separator cannot appear in either.
  const SEP = "␟";
  const LOCAL = "";
  const key = (providerId: string | null, modelId: string) => `${providerId ?? LOCAL}${SEP}${modelId}`;
  const parse = (value: string) => {
    const [provider, modelId] = value.split(SEP);
    return { providerId: provider === LOCAL ? null : provider, modelId };
  };

  let speech = $state<PublicSpeechSettings>();
  let error = $state("");
  let saveState = $state("idle");
  let lastSave: (() => Promise<void>) | undefined;
  let voiceTimer: ReturnType<typeof setTimeout> | undefined;

  let synthesisModel = $state("");
  let voiceId = $state("");
  let transcriptionModel = $state("");
  let language = $state("auto");

  function adopt(next: PublicSpeechSettings) {
    speech = next;
    synthesisModel = next.synthesis ? key(next.synthesis.providerId, next.synthesis.modelId) : "";
    voiceId = next.synthesis?.voiceId ?? "";
    transcriptionModel = key(next.transcription.providerId, next.transcription.modelId);
    language = next.transcription.language;
  }

  onMount(() => {
    api<PublicSpeechSettings>("/api/settings/speech").then(adopt, (e) => (error = e.message));
    return () => clearTimeout(voiceTimer);
  });

  async function save(body: Record<string, unknown>) {
    lastSave = () => save(body);
    saveState = "saving";
    try {
      const next = await api<PublicSpeechSettings>("/api/settings/speech", body);
      speech = next;
      saveState = "saved";
    } catch (e) {
      saveState = "error";
      error = e instanceof Error ? e.message : "Could not save speech settings";
    }
  }
  const saveSynthesis = () =>
    synthesisModel ? save({ synthesis: { ...parse(synthesisModel), voiceId } }) : undefined;
  const saveTranscription = () => save({ transcription: { ...parse(transcriptionModel), language } });
  function voiceInput() {
    clearTimeout(voiceTimer);
    saveState = "pending";
    voiceTimer = setTimeout(() => void saveSynthesis(), 600);
  }

  const label = (choice: PublicSpeechChoice) =>
    choice.connected ? choice.providerName : `${choice.providerName} (not connected)`;
  const unavailable = (saved: { providerId: string | null; modelId: string; available: boolean } | null) =>
    saved && !saved.available ? key(saved.providerId, saved.modelId) : "";
</script>

<section class="speech">
  <div>
    <h2>Speech</h2>
    <p class="muted">
      Default Speech Models for reading a Narration aloud (Synthesis) and for
      turning recorded speech into a timed transcript (Transcription). A
      Production can choose its own Voice later.
    </p>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if speech}
    <div class="card" aria-labelledby="synthesis-heading">
      <h3 id="synthesis-heading">Synthesis</h3>
      {#if !speech.choices.synthesis.length}
        <p>
          None of your Providers offers Synthesis yet. Add a MiniMax or
          MiniMax (China) Provider with its API key, or set
          <code>MINIMAX_API_KEY</code> before starting the app, then choose a
          default Voice here.
        </p>
        <Button href="/settings/providers/new/minimax" variant="outline">Add MiniMax</Button>
      {/if}
      {#if speech.choices.synthesis.length || speech.synthesis}
        <label
          >Speech Model<NativeSelect
            class="w-full"
            aria-label="Synthesis Speech Model"
            bind:value={synthesisModel}
            onchange={saveSynthesis}
          >
            {#if !speech.synthesis}<option value="" disabled>Choose a Speech Model</option>{/if}
            {#if unavailable(speech.synthesis)}<option value={unavailable(speech.synthesis)} disabled
                >{speech.synthesis?.modelId} (unavailable)</option
              >{/if}
            {#each speech.choices.synthesis as choice}
              <optgroup label={label(choice)}>
                {#each choice.models as model}<option value={key(choice.providerId, model.id)}
                    >{model.name}</option
                  >{/each}
              </optgroup>
            {/each}
          </NativeSelect></label
        >
        {#if speech.synthesis && !speech.synthesis.available}
          <p class="warning" role="status">
            <TriangleAlert size={16} />The Provider of this default was removed
            or no longer offers Synthesis. Choose another Speech Model.
          </p>
        {/if}
        <label
          >Voice ID<Input
            aria-label="Voice ID"
            bind:value={voiceId}
            oninput={voiceInput}
            disabled={!synthesisModel || !speech.synthesis?.available}
            placeholder="A MiniMax voice_id, such as male-qn-qingse"
          /></label
        >
      {/if}
    </div>

    <div class="card" aria-labelledby="transcription-heading">
      <h3 id="transcription-heading">Transcription</h3>
      <label
        >Speech Model<NativeSelect
          class="w-full"
          aria-label="Transcription Speech Model"
          bind:value={transcriptionModel}
          onchange={saveTranscription}
        >
          {#if unavailable(speech.transcription)}<option value={unavailable(speech.transcription)} disabled
              >{speech.transcription.modelId} (unavailable)</option
            >{/if}
          {#each speech.choices.transcription as choice}
            <optgroup label={label(choice)}>
              {#each choice.models as model}<option value={key(choice.providerId, model.id)}
                  >{model.name}</option
                >{/each}
            </optgroup>
          {/each}
        </NativeSelect></label
      >
      {#if !speech.transcription.available}
        <p class="warning" role="status">
          <TriangleAlert size={16} />The Provider of this default was removed
          or no longer offers Transcription. Choose another Speech Model.
        </p>
      {/if}
      <label
        >Language<NativeSelect
          class="w-full"
          aria-label="Transcription language"
          bind:value={language}
          onchange={saveTranscription}
          disabled={!speech.transcription.available}
        >
          {#each languages as [code, name]}<option value={code}>{name}</option>{/each}
        </NativeSelect></label
      >
      <p class="muted">
        Only Speech Models that time every word are offered: subtitles and
        retakes depend on it. faster-whisper runs on this computer and needs
        Python with the <code>faster-whisper</code> package.
      </p>
    </div>
    <SaveIndicator state={saveState} onretry={() => void lastSave?.()} />
  {/if}
</section>

<style>
  .speech {
    display: grid;
    gap: 24px;
    max-width: 640px;
  }
  h2 {
    margin: 0 0 8px;
    font-size: 20px;
  }
  h3 {
    margin: 0;
    font-size: 16px;
  }
  p {
    margin: 0;
    line-height: 1.6;
  }
  .muted {
    color: var(--muted);
  }
  .card {
    display: grid;
    gap: 14px;
    padding: 20px;
    border: 1px solid var(--border);
    border-radius: 12px;
  }
  .card > :global([data-slot="button"]) {
    justify-self: start;
  }
  label {
    display: grid;
    gap: 6px;
    font-size: 14px;
    font-weight: 500;
  }
  .warning {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    color: var(--warning, #b45309);
    font-size: 14px;
  }
  .warning :global(svg) {
    flex: none;
    margin-top: 3px;
  }
  .error {
    color: var(--danger, #b91c1c);
  }
  code {
    font-size: 13px;
  }
</style>
