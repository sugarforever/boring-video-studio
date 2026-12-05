<script lang="ts">
  import { AudioLines, TriangleAlert, X } from "@lucide/svelte";
  import NativeSelect from "$lib/components/ui/native-select/native-select.svelte";
  import VoicePicker from "$lib/components/VoicePicker.svelte";
  import { api } from "$lib/client";
  import type { PublicSpeechChoice, PublicSpeechSettings } from "$lib/contracts";

  // The Production's Voice, recorded in its Brief: adopted from the Preference
  // in Settings › Speech when the Production started, or chosen here for this
  // Production alone (.scratch/speech-models/issues/09-production-voice.md).

  type Voice = {
    synthesis: { providerId: string; modelId: string; voiceId: string; chosenIn: "preference" | "production"; available: boolean } | null;
    preference: PublicSpeechSettings["synthesis"];
    choices: PublicSpeechChoice[];
    sample: string;
  };

  let { productionId }: { productionId: string } = $props();

  const SEP = "␟";
  const key = (providerId: string, modelId: string) => `${providerId}${SEP}${modelId}`;

  let open = $state(false);
  let voice = $state<Voice>();
  let error = $state("");
  let busy = $state(false);
  /** The Speech Model shown in the picker; a new Provider's model waits here until a Voice is chosen. */
  let model = $state("");

  const chosen = $derived(model ? { providerId: model.split(SEP)[0], modelId: model.split(SEP)[1] } : undefined);
  const providerName = (id: string) => voice?.choices.find((c) => c.providerId === id)?.providerName ?? id;

  function adopt(next: Voice) {
    voice = next;
    const s = next.synthesis ?? (next.preference?.available ? next.preference : null);
    model = s ? key(s.providerId, s.modelId) : "";
  }

  async function load() {
    error = "";
    try {
      adopt(await api<Voice>(`/api/productions/${productionId}/voice`));
    } catch (e) {
      error = e instanceof Error ? e.message : "Could not read the Production's Voice";
    }
  }
  $effect(() => {
    void productionId;
    voice = undefined;
    if (open) void load();
  });

  async function choose(body: Record<string, unknown>) {
    busy = true;
    error = "";
    try {
      adopt(await api<Voice>(`/api/productions/${productionId}/voice`, body));
    } catch (e) {
      error = e instanceof Error ? e.message : "Could not choose the Voice";
    } finally {
      busy = false;
    }
  }

  /** The Voice in use: the Brief's, else the Preference. */
  const inUse = $derived(voice?.synthesis ?? (voice?.preference?.voiceId ? voice.preference : null));

  function changeModel() {
    const current = voice?.synthesis;
    // The same Provider keeps the Voice; another Provider's model needs one of its own Voices first.
    if (chosen && current && current.providerId === chosen.providerId && current.modelId !== chosen.modelId)
      void choose({ ...chosen, voiceId: current.voiceId });
  }
</script>

<div class="voice">
  <button type="button" class="toggle" aria-expanded={open} onclick={() => (open = !open)}>
    <AudioLines size={14} />Voice
  </button>
  {#if open}
    <section class="panel" aria-label="The Production's Voice">
      <header>
        <h2>Voice</h2>
        <button type="button" class="close" aria-label="Close" onclick={() => (open = false)}><X size={14} /></button>
      </header>
      {#if !voice}
        {#if !error}<p class="muted">Loading…</p>{/if}
      {:else}
        <p class="current">
          {#if inUse}
            <code>{inUse.voiceId}</code> on <code>{inUse.modelId}</code> ({providerName(inUse.providerId)}).
            {#if voice.synthesis?.chosenIn === "production"}Chosen for this Production.
            {:else if voice.synthesis}The default Voice when this Production started.
            {:else}The default Voice in Settings › Speech.{/if}
          {:else}No Voice is chosen yet.{/if}
        </p>
        {#if voice.synthesis && !voice.synthesis.available}
          <p class="warning" role="status">
            <TriangleAlert size={14} />The Provider of this Voice was removed or no longer offers Synthesis. Choose another.
          </p>
        {/if}
        {#if voice.choices.length}
          <label
            >Speech Model<NativeSelect class="w-full" aria-label="Synthesis Speech Model" bind:value={model} onchange={changeModel}>
              {#if !model}<option value="" disabled>Choose a Speech Model</option>{/if}
              {#each voice.choices as choice}
                <optgroup label={choice.providerName}>
                  {#each choice.models as m}<option value={key(choice.providerId!, m.id)}>{m.name}</option>{/each}
                </optgroup>
              {/each}
            </NativeSelect></label
          >
          {#if chosen}
            <VoicePicker
              providerId={chosen.providerId}
              modelId={chosen.modelId}
              voiceId={inUse && inUse.providerId === chosen.providerId ? inUse.voiceId : ""}
              sample={voice.sample}
              onchoose={(voiceId) => choose({ ...chosen, voiceId })}
            />
          {/if}
        {:else}
          <p class="muted">None of your Providers offers Synthesis. Add one in Settings › Providers.</p>
        {/if}
        {#if voice.synthesis?.chosenIn === "production" && voice.preference?.available && voice.preference.voiceId}
          <button type="button" disabled={busy} onclick={() => choose({ usePreference: true })}>
            Use the default Voice ({voice.preference.voiceId})
          </button>
        {/if}
        <p class="muted hint">Recorded in this Production's Brief. Changing the default in Settings › Speech leaves it alone.</p>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </section>
  {/if}
</div>

<style>
  .voice {
    position: relative;
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 0;
    padding: 5px 12px;
    font-size: 12.5px;
    border-radius: 8px;
  }
  .panel {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 20;
    display: grid;
    gap: 10px;
    width: min(520px, 86vw);
    max-height: 75vh;
    overflow: auto;
    padding: 14px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: white;
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.14);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 14px;
  }
  .close {
    min-height: 0;
    padding: 3px;
    border: 0;
    background: transparent;
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 12.5px;
  }
  .current,
  .hint {
    margin: 0;
    font-size: 12.5px;
  }
  .hint {
    font-size: 12px;
  }
  .warning {
    display: flex;
    gap: 6px;
    align-items: center;
    margin: 0;
    font-size: 12.5px;
    color: #8a5a00;
  }
  .error {
    margin: 0;
    color: #b42318;
    font-size: 12.5px;
  }
</style>
