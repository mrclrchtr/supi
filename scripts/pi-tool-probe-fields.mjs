/** Recover one synthetic call from Pi's pre-normalization events. Never mix calls or guess missing data. */
export function providerArguments() {
  const identity = new Map();
  let invalid = false;
  let fragments = "";
  let complete;
  function identify(key, value) {
    if (value === undefined) return;
    if (identity.has(key) && identity.get(key) !== value) invalid = true;
    identity.set(key, value);
  }
  function record(event, value, final = false) {
    identify("slot", event.output_index);
    identify("item", event.item_id ?? event.item?.id);
    identify("call", event.item?.call_id);
    identify("name", event.item?.name);
    if (!Number.isInteger(event.output_index) || typeof value !== "string") {
      invalid = true;
      return;
    }
    if (final) {
      identify("final", value);
      if (!value.startsWith(fragments)) invalid = true;
      complete = value;
    } else {
      if (complete !== undefined) invalid = true;
      fragments += value;
    }
  }
  function observeChat(choices) {
    for (const choice of choices) {
      const tools = choice?.delta?.tool_calls;
      if (!Array.isArray(tools)) continue;
      for (const call of tools) {
        identify("slot", `chat:${choice.index}:${call?.index}`);
        identify("call", call?.id);
        identify("name", call?.function?.name);
        const fragment = call?.function?.arguments;
        if (typeof fragment === "string") fragments += fragment;
      }
    }
  }
  return {
    observe(event) {
      if (Array.isArray(event?.choices)) {
        observeChat(event.choices);
      } else if (event?.type === "response.function_call_arguments.delta") {
        record(event, event.delta);
      } else if (event?.type === "response.function_call_arguments.done") {
        record(event, event.arguments, true);
      } else if (
        event?.type === "response.output_item.done" &&
        event.item?.type === "function_call"
      ) {
        record(event, event.item.arguments, true);
      }
    },
    read(call) {
      const [id, item] = call.id.split("|");
      identify("call", id);
      identify("item", item);
      identify("name", call.name);
      if (invalid) return;
      try {
        return JSON.parse(complete ?? fragments);
      } catch {
        // Missing or incomplete events are not evidence of an empty argument.
        return undefined;
      }
    },
  };
}

const fields = ["summary", "title", "description"];

function values(args, field) {
  if (field === "summary") return [args?.summary];
  return Array.isArray(args?.findings) ? args.findings.map((item) => item?.[field]) : [];
}

/** Retain only lengths and direct comparisons, never provider text or dynamic argument keys. */
export function fieldSamples(args, provider) {
  return Object.fromEntries(
    fields.map((field) => {
      const source = values(provider, field);
      const samples = values(args, field).flatMap((text, index) => {
        if (typeof text !== "string") return [];
        const changed = typeof source[index] === "string" ? text !== source[index] : undefined;
        return [{ length: [...text].length, changed }];
      });
      return [field, samples];
    }),
  );
}

/** Keep denominators visible: clean submissions have no findings, failed calls may lack stages. */
export function fieldMetrics(rows) {
  const metrics = {};
  for (const field of fields) {
    for (const stage of ["Provider", "Parsed", "Validated", "Stored"]) {
      const samples = rows.flatMap((row) => row[stage]?.[field] ?? []);
      const n = samples.length;
      const lengths = samples.map((s) => s.length).sort((a, b) => a - b);
      const mid = Math.floor(n / 2);
      const median = n && (lengths[mid] + lengths[Math.floor((n - 1) / 2)]) / 2;
      metrics[field + stage] = n ? `${median} (n=${n})` : "unavailable";
      metrics[`${field}${stage}Short`] = `${lengths.filter((length) => length <= 1).length}/${n}`;
      if (stage !== "Provider") {
        const compared = samples.filter((s) => s.changed !== undefined);
        metrics[`${field}${stage}Changed`] =
          `${compared.filter((s) => s.changed).length}/${compared.length}`;
      }
    }
  }
  return metrics;
}
