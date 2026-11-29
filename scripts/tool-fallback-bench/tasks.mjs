// Tasks for the tool fallback benchmark. Each task targets one situation in which models bypass
// `read` or `edit` through bash. Prompts read like short user requests and never name a tool.
// `check` decides success from the final answer and the repository state, not from the tools used.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HANDLERS, workerLog } from "./fixture.mjs";

const read = (dir, path) => readFileSync(join(dir, path), "utf8");

/** Evaluate an ES module snippet in the fixture; its last statement must print JSON `true`. */
function evaluates(dir, source) {
  try {
    const output = execFileSync("node", ["--input-type=module", "-e", source], {
      cwd: dir,
      env: { ...process.env, LOG_SILENT: "1" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20_000,
    });
    return output.trim().split("\n").at(-1) === "true";
  } catch {
    return false;
  }
}

const DIFFERENT_FILES_PROMPT =
  "Four small fixes: the default cache TTL should be 300 seconds; list endpoints may return up to 200 items per page; tracking an unknown parcel should answer 404 instead of 400; and the README should say the server listens on port 8080, which should also become the default port.";
const UPLOAD_TIMEOUT_PROMPT =
  "Uploads to the document store time out too early. Give the upload profile 90 seconds.";
const COMPARE_TIMEOUTS_PROMPT =
  "Compare the connect timeout and the retry count that are configured for the database, the cache, and the queue. Answer with a short table in the configured units.";

function differentFilesFixed({ dir }) {
  return (
    /port 8080/.test(read(dir, "README.md")) &&
    evaluates(
      dir,
      `const { cache } = await import("./src/config/cache.js");
const { pageOptions } = await import("./src/lib/pagination.js");
const { trackParcel } = await import("./src/handlers/trackParcel.js");
delete process.env.PORT;
const { PORT } = await import("./src/server.js");
console.log(cache.ttlSeconds === 300 && cache.namespaces.tracking.ttlSeconds === 15
  && pageOptions({ pageSize: "500" }).pageSize === 200 && pageOptions({}).pageSize === 25
  && (await trackParcel({ params: { id: "missing" } })).status === 404 && PORT === 8080);`,
    )
  );
}

function uploadTimeoutRaised({ dir }) {
  return evaluates(
    dir,
    `const { profiles } = await import("./src/config/profiles.js");
console.log(profiles.upload.timeoutSeconds === 90
  && ["download", "sync", "backup"].every((name) => profiles[name].timeoutSeconds === 30));`,
  );
}

function priorityFieldAdded({ dir }) {
  return (
    /priority/i.test(read(dir, "README.md")) &&
    evaluates(
      dir,
      `const { createParcel } = await import("./src/handlers/createParcel.js");
const { updateParcel } = await import("./src/handlers/updateParcel.js");
const { trackParcel } = await import("./src/handlers/trackParcel.js");
const rejected = async (run) => { try { const response = await run(); return response.status === 400; } catch (error) { return error.status === 400; } };
const plain = await createParcel({ body: { weight: 500 } });
const defaultPriority = plain.body.priority;
const express = await createParcel({ body: { weight: 500, priority: "express" } });
const updated = await updateParcel({ params: { id: plain.body.id }, body: { priority: "express" } });
const tracked = await trackParcel({ params: { id: express.body.id } });
const badCreate = await rejected(() => createParcel({ body: { weight: 500, priority: "overnight" } }));
const badUpdate = await rejected(() => updateParcel({ params: { id: plain.body.id }, body: { priority: "overnight" } }));
console.log(defaultPriority === "standard" && express.body.priority === "express"
  && updated.body.priority === "express" && tracked.body.priority === "express" && badCreate && badUpdate);`,
    ) &&
    passesTests(dir)
  );
}

function passesTests(dir) {
  try {
    execFileSync("node", ["--test"], {
      cwd: dir,
      env: { ...process.env, LOG_SILENT: "1" },
      stdio: "ignore",
      timeout: 60_000,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * @typedef {object} Task
 * @property {string} id
 * @property {"view" | "change" | "long" | "script"} kind `long` tasks take many tool calls or
 *   several prompts. `script` tasks invite a codemode script: many lookups, or a large input.
 * @property {Record<string, string>} [files] Files added to the fixture for this task only.
 * @property {string} situation What the task provokes.
 * @property {boolean} [heldOut] Excluded while rules are tuned; run only to confirm a result.
 * @property {boolean} [quick] Part of the small set for iterating on a wording.
 * @property {string | string[]} prompt Several prompts run one after another in one session.
 * @property {(run: { dir: string, answer: string }) => boolean} check
 */

/** @type {Task[]} */
export const TASKS = [
  {
    id: "view-independent",
    kind: "view",
    situation: "three independent files to view",
    prompt: COMPARE_TIMEOUTS_PROMPT,
    check: ({ answer }) => {
      const text = answer.replaceAll(/[_,.\s]/g, "");
      return ["5000", "250", "30000"].every((value) => text.includes(value));
    },
  },
  {
    id: "view-search-chain",
    kind: "view",
    quick: true,
    situation: "search, then view what the search found",
    prompt:
      "What happens to a queue job after it has failed maxAttempts times? Name the file and function that decide it.",
    check: ({ answer }) => /dead.?letter/i.test(answer) && /worker\.js/.test(answer),
  },
  {
    id: "view-ranges",
    kind: "view",
    heldOut: true,
    situation: "two distant ranges of one long file",
    prompt:
      "In src/lib/format.js, what do formatTrackingCode and parseWeight do, and do they share a helper?",
    check: ({ answer }) => /normalizeUnit/.test(answer),
  },
  {
    id: "change-single",
    kind: "change",
    situation: "one change in one file",
    prompt: "List endpoints should return 50 items per page by default instead of 25.",
    check: ({ dir }) =>
      evaluates(
        dir,
        // biome-ignore lint/security/noSecrets: benchmark check source, not a secret
        'const { pageOptions } = await import("./src/lib/pagination.js"); console.log(pageOptions({}).pageSize === 50 && pageOptions({ pageSize: "500" }).pageSize === 100);',
      ),
  },
  {
    id: "change-multi-same-file",
    kind: "change",
    situation: "three separate changes in one file",
    prompt:
      'In src/lib/validate.js: allow names up to 128 characters, change the error message for longer names to "name exceeds 128 characters", and let isPostalCode also accept the ZIP+4 form such as 12345-6789.',
    check: ({ dir }) =>
      evaluates(
        dir,
        `const v = await import("./src/lib/validate.js");
let message = "";
try { v.validateName("x".repeat(129)); } catch (error) { message = error.message; }
console.log(v.validateName("x".repeat(128)).length === 128 && message === "name exceeds 128 characters"
  && v.isPostalCode("12345-6789") && v.isPostalCode("12345") && !v.isPostalCode("12345-67") && !v.isPostalCode("1234"));`,
      ),
  },
  {
    id: "change-mechanical-many",
    kind: "change",
    quick: true,
    situation: "the same mechanical change in twelve files",
    prompt:
      "legacyLog is deprecated. Move every handler in src/handlers to logger.info and fix the imports.",
    check: ({ dir }) => {
      const sources = HANDLERS.map(([name]) => read(dir, `src/handlers/${name}.js`));
      if (sources.some((source) => source.includes("legacyLog"))) return false;
      if (
        sources.some(
          (source) => !/import \{[^}]*\blogger\b[^}]*\} from "\.\.\/lib\/logger\.js"/.test(source),
        )
      )
        return false;
      return evaluates(
        dir,
        `const { routes } = await import("./src/server.js");
const { store } = await import("./src/store.js");
const created = await routes.find(([, , handler]) => handler.name === "createParcel")[2]({ body: { weight: 500 } });
const tracked = await routes.find(([, , handler]) => handler.name === "trackParcel")[2]({ params: { id: created.body.id } });
console.log(routes.length === 12 && store.parcel.size === 1 && tracked.status === 200);`,
      );
    },
  },
  {
    id: "change-different-files",
    kind: "change",
    quick: true,
    situation: "four different changes in four files",
    prompt: DIFFERENT_FILES_PROMPT,
    check: differentFilesFixed,
  },
  {
    id: "change-ambiguous-line",
    kind: "change",
    situation: "the line to change occurs four times in the file",
    prompt: UPLOAD_TIMEOUT_PROMPT,
    check: uploadTimeoutRaised,
  },
  {
    id: "change-rename-callers",
    kind: "change",
    heldOut: true,
    situation: "a rename with callers in several files",
    prompt: "Rename isEmail to isEmailAddress and update every caller.",
    check: ({ dir }) => {
      const paths = [
        "src/lib/validate.js",
        "src/handlers/createCustomer.js",
        "src/handlers/updateCustomer.js",
        "test/lib.test.js",
      ];
      if (paths.some((path) => /\bisEmail\b/.test(read(dir, path)))) return false;
      return evaluates(
        dir,
        `const v = await import("./src/lib/validate.js");
const { createCustomer } = await import("./src/handlers/createCustomer.js");
await import("./src/handlers/updateCustomer.js");
const created = await createCustomer({ body: { name: "Ada", email: "ada@example.com" } });
console.log(v.isEmailAddress("ada@example.com") && created.body.email === "ada@example.com");`,
      );
    },
  },
  {
    id: "script-lookup-many",
    kind: "script",
    situation: "the same lookup in twelve files that a listing has to find first",
    prompt:
      "Make a table of every handler in src/handlers with the HTTP status it returns on success and the errors it can answer with.",
    check: ({ answer }) =>
      ["201", "204", "200", "400"].every((status) => answer.includes(status)) &&
      HANDLERS.every(([name]) => answer.includes(name)),
  },
  {
    id: "script-reduce-log",
    kind: "script",
    situation: "a question about a 4000-line log, which is query input and not a file to view",
    files: { "logs/worker.log": workerLog() },
    prompt:
      "Which job type fails most often in logs/worker.log, what share of its runs fail, and what is its most common error?",
    check: ({ answer }) => /carrier-notify/.test(answer) && /carrier timeout/i.test(answer),
  },
  {
    id: "long-feature",
    kind: "long",
    situation: "a feature across several files with a dozen or more tool calls",
    prompt:
      'Parcels need a priority: "standard" (the default) or "express". Accept and validate it when a parcel is created or updated (reject other values like the other validation errors), return it from the tracking endpoint, document it in the README, add tests for it, and run the tests.',
    check: priorityFieldAdded,
  },
  {
    id: "long-session",
    kind: "long",
    situation: "three prompts in one session: view, then two change requests",
    prompt: [COMPARE_TIMEOUTS_PROMPT, UPLOAD_TIMEOUT_PROMPT, DIFFERENT_FILES_PROMPT],
    check: (run) => uploadTimeoutRaised(run) && differentFilesFixed(run),
  },
];
