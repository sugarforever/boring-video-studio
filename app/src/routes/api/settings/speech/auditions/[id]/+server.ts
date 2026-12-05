import { api } from "$lib/server/api";
import { serveFile } from "$lib/server/shared/files";
import { auditionFile } from "$lib/server/speech/auditions";

export const GET = ({ params, request }: { params: { id: string }; request: Request }) =>
  api(async () => serveFile(request, await auditionFile(params.id)));
