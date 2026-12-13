import {
  to = module.github.github_repository.this
  id = "supi"
}

import {
  to = module.github.github_repository_vulnerability_alerts.this
  id = "supi"
}

import {
  to = module.github.github_repository_ruleset.main
  id = "supi:16676367"
}

import {
  to = module.github.github_actions_variable.release_app_client_id
  id = "supi:MRCLRCHTR_BOT_CLIENT_ID"
}

import {
  to = module.github.github_actions_secret.release_app_private_key
  id = "supi:MRCLRCHTR_BOT_PRIVATE_KEY"
}

import {
  for_each = local.labels
  to       = module.github.github_issue_label.this[each.key]
  id       = "supi:${each.key}"
}
