// The app's modes: each is a way of working with the same Boring Video skills
// and model settings. Chat is open-ended; the others are focused workspaces.

export type ModeId = "chat" | "production" | "narration" | "cut";

export type Mode = {
  id: ModeId;
  label: string;
  description: string;
  href: string;
};

export const MODES: Mode[] = [
  { id: "chat", label: "Chat", description: "Plan and produce videos with the agent", href: "/" },
  { id: "production", label: "Production", description: "Make one video and review every step", href: "/productions" },
  { id: "narration", label: "Narration", description: "Record a script card by card", href: "/record" },
  { id: "cut", label: "剪辑仔", description: "Cut existing footage into an explainer", href: "/cut" },
];

export function modeFor(pathname: string): ModeId {
  if (pathname === "/record" || pathname.startsWith("/record/")) return "narration";
  if (pathname === "/productions" || pathname.startsWith("/productions/")) return "production";
  if (pathname === "/cut" || pathname.startsWith("/cut/")) return "cut";
  return "chat";
}
