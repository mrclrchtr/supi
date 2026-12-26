# Glossary Map

Multi-context monorepo. Each package is an independent context with its own `GLOSSARY.md` and optionally `docs/adr/`.

- [supi-agent](./packages/supi-agent/GLOSSARY.md)
- [supi-agent-runtime](./packages/supi-agent-runtime/GLOSSARY.md)
- [supi-ask-user](./packages/supi-ask-user/GLOSSARY.md)
- [supi-code-intelligence](./packages/supi-code-intelligence/GLOSSARY.md)
- [supi-code-runtime](./packages/supi-code-runtime/GLOSSARY.md)
- [supi-codemode](./packages/supi-codemode/GLOSSARY.md) — [Codemode extensions vs. Pi patches](./docs/adr/0035-codemode-as-separate-package.md)
- [supi-consulting](./packages/supi-consulting/GLOSSARY.md)
- [supi-context](./packages/supi-context/GLOSSARY.md)
- [supi-core](./packages/supi-core/GLOSSARY.md)
- [supi-debug](./packages/supi-debug/GLOSSARY.md)
- [supi-extras](./packages/supi-extras/GLOSSARY.md)
- [supi-insights](./packages/supi-insights/GLOSSARY.md)
- [supi-installer](./packages/supi-installer/GLOSSARY.md) — standalone package-management CLI
- [supi-lsp](./packages/supi-lsp/GLOSSARY.md)
- [supi-prompt-improver](./packages/supi-prompt-improver/GLOSSARY.md)
- [supi-prompt-suggestions](./packages/supi-prompt-suggestions/GLOSSARY.md)
- [supi-review](./packages/supi-review/GLOSSARY.md)
- [supi-settings](./packages/supi-settings/GLOSSARY.md)
- [supi-skill-patches](./packages/supi-skill-patches/GLOSSARY.md)
- [supi-skills](./packages/supi-skills/GLOSSARY.md)
- [supi-test-utils](./packages/supi-test-utils/GLOSSARY.md)
- [supi-tree-sitter](./packages/supi-tree-sitter/GLOSSARY.md)
- [supi-web](./packages/supi-web/GLOSSARY.md)

Relationships:
- **supi-agent → supi-agent-runtime**: A Delegation Conversation is a Run Conversation and a Delegation Checkpoint is a Run Checkpoint. Agent Profiles compile Delegation Tasks into Agent Runs; the runtime owns the shared session registry, temporary transcripts, and `/agents` viewer. A Background Delegation Batch is a Background Run Batch: the runtime owns its ownership, Completion Notices, waiting, Usage, and the `agent_result` and `agent_cancel` tools; `supi-agent` keeps admission, per-task notice granularity, and the result format and rendering. A Worktree Claim in a linked worktree is a lease on an Agent Workspace; `supi-agent` owns the claims and admission, the runtime owns the lease and cleanup mechanics. A Plan Critic is an Agent Run in the same registry, started by `/supi-plan-critique` with a package-owned policy instead of an Agent Profile.
- **supi-agent → supi-ask-user**: The Plan Critic's `ask_user` tool opens the shared Ask User form in the containing session through the `./api` entry point only; `supi-agent` bundles `supi-ask-user` without forwarding its extension, so it registers no `ask_user` tool in the parent ([ADR 0015](./packages/supi-agent/docs/adr/0015-let-the-plan-critic-ask-the-user.md)).
- **supi-review → supi-agent-runtime**: A Review Conversation is a Run Conversation and a Review Checkpoint is a Run Checkpoint. The Reviewer adapter resolves structured completions through Agent Runs. Reviewer Runs appear in the same registry; Review audit stays separate. A Background Review is a Background Run Batch with one Completion Notice per Review, collected with `agent_result`; `supi-review` keeps the start boundary, Review Workspace lifetime, and the report format. A Review Workspace is a disposable Agent Workspace; `supi-review` keeps target resolution and the canonical diff.
- **supi-insights → supi-debug, supi-agent-runtime**: The Insights Report is to read persisted Agent Run and Tooling Retrospectives as Retrospective Evidence (planned in [#610](https://github.com/mrclrchtr/supi/issues/610)); the producers do not know Session Facets ([ADR 0027](./docs/adr/0027-retrospective-evidence-sources.md)).
- **supi-web → supi-agent, supi-review**: The loaded Web extension supplies Conditional Capabilities, including the Plan Critic's Web tools, and Reviewer Web Access to child sessions; neither consumer depends on supi-web ([ADR 0026](./docs/adr/0026-session-provided-web-capabilities.md)).

System-wide context lives in the root [GLOSSARY.md](./GLOSSARY.md) and [system-wide ADRs](./docs/adr/).
