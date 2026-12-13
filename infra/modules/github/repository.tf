# OpenTofu adopts the repository. Destroying this resource archives it;
# prevent_destroy blocks even that.
resource "github_repository" "this" {
  name         = var.repository
  description  = var.description
  homepage_url = var.homepage_url
  topics       = var.topics
  visibility   = "public"

  has_issues      = true
  has_projects    = false
  has_wiki        = false
  has_discussions = true
  is_template     = false

  # Rebase-only merges keep the linear history that land produces.
  # Preserve GitHub's stored templates even though merge commits are disabled.
  merge_commit_title   = "PR_TITLE"
  merge_commit_message = "PR_BODY"

  allow_merge_commit          = false
  allow_squash_merge          = false
  allow_rebase_merge          = true
  allow_auto_merge            = true
  allow_update_branch         = true
  delete_branch_on_merge      = true
  web_commit_signoff_required = false

  security_and_analysis {
    secret_scanning {
      status = "enabled"
    }
    secret_scanning_push_protection {
      status = "enabled"
    }
  }

  archive_on_destroy = true

  lifecycle {
    prevent_destroy = true
  }
}

# Dependabot alerts stay on; automated security fixes stay off.
resource "github_repository_vulnerability_alerts" "this" {
  repository = github_repository.this.name
  enabled    = true
}
