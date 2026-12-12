mock_provider "cloudflare" {}
mock_provider "external" {
  mock_data "external" {
    defaults = {
      result = {
        hash = "test-source-hash"
      }
    }
  }
}
mock_provider "null" {}
mock_provider "random" {}
mock_provider "vercel" {}

variables {
  cloudflare_api_token        = "test-cloudflare-token"
  cloudflare_account_id       = "test-account"
  cloudflare_worker_subdomain = "test-account"
  deployment_name             = "daytona-snapshot-memory-test"

  sandbox_provider   = "modal"
  modal_token_id     = "test-token"
  modal_token_secret = "test-secret"
  modal_workspace    = "test-workspace"
  modal_api_secret   = "test-api-secret"

  vercel_api_token  = "test-vercel-token"
  vercel_team_id    = "test-team"
  project_root      = "../../../"
  enable_github_bot = false
  enable_slack_bot  = false
  enable_linear_bot = false

}


run "gvisor_uses_shared_modal_infrastructure" {
  command = plan
  assert {
    condition     = local.use_modal_backend && length(module.modal_app) == 1 && length(data.external.modal_source_hash) == 1
    error_message = "Standard Modal must provision its shared infrastructure."
  }
  assert {
    condition     = !module.modal_app[0].vm_image_build_enabled
    error_message = "Standard Modal must not request VM image verification."
  }
}
run "vm_uses_shared_modal_infrastructure" {
  command = plan
  variables { sandbox_provider = "modal-vm" }
  assert {
    condition     = local.use_modal_backend && length(module.modal_app) == 1 && length(data.external.modal_source_hash) == 1
    error_message = "Modal VM must provision the same Modal module and credentials."
  }
  assert {
    condition     = module.modal_app[0].vm_image_build_enabled
    error_message = "Modal VM selection must reach the module deployment trigger."
  }
}
run "vm_requires_modal_credentials" {
  command = plan
  variables {
    sandbox_provider = "modal-vm"
    modal_token_id   = ""
  }
  expect_failures = [var.modal_token_id]
}
run "modal_allows_only_workers_dev_without_custom_domain" {
  command = plan
  assert {
    condition     = local.allowed_control_plane_hosts == local.control_plane_host
    error_message = "Without a custom domain Modal must allow only the workers.dev host."
  }
}
run "modal_allows_control_plane_custom_domain" {
  command = plan
  variables { control_plane_custom_domain = "api.example.com" }
  assert {
    condition     = local.allowed_control_plane_hosts == "${local.control_plane_host},api.example.com"
    error_message = "Modal must accept the control plane's custom domain, which it hands sandboxes as WORKER_URL."
  }
}
