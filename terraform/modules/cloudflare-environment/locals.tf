locals {
  name_suffix         = var.deployment_name
  use_modal_backend   = contains(["modal", "modal-vm"], var.sandbox_provider)
  use_daytona_backend = var.sandbox_provider == "daytona"
  use_vercel_backend  = var.sandbox_provider == "vercel"
  use_e2b_backend     = var.sandbox_provider == "e2b"
  use_boat_backend    = var.sandbox_provider == "boat"

  # Worker names and URLs. scripts/cloudflare-deploy/config.mjs derives the
  # same names from DEPLOYMENT_NAME; keep the two in step.
  control_plane_worker_name = "open-inspect-control-plane-${local.name_suffix}"
  control_plane_host        = "${local.control_plane_worker_name}.${var.cloudflare_worker_subdomain}.workers.dev"
  control_plane_url         = "https://${local.control_plane_host}"
  # Hosts Modal accepts as a sandbox's control_plane_url. The control plane hands out
  # its custom domain (WORKER_URL) when one is attached, so allow it too.
  allowed_control_plane_hosts = join(",", compact([local.control_plane_host, var.control_plane_custom_domain]))
  ws_url                      = "wss://${local.control_plane_host}"

  # The Vercel project's expected production URL (checks.tf verifies it).
  web_app_url = "https://open-inspect-${local.name_suffix}.vercel.app"
}
