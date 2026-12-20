---
status: accepted
---

# Ship Codemode helpers separately from Pi patches

A [Bash Batch](../../packages/supi-codemode/GLOSSARY.md) gives a Codemode script structured results even for silent successes. This extends Pi rather than fixing a failure, so the optional `@mrclrchtr/supi-codemode` package owns `tools.bash_batch` instead of adding it to the Recommended `supi-pi-patches` package. The latter keeps its fallback diagnostics for scripts that overlook Bash failures.

## Consequences

- The helper is available only in Codemode and uses the session's Bash tool for each command. It adds neither a shell executor nor a second layer of diagnostics.
- [Ambient Agent Runs](../../packages/supi-agent/README.md#session-tools) can discover the extension like a fresh Pi session. Isolated child sessions do not gain it merely by enabling Codemode.
