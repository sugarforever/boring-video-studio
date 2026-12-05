<script lang="ts">
  import { AudioLines, TriangleAlert } from "@lucide/svelte";
  import SpeechModelSelect, { modelKey as key, parseModelKey } from "$lib/components/SpeechModelSelect.svelte";
  import VoicePicker from "$lib/components/VoicePicker.svelte";
  import HeaderPopover from "./HeaderPopover.svelte";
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

  let open = $state(false);
  let voice = $state<Voice>();
  let error = $state("");
  let busy = $state(false);
  /** The Speech Model shown in the picker; a new Provider's model waits here until a Voice is chosen. */
  let model = $state("");

  const chosen = $derived(model ? (parseModelKey(model) as { providerId: string; modelId: string }) : undefined);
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

<HeaderPopover bind:open icon={AudioLines} label="Voice" title="Voice" region="The Production's Voice" width={520}>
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
        >Speech Model<SpeechModelSelect label="Synthesis Speech Model" choices={voice.choices} bind:value={model} onchange={changeModel} /></label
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
</HeaderPopover>

<style>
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
