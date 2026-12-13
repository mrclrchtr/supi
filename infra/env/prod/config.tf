locals {
  github = {
    owner          = "mrclrchtr"
    repository     = "supi"
    description    = "Pi coding agent extensions with code intelligence (LSP + Tree-sitter AST), semantic refactoring, code review, web/Context7 docs, and ask-user forms."
    homepage_url   = "https://pi.dev/packages?name=%40mrclrchtr"
    release_app_id = 998895
    topics = [
      "abstract-syntax-tree",
      "agentic-ai",
      "ai-coding-agent",
      "ast",
      "code-intelligence",
      "code-review",
      "coding-agent",
      "developer-tools",
      "language-server-protocol",
      "lsp",
      "observability",
      "pi-agent",
      "pi-coding-agent",
      "pi-extension",
      "pi-package",
      "semantic-refactoring",
      "semantic-search",
      "tree-sitter",
      "typescript",
    ]
  }
  labels = {
    "bug"                 = { color = "d73a4a", description = "Something isn't working" }
    "claimed"             = { color = "5319e7", description = "Someone is actively working on this issue" }
    "dependencies"        = { color = "ededed", description = "Dependency updates (Renovate)" }
    "documentation"       = { color = "0075ca", description = "Improvements or additions to documentation" }
    "duplicate"           = { color = "cfd3d7", description = "This issue or pull request already exists" }
    "enhancement"         = { color = "a2eeef", description = "New feature or request" }
    "good first issue"    = { color = "7057ff", description = "Good for newcomers" }
    "help wanted"         = { color = "008672", description = "Extra attention is needed" }
    "needs-info"          = { color = "0969DA", description = "Waiting for more information" }
    "needs-triage"        = { color = "f9ee21", description = "Maintainer needs to evaluate this issue" }
    "ready-for-agent"     = { color = "0E8A16", description = "Ready for agent implementation" }
    "ready-for-human"     = { color = "0E8A16", description = "Fully specified, needs human implementation (judgment, external access, or manual testing)" }
    "security"            = { color = "ededed", description = "" }
    "to-be-refined"       = { color = "e3c9ca", description = "Accepted direction; scope or design still needs refinement before implementation" }
    "waiting"             = { color = "ed7a47", description = "Blocked on an external event, such as an upstream release or a soak period" }
    "wayfinder:grilling"  = { color = "D4C5F9", description = "Wayfinder HITL decision conversation" }
    "wayfinder:map"       = { color = "5319E7", description = "Canonical Wayfinder map" }
    "wayfinder:prototype" = { color = "FBCA04", description = "Wayfinder HITL throwaway prototype decision" }
    "wayfinder:research"  = { color = "1D76DB", description = "Wayfinder AFK primary-source research decision" }
    "wayfinder:task"      = { color = "C5DEF5", description = "Wayfinder prerequisite task that unblocks a decision" }
    "wontfix"             = { color = "ffffff", description = "This will not be worked on" }
  }
}
