#!/usr/bin/env node

/**
 * Generate branded 1280×640 social previews for every workspace package.
 *
 * Requires Inkscape and ImageMagick.
 *
 * Usage:
 *   node scripts/generate-social-previews.mjs --all           # all packages and root (default)
 *   node scripts/generate-social-previews.mjs --root          # root only
 *   node scripts/generate-social-previews.mjs --contact-sheet # existing PNGs → .scratch/social-previews.jpg
 *   node scripts/generate-social-previews.mjs supi-consulting  # only the named package directories
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES_DIR = resolve(ROOT, "packages");
const SPECIAL_NAMES = {
  lsp: "LSP",
  "tree-sitter": "Tree-sitter",
};
const PACKAGE_KINDS = {
  installer: "SUPI CLI",
  "skill-patches": "SUPI MAINTENANCE",
  "test-utils": "SUPI TEST LIBRARY",
};
const SOCIAL_BADGES = {
  agent: ["Parallel Tasks", "Background Runs", "Plan Critique"],
  "agent-runtime": ["Child Sessions", "Run Batches", "Run Viewer"],
  "ask-user": ["Keyboard Forms", "Multi-Select", "Comments"],
  "code-intelligence": ["Symbol Graphs", "Refactor Plans", "AST Search"],
  "code-runtime": ["Typed Providers", "Shared Registry", "Code Facts"],
  codemode: ["Parallel Bash", "Exit Codes", "Full Output"],
  consulting: ["Source Tracking", "Web Research", "Follow-ups"],
  context: ["Token Breakdown", "Tool Costs", "Headroom"],
  core: ["Project Trust", "Settings Pages", "Debug Events"],
  debug: ["Debug Events", "Cache Forensics", "TUI Previews"],
  extras: ["Session Controls", "Prompt Stash", "Git Status"],
  insights: ["Cross-Project", "Cached Reruns", "HTML Reports"],
  installer: ["Project & Global", "Change Preview", "Presets"],
  lsp: ["Symbol Queries", "Diagnostics", "Edit Plans"],
  "pi-patches": ["Bash Diagnostics", "Output Limits", "Write Guard"],
  processes: ["Background Bash", "Live Logs", "Exit Codes"],
  "prompt-improver": ["Model Choice", "Clarifications", "Draft Review"],
  "prompt-suggestions": ["Ghost Text", "Tab to Insert", "Esc to Hide"],
  review: ["Parallel Reviews", "Custom Criteria", "Follow-ups"],
  settings: ["Quick Search", "Project & Global", "Setup Audit"],
  "skill-patches": ["Patch Fragments", "Catalog Sync", "Drift Checks"],
  skills: ["Project Settings", "Model Access", "$ Shortcuts"],
  "test-utils": ["Pi Mocks", "Offline Sessions", "Git Fixtures"],
  "tree-sitter": ["File Outlines", "Call Sites", "AST Queries"],
  web: ["Web Search", "Source Excerpts", "Context7 Docs"],
};
const ROOT_BADGES = [
  ["Code Intelligence", "Agent Delegation", "Code Review"],
  ["Web & Docs", "Context & Costs", "Quality of Life"],
];
const SOCIAL_TAGLINES = {
  agent: [
    "Delegate tasks to agents with their own context.",
    "Get just their reports back in your session.",
  ],
  "agent-runtime": [
    "Run child sessions from your Pi extension.",
    "Track progress and collect results in batches.",
  ],
  "ask-user": [
    "Let Pi ask instead of guessing. Check your",
    "answers and comments before you submit.",
  ],
  "code-intelligence": [
    "Navigate code by symbol with LSP and Tree-sitter.",
    "Preview edits before Pi applies them.",
  ],
  "code-runtime": [
    "Connect LSP and Tree-sitter providers through",
    "one shared registry for each workspace.",
  ],
  codemode: [
    "Run independent Bash commands in parallel.",
    "Get compact results and keep the full output.",
  ],
  consulting: ["Ask another model to check your approach.", "See which sources it actually read."],
  context: [
    "See token use by tool, skill, and file.",
    "Check how much room is left before compaction.",
  ],
  core: ["Build Pi extensions that share SuPi settings", "and respect project trust."],
  debug: ["Trace SuPi errors across sessions and find", "when prompt cache hit rates dropped."],
  extras: [
    "Hide tools and skills for one session.",
    "Stash a draft with Alt+S and restore it later.",
  ],
  insights: [
    "Look back at how you use Pi across projects.",
    "Find where you lose time and what to try next.",
  ],
  installer: [
    "Choose SuPi packages in a terminal checklist.",
    "Review what Pi will install or remove.",
  ],
  lsp: ["Manage workspace language servers and query", "them through a single TypeScript API."],
  "pi-patches": [
    "Spot failed Bash calls in codemode and block",
    "writes that include a read truncation notice.",
  ],
  processes: [
    "Keep working while Bash runs in the background.",
    "Follow logs and get a notice when it finishes.",
  ],
  "prompt-improver": [
    "Have a model clarify and rewrite your draft.",
    "You decide what to send and when.",
  ],
  "prompt-suggestions": [
    "Preview a suggested reply in the Pi editor.",
    "Insert it with one key and edit before sending.",
  ],
  review: [
    "Give independent reviewers the same snapshot",
    "of your changes and choose what they check.",
  ],
  settings: [
    "Search all SuPi settings on one screen.",
    "Override global settings for one project.",
  ],
  "skill-patches": [
    "Adapt upstream skills with small patches.",
    "Check that the local catalog stays in sync.",
  ],
  skills: ["Let Pi choose a skill, keep it for manual use,", "or turn it off for a project."],
  "test-utils": [
    "Test Pi extensions with shared mocks or run",
    "their tools in a real offline session.",
  ],
  "tree-sitter": [
    "Explore code without a language server.",
    "A separate process handles the parsing.",
  ],
  web: ["Search the web and read pages as Markdown.", "Get current library docs directly in Pi."],
};
const TAGLINE_MAX_CHARS = 54;
const BADGE_COLORS = ["#8aadf4", "#a6da95", "#c6a0f6"];
const BADGE_GAP = 14;
const BADGE_X = 506;

function escapeXml(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function displayName(shortName) {
  return (
    SPECIAL_NAMES[shortName] ??
    shortName
      .split("-")
      .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
      .join(" ")
  );
}

function taglineSvg(tagline) {
  return `<g font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="20" font-weight="500" fill="#a5adcb">
${tagline.map((line, index) => `    <text x="508" y="${322 + index * 30}">${escapeXml(line)}</text>`).join("\n")}
  </g>`;
}

function frameSvg({ title, desc, content }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640" viewBox="0 0 1280 640" role="img" aria-labelledby="title desc">
  <title id="title">${title}</title>
  <desc id="desc">${desc}</desc>
  <defs>
    <linearGradient id="background" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#181926"/>
      <stop offset="1" stop-color="#24273a"/>
    </linearGradient>
    <radialGradient id="glow" cx="0" cy="0" r="1" gradientTransform="translate(320 318) rotate(90) scale(330)">
      <stop stop-color="#8aadf4" stop-opacity=".22"/>
      <stop offset="1" stop-color="#8aadf4" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M32 0H0V32" fill="none" stroke="#cad3f5" stroke-opacity=".04"/>
    </pattern>
  </defs>

  <rect width="1280" height="640" fill="url(#background)"/>
  <rect width="1280" height="640" fill="url(#grid)"/>
  <rect width="700" height="640" fill="url(#glow)"/>
  <circle cx="1150" cy="-30" r="230" fill="#c6a0f6" opacity=".07"/>
  <circle cx="1230" cy="610" r="190" fill="#8bd5ca" opacity=".06"/>

  <rect x="72" y="72" width="360" height="496" rx="32" fill="#24273a" stroke="#5b6078" stroke-width="2"/>
  <g fill="#cad3f5">
    <rect x="132" y="142" width="240" height="50" rx="8"/>
    <rect x="154" y="182" width="46" height="170" rx="8"/>
    <rect x="304" y="182" width="46" height="170" rx="8"/>
  </g>
  <text x="252" y="440" fill="#cad3f5" font-family="Futura, Avenir Next, ui-sans-serif, sans-serif" font-size="62" font-weight="700" text-anchor="middle">SuPi</text>
  <text x="252" y="478" fill="#a5adcb" font-family="Futura, Avenir Next, ui-sans-serif, sans-serif" font-size="17" font-weight="600" letter-spacing="3" text-anchor="middle">SUPER PI</text>

${content}

  <path d="M508 480h660" stroke="#494d64"/>
  <text x="508" y="516" fill="#a5adcb" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="19">github.com/mrclrchtr/supi</text>
</svg>
`;
}

function kindSvg(kind) {
  return `  <circle cx="512" cy="128" r="6" fill="#8aadf4"/>
  <text x="532" y="136" fill="#a5adcb" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="20" font-weight="700" letter-spacing="2">${escapeXml(kind)}</text>`;
}

function renderSvg({ badges, description, display, kind, packageName, tagline }) {
  return frameSvg({
    title: `SuPi ${escapeXml(display)}`,
    desc: escapeXml(description),
    content: `${kindSvg(kind)}
  <text x="506" y="228" fill="#cad3f5" font-family="Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif" font-size="${display.length > 16 ? 54 : 62}" font-weight="750">${escapeXml(display)}</text>
  <text x="508" y="278" fill="#8aadf4" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="20" font-weight="650">${escapeXml(packageName)}</text>

${taglineSvg(tagline)}

  <g fill="#cad3f5" font-family="Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif">
${featureRowSvg(badges, 402)}
  </g>`,
  });
}

function featureRowSvg(features, y) {
  const widths = [224, 220, 188];
  assert.equal(features.length, widths.length, "A preview row needs three badges");
  // Copy limits for the fixed slots; verify proportional text on the contact sheet.
  const limits = [17, 16, 15];
  features.forEach((label, index) => {
    assert.ok(
      label.trim() && label.length <= limits[index],
      `Invalid badge in slot ${index + 1}: ${label}`,
    );
  });
  let x = BADGE_X;
  return features
    .map((feature, index) => {
      const width = widths[index];
      const svg = `    <g transform="translate(${x} ${y})">
      <rect width="${width}" height="48" rx="24" fill="#363a4f" stroke="#494d64"/>
      <circle cx="20" cy="24" r="5" fill="${BADGE_COLORS[index]}"/>
      <text x="36" y="30" font-size="17" font-weight="600">${escapeXml(feature)}</text>
    </g>`;
      x += width + BADGE_GAP;
      return svg;
    })
    .join("\n");
}

/** Repository-level preview for the root README banner and the root package.json image. */
function renderRootSvg() {
  return frameSvg({
    title: "SuPi — extensions for the Pi coding agent",
    desc: escapeXml(ROOT_BADGES.flat().join(", ")),
    content: `${kindSvg("PI EXTENSION STACK")}
  <g fill="#cad3f5" font-family="Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif">
    <text x="506" y="216" font-size="58" font-weight="750">Supercharge your</text>
    <text x="506" y="286" font-size="58" font-weight="750" fill="#8aadf4">Pi coding agent.</text>
${featureRowSvg(ROOT_BADGES[0], 340)}
${featureRowSvg(ROOT_BADGES[1], 402)}
  </g>`,
  });
}

const stampKey = "comment";

/** Check the uncompressed PNG text stamp without requiring ImageMagick in CI. */
export function hasPreviewStamp(png, fingerprint) {
  return png.includes(`tEXt${stampKey}\0${fingerprint}`);
}

/** Rasterize an SVG string to a 1280×640 PNG8 via Inkscape + ImageMagick. */
function rasterizeSvg({ svg, fingerprint }, output) {
  const temporarySvg = `${output}.tmp.svg`;
  const temporaryPng = `${output}.tmp.png`;
  try {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(temporarySvg, svg);
    execFileSync("inkscape", [
      temporarySvg,
      `--export-filename=${temporaryPng}`,
      "--export-width=1280",
      "--export-height=640",
    ]);
    execFileSync("magick", [
      temporaryPng,
      "-strip",
      "-colors",
      "256",
      "-define",
      "png:include-chunk=tEXt",
      "-set",
      stampKey,
      fingerprint,
      `PNG8:${output}`,
    ]);
    assert.ok(
      hasPreviewStamp(readFileSync(output), fingerprint),
      `Missing PNG source stamp: ${output}`,
    );
  } finally {
    for (const temporaryFile of [temporarySvg, temporaryPng]) {
      if (existsSync(temporaryFile)) unlinkSync(temporaryFile);
    }
  }
}

/** Render the package (or root) without external tools, including a source stamp for CI. */
export function renderPreview(packageJson) {
  const svg = packageJson ? packageSvg(packageJson) : renderRootSvg();
  const fingerprint = `supi:${createHash("sha256").update(svg).digest("hex")}`;
  return { svg, fingerprint };
}

function packageSvg(packageJson) {
  const shortName = packageJson.name.replace(/^@mrclrchtr\/supi-/, "");

  const badges = SOCIAL_BADGES[shortName];
  assert.ok(badges, `Missing social badges: ${packageJson.name}`);
  const tagline = SOCIAL_TAGLINES[shortName];
  assert.equal(tagline?.length, 2, `Missing social tagline: ${packageJson.name}`);
  for (const line of tagline) {
    assert.ok(
      line.trim() && line.length <= TAGLINE_MAX_CHARS,
      `Invalid tagline line in ${packageJson.name}: ${line}`,
    );
  }
  return renderSvg({
    badges,
    description: packageJson.description,
    display: displayName(shortName),
    kind:
      PACKAGE_KINDS[shortName] ??
      (packageJson.pi?.extensions?.length ? "PI EXTENSION" : "SUPI LIBRARY"),
    packageName: packageJson.name,
    tagline,
  });
}

/** Validate the entire selection before rendering any files. */
export function previewTargets(args, packages) {
  const all = ["--root", ...packages];
  if (!args.length || (args.length === 1 && args[0] === "--all"))
    return { targets: all, sheet: false };
  if (args.length === 1 && args[0] === "--contact-sheet") return { targets: all, sheet: true };
  if (args.length === 1 && args[0] === "--root") return { targets: args, sheet: false };
  for (const name of args) assert.ok(packages.includes(name), `Invalid preview selection: ${name}`);
  return { targets: args, sheet: false };
}

function main() {
  const args = process.argv.slice(2);
  const packages = readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("supi-"))
    .map((entry) => entry.name)
    .filter((name) => existsSync(resolve(PACKAGES_DIR, name, "package.json")))
    .sort();
  const { targets: selected, sheet: contactSheet } = previewTargets(args, packages);
  const outputs = selected.map((name) => {
    const base = name === "--root" ? ROOT : resolve(PACKAGES_DIR, name);
    const output = resolve(base, "assets", "social-preview.png");
    if (!contactSheet) {
      const manifest =
        name === "--root"
          ? undefined
          : JSON.parse(readFileSync(resolve(base, "package.json"), "utf8"));
      rasterizeSvg(renderPreview(manifest), output);
      console.log(output);
    }
    return output;
  });
  if (contactSheet) {
    const sheet = resolve(ROOT, ".scratch", "social-previews.jpg");
    mkdirSync(dirname(sheet), { recursive: true });
    execFileSync("magick", [
      "montage",
      ...outputs,
      "-tile",
      "3x",
      "-geometry",
      "480x240+4+4",
      "-background",
      "#181926",
      sheet,
    ]);
    console.log(sheet);
  }
}

if (import.meta.main) main();
