import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { api } from "$lib/server/api";
import { cutSessions } from "$lib/server/cut/sessions";
import { serveFile } from "$lib/server/shared/files";
import { collectCompositions, previewDocument, previewPolicy } from "$lib/server/cut/html";

// Files in a cut's project folder. HTML is prepared for the preview runtime and
// always served sandboxed (opaque origin, no fetches), so agent-written pages
// can never act as the app, even when opened directly.
export const GET = ({ params, request, url }: { params: { id: string; path: string }; request: Request; url: URL }) =>
  api(async () => {
    const service = cutSessions();
    const path = await service.projectFile(params.id, params.path);
    const extension = extname(path).toLowerCase();
    if (extension === ".html" || extension === ".htm") {
      const html = await readFile(path, "utf8");
      const { files } = await collectCompositions(service.projectRoot(params.id), params.path, html);
      return new Response(previewDocument(html, files, `${url.origin}/cut-runtime`), {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": previewPolicy(url.origin),
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }
    return serveFile(
      request,
      path,
      extension === ".svg" ? { "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'" } : {},
    );
  });
