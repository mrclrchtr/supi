// Recover top-level calls and their nested execution metadata from a Pi session.
function resultText(message) {
  return (message.content ?? []).map((item) => item.text ?? "").join("");
}

/** Pi stores display previews, not the nested results or necessarily complete JSON arguments. */
function nestedArguments(preview) {
  try {
    const args = typeof preview === "string" ? JSON.parse(preview) : preview;
    if (args && typeof args === "object" && !Array.isArray(args)) return args;
  } catch {
    // A truncated preview still identifies the tool, but cannot classify the search.
  }
  return undefined;
}

function codemodeCalls(name, rows) {
  if (name !== "codemode" || !Array.isArray(rows)) return {};
  const nested = [];
  for (const row of rows) {
    if (typeof row?.name !== "string" || !row.name) continue;
    nested.push({
      name: row.name,
      arguments: nestedArguments(row.args),
      status: typeof row.status === "string" ? row.status : "unknown",
      isError: row.status === "error",
      text: "",
    });
  }
  return { nested, invalidRows: rows.length - nested.length };
}

function resultCall(message, call) {
  const name = message.toolName ?? call?.name ?? "unknown";
  return {
    name,
    ...codemodeCalls(name, message.details?.calls),
    arguments: call?.arguments ?? {},
    text: resultText(message),
    isError: message.isError === true,
    status: message.details?.status,
    truncated: message.details?.truncation?.truncated === true,
  };
}

/**
 * Ordered tool calls of one session with their results. Uses file order;
 * branched sessions interleave branches (rare; disclosed as a limitation).
 */
export function sessionCalls(entries) {
  const pending = new Map();
  const calls = [];
  for (const entry of entries) {
    const message = entry?.message;
    if (message?.role === "assistant" && Array.isArray(message.content)) {
      for (const item of message.content) if (item.type === "toolCall") pending.set(item.id, item);
    } else if (message?.role === "toolResult") {
      calls.push(resultCall(message, pending.get(message.toolCallId)));
    }
  }
  return calls;
}
