variable "labels" {
  description = "Labels to manage without deleting labels created by other tools."
  type        = map(object({ color = string, description = string }))
  default     = {}
}

resource "github_issue_label" "this" {
  for_each    = var.labels
  repository  = github_repository.this.name
  name        = each.key
  color       = each.value.color
  description = each.value.description
}
