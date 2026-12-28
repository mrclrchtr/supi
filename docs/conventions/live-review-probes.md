# Live review probes

Use [the RPC probe](../../scripts/pi-rpc-probe.mjs) from the worktree root to test real caller decisions or review checkpoints across Pi restarts. Live calls can incur provider charges. Use synthetic data and keep sessions and raw events private.

## Prepare a disposable change

Run the snippets in one Bash session. Keep session files outside the fixture so a review sees only the intended change.

```bash
probe_dir=$(mktemp -d)
repo="$probe_dir/repo"
git init -q "$repo"
git -C "$repo" config user.name Probe
git -C "$repo" config user.email probe@example.invalid
git -C "$repo" config commit.gpgsign false
printf 'Admit only positive integers.\n' > "$repo/SPEC.md"
git -C "$repo" add SPEC.md
git -C "$repo" commit -qm base
base=$(git -C "$repo" rev-parse HEAD)
printf 'export const admit = n => n >= 0;\n' > "$repo/admit.mjs"
git -C "$repo" add admit.mjs
git -C "$repo" commit -qm 'Implement admission'
```

## Load the caller and reviewers

Choose a caller from `pi --list-models`. `--model` sets the caller, not a separately configured reviewer. Explicit `--extension` flags disable automatic extension loading. Add an absolute `--extension` path for each required provider, including reviewer providers, before running the probe. A model listed by your normal Pi session may be unavailable with this restricted set.

```bash
extensions=(--extension "$PWD/packages/supi-review/src/extension.ts")
# extensions+=(--extension /absolute/path/to/provider/index.ts)
probe() {
  node scripts/pi-rpc-probe.mjs --cwd "$repo" "${extensions[@]}" \
    --model "${CALLER:?Set CALLER to provider/model}" --session "$probe_dir/session.jsonl" \
    --tools read,bash,review_run,agent_result --idle-ms 500 --events "$probe_dir/$1.jsonl" \
    --require-tool review_run --fail-on-tool-error -- "$2"
}
probe initial "Read $PWD/skills/engineering/code-review/SKILL.md. Review since $base against SPEC.md in the foreground. Use standards, spec and states. No second opinions. Do not edit files."
```

## Check a follow-up

Confirm the first report completed and has a `followUpId` before changing the fixture. For background reviews, collect with `agent_result` in the same process before restarting. Reuse the session and base, not the events file.

```bash
printf 'export const admit = n => Number.isInteger(n) && n > 0;\n' > "$repo/admit.mjs"
git -C "$repo" commit -qam 'Require positive integers'
probe fixes 'Follow the code-review skill to verify the fix across all three axes in the foreground. Explain the scope. Do not edit files.'
jq 'select(.type == "tool_execution_start" and .toolName == "review_run") | .args' "$probe_dir/fixes.jsonl"
```

Check the first call's arguments and the resulting report separately. `--require-tool` checks for a successful RPC tool call, not a passing verdict or a completed background review. `--fail-on-tool-error` also catches unrelated tool failures and failed attempts before a retry. Remove the disposable directory after inspecting the evidence.
