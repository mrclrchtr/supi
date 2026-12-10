const fs = require("node:fs");
const path = require("node:path");

const isPi = (name) => /^@(earendil-works|mariozechner)\/pi-[\w-]+$/.test(name) || name === "@earendil-works/chord";

const piReference = /@(?:earendil-works\/(?:pi-|chord)|mariozechner\/pi-)/;

/**
 * Read simple pnpm override entries and version-specific Pi `minimumReleaseAgeExclude` entries
 * without changing other YAML text. Fail closed on unsupported Pi selectors.
 */
function readOverrides(root) {
  const file = path.join(root, "pnpm-workspace.yaml");
  if (!fs.existsSync(file)) return { file, raw: "", entries: [], exclusions: [] };
  const raw = fs.readFileSync(file, "utf8");
  const entries = [];
  const exclusions = [];
  let active;
  let offset = 0;
  for (const line of raw.split(/(?<=\n)/)) {
    if (/^overrides\s*:/.test(line)) {
      if (!/^overrides\s*:\s*(?:#[^\n]*)?\r?\n?$/.test(line)) {
        throw new Error("Use a block mapping for pnpm workspace overrides.");
      }
      active = "overrides";
    } else if (/^minimumReleaseAgeExclude\s*:/.test(line)) {
      if (!/^minimumReleaseAgeExclude\s*:\s*(?:#[^\n]*)?\r?\n?$/.test(line) && piReference.test(line)) {
        throw new Error("Use a block list for Pi minimumReleaseAgeExclude entries.");
      }
      active = "exclusions";
    } else if (/^\S/.test(line) && !line.startsWith("#")) active = undefined;
    else if (active === "exclusions" && !/^\s*(?:#|$)/.test(line)) {
      const match = line.match(/^\s+-\s+(['"]?)([^'"\s]+)\1\s*(?:#.*)?$/);
      if (!match && piReference.test(line)) {
        throw new Error(`Unsupported Pi minimumReleaseAgeExclude entry: ${line.trim()}`);
      }
      const at = match ? match[2].lastIndexOf("@") : -1;
      // A name-only entry excludes every version and needs no update.
      if (at > 0 && isPi(match[2].slice(0, at))) {
        const value = match[2].slice(at + 1);
        if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value)) {
          throw new Error(`Use one exact version per Pi minimumReleaseAgeExclude entry: ${match[2]}`);
        }
        const start = offset + line.indexOf(match[2]) + at + 1;
        exclusions.push({
          package: match[2].slice(0, at),
          old: value,
          start,
          end: start + value.length,
          line: { text: line, start: offset, end: offset + line.length },
        });
      }
    } else if (active === "overrides" && !/^\s*(?:#|$)/.test(line)) {
      const match = line.match(/^(\s+)(['"]?)([^'"\s]+)\2:\s*(['"]?)([^'"\s]+)\4(?:\s+#.*)?\s*$/);
      if (match && isPi(match[3])) {
        const value = match[5];
        if (!/^[~^>=]*\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(value)) {
          throw new Error(`Unsupported Pi override value: ${match[3]}: ${value}`);
        }
        const start = offset + line.indexOf(value, line.indexOf(":") + 1);
        entries.push({ package: match[3], old: value, start, end: start + value.length });
      } else if (piReference.test(line)) {
        throw new Error("Use direct package names and scalar versions for Pi overrides.");
      }
    }
    offset += line.length;
  }
  return { file, raw, entries, exclusions };
}

/** Check installed versions, including Pi dependencies below each workspace package. */
function verify(root, files, latest) {
  const seen = new Set();
  const versions = [];
  function resolvePackage(dir, name) {
    while (true) {
      const file = path.join(dir, "node_modules", name, "package.json");
      if (fs.existsSync(file)) return file;
      if (dir === root || path.dirname(dir) === dir) return undefined;
      dir = path.dirname(dir);
    }
  }
  function visit(file) {
    const real = fs.realpathSync(file);
    if (seen.has(real)) return;
    seen.add(real);
    const pkg = JSON.parse(fs.readFileSync(real, "utf8"));
    if (isPi(pkg.name)) {
      versions.push({ package: pkg.name, version: pkg.version, file });
      if (pkg.version !== latest) throw new Error(`Resolved ${pkg.name} ${pkg.version}; expected ${latest}. Check overrides and lockfiles.`);
    }
    const fields = files.includes(file) ? ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] : ["dependencies"];
    for (const field of fields) {
      for (const name of Object.keys(pkg[field] || {}).filter(isPi)) {
        const resolved = resolvePackage(path.dirname(real), name);
        if (!resolved) throw new Error(`Cannot verify installed Pi package: ${name} from ${file}`);
        visit(resolved);
      }
    }
  }
  for (const file of files) visit(file);
  if (!versions.length) throw new Error("No installed Pi version was found.");
  return versions;
}

/** Apply non-overlapping text edits to `pnpm-workspace.yaml`; write only when the text changed. */
function write(data, edits) {
  let text = data.raw;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  }
  if (text !== data.raw) fs.writeFileSync(data.file, text);
}

module.exports = { readOverrides, verify };

if (require.main === module) {
  try {
    const [mode, root, latest] = process.argv.slice(2);
    const data = readOverrides(root);
    if (mode === "preview") {
      const changes = [
        ...data.entries.map((entry) => ({ ...entry, field: "overrides" })),
        ...data.exclusions.map((entry) => ({ ...entry, field: "minimumReleaseAgeExclude" })),
      ]
        .filter((entry) => entry.old !== latest)
        .map((entry) => ({ field: entry.field, package: entry.package, old: entry.old, new: latest }));
      console.log(JSON.stringify(changes.length ? [{ file: data.file, changes }] : []));
    } else if (mode === "apply") {
      // The lockfile still names the old versions until the install replaces them, and pnpm
      // checks it against the release-age policy first, so add each new exclusion below the old one.
      const excluded = new Set(data.exclusions.map((entry) => `${entry.package}@${entry.old}`));
      const edits = [
        ...data.entries.map((entry) => ({ start: entry.start, end: entry.end, text: latest })),
        ...data.exclusions
          .filter((entry) => {
            const key = `${entry.package}@${latest}`;
            return !excluded.has(key) && Boolean(excluded.add(key));
          })
          .map(({ line, start, end }) => {
            const copy = line.text.slice(0, start - line.start) + latest + line.text.slice(end - line.start);
            const text = line.text.endsWith("\n") ? copy : `\n${copy}`;
            return { start: line.end, end: line.end, text };
          }),
      ];
      write(data, edits);
    } else if (mode === "prune") {
      // After a verified install, drop the exclusions of versions the target release replaced.
      const current = new Set(data.exclusions.filter((entry) => entry.old === latest).map((entry) => entry.package));
      const stale = data.exclusions.filter((entry) => entry.old !== latest && current.has(entry.package));
      write(data, stale.map(({ line }) => ({ start: line.start, end: line.end, text: "" })));
      console.log(stale.length);
    } else if (mode === "verify") {
      console.log(JSON.stringify(verify(root, JSON.parse(process.env.PI_UPGRADE_FILES), latest)));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
