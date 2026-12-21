#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Replace npm at the process boundary. Never call the real registry or publisher.
const args = process.argv.slice(2);
const event = { args };
if (args[0] === "pack") {
  event.manifest = JSON.parse(readFileSync("package.json", "utf8"));
}
if (args[0] === "publish") {
  event.manifest = JSON.parse(
    execFileSync("tar", ["-xOf", args[1], "package/package.json"], { encoding: "utf8" }),
  );
}
appendFileSync(process.env.TEST_NPM_LOG, `${JSON.stringify(event)}\n`);

switch (args[0]) {
  case "view": {
    const fail = (code) => {
      console.log(JSON.stringify({ error: { code } }));
      process.exit(1);
    };
    if (process.env.TEST_NPM_VIEW_ERROR) fail(process.env.TEST_NPM_VIEW_ERROR);
    const existing = JSON.parse(process.env.TEST_NPM_EXISTING ?? "[]");
    let version;
    if (args[1].includes("@>")) {
      const newer = JSON.parse(process.env.TEST_NPM_NEWER ?? "{}");
      version = newer[args[1].split("@>")[0]];
    } else if (existing.includes(args[1])) {
      // A prerelease-only package has no default tag: npm view succeeds with empty stdout.
      if (args[1] === process.env.TEST_NPM_NO_LATEST) break;
      const separator = args[1].lastIndexOf("@");
      version = separator === 0 ? "6.3.0" : args[1].slice(separator + 1);
    }
    if (!version) fail("E404");
    console.log(args.includes("--json") ? JSON.stringify(version) : version);
    break;
  }
  case "pack": {
    const filename = `${event.manifest.name.replace(/[@/]/g, "-")}-${event.manifest.version}.tgz`;
    const outDir = args[args.indexOf("--pack-destination") + 1];
    const archiveRoot = mkdtempSync(join(tmpdir(), "supi-npm-archive-"));
    try {
      mkdirSync(join(archiveRoot, "package"));
      for (const file of ["package.json", "CHANGELOG.md"]) {
        if (existsSync(file)) copyFileSync(file, join(archiveRoot, "package", file));
      }
      execFileSync("tar", ["-czf", join(outDir, filename), "-C", archiveRoot, "package"]);
    } finally {
      rmSync(archiveRoot, { recursive: true, force: true });
    }
    console.log(JSON.stringify([{ filename }]));
    break;
  }
  case "publish":
    if (process.env.TEST_NPM_PUBLISH_FAIL === "true") process.exit(1);
    if (process.env.TEST_NPM_PUBLISH_TRANSIENT) {
      const failures = readFileSync(process.env.TEST_NPM_LOG, "utf8")
        .split("\n")
        .filter((line) => line.includes('"publish"')).length;
      if (failures <= Number(process.env.TEST_NPM_PUBLISH_TRANSIENT)) {
        console.error("npm error code TLOG_CREATE_ENTRY_ERROR");
        process.exit(1);
      }
    }
    break;
  default:
    throw new Error(`Unexpected npm command: ${JSON.stringify(args)}`);
}
