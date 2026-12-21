import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { expect, it } from "vitest";
import { hasPreviewStamp, previewTargets, renderPreview } from "../generate-social-previews.mjs";

const root = resolve(import.meta.dirname, "../..");
const packages = readdirSync(resolve(root, "packages"))
  .filter((name) => name.startsWith("supi-"))
  .map((name) => `packages/${name}`)
  .filter((dir) => existsSync(resolve(root, dir, "package.json")));

it.each([".", ...packages])("%s publishes its current social preview", (directory) => {
  const base = resolve(root, directory);
  const manifest = JSON.parse(readFileSync(resolve(base, "package.json"), "utf8"));
  const readme = readFileSync(resolve(base, "README.md"), "utf8");
  const asset = "assets/social-preview.png";
  const url = `https://raw.githubusercontent.com/mrclrchtr/supi/main/${directory === "." ? "" : `${directory}/`}${asset}`;
  expect(readme).toContain(directory === "." ? `](${asset})` : `src="${url}"`);
  if (manifest.pi?.extensions?.length || manifest.pi?.image !== undefined) {
    expect(manifest.pi.image).toBe(url);
  }
  const { fingerprint } = renderPreview(directory === "." ? undefined : manifest);
  const target = directory === "." ? "--root" : basename(directory);
  const regenerate = `Regenerate ${directory}/${asset} with node scripts/generate-social-previews.mjs ${target}`;
  expect(existsSync(resolve(base, asset)), regenerate).toBe(true);
  const png = readFileSync(resolve(base, asset));
  expect(hasPreviewStamp(png, fingerprint), regenerate).toBe(true);
});

it("selects only requested banners and builds the contact sheet from all existing images", () => {
  const names = ["supi-web", "supi-core"];
  const all = { targets: ["--root", ...names], sheet: false };
  expect(previewTargets([], names)).toEqual(all);
  expect(previewTargets(["--all"], names)).toEqual(all);
  expect(previewTargets(["--root"], names)).toEqual({ targets: ["--root"], sheet: false });
  expect(previewTargets(["supi-core"], names)).toEqual({ targets: ["supi-core"], sheet: false });
  expect(previewTargets(["--contact-sheet"], names)).toEqual({ ...all, sheet: true });
  expect(() => previewTargets(["--all", "supi-web"], names)).toThrow(/Invalid preview selection/);
});

it("rejects an unknown package before starting the renderer", () => {
  const result = spawnSync(
    process.execPath,
    ["scripts/generate-social-previews.mjs", "supi-missing"],
    { cwd: root, encoding: "utf8" },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Invalid preview selection: supi-missing");
});
