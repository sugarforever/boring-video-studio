import { api } from "$lib/server/api";
import { cutSessions } from "$lib/server/cut/sessions";
import { serveFile } from "$lib/server/shared/files";

// A local source file the user added to the cut (video, audio or image only),
// streamed with byte ranges so it can be scrubbed. Read-only.
export const GET = ({ params, request }: { params: { id: string; sourceId: string }; request: Request }) =>
  api(async () => serveFile(request, await cutSessions().sourceFile(params.id, params.sourceId)));
