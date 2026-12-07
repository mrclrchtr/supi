# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY-MAP.md`** at the repo root — it points at one `GLOSSARY.md` per context. Read each one relevant to the topic.
- **`docs/adr/`** at the repo root for system-wide decisions. Also check per-package `packages/<name>/docs/adr/` for context-scoped decisions.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Multi-context repo (monorepo with per-package contexts):

```
/
├── GLOSSARY-MAP.md
├── docs/adr/                          ← system-wide decisions
└── packages/
    ├── supi-core/
    │   ├── GLOSSARY.md
    │   └── docs/adr/                  ← context-specific decisions
    └── supi-lsp/
        ├── GLOSSARY.md
        └── docs/adr/
```

## ADR numbering

Each ADR directory keeps its own sequence: the root `docs/adr/` and every `packages/<name>/docs/adr/` start at `0001`. Take the next number from the target directory only. Because numbers repeat across contexts, cite a package ADR with its package or link path, not by number alone.

## ADR status and supersession

- Give every new ADR a front matter with `status: accepted`, as in [ADR 0028](../adr/0028-supi-project-config-trust.md). Older ADRs keep the status form they have.
- When a decision is superseded as a whole, write a new ADR, name the dropped approach and why in its Considered Options, and delete the old ADR; Git keeps it. Point inbound references, including [`docs/INDEX.md`](../INDEX.md), to the new ADR. Numbers are never reused.
- When only part of a decision changes, keep the ADR and state in it which part no longer applies, with a link to the ADR that replaces that part.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in the relevant `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal — either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders) — but worth reopening because…_
