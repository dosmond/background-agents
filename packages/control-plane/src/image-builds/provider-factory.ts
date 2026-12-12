import { createSandboxProviderFromEnv } from "../sandbox/provider-factory";
import type { Env } from "../types";
import { ModalImageBuildAdapter } from "./modal-adapter";
import type { ImageBuildProvider } from "./model";
import type { ImageBuildAdapter } from "./types";

/**
 * Composition boundary for image-build provider adapters.
 *
 * Providers share one lifecycle contract; only API translation varies.
 */
export interface ImageBuildAdapterFactory {
  create(provider: ImageBuildProvider): ImageBuildAdapter;
}

export function createImageBuildAdapterFactory(env: Env): ImageBuildAdapterFactory {
  return new EnvImageBuildAdapterFactory(env);
}

class EnvImageBuildAdapterFactory implements ImageBuildAdapterFactory {
  constructor(private readonly env: Env) {}

  create(provider: ImageBuildProvider): ImageBuildAdapter {
    return new ModalImageBuildAdapter(createSandboxProviderFromEnv(this.env, provider));
  }
}
