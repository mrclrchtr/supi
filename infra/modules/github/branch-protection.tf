# main only moves forward: no deletion, no force push, linear history, and PRs
# need the CI `verify` check. Admins bypass it, because the maintainer pushes
# main directly after devkit land.
resource "github_repository_ruleset" "main" {
  repository  = github_repository.this.name
  name        = "main"
  target      = "branch"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["~DEFAULT_BRANCH"]
      exclude = []
    }
  }

  bypass_actors {
    actor_id    = 5 # Admin role
    actor_type  = "RepositoryRole"
    bypass_mode = "always"
  }

  rules {
    creation                = true
    deletion                = true
    non_fast_forward        = true
    required_linear_history = true

    required_status_checks {
      # The job name in .github/workflows/ci.yml, reported by GitHub Actions.
      required_check {
        context        = "verify"
        integration_id = 15368
      }
    }
  }
}
