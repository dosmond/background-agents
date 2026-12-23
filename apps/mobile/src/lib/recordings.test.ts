import { beforeEach, describe, expect, it, vi } from "vitest";

// The native module is not available under Node: stand in a small in-memory file system.
const { files, download } = vi.hoisted(() => ({
  files: new Map<string, string>(),
  download: vi.fn(),
}));

vi.mock("expo-file-system", () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  class Directory {
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    get exists() {
      return [...files.keys()].some((uri) => uri.startsWith(this.uri));
    }
    create() {
      files.set(`${this.uri}/`, "");
    }
    delete() {
      for (const uri of [...files.keys()]) if (uri.startsWith(this.uri)) files.delete(uri);
    }
  }
  class File {
    static downloadFileAsync = download;
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts);
    }
    write(content: string) {
      files.set(this.uri, content);
    }
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

const { downloadFraction, openRecording } = await import("./recordings");

const source = {
  uri: "https://cp.test/sessions/s1/media/a1",
  headers: { Authorization: "Bearer oi_pat_x" },
};
const colors = { background: "#101010", scheme: "dark" } as const;

beforeEach(() => {
  files.clear();
  download.mockReset();
  download.mockImplementation(async (_url: string, file: { uri: string }) => {
    files.set(file.uri, "video");
  });
});

describe("openRecording", () => {
  it("downloads the video with the token and writes a page that plays it", async () => {
    const recording = await openRecording(source, colors, () => {}).ready;

    expect(download.mock.calls[0]![0]).toBe(source.uri);
    expect(download.mock.calls[0]![2]).toMatchObject({ headers: source.headers });
    expect(files.has(`${recording.directoryUri}/video.mp4`)).toBe(true);
    const page = files.get(recording.playerUri)!;
    expect(page).toContain('src="video.mp4"');
    expect(page).not.toContain("oi_pat_x");
  });

  it("deletes the recording when it is closed", async () => {
    const { ready, discard } = openRecording(source, colors, () => {});
    await ready;
    discard();
    expect(files.size).toBe(0);
  });

  it("leaves nothing behind when closed as the download finishes", async () => {
    let finish = () => {};
    download.mockImplementation(
      (_url: string, file: { uri: string }) =>
        new Promise<void>((resolve) => {
          finish = () => {
            files.set(file.uri, "video");
            resolve();
          };
        })
    );
    const { ready, discard } = openRecording(source, colors, () => {});
    discard();
    finish();
    await expect(ready).rejects.toThrow();
    expect(files.size).toBe(0);
  });

  it("deletes what an earlier run of the app left", async () => {
    files.set("file:///cache/recordings/1/video.mp4", "old");
    await openRecording(source, colors, () => {}).ready;
    expect(files.has("file:///cache/recordings/1/video.mp4")).toBe(false);
  });

  it("fails, leaving nothing behind, when the download does", async () => {
    download.mockRejectedValue(new Error("404"));
    await expect(openRecording(source, colors, () => {}).ready).rejects.toThrow("404");
    expect(files.size).toBe(0);
  });
});

describe("downloadFraction", () => {
  it("is null when the server gave no size", () => {
    expect(downloadFraction({ bytesWritten: 10, totalBytes: -1 })).toBeNull();
    expect(downloadFraction({ bytesWritten: 10, totalBytes: 40 })).toBe(0.25);
  });
});
