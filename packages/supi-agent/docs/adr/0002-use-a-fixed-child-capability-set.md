# Use a fixed child capability set

Agent Profiles may select only from a fixed package-owned Agent Capability Set: Pi built-ins plus explicitly supported headless Code Intelligence and package-owned tools such as read-only Git ([ADR 0012](0012-provide-read-only-git-as-a-package-owned-capability.md)). Agent Runs do not load ambient extensions because inactive tools do not prevent extension handlers and side effects from entering the child; unknown profile tools fail before prompting, and `supi_agent_run` is absent. This prevents model-tool recursion but makes no shell-level prevention claim for bash-capable profiles.

Profiles with an Ambient Capability Policy do not use the fixed set; see [ADR 0019](0019-allow-an-ambient-capability-policy.md).
