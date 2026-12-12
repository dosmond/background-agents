import { resolveSandboxBackendName, type SandboxBackendName } from "../sandbox/provider-name";
import { imageBuildProviderSchema, type ImageBuildProvider } from "./model";

/** The image-build provider for the configured sandbox backend, or null when it has none. */
export function resolveImageBuildProvider(value: string | undefined): ImageBuildProvider | null {
  const provider = resolveSandboxBackendName(value);
  return isImageBuildProvider(provider) ? provider : null;
}

function isImageBuildProvider(provider: SandboxBackendName): provider is ImageBuildProvider {
  return imageBuildProviderSchema.safeParse(provider).success;
}
