/**
 * Images attached to a prompt. The limits mirror the control plane's
 * `@open-inspect/shared/types/session-attachments` (this app is outside the npm workspaces, so it
 * keeps its own copy, as api-types.ts does); the control plane checks them again on upload.
 */

/** Images one prompt may carry. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 6;

/** The largest image the control plane stores. */
export const ATTACHMENT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** Sent as the prompt's text when the person attached images and wrote nothing, as the web app does. */
export const ATTACHMENT_ONLY_MESSAGE = "See the attached files.";

const SUPPORTED_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

const MIME_BY_EXTENSION: Record<string, SupportedMimeType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

/** An image chosen on the device, waiting to be uploaded with the next prompt. */
export interface PendingImage {
  /** Stable within the composer, for list keys and removal. */
  key: string;
  /** A local file URI, read by `fetch` when the image is uploaded. */
  uri: string;
  name: string;
  mimeType: SupportedMimeType;
}

/** The fields of an `expo-image-picker` asset this app reads. */
export interface PickedAsset {
  uri: string;
  fileName?: string | null;
  fileSize?: number;
  mimeType?: string;
}

function extensionOf(path: string): string {
  const base = path.split(/[?#]/)[0]?.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot === -1 ? "" : base.slice(dot + 1).toLowerCase();
}

/**
 * The image type the control plane accepts for this asset, or null. The picker's own type wins; the
 * file URI's extension answers when it reports none. The control plane reads the bytes to be sure.
 */
export function supportedMimeType(asset: PickedAsset): SupportedMimeType | null {
  const reported = asset.mimeType?.toLowerCase();
  if (reported) {
    return (SUPPORTED_MIME_TYPES as readonly string[]).includes(reported)
      ? (reported as SupportedMimeType)
      : null;
  }
  return MIME_BY_EXTENSION[extensionOf(asset.uri)] ?? null;
}

/** A file name whose extension matches the type it is uploaded as. */
function attachmentName(asset: PickedAsset, mimeType: SupportedMimeType, index: number): string {
  const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.slice("image/".length);
  const given = asset.fileName?.trim() || asset.uri.split(/[?#]/)[0]?.split("/").pop() || "";
  const stem = given.includes(".") ? given.slice(0, given.lastIndexOf(".")) : given;
  return `${stem || `image-${index + 1}`}.${extension}`;
}

/**
 * Add the picked assets to the images already pending, within the per-message limit. Assets that
 * cannot be sent are left out and the first reason is returned for the person to read.
 */
export function addPickedAssets(
  pending: readonly PendingImage[],
  assets: readonly PickedAsset[],
  newKey: () => string
): { images: PendingImage[]; error: string | null } {
  const images = [...pending];
  let error: string | null = null;
  for (const asset of assets) {
    if (images.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
      error ??= `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} images per message`;
      break;
    }
    const mimeType = supportedMimeType(asset);
    if (!mimeType) {
      error ??= "Only PNG, JPEG, WebP and GIF images can be attached";
      continue;
    }
    if (asset.fileSize !== undefined && asset.fileSize > ATTACHMENT_IMAGE_MAX_BYTES) {
      error ??= `Images must be under ${ATTACHMENT_IMAGE_MAX_BYTES / (1024 * 1024)} MB`;
      continue;
    }
    images.push({
      key: newKey(),
      uri: asset.uri,
      name: attachmentName(asset, mimeType, images.length),
      mimeType,
    });
  }
  return { images, error };
}
