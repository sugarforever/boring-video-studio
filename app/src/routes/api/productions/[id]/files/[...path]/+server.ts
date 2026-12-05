import { basename, extname } from "node:path";
import { api } from "$lib/server/api";
import { productions } from "$lib/server/productions/productions";
import { serveFile } from "$lib/server/shared/files";

// Files in a Production folder, for viewing an Artifact and for its Export
// (`?download=1`). Only files inside the folder are served. HTML and SVG are
// sandboxed so agent-written pages never run as the app.
export const GET = ({ params, request, url }: { params: { id: string; path: string }; request: Request; url: URL }) =>
  api(async () => {
    const path = await productions().file(params.id, params.path);
    const headers: Record<string, string> = {};
    if ([".html", ".htm", ".svg"].includes(extname(path).toLowerCase()))
      headers["content-security-policy"] = "sandbox; default-src 'none'; style-src 'unsafe-inline'";
    if (url.searchParams.get("download") === "1") {
      const name = basename(params.path);
      const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
      headers["content-disposition"] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
    }
    return serveFile(request, path, headers);
  });
