import { json } from "@sveltejs/kit";
import { api, body } from "$lib/server/api";
import { ApiError } from "$lib/server/errors";
import { cutSessions, type CutAction } from "$lib/server/cut/sessions";

export const GET = ({ params }: { params: { id: string } }) =>
  api(async () => json(await cutSessions().detail(params.id)));

// One endpoint applies a user action, named by `op`. Each action is recorded
// here and handed to the editing agent as a message in its conversation.
export const POST = ({ params, request }: { params: { id: string }; request: Request }) =>
  api(async () => {
    const input = await body(request);
    const invalid = (message: string) => new ApiError(400, "CUT_INVALID", message);
    let action: CutAction;
    switch (input.op) {
      case "review":
        if (typeof input.sceneId !== "string" || (input.decision !== "approve" && input.decision !== "revise"))
          throw invalid("sceneId and decision (approve or revise) are required");
        if (input.notes !== undefined && typeof input.notes !== "string") throw invalid("Invalid notes");
        action = { op: "review", sceneId: input.sceneId, decision: input.decision, notes: input.notes as string | undefined };
        break;
      case "export":
        action = { op: "export", kind: input.kind === "final" ? "final" : "review" };
        break;
      case "continue":
        action = { op: "continue" };
        break;
      default:
        throw invalid("Unknown action");
    }
    return json(await cutSessions().act(params.id, action));
  });
