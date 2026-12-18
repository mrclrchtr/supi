# GitHub infrastructure

OpenTofu manages the existing `mrclrchtr/supi` repository. The production root
in `env/prod` pins the GitHub provider, passes configuration to `modules/github`,
and declares imports. Never create a replacement repository. Review any plan
that proposes a replacement or deletion; do not use destroy or targeted applies.

## Ownership

- Repository metadata, topics, features, rebase-only merges, secret scanning,
  push protection and Dependabot alerts. The repository has `prevent_destroy`
  and would be archived instead of deleted if that guard were removed.
- The default branch ruleset restricts creation, deletion and force pushes,
  requires linear history and requires only the GitHub Actions `verify` job.
  [CI](../docs/conventions/ci-verification.md) checks its dependencies, including
  `conventional-commits`. Admins can push landed work directly.
- Only the installed `mrclrchtr-bot` app may create `v*` tags. A separate
  ruleset forbids updates and deletions without bypass, even for the app.
  OpenTofu owns the Actions client ID variable and private key secret.
- Labels listed in `config.tf` are managed individually. Unlisted labels
  remain untouched. Removing a managed label from configuration deletes it
  and removes it from issues. The label import loop assumes existing labels;
  for a new label, remove the completed adoption loop first.

Outside OpenTofu: the Cloudflare bucket and credentials, 1Password items,
GitHub App installation, environments, Dependabot security updates (off),
npm publishing and trusted publishers.

## Checks

Run `mise install` and `pnpm terraform:check` from the repository root.
Formatting, backend-free initialization, validation and mocked plans need
no credentials. CI and direct `hk check` runs always check infrastructure.
The final local Land check skips OpenTofu only for known unrelated changes
listed in `scripts/local-check.mjs`. Unknown paths or a failed Git diff run
the check. Run `pnpm terraform:lock`
after changing the provider pin and review the lock file for Linux x64 and
macOS arm64. Renovate groups OpenTofu and provider updates as `terraform`.

## Plan and apply

The S3 backend locks `supi/prod.tfstate` in the externally managed Cloudflare
R2 bucket `mrclrchtr-tofu-state` (default jurisdiction). The access token
can read, write and delete objects throughout that bucket. OpenTofu enforces
[AES-GCM encryption](https://opentofu.org/docs/language/state/encryption/)
for state and saved plans. Both contain the bot key. Keep the passphrase:
losing it makes state unreadable. Never print plan JSON or enable shell tracing.

From the repository root, use a temporary Bash shell with 1Password CLI and
GitHub CLI signed in. The GitHub token needs repository administration,
label, Actions variable, secret and vulnerability alert access.

```bash
set -euo pipefail
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY TF_VAR_state_passphrase GITHUB_TOKEN TF_VAR_release_app_client_id TF_VAR_release_app_private_key
AWS_ACCESS_KEY_ID="$(op read 'op://Private/SuPi OpenTofu S3/username')"
AWS_SECRET_ACCESS_KEY="$(op read 'op://Private/SuPi OpenTofu S3/password')"
TF_VAR_state_passphrase="$(op read 'op://Private/SuPi OpenTofu passphrase/password')"
GITHUB_TOKEN="$(gh auth token)"
TF_VAR_release_app_client_id="$(op read 'op://Private/mrclrchtr-Bot/Client ID')"
TF_VAR_release_app_private_key="$(op read 'op://Private/mrclrchtr-Bot/secret key')"
export TF_DATA_DIR="$PWD/infra/env/prod/.terraform/live"
mkdir -p infra/env/prod/.plans
mise exec -- tofu -chdir=infra/env/prod init -lockfile=readonly
mise exec -- tofu -chdir=infra/env/prod plan -out=.plans/change.tfplan
```

On first adoption, expect imports, two new tag rulesets, the branch rule
changes and provider-local repository flags. GitHub never returns secret
values, so the [provider](https://registry.terraform.io/providers/integrations/github/latest/docs/resources/actions_secret)
will write the key from 1Password once. Confirm the app identity and review
the entire plan before applying. Stop on any unexpected changes.

Only after approval, in the same shell:

```bash
mise exec -- tofu -chdir=infra/env/prod apply .plans/change.tfplan
rm infra/env/prod/.plans/change.tfplan
mise exec -- tofu -chdir=infra/env/prod plan
```

Expect no changes. Delete rejected plans too and exit the temporary shell.
