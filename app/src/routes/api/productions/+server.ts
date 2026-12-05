import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { productions } from "$lib/server/productions/productions";

export const GET = () => api(async () => json(await productions().list()));

export const POST = ({ request }: { request: Request }) =>
  api(async () => {
    const input = await body(request);
    const invalid = (message: string) => new ApiError(400, "PRODUCTION_INVALID", message);
    if (input.title !== undefined && typeof input.title !== "string") throw invalid("Invalid title");
    const title = input.title as string | undefined;
    if (input.startingPoint === "topic") {
      if (typeof input.topic !== "string") throw invalid("Describe the Topic");
      return json(await productions().start({ startingPoint: "topic", topic: input.topic, title }), { status: 201 });
    }
    if (input.startingPoint === "article") {
      if (typeof input.article !== "string") throw invalid("Paste an Article or choose a Markdown file");
      const { article, articleImport } = input;
      if (articleImport !== "use-as-is" && articleImport !== "adapt-first") throw invalid("Choose how to use the Article");
      return json(await productions().start({ startingPoint: "article", article, articleImport, title }), { status: 201 });
    }
    throw invalid("Unknown Starting Point");
  });
