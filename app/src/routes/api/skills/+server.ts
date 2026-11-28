import { json } from "@sveltejs/kit";
import { api } from "$lib/server/api";
import { skillCatalog } from "$lib/skills";
import { applicationSkills } from "$lib/server/skills/bundled";
export const GET = () =>
  api(() => json({ installed: applicationSkills().list(), catalog: skillCatalog }));
