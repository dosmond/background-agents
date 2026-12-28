import { createHash, randomUUID } from "node:crypto";
import { readBoundedBytes } from "@open-inspect/control-plane/src/http/bounded-body";
import type {
  ObjectStorage,
  ObjectStorageMetadata,
  ObjectStoragePutValue,
} from "@open-inspect/control-plane/src/storage/object-storage";

/**
 * Disposable bounded storage; deliberately not an S3/R2 emulator. The bound leaves room for a file
 * uploaded in several parts.
 */
export function createPreviewObjectStorage(maxBytes = 128 * 1024 * 1024): ObjectStorage {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string; etag: string }>();
  let storedBytes = 0;
  const uploads = new Map<
    string,
    { key: string; contentType?: string; parts: Map<number, { bytes: Uint8Array; etag: string }> }
  >();
  const capacityExceeded = () => new Error("Preview object storage capacity exceeded");
  const metadata = (
    object: NonNullable<ReturnType<typeof objects.get>>
  ): ObjectStorageMetadata => ({
    size: object.bytes.byteLength,
    httpEtag: object.etag,
    writeHttpMetadata(headers) {
      if (object.contentType) headers.set("content-type", object.contentType);
    },
  });
  /** A private copy: callers may reuse their buffers after `put` returns. */
  async function copyBytes(value: ObjectStoragePutValue): Promise<Uint8Array> {
    if (value instanceof ReadableStream) {
      const result = await readBoundedBytes(value, maxBytes);
      if (!result.ok) throw capacityExceeded();
      return result.bytes;
    }
    if (typeof value === "string") return new TextEncoder().encode(value);
    if (ArrayBuffer.isView(value))
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    return new Uint8Array(value).slice();
  }
  const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  function store(key: string, bytes: Uint8Array, contentType?: string): void {
    const nextSize = storedBytes - (objects.get(key)?.bytes.byteLength ?? 0) + bytes.byteLength;
    if (nextSize > maxBytes) throw capacityExceeded();
    objects.set(key, { bytes, contentType, etag: `"${digest(bytes)}"` });
    storedBytes = nextSize;
  }
  function findUpload(key: string, uploadId: string) {
    const upload = uploads.get(uploadId);
    if (upload?.key !== key) throw new Error("Unknown upload");
    return upload;
  }
  return {
    async put(key, value, options) {
      store(key, await copyBytes(value), options?.contentType);
    },
    async createMultipartUpload(key, options) {
      const uploadId = randomUUID();
      uploads.set(uploadId, { key, contentType: options?.contentType, parts: new Map() });
      return uploadId;
    },
    async uploadPart(key, uploadId, partNumber, value) {
      const { parts } = findUpload(key, uploadId);
      const bytes = await copyBytes(value);
      let pendingBytes = bytes.byteLength;
      for (const [number, part] of parts) {
        if (number !== partNumber) pendingBytes += part.bytes.byteLength;
      }
      if (pendingBytes > maxBytes) throw capacityExceeded();
      const part = { bytes, etag: digest(bytes) };
      parts.set(partNumber, part);
      return { partNumber, etag: part.etag };
    },
    async completeMultipartUpload(key, uploadId, parts) {
      const upload = findUpload(key, uploadId);
      const chunks = [...parts]
        .sort((a, b) => a.partNumber - b.partNumber)
        .map(({ partNumber, etag }) => {
          const part = upload.parts.get(partNumber);
          if (part?.etag !== etag) throw new Error(`Unknown part ${partNumber}`);
          return part.bytes;
        });
      store(key, new Uint8Array(Buffer.concat(chunks)), upload.contentType);
      uploads.delete(uploadId);
    },
    async abortMultipartUpload(key, uploadId) {
      findUpload(key, uploadId);
      uploads.delete(uploadId);
    },
    async delete(key) {
      storedBytes -= objects.get(key)?.bytes.byteLength ?? 0;
      objects.delete(key);
    },
    async head(key) {
      const object = objects.get(key);
      return object ? metadata(object) : null;
    },
    async get(key, options) {
      const object = objects.get(key);
      if (!object) return null;
      const range = options?.range;
      if (
        range &&
        (!Number.isInteger(range.offset) ||
          !Number.isInteger(range.length) ||
          range.offset < 0 ||
          range.length < 0)
      )
        throw new Error("Invalid storage range");
      const bytes = range
        ? object.bytes.slice(range.offset, range.offset + range.length)
        : object.bytes.slice();
      return { ...metadata(object), body: new Response(bytes).body! };
    },
  };
}
