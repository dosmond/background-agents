import type {
  ObjectStorage,
  ObjectStorageMetadata,
  ObjectStorageObject,
  ObjectStoragePart,
  ObjectStoragePutOptions,
  ObjectStoragePutValue,
  ObjectStorageRange,
} from "../storage/object-storage";

/** The media store on an R2 bucket. */
export class R2ObjectStorage implements ObjectStorage {
  constructor(private readonly bucket: R2Bucket) {}

  async put(
    key: string,
    value: ObjectStoragePutValue,
    options?: ObjectStoragePutOptions
  ): Promise<void> {
    await this.bucket.put(
      key,
      value,
      options?.contentType ? { httpMetadata: { contentType: options.contentType } } : undefined
    );
  }

  async delete(key: string): Promise<void> {
    await this.bucket.delete(key);
  }

  async head(key: string): Promise<ObjectStorageMetadata | null> {
    return this.bucket.head(key);
  }

  async get(
    key: string,
    options?: { range?: ObjectStorageRange }
  ): Promise<ObjectStorageObject | null> {
    return this.bucket.get(key, options?.range ? { range: options.range } : undefined);
  }

  async createMultipartUpload(key: string, options?: ObjectStoragePutOptions): Promise<string> {
    const upload = await this.bucket.createMultipartUpload(
      key,
      options?.contentType ? { httpMetadata: { contentType: options.contentType } } : undefined
    );
    return upload.uploadId;
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    value: ObjectStoragePutValue
  ): Promise<ObjectStoragePart> {
    const part = await this.bucket
      .resumeMultipartUpload(key, uploadId)
      .uploadPart(partNumber, value);
    return { partNumber: part.partNumber, etag: part.etag };
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: ObjectStoragePart[]
  ): Promise<void> {
    await this.bucket.resumeMultipartUpload(key, uploadId).complete(parts);
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.bucket.resumeMultipartUpload(key, uploadId).abort();
  }
}
