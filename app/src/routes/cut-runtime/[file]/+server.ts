import { error } from "@sveltejs/kit";
import gsap from "gsap/dist/gsap.min.js?raw";
import runtime from "$lib/cut/preview-runtime.js?raw";

// Scripts the sandboxed preview loads. The preview document has an opaque
// origin, so the module script needs CORS; both files are static and public.
const files: Record<string, string> = {
  "gsap.min.js": gsap,
  "preview-runtime.js": runtime,
};

export const GET = ({ params }: { params: { file: string } }) => {
  const source = files[params.file];
  if (source === undefined) error(404, "Not found");
  return new Response(source, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
    },
  });
};
