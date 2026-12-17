---
status: accepted
---

# Global SuPi config follows Pi's active agent directory

SuPi reads and writes global config at `<agent-dir>/supi/config.json`, where `<agent-dir>` is Pi's active agent directory: `~/.pi/agent` by default, or the directory from `PI_CODING_AGENT_DIR` or `pi --agent-dir` (`--agent-dir` takes precedence). SuPi resolves it on each config read and write. This supersedes only the fixed global config path in [ADR 0012](0012-runtime-scoped-prompt-surfaces-and-settings.md); its trust and precedence rules still apply.

SuPi does not read, fall back to, copy, or merge `~/.pi/agent/supi/config.json` when another agent directory is active. A fallback would silently apply the default directory's settings to the active agent directory, while an automatic copy would move settings between agent directories without the user's choice. When that former file exists and `<agent-dir>/supi/config.json` is missing, interactive Pi shows one optional manual migration notice per session with both paths. An existing active config stays unchanged and shows no notice; the default path needs no migration.

**Considered Options**

- **Keep the fixed cross-profile path `~/.pi/agent/supi/config.json`:** rejected. It applies one config across separate Pi agent directories and ignores the directory Pi is using.
- **Fall back to or copy the former default:** rejected. It reads or imports settings the user stored for another directory into the active agent directory.

**Consequences**

- The change is breaking for a custom agent directory and ships in a major release with migration notes in each affected package changelog.
- The default `~/.pi/agent/supi/config.json` path is unchanged.
