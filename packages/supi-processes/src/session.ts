import { randomUUID } from "node:crypto";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";

/** A process snapshot, including only log metadata authorized by Bash. */
export type View = {
  processId: string;
  output: string;
  truncated?: boolean;
  full_output_error?: string;
  full_output_path?: string;
} & (
  | { status: "starting" | "running" }
  | { status: "succeeded" | "failed"; exit_code: number }
  | { status: "error"; reason: string }
);

type Job = { controller: AbortController; current: View; settled: Promise<View> };

/** The nested call outlives the launcher. Its promise, not Pi's transcript snapshot, owns settlement. */
export class Processes {
  private readonly jobs = new Map<string, Job>();

  start(ctx: ExtensionToolContext, command: string, label?: string) {
    const processId = randomUUID();
    const current: View = { processId, status: "starting", output: "" };
    const controller = new AbortController();
    const job: Job = {
      controller,
      current,
      settled: run(ctx, command, current, controller.signal),
    };
    this.jobs.set(processId, job);
    void job.settled.then((view) => {
      job.current = view;
    });
    return {
      processId,
      status: "starting" as const,
      label: label?.trim() || command.trim().slice(0, 60),
    };
  }

  async result(processId: string, wait = false) {
    const job = this.jobs.get(processId);
    if (!job) throw new Error("Unknown process");
    return wait ? job.settled : job.current;
  }
}

function fieldType(schema: object | undefined, name: string) {
  const fields = schema && "properties" in schema ? schema.properties : undefined;
  if (!fields || typeof fields !== "object") return;
  const field: unknown = Reflect.get(fields, name);
  return field && typeof field === "object" && "type" in field ? field.type : undefined;
}

function compatible(ctx: ExtensionToolContext) {
  const bash = ctx.tools.find((tool) => tool.name === "bash");
  const code = fieldType(bash?.outputSchema, "exit_code");
  return (
    fieldType(bash?.parameters, "command") === "string" &&
    fieldType(bash?.outputSchema, "output") === "string" &&
    (code === "number" || code === "integer")
  );
}

/** Never reconstruct an exit from log text or fall back to unredacted updates after a result hook. */
function outcome(
  processId: string,
  { result, isError }: Awaited<ReturnType<ExtensionToolContext["executeTool"]>>,
): View {
  const data = result.structuredContent;
  if (data && typeof data === "object" && "exit_code" in data) {
    const { exit_code, output, truncated, full_output_error, full_output_path } = data;
    if (
      typeof exit_code === "number" &&
      Number.isSafeInteger(exit_code) &&
      typeof output === "string" &&
      (exit_code !== 0 || !isError)
    ) {
      return {
        processId,
        status: exit_code === 0 ? "succeeded" : "failed",
        exit_code,
        output,
        ...(typeof truncated === "boolean" && { truncated }),
        ...(typeof full_output_error === "string" && { full_output_error }),
        ...(typeof full_output_path === "string" && { full_output_path }),
      };
    }
  }
  const text = result.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  const reason = isError ? text.trim().split("\n").at(-1) : undefined;
  return {
    processId,
    status: "error",
    reason: reason?.slice(0, 512) || "No reliable Bash outcome",
    output: text === reason ? "" : text,
  };
}

async function run(
  ctx: ExtensionToolContext,
  command: string,
  live: View,
  signal: AbortSignal,
): Promise<View> {
  const { processId } = live;
  try {
    if (!compatible(ctx)) {
      throw new Error("Session Bash is unavailable or incompatible");
    }
    const call = await ctx.executeTool(
      "bash",
      { command },
      {
        signal,
        onUpdate(update) {
          // Bash snapshots overlap and precede its final tool_result filters.
          // Live reads go through process_result's own hooks; settlement replaces this view.
          live.status = "running";
          live.output = update.content
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join("\n");
        },
      },
    );
    return outcome(processId, call);
  } catch (error) {
    return { processId, status: "error", reason: String(error), output: "" };
  }
}
