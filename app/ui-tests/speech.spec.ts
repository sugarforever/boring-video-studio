import { test, expect, snapshot } from "./harness";

// Settings › Speech and the Voice picker against the MiniMax fixture
// (.scratch/speech-models/issues/06-voice-picker-with-audition.md).

test("Speech: choose a Synthesis Speech Model, browse Voices, audition once, choose a Voice", async ({ page, studio }) => {
  // A MiniMax Provider whose Credential comes from MINIMAX_API_KEY.
  const settings = await (await page.request.get(`${studio.origin}/api/settings`)).json();
  const chatModel = settings.catalog.find((p: any) => p.id === "minimax").models[0].id;
  const saved = await page.request.post(`${studio.origin}/api/settings`, {
    headers: { origin: studio.origin },
    data: {
      providers: [
        ...settings.providers,
        { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: chatModel },
      ],
      defaultProviderId: settings.defaultProviderId,
    },
  });
  expect(saved.ok(), `${saved.status()} ${await saved.text()}`).toBe(true);

  await page.goto(`${studio.origin}/settings/speech`);
  await expect(page.getByRole("heading", { name: "Speech", exact: true })).toBeVisible();
  await page.getByLabel("Synthesis Speech Model").selectOption({ label: "Speech 2.8 HD" });
  const voices = page.getByRole("list", { name: "Voices" });
  await expect(voices.getByRole("listitem")).toHaveCount(4);
  await expect(voices.getByRole("listitem").first()).toContainText("my-clone");
  // Opening the picker lists Voices and never synthesizes.
  expect(studio.minimax.requests.map((r) => r.path)).toEqual(["/v1/get_voice"]);

  await page.getByLabel("Voice kind").selectOption({ label: "System" });
  await expect(voices.getByRole("listitem")).toHaveCount(2);
  await page.getByLabel("Search Voices").fill("Steady");
  await expect(voices.getByRole("listitem")).toHaveCount(1);
  await voices.getByText("Advanced").click();
  await expect(voices.getByText("1970-01-01")).toBeVisible();

  const audition = page.getByRole("button", { name: "Audition Steady Executive" });
  await audition.click();
  await expect(audition).toBeEnabled();
  await audition.click();
  await expect(audition).toBeEnabled();
  const syntheses = studio.minimax.requests.filter((r) => r.path === "/v1/t2a_v2");
  expect(syntheses).toHaveLength(1);
  expect(syntheses[0].body).toMatchObject({
    model: "speech-2.8-hd",
    text: "你好，这是一段试听，听听这个声音合不合适。",
    voice_setting: { voice_id: "Chinese (Mandarin)_Reliable_Executive" },
  });

  await page.getByRole("button", { name: "Choose Steady Executive" }).click();
  await expect(voices.getByText("Chosen")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  const speech = await (await page.request.get(`${studio.origin}/api/settings/speech`)).json();
  expect(speech.synthesis).toMatchObject({
    providerId: "mm",
    modelId: "speech-2.8-hd",
    voiceId: "Chinese (Mandarin)_Reliable_Executive",
    available: true,
  });
  await snapshot(page, "speech-voice-picker");
});
