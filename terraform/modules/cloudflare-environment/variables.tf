# =============================================================================
# Provider Authentication
# =============================================================================

variable "cloudflare_api_token" {
  description = "Cloudflare API token with Workers, KV, R2, and D1 permissions"
  type        = string
  sensitive   = true
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID"
  type        = string
}

variable "cloudflare_worker_subdomain" {
  description = "Cloudflare Workers account subdomain (e.g. 'myaccount' — .workers.dev is appended automatically)"
  type        = string
}

variable "control_plane_custom_domain" {
  description = "Custom hostname attached to the control plane Worker (the deploy's CONTROL_PLANE_CUSTOM_DOMAIN), or empty. Sandboxes may call back on it, so Modal allows it alongside the workers.dev host."
  type        = string
  default     = ""
}

variable "vercel_api_token" {
  description = "Vercel API token (required only when web_platform = 'vercel'). Do NOT set to empty string — the Vercel provider validates this on init even when no Vercel resources are created. Leave unset to use the built-in dummy token for Cloudflare-only deployments."
  type        = string
  sensitive   = true
  default     = "000000000000000000000000"
}

variable "vercel_team_id" {
  description = "Vercel team ID (required only when web_platform = 'vercel'). Leave unset when using Cloudflare."
  type        = string
  default     = "unused"
}

variable "modal_token_id" {
  description = "Modal API token ID"
  type        = string
  sensitive   = true
  default     = ""

  validation {
    condition     = length(var.modal_token_id) > 0
    error_message = "modal_token_id must be set."
  }
}

variable "modal_token_secret" {
  description = "Modal API token secret"
  type        = string
  sensitive   = true
  default     = ""

  validation {
    condition     = length(var.modal_token_secret) > 0
    error_message = "modal_token_secret must be set."
  }
}

variable "modal_workspace" {
  description = "Modal workspace name"
  type        = string
  default     = ""

  validation {
    condition     = length(var.modal_workspace) > 0
    error_message = "modal_workspace must be set."
  }
}

variable "modal_environment" {
  description = "Modal environment name used by the Modal CLI"
  type        = string
  default     = "main"

  validation {
    condition     = (length(trimspace(var.modal_environment)) > 0 && can(regex("^[^:/\\\\]+$", var.modal_environment)))
    error_message = "modal_environment must be set and must not contain colons, slashes, or backslashes."
  }
}

variable "modal_environment_web_suffix" {
  description = "Modal environment web suffix used in endpoint URLs. Use lowercase letters, digits, and dashes, or leave empty for the environment with no web suffix."
  type        = string
  default     = ""

  validation {
    condition     = can(regex("^$|^[a-z0-9-]+$", var.modal_environment_web_suffix))
    error_message = "modal_environment_web_suffix must be empty or contain only lowercase letters, digits, and dashes."
  }
}

# =============================================================================
# Bots
# =============================================================================
# Each enabled bot gets a Worker script, a KV namespace and its queues. Its
# credentials and settings are Worker configuration, which the Cloudflare
# deploy validates and uploads (scripts/cloudflare-deploy).

variable "enable_github_bot" {
  description = "Provision the GitHub bot Worker script, KV namespace and autofix queues. Must match ENABLE_GITHUB_BOT for the Cloudflare deploy."
  type        = bool
  default     = false
}

variable "enable_slack_bot" {
  description = "Provision the Slack bot Worker script, KV namespace and completion queues. Must match ENABLE_SLACK_BOT for the Cloudflare deploy."
  type        = bool
  default     = true
}

variable "enable_linear_bot" {
  description = "Provision the Linear bot Worker script and KV namespace. Must match ENABLE_LINEAR_BOT for the Cloudflare deploy."
  type        = bool
  default     = false
}

# =============================================================================
# Security Secrets
# =============================================================================

variable "provider_accounts_encryption_key" {
  description = "Optional existing key for provider account credentials; when blank, Terraform generates and persists a dedicated key. Exposed through the generated_worker_secrets output for the Cloudflare deploy."
  type        = string
  sensitive   = true
  nullable    = false
  default     = ""

  validation {
    condition = (
      trimspace(var.provider_accounts_encryption_key) == "" ||
      can(regex("^[A-Za-z0-9+/]{43}=$", trimspace(var.provider_accounts_encryption_key)))
    )
    error_message = "provider_accounts_encryption_key must be blank or a Base64-encoded 32-byte key."
  }
}

variable "modal_api_secret" {
  description = "Shared secret for authenticating control plane to Modal API calls (generate with: openssl rand -hex 32)"
  type        = string
  sensitive   = true
  default     = ""

  validation {
    condition     = length(var.modal_api_secret) > 0
    error_message = "modal_api_secret must be set."
  }
}

# =============================================================================
# Configuration
# =============================================================================

variable "sandbox_provider" {
  description = "Sandbox backend for session execution: 'modal' or 'modal-vm'"
  type        = string
  default     = "modal"

  validation {
    condition     = contains(["modal", "modal-vm"], var.sandbox_provider)
    error_message = "sandbox_provider must be 'modal' or 'modal-vm'."
  }
}

variable "web_platform" {
  description = "Platform for the web app deployment: 'vercel' or 'cloudflare' (OpenNext)"
  type        = string
  default     = "vercel"

  validation {
    condition     = contains(["vercel", "cloudflare"], var.web_platform)
    error_message = "web_platform must be 'vercel' or 'cloudflare'."
  }
}

variable "web_serverless_region" {
  description = "Vercel function region for the web project only; requires a web redeploy after apply. Unused when web_platform is cloudflare."
  type        = string
  default     = "iad1"

  validation {
    condition     = can(regex("^[a-z]{3}[0-9]$", var.web_serverless_region))
    error_message = "web_serverless_region must be a Vercel region ID: three lowercase letters followed by one digit."
  }
}

variable "deployment_name" {
  description = "Unique deployment name used in URLs and resource names. Use something unique like your GitHub username or company name (e.g., 'acme', 'johndoe'). This will create URLs like: open-inspect-{deployment_name}.vercel.app"
  type        = string
}

variable "app_name" {
  description = "Display name shown in the web UI tab title, sign-in page, bot messages (Slack, Linear), PR body footer, and outbound HTTP User-Agent headers."
  type        = string
  default     = "Open-Inspect"
}

variable "app_icon_url" {
  description = "Optional URL (absolute or root-relative) to a custom logo image for the command menu and browser favicon. Leave empty to use the built-in favicon and default in-app icon."
  type        = string
  default     = ""
}

variable "project_root" {
  description = "Root path to the project repository"
  type        = string
  default     = "../../../"
}

# =============================================================================
# R2 Storage
# =============================================================================

variable "r2_media_location" {
  description = "Cloudflare R2 location hint for the media bucket (e.g. ENAM, WNAM, APAC, WEUR, EEUR)"
  type        = string
  default     = "ENAM"
}

variable "r2_media_bucket_name" {
  description = "Name of the R2 media bucket Terraform creates and manages. Leave empty to use the default 'open-inspect-media-<deployment_name>'. Changing a managed bucket's name plans replacement, not an in-place rename. Cloudflare rejects deletion while objects remain; Terraform does not empty the bucket. An existing bucket must be imported into module.environment.cloudflare_r2_bucket.media before applying. If that address already tracks another bucket, follow the migration steps in terraform.tfvars.example to migrate objects and replace the state entry first."
  type        = string
  default     = ""
}

# =============================================================================
# Documentation Site
# =============================================================================

variable "docs_site_enabled" {
  description = "Provision the public documentation site's Vercel project (packages/docs). Requires vercel_api_token and vercel_team_id. The project has no git integration and no workflow publishes to it."
  type        = bool
  default     = false
}

variable "docs_custom_domain" {
  description = "Production hostname for the documentation site, e.g. 'docs.example.com'. Leave unset to serve the project's vercel.app URL only. Requires docs_site_enabled = true."
  type        = string
  default     = null
}
