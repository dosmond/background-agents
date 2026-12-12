import { describe, expect, it } from "vitest";

import {
  addPickedAssets,
  ATTACHMENT_IMAGE_MAX_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  supportedMimeType,
  type PendingImage,
} from "./attachments";

function keys() {
  let next = 0;
  return () => `k${++next}`;
}

describe("supportedMimeType", () => {
  it("trusts the type the picker reports", () => {
    expect(supportedMimeType({ uri: "file:///a.bin", mimeType: "image/jpeg" })).toBe("image/jpeg");
    expect(supportedMimeType({ uri: "file:///a.png", mimeType: "image/heic" })).toBeNull();
  });

  it("falls back to the file extension when the picker reports none", () => {
    expect(supportedMimeType({ uri: "file:///shot.PNG" })).toBe("image/png");
    expect(supportedMimeType({ uri: "file:///photo.jpeg?x=1" })).toBe("image/jpeg");
    expect(supportedMimeType({ uri: "file:///photo.heic" })).toBeNull();
    expect(supportedMimeType({ uri: "file:///noext" })).toBeNull();
  });
});

describe("addPickedAssets", () => {
  it("names each image with an extension that matches its type", () => {
    const { images, error } = addPickedAssets(
      [],
      [
        { uri: "file:///tmp/ABC.jpg", fileName: "IMG_0001.HEIC", mimeType: "image/jpeg" },
        { uri: "file:///tmp/shot.png" },
        { uri: "file:///tmp/blob", mimeType: "image/webp" },
      ],
      keys()
    );
    expect(error).toBeNull();
    expect(images).toEqual([
      { key: "k1", uri: "file:///tmp/ABC.jpg", name: "IMG_0001.jpg", mimeType: "image/jpeg" },
      { key: "k2", uri: "file:///tmp/shot.png", name: "shot.png", mimeType: "image/png" },
      { key: "k3", uri: "file:///tmp/blob", name: "blob.webp", mimeType: "image/webp" },
    ]);
  });

  it("leaves out unsupported and oversized images and says why", () => {
    const { images, error } = addPickedAssets(
      [],
      [
        { uri: "file:///a.heic", mimeType: "image/heic" },
        { uri: "file:///b.png", fileSize: ATTACHMENT_IMAGE_MAX_BYTES + 1 },
        { uri: "file:///c.png", fileSize: 1024 },
      ],
      keys()
    );
    expect(images.map((image) => image.name)).toEqual(["c.png"]);
    expect(error).toBe("Only PNG, JPEG, WebP and GIF images can be attached");
  });

  it("stops at the per-message limit, counting images already pending", () => {
    const pending: PendingImage[] = Array.from(
      { length: MAX_ATTACHMENTS_PER_MESSAGE - 1 },
      (_, index) => ({
        key: `p${index}`,
        uri: `file:///p${index}.png`,
        name: `p${index}.png`,
        mimeType: "image/png",
      })
    );
    const { images, error } = addPickedAssets(
      pending,
      [{ uri: "file:///x.png" }, { uri: "file:///y.png" }],
      keys()
    );
    expect(images).toHaveLength(MAX_ATTACHMENTS_PER_MESSAGE);
    expect(images.at(-1)?.name).toBe("x.png");
    expect(error).toBe(`You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} images per message`);
  });
});
