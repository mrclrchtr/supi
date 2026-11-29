// Fixture repository for the tool fallback benchmark: a small parcel API with enough files and
// repetition to make multi-file viewing, repeated lines, and cross-file changes realistic.
// Generated instead of checked in so the workspace linters and type checks skip it.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Handler modules; each one calls the deprecated `legacyLog`. */
export const HANDLERS = [
  ["createParcel", "parcel", "created"],
  ["getParcel", "parcel", "loaded"],
  ["listParcels", "parcel", "listed"],
  ["updateParcel", "parcel", "updated"],
  ["deleteParcel", "parcel", "deleted"],
  ["trackParcel", "parcel", "tracked"],
  ["cancelParcel", "parcel", "cancelled"],
  ["createCustomer", "customer", "created"],
  ["getCustomer", "customer", "loaded"],
  ["listCustomers", "customer", "listed"],
  ["updateCustomer", "customer", "updated"],
  ["deleteCustomer", "customer", "deleted"],
];

const CONFIG_DATABASE = `// Database connection settings for the parcel store.

const env = process.env;

/** Pool sizing. The API runs four workers per instance. */
const pool = {
  min: Number(env.DB_POOL_MIN ?? 2),
  max: Number(env.DB_POOL_MAX ?? 16),
  idleTimeoutMs: 60_000,
};

/** Replica used for read-only list queries. */
const replica = {
  host: env.DB_REPLICA_HOST ?? "db-replica.internal",
  port: Number(env.DB_REPLICA_PORT ?? 5432),
  lagToleranceMs: 1_500,
};

export const database = {
  host: env.DB_HOST ?? "db.internal",
  port: Number(env.DB_PORT ?? 5432),
  name: env.DB_NAME ?? "parcels",
  user: env.DB_USER ?? "parcel_api",
  // Fail fast: the load balancer retries on another instance.
  connectTimeoutMs: 5_000,
  statementTimeoutMs: 20_000,
  retries: 3,
  ssl: env.DB_SSL !== "off",
  pool,
  replica,
};

/** Connection string for migration tooling. */
export function databaseUrl() {
  const { user, host, port, name } = database;
  return \`postgres://\${user}@\${host}:\${port}/\${name}\`;
}
`;

const CONFIG_CACHE = `// Cache settings. Tracking lookups are cached; writes always bypass the cache.

const DEFAULT_TTL = 60;

function connectionOptions() {
  return {
    host: process.env.CACHE_HOST ?? "cache.internal",
    port: Number(process.env.CACHE_PORT ?? 6379),
    // The cache is optional. Give up quickly and serve from the database.
    connectTimeout: 250, // milliseconds
    maxRetries: 1,
    keepAlive: true,
  };
}

export const cache = {
  connection: connectionOptions(),
  ttlSeconds: DEFAULT_TTL,
  keyPrefix: "parcel-api:",
  // Entries above this size are not cached.
  maxEntryBytes: 32 * 1024,
  namespaces: {
    tracking: { ttlSeconds: 15 },
    customers: { ttlSeconds: 300 },
  },
};

/** Cache key for one entity. */
export function cacheKey(namespace, id) {
  return \`\${cache.keyPrefix}\${namespace}:\${id}\`;
}
`;

const CONFIG_QUEUE = `// Job queue settings for label printing and carrier notifications.

export const queue = {
  url: process.env.QUEUE_URL ?? "amqp://queue.internal",
  exchange: "parcel-events",
  prefetch: 20,
  timeouts: {
    // Brokers restart during deploys; wait instead of dropping jobs.
    connect: 30_000,
    publish: 5_000,
    shutdown: 10_000,
  },
  reconnect: {
    attempts: 8,
    backoffMs: 500,
    maxBackoffMs: 15_000,
  },
  jobs: {
    printLabel: { maxAttempts: 5, backoffMs: 2_000 },
    notifyCarrier: { maxAttempts: 3, backoffMs: 10_000 },
    sendReceipt: { maxAttempts: 2, backoffMs: 30_000 },
  },
};

/** Settings for one job type. Unknown types run once. */
export function jobSettings(type) {
  return queue.jobs[type] ?? { maxAttempts: 1, backoffMs: 0 };
}
`;

const CONFIG_PROFILES = `// Transfer profiles for the document store. Each profile is tuned separately.

export const profiles = {
  download: {
    chunkBytes: 4 * 1024 * 1024,
    parallel: 4,
    timeoutSeconds: 30,
    retries: 2,
    checksum: true,
  },
  upload: {
    chunkBytes: 8 * 1024 * 1024,
    parallel: 2,
    timeoutSeconds: 30,
    retries: 2,
    checksum: true,
  },
  sync: {
    chunkBytes: 1024 * 1024,
    parallel: 8,
    timeoutSeconds: 30,
    retries: 2,
    checksum: false,
  },
  backup: {
    chunkBytes: 16 * 1024 * 1024,
    parallel: 1,
    timeoutSeconds: 30,
    retries: 2,
    checksum: true,
  },
};

/** Profile by name; unknown names fall back to \`download\`. */
export function profile(name) {
  return profiles[name] ?? profiles.download;
}
`;

const LIB_LOGGER = `// Structured logger. Handlers should use \`logger\`; \`legacyLog\` predates log levels.

function write(level, message, meta) {
  const entry = { level, message, ...meta, time: new Date().toISOString() };
  if (process.env.LOG_SILENT !== "1") process.stdout.write(\`\${JSON.stringify(entry)}\\n\`);
  return entry;
}

export const logger = {
  info: (message, meta = {}) => write("info", message, meta),
  warn: (message, meta = {}) => write("warn", message, meta),
  error: (message, meta = {}) => write("error", message, meta),
};

/** @deprecated Use \`logger.info\`. Kept until all handlers have moved. */
export function legacyLog(message, meta = {}) {
  return write("info", message, meta);
}
`;

const LIB_ERRORS = `// Error types shared by handlers, the retry helper, and the worker.

export class NotFoundError extends Error {
  constructor(kind, id) {
    super(\`\${kind} \${id} not found\`);
    this.name = "NotFoundError";
    this.status = 404;
  }
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.status = 400;
  }
}

/** Raised when a job has used up its attempts. Carries the last failure. */
export class DeadLetterError extends Error {
  constructor(jobType, attempts, cause) {
    super(\`\${jobType} failed after \${attempts} attempts\`);
    this.name = "DeadLetterError";
    this.jobType = jobType;
    this.attempts = attempts;
    this.cause = cause;
  }
}
`;

const LIB_RETRY = `// Retry helper for queue jobs.

import { DeadLetterError } from "./errors.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run \`fn\` until it succeeds or \`maxAttempts\` is used up. The delay doubles after each failure.
 */
export async function withRetry(jobType, fn, { maxAttempts, backoffMs }) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) await sleep(backoffMs * 2 ** (attempt - 1));
    }
  }
  throw new DeadLetterError(jobType, maxAttempts, lastError);
}
`;

const WORKER = `// Queue worker: runs one job and decides what happens to it afterwards.

import { jobSettings } from "./config/queue.js";
import { DeadLetterError } from "./lib/errors.js";
import { logger } from "./lib/logger.js";
import { withRetry } from "./lib/retry.js";

/** Jobs that used up their attempts. An operator replays or discards them by hand. */
export const deadLetterQueue = [];

const runners = {
  printLabel: async (job) => ({ printed: job.payload.parcelId }),
  notifyCarrier: async (job) => ({ notified: job.payload.carrier }),
  sendReceipt: async (job) => ({ sent: job.payload.email }),
};

export async function processJob(job) {
  const run = runners[job.type];
  if (!run) {
    logger.warn("unknown job type", { type: job.type });
    return { status: "skipped" };
  }
  try {
    const result = await withRetry(job.type, () => run(job), jobSettings(job.type));
    return { status: "done", result };
  } catch (error) {
    if (!(error instanceof DeadLetterError)) throw error;
    // No further retry: the job is parked and acknowledged so the queue keeps moving.
    deadLetterQueue.push({ job, attempts: error.attempts, reason: String(error.cause) });
    logger.error("job moved to dead letter queue", { type: job.type, attempts: error.attempts });
    return { status: "dead-lettered" };
  }
}
`;

const LIB_PAGINATION = `// Pagination for list endpoints.

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/** Normalize \`page\` and \`pageSize\` query parameters. */
export function pageOptions(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1);
  const requested = Number.parseInt(query.pageSize ?? "", 10) || DEFAULT_PAGE_SIZE;
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, requested));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** Wrap one page of items with paging metadata. */
export function pageResult(items, total, { page, pageSize }) {
  return { items, page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)) };
}
`;

const LIB_VALIDATE = `// Input validation for customer and parcel payloads.

import { ValidationError } from "./errors.js";

const MAX_NAME_LENGTH = 64;
const EMAIL_PATTERN = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
const POSTAL_CODE_PATTERN = /^\\d{5}$/;

export function isEmail(value) {
  return typeof value === "string" && EMAIL_PATTERN.test(value);
}

export function isPostalCode(value) {
  return typeof value === "string" && POSTAL_CODE_PATTERN.test(value);
}

export function validateName(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError("name is required");
  }
  if (value.length > MAX_NAME_LENGTH) {
    throw new ValidationError("name too long");
  }
  return value.trim();
}

export function validateWeight(grams) {
  if (!Number.isInteger(grams) || grams <= 0) {
    throw new ValidationError("weight must be a positive integer in grams");
  }
  if (grams > 31_500) {
    throw new ValidationError("weight exceeds the carrier limit");
  }
  return grams;
}
`;

/** Formatting helpers: a long module so that viewing two functions means viewing two ranges. */
function libFormat() {
  const filler = (
    name,
    index,
  ) => `/** Format the ${name} column for the ${index % 2 ? "CSV" : "label"} export. */
export function format${name}(value) {
  if (value === null || value === undefined) return "";
  const text = String(value).trim();
  if (text.length <= ${20 + index}) return text;
  return \`\${text.slice(0, ${19 + index})}…\`;
}
`;
  const columns = [
    "Recipient",
    "Street",
    "City",
    "Country",
    "Reference",
    "Carrier",
    "Service",
    "Depot",
    "Route",
    "Driver",
    "Notes",
    "Contact",
  ];
  const before = columns.slice(0, 5).map(filler).join("\n");
  const middle = columns.slice(5, 9).map(filler).join("\n");
  const after = columns.slice(9).map(filler).join("\n");
  return `// Formatting and parsing helpers for labels and exports.

const UNITS = { g: 1, kg: 1000, lb: 453.592, oz: 28.3495 };

/** Lower-case a unit and map common spellings to the keys of UNITS. */
function normalizeUnit(unit) {
  const key = String(unit ?? "g").trim().toLowerCase();
  if (key === "lbs" || key === "pound" || key === "pounds") return "lb";
  if (key === "kilo" || key === "kilos") return "kg";
  return key in UNITS ? key : "g";
}

${before}
/**
 * Build the tracking code printed on a label: carrier prefix, zero-padded parcel number, and the
 * weight class derived from the unit-normalized weight.
 */
export function formatTrackingCode(carrier, parcelNumber, weight, unit) {
  const grams = weight * UNITS[normalizeUnit(unit)];
  const weightClass = grams <= 2_000 ? "S" : grams <= 10_000 ? "M" : "L";
  return \`\${carrier.toUpperCase().slice(0, 3)}-\${String(parcelNumber).padStart(9, "0")}-\${weightClass}\`;
}

${middle}
/** Parse a weight such as "2.5 kg" or "12oz" into whole grams. Returns undefined for garbage. */
export function parseWeight(input) {
  const match = /^\\s*(\\d+(?:\\.\\d+)?)\\s*([a-z]*)\\s*$/i.exec(String(input));
  if (!match) return undefined;
  return Math.round(Number(match[1]) * UNITS[normalizeUnit(match[2] || "g")]);
}

${after}`;
}

/** The verb prefix of a handler name: create, get, list, update, delete, track, or cancel. */
const action = (name) => /^[a-z]+/.exec(name)[0];

function handlerImports(name, entity) {
  const kind = action(name);
  const validates = kind === "create" || kind === "update";
  const imports = [];
  if (kind !== "create" && kind !== "list")
    imports.push('import { NotFoundError } from "../lib/errors.js";');
  imports.push('import { legacyLog } from "../lib/logger.js";');
  if (kind === "list")
    imports.push('import { pageOptions, pageResult } from "../lib/pagination.js";');
  if (validates && entity === "customer")
    imports.push('import { isEmail, validateName } from "../lib/validate.js";');
  if (validates && entity === "parcel")
    imports.push('import { validateWeight } from "../lib/validate.js";');
  imports.push('import { store } from "../store.js";');
  return imports;
}

const TRACK_BODY = [
  "  const parcel = store.parcel.get(request.params.id);",
  "  if (!parcel) {",
  '    legacyLog("tracking lookup for unknown parcel", { id: request.params.id });',
  '    return { status: 400, body: { error: "unknown parcel" } };',
  "  }",
  '  legacyLog("parcel tracked", { id: parcel.id });',
  '  return { status: 200, body: { id: parcel.id, state: parcel.state ?? "registered" } };',
];

const CREATE_RECORD = {
  customer:
    "  const record = { id: store.nextId(), name: validateName(input.name), email: isEmail(input.email) ? input.email : null };",
  parcel:
    '  const record = { id: store.nextId(), weight: validateWeight(input.weight), state: "registered" };',
};

const UPDATE_RECORD = {
  customer:
    "  if (input.name !== undefined) record.name = validateName(input.name);\n  if (isEmail(input.email)) record.email = input.email;",
  parcel: "  if (input.weight !== undefined) record.weight = validateWeight(input.weight);",
};

/** Statements between the record lookup and the log call of a get, update, delete, or cancel handler. */
const RECORD_STEPS = {
  get: () => [],
  update: (entity) => ["  const input = request.body ?? {};", UPDATE_RECORD[entity]],
  delete: (entity) => [`  store.${entity}.delete(record.id);`],
  cancel: () => ['  record.state = "cancelled";'],
};

function handlerBody(name, entity, verb) {
  const kind = action(name);
  if (kind === "track") return TRACK_BODY;
  if (kind === "list") {
    return [
      "  const options = pageOptions(request.query);",
      `  const all = [...store.${entity}.values()];`,
      "  const items = all.slice(options.offset, options.offset + options.pageSize);",
      `  legacyLog("${entity}s ${verb}", { count: items.length, page: options.page });`,
      "  return { status: 200, body: pageResult(items, all.length, options) };",
    ];
  }
  if (kind === "create") {
    return [
      "  const input = request.body ?? {};",
      CREATE_RECORD[entity],
      `  store.${entity}.set(record.id, record);`,
      `  legacyLog("${entity} ${verb}", { id: record.id });`,
      "  return { status: 201, body: record };",
    ];
  }
  const deleted = kind === "delete";
  return [
    `  const record = store.${entity}.get(request.params.id);`,
    `  if (!record) throw new NotFoundError("${entity}", request.params.id);`,
    ...RECORD_STEPS[kind](entity),
    `  legacyLog("${entity} ${verb}", { id: record.id });`,
    `  return { status: ${deleted ? 204 : 200}, body: ${deleted ? "null" : "record"} };`,
  ];
}

function handler([name, entity, verb]) {
  return [
    `// ${name}: ${verb} ${entity} endpoint.`,
    "",
    ...handlerImports(name, entity),
    "",
    `export async function ${name}(request) {`,
    ...handlerBody(name, entity, verb),
    "}",
    "",
  ].join("\n");
}

const STORE = `// In-memory store. Replaced by the database adapter in production.

let sequence = 0;

export const store = {
  parcel: new Map(),
  customer: new Map(),
  nextId: () => String(++sequence),
};
`;

const ROUTE_METHODS = { create: "POST", update: "PATCH", delete: "DELETE" };
const ROUTE_ACTIONS = { track: "/tracking", cancel: "/cancel" };

function server() {
  const imports = HANDLERS.map(([name]) => `import { ${name} } from "./handlers/${name}.js";`);
  const routes = HANDLERS.map(([name, entity]) => {
    const kind = action(name);
    const suffix = kind === "create" || kind === "list" ? "" : "/:id";
    return `  ["${ROUTE_METHODS[kind] ?? "GET"}", "/${entity}s${suffix}${ROUTE_ACTIONS[kind] ?? ""}", ${name}],`;
  });
  return `// Route table. The HTTP adapter lives outside this repository.

${imports.join("\n")}

export const routes = [
${routes.join("\n")}
];

export const PORT = Number(process.env.PORT ?? 3000);
`;
}

const README = `# parcel-api

Small API for registering parcels and customers.

## Run

\`\`\`bash
npm start
\`\`\`

The server listens on port 3000 unless \`PORT\` is set.

## Layout

- \`src/config\` — database, cache, queue, and transfer profile settings
- \`src/handlers\` — one module per endpoint
- \`src/lib\` — logging, validation, pagination, formatting, retry
- \`src/worker.js\` — queue worker

## Test

\`\`\`bash
npm test
\`\`\`
`;

const TEST = `import assert from "node:assert/strict";
import { test } from "node:test";
import { pageOptions } from "../src/lib/pagination.js";
import { isEmail, isPostalCode } from "../src/lib/validate.js";

test("pageOptions clamps the page size", () => {
  assert.equal(pageOptions({ pageSize: "100000" }).pageSize <= 1000, true);
  assert.equal(pageOptions({ page: "3", pageSize: "10" }).offset, 20);
});

test("validators accept well-formed input", () => {
  assert.equal(isEmail("ada@example.com"), true);
  assert.equal(isPostalCode("12345"), true);
});
`;

/** Every fixture file by repository-relative path. */
export function fixtureFiles() {
  const files = {
    "package.json": `${JSON.stringify(
      {
        name: "parcel-api",
        version: "1.4.0",
        private: true,
        type: "module",
        scripts: { start: "node src/server.js", test: "node --test" },
      },
      null,
      2,
    )}\n`,
    "README.md": README,
    "src/config/database.js": CONFIG_DATABASE,
    "src/config/cache.js": CONFIG_CACHE,
    "src/config/queue.js": CONFIG_QUEUE,
    "src/config/profiles.js": CONFIG_PROFILES,
    "src/lib/logger.js": LIB_LOGGER,
    "src/lib/errors.js": LIB_ERRORS,
    "src/lib/retry.js": LIB_RETRY,
    "src/lib/pagination.js": LIB_PAGINATION,
    "src/lib/validate.js": LIB_VALIDATE,
    "src/lib/format.js": libFormat(),
    "src/store.js": STORE,
    "src/worker.js": WORKER,
    "src/server.js": server(),
    "test/lib.test.js": TEST,
  };
  for (const entry of HANDLERS) files[`src/handlers/${entry[0]}.js`] = handler(entry);
  return files;
}

const LOG_JOBS = [
  // [job type, failure rate, [error, weight][]]
  ["label-print", 0.03, [["printer offline", 1]]],
  [
    "carrier-notify",
    0.12,
    [
      ["carrier timeout", 6],
      ["rate limited", 3],
      ["invalid address", 1],
    ],
  ],
  [
    "invoice-export",
    0.05,
    [
      ["ledger locked", 2],
      ["carrier timeout", 1],
    ],
  ],
];

/**
 * A worker log of 4000 lines, the same on every call. `carrier-notify` fails most often and
 * `carrier timeout` is its most common error.
 */
export function workerLog() {
  let seed = 20261128;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const lines = [];
  for (let index = 0; index < 4000; index += 1) {
    const [job, failureRate, errors] = LOG_JOBS[Math.floor(random() * LOG_JOBS.length)];
    const time = new Date(Date.UTC(2026, 2, 2, 8, 0, index * 7)).toISOString().slice(0, 19);
    const prefix = `job=${job} id=${1000 + index} attempt=${1 + Math.floor(random() * 3)}`;
    if (random() >= failureRate) {
      lines.push(
        `${time}Z INFO ${prefix} status=ok duration_ms=${40 + Math.floor(random() * 900)}`,
      );
      continue;
    }
    const total = errors.reduce((sum, [, weight]) => sum + weight, 0);
    let pick = random() * total;
    const [error] = errors.find(([, weight]) => {
      pick -= weight;
      return pick < 0;
    });
    lines.push(`${time}Z ERROR ${prefix} status=failed error="${error}"`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Write the fixture into `dir` and commit it, so later changes show up in `git status`.
 * `extraFiles` are files only one task needs, so the other tasks keep their repository.
 */
export function createFixture(dir, extraFiles = {}) {
  for (const [path, content] of Object.entries({ ...fixtureFiles(), ...extraFiles })) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const git = (...args) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("add", "-A");
  git(
    "-c",
    "user.name=bench",
    "-c",
    "user.email=bench@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "--no-verify",
    "-m",
    "fixture",
  );
}
