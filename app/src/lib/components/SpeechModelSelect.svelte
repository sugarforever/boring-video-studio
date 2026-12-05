<script lang="ts" module>
  // An option carries Provider and Speech Model in one value; this separator
  // cannot appear in either. `null` (this computer) is the empty Provider.
  const SEP = "␟";
  export const modelKey = (providerId: string | null, modelId: string) => `${providerId ?? ""}${SEP}${modelId}`;
  export function parseModelKey(value: string) {
    const [provider, modelId] = value.split(SEP);
    return { providerId: provider === "" ? null : provider, modelId };
  }
</script>

<script lang="ts">
  import NativeSelect from "$lib/components/ui/native-select/native-select.svelte";
  import type { PublicSpeechChoice } from "$lib/contracts";

  // The Speech Models the user's Providers offer for one Capability, grouped
  // by Provider. A saved choice no Provider offers any more stays visible as
  // unavailable, so the user sees what to replace.

  let {
    label,
    choices,
    value = $bindable(""),
    saved = null,
    onchange,
  }: {
    /** The select's accessible name, such as "Synthesis Speech Model". */
    label: string;
    choices: PublicSpeechChoice[];
    value?: string;
    saved?: { providerId: string | null; modelId: string; available: boolean } | null;
    onchange?: () => void;
  } = $props();

  const group = (choice: PublicSpeechChoice) =>
    choice.connected ? choice.providerName : `${choice.providerName} (not connected)`;
</script>

<NativeSelect class="w-full" aria-label={label} bind:value {onchange}>
  {#if !value}<option value="" disabled>Choose a Speech Model</option>{/if}
  {#if saved && !saved.available}<option value={modelKey(saved.providerId, saved.modelId)} disabled
      >{saved.modelId} (unavailable)</option
    >{/if}
  {#each choices as choice}
    <optgroup label={group(choice)}>
      {#each choice.models as model}<option value={modelKey(choice.providerId, model.id)}>{model.name}</option>{/each}
    </optgroup>
  {/each}
</NativeSelect>
