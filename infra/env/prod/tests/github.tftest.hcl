mock_provider "github" {}

variables {
  repository   = "test-repository"
  description  = "Test description"
  homepage_url = "https://example.invalid"
  release_app = {
    id        = 1234
    client_id = "Iv23test"
  }
  release_app_private_key = "test-key"
}

run "main_only_moves_forward" {
  command = plan
  module {
    source = "../../modules/github"
  }
  assert {
    condition = (
      github_repository_ruleset.main.repository == var.repository &&
      github_repository_ruleset.main.enforcement == "active" &&
      github_repository_ruleset.main.conditions[0].ref_name[0].include == tolist(["~DEFAULT_BRANCH"]) &&
      github_repository_ruleset.main.rules[0].creation &&
      github_repository_ruleset.main.rules[0].deletion &&
      github_repository_ruleset.main.rules[0].non_fast_forward &&
      github_repository_ruleset.main.rules[0].required_linear_history
    )
    error_message = "The main ruleset must block deletion and force pushes and require linear history."
  }
  assert {
    condition = (
      length(github_repository_ruleset.main.bypass_actors) == 1 &&
      github_repository_ruleset.main.bypass_actors[0].actor_id == 5 &&
      github_repository_ruleset.main.bypass_actors[0].actor_type == "RepositoryRole" &&
      github_repository_ruleset.main.bypass_actors[0].bypass_mode == "always"
    )
    error_message = "Only the Admin role bypasses the main ruleset, so the maintainer can push landed work."
  }
  assert {
    condition = (
      length(github_repository_ruleset.main.rules[0].required_status_checks) == 1 &&
      [for check in github_repository_ruleset.main.rules[0].required_status_checks[0].required_check : [check.context, check.integration_id]] == [["verify", 15368]]
    )
    error_message = "PRs into main must pass the CI verify check."
  }
}

run "repository_allows_only_rebase_merges" {
  command = plan
  module {
    source = "../../modules/github"
  }
  assert {
    condition = (
      github_repository.this.has_discussions &&
      github_repository.this.visibility == "public" &&
      github_repository.this.allow_rebase_merge &&
      !github_repository.this.allow_merge_commit &&
      !github_repository.this.allow_squash_merge &&
      github_repository.this.archive_on_destroy
    )
    error_message = "The public repository merges by rebase only and archives instead of deleting."
  }
}

run "only_the_release_app_creates_release_tags" {
  command = plan
  module {
    source = "../../modules/github"
  }
  assert {
    condition = (
      github_repository_ruleset.release_tag_creation.repository == var.repository &&
      github_repository_ruleset.release_tag_creation.target == "tag" &&
      github_repository_ruleset.release_tag_creation.enforcement == "active" &&
      github_repository_ruleset.release_tag_creation.conditions[0].ref_name[0].include == tolist(["refs/tags/v*"]) &&
      github_repository_ruleset.release_tag_creation.rules[0].creation &&
      length(github_repository_ruleset.release_tag_creation.bypass_actors) == 1 &&
      github_repository_ruleset.release_tag_creation.bypass_actors[0].actor_id == var.release_app.id &&
      github_repository_ruleset.release_tag_creation.bypass_actors[0].actor_type == "Integration"
    )
    error_message = "Only the release app may create v* tags."
  }
  assert {
    condition = (
      github_repository_ruleset.release_tags_immutable.repository == var.repository &&
      github_repository_ruleset.release_tags_immutable.target == "tag" &&
      github_repository_ruleset.release_tags_immutable.enforcement == "active" &&
      github_repository_ruleset.release_tags_immutable.conditions[0].ref_name[0].include == tolist(["refs/tags/v*"]) &&
      github_repository_ruleset.release_tags_immutable.rules[0].update &&
      github_repository_ruleset.release_tags_immutable.rules[0].deletion &&
      length(github_repository_ruleset.release_tags_immutable.bypass_actors) == 0
    )
    error_message = "Nobody, not even the release app, may move or delete v* tags."
  }
  assert {
    condition = (
      github_actions_variable.release_app_client_id.repository == var.repository &&
      github_actions_variable.release_app_client_id.variable_name == "MRCLRCHTR_BOT_CLIENT_ID" &&
      github_actions_variable.release_app_client_id.value == var.release_app.client_id &&
      github_actions_secret.release_app_private_key.repository == var.repository &&
      github_actions_secret.release_app_private_key.secret_name == "MRCLRCHTR_BOT_PRIVATE_KEY" &&
      github_actions_secret.release_app_private_key.value == var.release_app_private_key
    )
    error_message = "CI reads the release app's client ID and private key under the names the release job uses."
  }
}
