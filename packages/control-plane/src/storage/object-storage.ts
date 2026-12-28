export type ObjectStoragePutValue = ArrayBuffer | ArrayBufferView | ReadableStream | string;

export type ObjectStoragePutOptions = {
  contentType?: string;
};

export type ObjectStorageRange = {
  offset: number;
  length: number;
};

export type ObjectStorageMetadata = {
  size: number;
  httpEtag: string;
  writeHttpMetadata(headers: Headers): void;
};

export type ObjectStorageObject = ObjectStorageMetadata & {
  body: ReadableStream;
};

export type ObjectStoragePart = {
  partNumber: number;
  etag: string;
};

export interface ObjectStorage {
  put(key: string, value: ObjectStoragePutValue, options?: ObjectStoragePutOptions): Promise<void>;
  delete(key: string): Promise<void>;
  head(key: string): Promise<ObjectStorageMetadata | null>;
  get(key: string, options?: { range?: ObjectStorageRange }): Promise<ObjectStorageObject | null>;
  /**
   * Start an object that is stored in parts, for one too large to send in a single request. It does
   * not exist until `completeMultipartUpload`; the store drops an upload that is never finished.
   */
  createMultipartUpload(key: string, options?: ObjectStoragePutOptions): Promise<string>;
  /** Store one part, numbered from 1. Sending a number again replaces that part. */
  uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    value: ObjectStoragePutValue
  ): Promise<ObjectStoragePart>;
  completeMultipartUpload(key: string, uploadId: string, parts: ObjectStoragePart[]): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
}
