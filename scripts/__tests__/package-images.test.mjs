import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../..", import.meta.url).pathname;
const RAW_MAIN_PREFIX = "https://raw.githubusercontent.com/mrclrchtr/supi/main/";

/**
 * `pi.image` feeds the Pi package gallery from the raw GitHub URL on `main`, so a missing file
 * shows no preview after the next push. Every such URL must name a file in this repository.
 */
describe("pi.image targets", () => {
  const manifests = [
    join(ROOT, "package.json"),
    ...readdirSync(join(ROOT, "packages"))
      .filter((name) => name.startsWith("supi-"))
      .map((name) => join(ROOT, "packages", name, "package.json"))
      .filter((path) => existsSync(path)),
  ];

  for (const manifest of manifests) {
    const pkg = JSON.parse(readFileSync(manifest, "utf-8"));
    const image = pkg.pi?.image;
    if (typeof image !== "string" || !image.startsWith(RAW_MAIN_PREFIX)) continue;

    it(`${pkg.name} pi.image names an existing file`, () => {
      const relativePath = image.slice(RAW_MAIN_PREFIX.length);
      expect(existsSync(join(ROOT, relativePath)), relativePath).toBe(true);
    });
  }
});
