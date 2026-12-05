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

test("Production Voice: a Production keeps the default it started with, and chooses its own", async ({ page, studio }) => {
  const post = async (path: string, data: unknown, method: "post" | "put" = "post") => {
    const response = await page.request[method](`${studio.origin}${path}`, { headers: { origin: studio.origin }, data });
    expect(response.ok(), `${response.status()} ${await response.text()}`).toBe(true);
    return response.json();
  };
  const settings = await (await page.request.get(`${studio.origin}/api/settings`)).json();
  const chatModel = settings.catalog.find((p: any) => p.id === "minimax").models[0].id;
  await post("/api/settings", {
    providers: [...settings.providers, { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: chatModel }],
    defaultProviderId: settings.defaultProviderId,
  });
  const preference = (voiceId: string) =>
    post("/api/settings/speech", {
      synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId },
      transcription: { providerId: null, modelId: "small", language: "auto" },
    });
  await preference("male-qn-qingse");
  await post("/api/productions/folder", { folder: `${studio.directory}/Productions` }, "put");
  const production = await post("/api/productions", { startingPoint: "topic", topic: "Why tides happen" });
  // The default changes after the Production started; the Production keeps its own.
  await preference("Chinese (Mandarin)_Reliable_Executive");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(
    `${production.folder}/NARRATION.md`,
    "---\ntitle: Tides\n---\n\n## B01 — The pull\n\nThe Moon pulls the sea toward it. Twice a day, the tide turns.\n",
  );

  await page.goto(`${studio.origin}/productions?production=${production.id}`);
  await page.getByRole("button", { name: "Voice", exact: true }).click();
  const panel = page.getByRole("region", { name: "The Production's Voice" });
  await expect(panel.getByText("The default Voice when this Production started.")).toBeVisible();
  await expect(panel.locator(".current code").first()).toHaveText("male-qn-qingse");
  const voices = panel.getByRole("list", { name: "Voices" });
  await expect(voices.getByRole("listitem")).toHaveCount(4);

  // Audition with the Production's own first Narration sentence.
  await panel.getByRole("button", { name: "Audition Steady Executive" }).click();
  await expect(panel.getByRole("button", { name: "Audition Steady Executive" })).toBeEnabled();
  const syntheses = studio.minimax.requests.filter((r) => r.path === "/v1/t2a_v2");
  expect(syntheses.at(-1)?.body).toMatchObject({ text: "The Moon pulls the sea toward it." });

  await panel.getByRole("button", { name: "Choose Steady Executive" }).click();
  await expect(panel.getByText("Chosen for this Production.")).toBeVisible();
  const { readFile } = await import("node:fs/promises");
  const brief = await readFile(`${production.folder}/BRIEF.md`, "utf8");
  expect(brief).toContain("- Voice: `Chinese (Mandarin)_Reliable_Executive`");
  expect(brief).toContain("- Voice chosen in: this Production");
  await expect(panel.getByRole("button", { name: /Use the default Voice/ })).toBeVisible();
  await snapshot(page, "production-voice");
});

test("Production agent: synthesize_speech uses the Production's Voice and waits for What to Say", async ({ page, studio }) => {
  const post = async (path: string, data: unknown, method: "post" | "put" = "post") => {
    const response = await page.request[method](`${studio.origin}${path}`, { headers: { origin: studio.origin }, data });
    expect(response.ok(), `${response.status()} ${await response.text()}`).toBe(true);
    return response.json();
  };
  const settings = await (await page.request.get(`${studio.origin}/api/settings`)).json();
  const chatModel = settings.catalog.find((p: any) => p.id === "minimax").models[0].id;
  await post("/api/settings", {
    providers: [...settings.providers, { id: "mm", name: "MiniMax", service: "minimax", authMode: "api_key", modelId: chatModel }],
    defaultProviderId: settings.defaultProviderId,
  });
  await post("/api/settings/speech", {
    synthesis: { providerId: "mm", modelId: "speech-2.8-hd", voiceId: "male-qn-qingse" },
    transcription: { providerId: null, modelId: "small", language: "auto" },
  });
  await post("/api/productions/folder", { folder: `${studio.directory}/Productions` }, "put");

  // The agent's first turn: one sentence as an audition, then the whole Narration too early.
  studio.toolCalls.push(
    ["synthesize_speech", { text: "The Moon pulls the sea toward it.", output: "voiceover/audition.mp3" }],
    ["synthesize_speech", { text: "The Moon pulls the sea toward it. Twice a day, the tide turns.", output: "voiceover/narration.mp3" }],
  );
  const production = await post("/api/productions", { startingPoint: "topic", topic: "Why tides happen" });
  await page.goto(`${studio.origin}/productions?production=${production.id}`);
  await expect(page.getByText("Video workspace ready", { exact: true }).last()).toBeVisible({ timeout: 15000 });

  // The app offers the speech tools to every agent session.
  const tools = studio.requests[0].body.tools.map((t: any) => t.function.name);
  expect(tools).toEqual(expect.arrayContaining(["list_voices", "synthesize_speech", "transcribe_audio"]));
  // The last request carries the whole turn, each tool's answer once.
  const answers = studio.requests
    .at(-1)!
    .body.messages
    .filter((m: any) => m.role === "tool")
    .map((m: any) => JSON.parse(typeof m.content === "string" ? m.content : m.content.map((c: any) => c.text).join("")));
  expect(answers[0]).toMatchObject({ audio: "voiceover/audition.mp3", subtitles: "voiceover/audition.srt", voice: "male-qn-qingse" });
  expect(answers[1].error).toContain("What to Say");
  const syntheses = studio.minimax.requests.filter((r) => r.path === "/v1/t2a_v2");
  expect(syntheses).toHaveLength(1);
  expect(syntheses[0].body).toMatchObject({ text: "The Moon pulls the sea toward it.", voice_setting: { voice_id: "male-qn-qingse" } });
  const { readdir } = await import("node:fs/promises");
  expect((await readdir(`${production.folder}/voiceover`)).sort()).toEqual(["audition.json", "audition.mp3", "audition.srt"]);
});
