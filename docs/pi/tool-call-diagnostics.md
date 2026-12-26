# Tool call diagnostics

## Choose the diagnostic boundary

| Question | Inspect | Limit |
| --- | --- | --- |
| Did the agent get the right tool? | Tool definition on the active turn, including `parameters` and `constrainedSampling` | Registration does not prove the provider received it. |
| What did Pi prepare? | Pi AI `onPayload`: tool name, parameter schema and `strict` flag | The adapter payload does not prove gateway forwarding or enforcement. |
| Where did the shape change? | Final provider arguments, Pi's parsed tool call, then `validateToolArguments` output | An error path alone cannot identify the original type. |
| Why did a valid call fail? | Tool execution, normalization, evidence checks and terminal state | A repeated call need not be a schema retry. |

## Reproduce with synthetic arguments

Start offline. For `submit_review`, run the [submission tests](../../packages/supi-review/__tests__/integration/review-submission-strict.test.ts) and [verification tests](../../packages/supi-review/__tests__/integration/verification-protocol.test.ts):

```sh
pnpm vitest run packages/supi-review/__tests__/integration/{review-submission-strict,verification-protocol}.test.ts
```

For **live, potentially billable** calls choose a built-in or `models.json` model explicitly. The probe does not load extensions or request a reasoning level. Reviewer sessions may use a different reasoning level. The [tool probe](../../scripts/pi-tool-probe.mjs) uses a fresh `submit_review` tool and invented evidence, not a reviewer session, workspace or audit. To inspect reviewer lifecycle or recovery use [the RPC probe](../../scripts/pi-rpc-probe.mjs) instead.

```sh
pnpm probe:tool submit_review --model openai-codex/gpt-6.2-sol
pnpm probe:tool submit_review --model openai-codex/gpt-6.2-sol --compare default,prefer --samples 10
```

One logical model call per mode per sample, one `prefer` sample by default. The probe requests SSE to avoid Codex WebSocket fallback. Adapters may still issue additional HTTP requests internally. The comparison alternates which mode runs first on each pair of identical tasks. A provider failure stops the run, possibly mid-pair. Check `attempts` before comparing columns. No capability override, model substitution or correction turn.

## Inspect the provider-visible schema

- `default` disables the tool's preference; it does not force the provider to disable strict mode. `prefer` uses the real tool setting. Pi can fall back if the model or schema is unsupported.
- `strict` counts explicit `strict: true` declarations observed through `onPayload`. `unknown` counts requests without a recognized declaration. Look under `tools`, nested `function` declarations or `input[].tools` for Responses transcript updates. A missing flag is not proof of non-enforcement.
- `checked` counts single matching calls with a recognized payload schema. `schemaValid` counts those matching that schema before Pi argument validation. These are **parsed** arguments, not raw network bytes.

## Compare raw and parsed arguments

For `summary`, finding `title` and `description`, the probe prints median Unicode code-point lengths and sample counts at four stages: `Provider` (reconstructed from Pi's pre-normalization events), `Parsed` (Pi's tool call), `Validated` (after argument validation) and `Stored` (accepted submission after normalization). Each finding contributes separately. The probe scores only single matching calls, never truncated responses.

`Short` counts values of at most one code point per stage. `Changed` compares provider text with each later stage at matching positions, including whitespace normalization. Both show numerator/denominator; 0/0 means no comparisons. A difference is a diagnostic, not proof of truncation. OpenAI-compatible Chat Completions and Responses events are supported. Missing, ambiguous or malformed streams leave provider lengths unavailable. These events are not raw HTTP bytes.

For an ambiguous streaming failure, use a synthetic request and compare the argument types in memory. On Responses, compare concatenated `response.function_call_arguments.delta` fragments with the final `response.function_call_arguments.done` and `response.output_item.done` arguments when present. Match calls by item or output index. Parse only the complete argument JSON. Compare with the corresponding Pi tool call. Pi's `after_provider_response` exposes status and headers, not the response body.

If the final upstream response already contains a string instead of an array, local validation did not create it. A gateway response alone cannot distinguish the gateway from the underlying model.

## Check validation and normalization

- Pi can wrap a scalar as a singleton array. A string and an array containing a string can both fail at `findings.0`. Distinguish both from a JSON-encoded list; do not repair them silently.
- Pi's strict conversion makes optional properties required and nullable. Check for explicit `null` before validation and omission afterwards. A non-null reason for complete verification coverage is still invalid.
- `accepted` and `rejected` measure local validation and execution, not finding quality. `unexpectedCalls` counts missing, multiple or wrong tool calls. `truncated` counts output-limit stops without scoring their arguments. `providerErrors` counts failed attempts. `failureStage` distinguishes the 90-second timeout from failures before or after the payload hook, not the underlying cause. `medianMs` measures request latency; `tokens` sums reported usage. Do not infer reliability from one pair.

## Protect private data

Keep diagnostics to types, known field names and counts. Do not print raw arguments, prompts, headers, provider errors or review evidence. Pi validation errors can include the entire submission. The probe prints aggregate results only; the selected provider still receives synthetic data under its own retention policy.

## Installed references

- `@earendil-works/pi-ai/README.md`: **Constrained Sampling for Tools**, **Validating Tool Arguments**, **Debugging Provider Payloads**.
- `@earendil-works/pi-coding-agent/docs/extensions.md`: **after_provider_response** and **Argument preparation**.
