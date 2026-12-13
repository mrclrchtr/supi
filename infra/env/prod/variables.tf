# The operator supplies both from 1Password; see infra/README.md.
variable "release_app_client_id" {
  description = "Client ID of the mrclrchtr-bot GitHub App, which creates release tags."
  type        = string
  nullable    = false
}

variable "release_app_private_key" {
  description = "Private key of the mrclrchtr-bot GitHub App."
  type        = string
  nullable    = false
  sensitive   = true
}
