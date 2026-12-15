# =============================================================================
# Cloudflare D1 Database
# =============================================================================
# Schema migrations (terraform/d1/migrations) are applied by the Cloudflare
# deploy before it uploads the control plane, not by Terraform.

resource "cloudflare_d1_database" "main" {
  account_id = var.cloudflare_account_id
  name       = "open-inspect-${local.name_suffix}"

  read_replication = {
    mode = "disabled"
  }
}

# Budget's ledger (packages/budget-advisor), kept apart from the global store.
# The Cloudflare deploy applies packages/budget-advisor/migrations to it.
resource "cloudflare_d1_database" "budget" {
  account_id = var.cloudflare_account_id
  name       = "open-inspect-${local.name_suffix}-budget"

  read_replication = {
    mode = "disabled"
  }
}
