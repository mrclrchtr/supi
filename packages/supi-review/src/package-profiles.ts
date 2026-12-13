import { readFileSync } from "node:fs";

/** Fixed package assets, never paths supplied by the caller or reviewed repository. */
export const packageProfiles = [
  { id: "standards", files: ["INSTRUCTIONS.md", "references/code-smells.md"] },
  { id: "spec", files: ["INSTRUCTIONS.md"] },
  { id: "states", files: ["INSTRUCTIONS.md"] },
];

/** A method and its references form a single replaceable instructions field. */
export function readPackageInstructions(profile: (typeof packageProfiles)[number]) {
  return profile.files.map((file) => {
    const path = `${profile.id}/${file}`;
    const text = readFileSync(new URL(`../profiles/${path}`, import.meta.url), "utf8");
    if (!text.trim()) throw new Error(`Empty packaged Review instructions: ${path}`);
    return { path, text };
  });
}
