# A bypass applies to the whole ruleset. Separate creation from immutability
# so even the app that tags verified releases cannot move or delete a tag.
resource "github_repository_ruleset" "release_tag_creation" {
  repository  = github_repository.this.name
  name        = "release tag creation"
  target      = "tag"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["refs/tags/v*"]
      exclude = []
    }
  }

  bypass_actors {
    actor_id    = var.release_app.id
    actor_type  = "Integration"
    bypass_mode = "always"
  }

  rules {
    creation = true
  }
}

resource "github_repository_ruleset" "release_tags_immutable" {
  repository  = github_repository.this.name
  name        = "release tags immutable"
  target      = "tag"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["refs/tags/v*"]
      exclude = []
    }
  }

  rules {
    update   = true
    deletion = true
  }
}

# The release job mints its token from these with actions/create-github-app-token.
resource "github_actions_variable" "release_app_client_id" {
  repository    = github_repository.this.name
  variable_name = "MRCLRCHTR_BOT_CLIENT_ID"
  value         = var.release_app.client_id
}

# Provider 6.13 has no write-only secret attribute: the key is stored in the
# encrypted OpenTofu state.
resource "github_actions_secret" "release_app_private_key" {
  repository  = github_repository.this.name
  secret_name = "MRCLRCHTR_BOT_PRIVATE_KEY"
  value       = var.release_app_private_key
}
