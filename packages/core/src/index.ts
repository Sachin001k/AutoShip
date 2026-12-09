export * from "./schemas.ts";
export * from "./state-machine.ts";
export * from "./types.ts";

/** "Priya Sharma" → "priya-sharma" */
export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}
