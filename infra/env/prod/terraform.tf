terraform {
  # State lives in the R2 bucket managed outside this repository, in a Cloudflare account
  # that holds nothing else. The S3 key pair comes from AWS_ACCESS_KEY_ID and
  # AWS_SECRET_ACCESS_KEY; the skip_* settings switch off AWS-only checks.
  backend "s3" {
    bucket = "mrclrchtr-tofu-state"
    key    = "supi/prod.tfstate"
    region = "auto"

    endpoints = {
      s3 = "https://420abf0ea8b5fd5240b02beacf5f8d04.r2.cloudflarestorage.com"
    }

    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_s3_checksum            = true
  }

  # State and saved plans are encrypted before they leave this machine.
  # Never rename the "main" blocks: a change of key or method needs a fallback.
  encryption {
    key_provider "pbkdf2" "main" {
      passphrase = var.state_passphrase
    }

    method "aes_gcm" "main" {
      keys = key_provider.pbkdf2.main
    }

    state {
      method   = method.aes_gcm.main
      enforced = true
    }

    plan {
      method   = method.aes_gcm.main
      enforced = true
    }
  }

  required_providers {
    github = {
      source  = "integrations/github"
      version = "= 6.13.0"
    }
  }
}

# Supplied as TF_VAR_state_passphrase from its 1Password item. Without it the
# state cannot be read; it is stored nowhere else.
variable "state_passphrase" {
  type        = string
  sensitive   = true
  ephemeral   = true
  description = "Passphrase of the state encryption, at least 16 characters; never a default."
}
