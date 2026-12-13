variable "repository" {
  description = "The repository name, without its owner."
  type        = string
  nullable    = false
}

variable "description" {
  description = "The repository description shown on GitHub."
  type        = string
  nullable    = false
}

variable "homepage_url" {
  description = "The repository homepage, such as the npm package page."
  type        = string
  nullable    = false
}

variable "release_app" {
  description = "The GitHub App that creates release tags: its numeric app ID and its client ID."
  type = object({
    id        = number
    client_id = string
  })
  nullable = false
}

# Separate from release_app: a sensitive object would hide the app ID in plans.
variable "release_app_private_key" {
  description = "The private key of the release GitHub App."
  type        = string
  nullable    = false
  sensitive   = true
}

variable "topics" {
  description = "Repository topics."
  type        = set(string)
  default     = []
}
