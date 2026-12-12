import { afterEach, describe, expect, it, vi } from "vitest";

import type { PendingImage } from "./attachments";

// The native module is not available under Node: stand in a `File` that, like the real one, is
// built from a local URI and is what the app's `fetch` accepts as a multipart file part.
vi.mock("expo-file-system", () => ({
  File: class {
    constructor(readonly uri: string) {}
    get name() {
      return this.uri.split("/").pop() ?? "";
    }
    bytes() {
      return Promise.resolve(new Uint8Array());
    }
  },
}));

const { createApi } = await import("./api");
const { File } = await import("expo-file-system");

const connection = { controlPlaneUrl: "https://cp.test", token: "oi_pat_x" };
const image: PendingImage = {
  key: "k1",
  uri: "file:///cache/ImagePicker/abc.jpg",
  name: "IMG_0001.jpg",
  mimeType: "image/jpeg",
};

/** React Native's FormData keeps the object it is given; Node's would turn it into a string. */
class RecordingFormData {
  readonly parts = new Map<string, unknown>();
  append(name: string, value: unknown) {
    this.parts.set(name, value);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("uploadAttachments", () => {
  it("sends each image as a File part with the token, and returns its reference", async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      void init;
      return Response.json({ attachmentId: "att-1", mimeType: "image/jpeg" }, { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("FormData", RecordingFormData);

    const uploaded = await createApi(connection).uploadAttachments("session/1", [image]);

    expect(uploaded).toEqual([{ attachmentId: "att-1", name: "IMG_0001.jpg" }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://cp.test/sessions/session%2F1/attachments");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer oi_pat_x" });
    // Not a React Native `{ uri, name, type }` object: the app's `fetch` refuses that part.
    const part = (init.body as unknown as RecordingFormData).parts.get("file");
    expect(part).toBeInstanceOf(File);
    expect((part as unknown as { uri: string }).uri).toBe(image.uri);
  });

  it("stops at the first image the control plane refuses", async () => {
    vi.stubGlobal("FormData", RecordingFormData);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ error: "Unsupported attachment MIME type" }, { status: 400 })
      )
    );

    await expect(createApi(connection).uploadAttachments("s", [image, image])).rejects.toThrow(
      "Unsupported attachment MIME type"
    );
  });
});
