# The operator supplies GITHUB_TOKEN; see infra/README.md.
provider "github" {
  owner = local.github.owner
}
