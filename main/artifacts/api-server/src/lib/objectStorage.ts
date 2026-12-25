import { Storage, File } from "@google-cloud/storage";
import {
  DeleteObjectsCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Readable } from "stream";
import { randomUUID } from "crypto";
import sharp from "sharp";
import {
  ObjectAclPolicy,
  ObjectPermission,
  canAccessObject,
  getObjectAclPolicy,
  setObjectAclPolicy,
} from "./objectAcl";

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

export const objectStorageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

type StorageProvider = "replit" | "s3";
type StoredObject = {
  provider: StorageProvider;
  bucketName: string;
  objectName: string;
  isPublic?: boolean;
};

let s3Client: S3Client | null = null;

export class StorageConfigurationError extends Error {
  override name = "StorageConfigurationError";
}

function getStorageProvider(): StorageProvider {
  const configured = process.env["OBJECT_STORAGE_PROVIDER"] ?? "replit";
  if (configured === "replit" || configured === "s3") return configured;
  throw new StorageConfigurationError("OBJECT_STORAGE_PROVIDER must be either 'replit' or 's3'.");
}
function getS3Client(): S3Client {
  if (s3Client) return s3Client;
  const endpoint = process.env["S3_ENDPOINT"] ?? process.env["AWS_ENDPOINT_URL_S3"];
  const accessKeyId = process.env["S3_ENDPOINT"] ? process.env["S3_ACCESS_KEY_ID"] : process.env["AWS_ACCESS_KEY_ID"];
  const secretAccessKey = process.env["S3_ENDPOINT"] ? process.env["S3_SECRET_ACCESS_KEY"] : process.env["AWS_SECRET_ACCESS_KEY"];
  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new StorageConfigurationError("S3 endpoint and access credentials are required when OBJECT_STORAGE_PROVIDER=s3.");
  }
  const endpointUrl = URL.parse(endpoint);
  if (!endpointUrl || !["http:", "https:"].includes(endpointUrl.protocol) || endpointUrl.username || endpointUrl.password) {
    throw new StorageConfigurationError("The S3 endpoint must be a valid HTTP or HTTPS endpoint.");
  }
  if (endpointUrl.protocol !== "https:" && process.env["NODE_ENV"] === "production") {
    throw new StorageConfigurationError("The S3 endpoint must use HTTPS in production.");
  }
  s3Client = new S3Client({
    endpoint: endpointUrl.toString().replace(/\/$/, ""),
    region: (process.env["S3_ENDPOINT"] ? process.env["S3_REGION"] : process.env["AWS_REGION"]) ?? "auto",
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  return s3Client;
}

function isStorageNotFound(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const error = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return error.name === "NotFound" || error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404;
}

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

export class InvalidProfileImageError extends Error {
  constructor(message = "The uploaded profile image is invalid or could not be safely processed.") {
    super(message);
    this.name = "InvalidProfileImageError";
    Object.setPrototypeOf(this, InvalidProfileImageError.prototype);
  }
}

export class ObjectStorageService {
  getPublicObjectSearchPaths(): Array<string> {
    const pathsStr = process.env.PUBLIC_OBJECT_SEARCH_PATHS || "";
    const paths = Array.from(new Set(pathsStr.split(",").map((path) => path.trim()).filter(Boolean)));
    if (paths.length === 0) {
      throw new Error("PUBLIC_OBJECT_SEARCH_PATHS must contain comma-separated /bucket/path prefixes.");
    }
    return paths;
  }

  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || "";
    if (!dir) throw new StorageConfigurationError("PRIVATE_OBJECT_DIR must be set to a /bucket/path prefix.");
    return dir;
  }

  async deleteUserUploads(userId: number): Promise<void> {
    const privateObjectDir = process.env["PRIVATE_OBJECT_DIR"];
    if (!privateObjectDir) {
      if (process.env.NODE_ENV === "production") {
        throw new Error("PRIVATE_OBJECT_DIR is required to safely delete account uploads in production.");
      }
      return;
    }
    if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("Invalid account for upload cleanup.");

    const { bucketName, objectName: privatePrefix } = parseObjectPath(joinObjectPath(privateObjectDir, "uploads", String(userId)));
    const prefix = `${privatePrefix}/`;
    if (getStorageProvider() === "s3") {
      const client = getS3Client();
      const endpoint = new URL((process.env["S3_ENDPOINT"] ?? process.env["AWS_ENDPOINT_URL_S3"])!);
      // Neon stores branch history internally but does not expose S3 object versions.
      if (endpoint.hostname.endsWith(".r2.cloudflarestorage.com") ||
          /^br-[a-z0-9-]+\.storage\.c-\d+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(endpoint.hostname)) {
        await this.deleteCurrentUploads(client, bucketName, prefix);
        return;
      }

      let keyMarker: string | undefined;
      let versionIdMarker: string | undefined;
      do {
        const page = await client.send(new ListObjectVersionsCommand({
          Bucket: bucketName,
          Prefix: prefix,
          KeyMarker: keyMarker,
          VersionIdMarker: versionIdMarker,
        }));
        const versions = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])];
        if (versions.some((item) => item.Key && item.VersionId === undefined)) {
          throw new Error("Object storage did not return a version ID during account-upload cleanup.");
        }
        const objects = versions.flatMap((item) => item.Key && item.VersionId !== undefined
          ? [{ Key: item.Key, VersionId: item.VersionId }]
          : []);
        if (objects.length) {
          const deleted = await client.send(new DeleteObjectsCommand({
            Bucket: bucketName,
            Delete: { Objects: objects, Quiet: true },
          }));
          if (deleted.Errors?.length) throw new Error(`Could not delete ${deleted.Errors.length} stored account upload(s).`);
        }
        // ListObjectVersions uses key/version markers instead of continuation tokens.
        if (page.IsTruncated && (!page.NextKeyMarker || !page.NextVersionIdMarker)) {
          throw new Error("Object storage did not return version markers for account-upload cleanup.");
        }
        keyMarker = page.IsTruncated ? page.NextKeyMarker : undefined;
        versionIdMarker = page.IsTruncated ? page.NextVersionIdMarker : undefined;
      } while (keyMarker);
      return;
    }

    const bucket = objectStorageClient.bucket(bucketName);
    const [files] = await bucket.getFiles({ prefix, versions: true });
    for (const file of files) await file.delete({ ignoreNotFound: true });
  }

  private async deleteCurrentUploads(client: S3Client, bucketName: string, prefix: string): Promise<void> {
    let previousBatch: string | undefined;
    for (;;) {
      // Restart listing after each deletion so we also verify the prefix is empty.
      const page = await client.send(new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix }));
      const objects = (page.Contents ?? []).map(({ Key }) => {
        if (!Key?.startsWith(prefix)) throw new Error("Storage returned an invalid account-upload key.");
        return { Key };
      });
      if (!objects.length && !page.IsTruncated) return;
      const batch = JSON.stringify(objects);
      if (!objects.length || batch === previousBatch) throw new Error("Account-upload cleanup made no progress.");
      const deleted = await client.send(new DeleteObjectsCommand({
        Bucket: bucketName,
        Delete: { Objects: objects, Quiet: true },
      }));
      if (deleted.Errors?.length) throw new Error(`Could not delete ${deleted.Errors.length} stored account upload(s).`);
      previousBatch = batch;
    }
  }

  async searchPublicObject(filePath: string): Promise<StoredObject | null> {
    const provider = getStorageProvider();
    for (const searchPath of this.getPublicObjectSearchPaths()) {
      const { bucketName, objectName } = parseObjectPath(joinObjectPath(searchPath, filePath));
      const object = { provider, bucketName, objectName, isPublic: true };
      if (await this.objectExists(object)) return object;
    }
    return null;
  }

  async downloadObject(object: StoredObject, cacheTtlSec: number = 3600): Promise<Response> {
    if (object.provider === "s3") {
      const result = await getS3Client().send(new GetObjectCommand({
        Bucket: object.bucketName,
        Key: object.objectName,
      }));
      if (!result.Body) throw new ObjectNotFoundError();
      const headers: Record<string, string> = {
        "Content-Type": result.ContentType || "application/octet-stream",
        "Cache-Control": `${object.isPublic ? "public" : "private"}, max-age=${cacheTtlSec}`,
      };
      if (result.ContentLength !== undefined) headers["Content-Length"] = String(result.ContentLength);
      return new Response(Readable.toWeb(result.Body as Readable) as ReadableStream, { headers });
    }

    const file = objectStorageClient.bucket(object.bucketName).file(object.objectName);
    const [metadata] = await file.getMetadata();
    const aclPolicy = await getObjectAclPolicy(file);
    const nodeStream = file.createReadStream();
    const headers: Record<string, string> = {
      "Content-Type": (metadata.contentType as string) || "application/octet-stream",
      "Cache-Control": `${aclPolicy?.visibility === "public" || object.isPublic ? "public" : "private"}, max-age=${cacheTtlSec}`,
    };
    if (metadata.size) headers["Content-Length"] = String(metadata.size);
    return new Response(Readable.toWeb(nodeStream) as ReadableStream, { headers });
  }

  async storeLawyerProfileUpload(userId: number, contentType: string, bytes: Buffer): Promise<string> {
    const privateObjectDir = this.getPrivateObjectDir();
    const objectId = randomUUID();
    const object = parseObjectPath(joinObjectPath(privateObjectDir, `uploads/${userId}/${objectId}`));
    await this.writePrivateImage(object, bytes, contentType);
    return `/objects/uploads/${userId}/${objectId}`;
  }

  async getObjectEntityFile(objectPath: string): Promise<StoredObject> {
    if (!objectPath.startsWith("/objects/")) throw new ObjectNotFoundError();
    const entityId = objectPath.slice("/objects/".length);
    if (!entityId || entityId.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new ObjectNotFoundError();
    }
    const { bucketName, objectName } = parseObjectPath(joinObjectPath(this.getPrivateObjectDir(), entityId));
    const object = { provider: getStorageProvider(), bucketName, objectName };
    if (!(await this.objectExists(object))) throw new ObjectNotFoundError();
    return object;
  }

  async sanitizeAndStoreLawyerProfileImage(userId: number, profilePicUrl: string): Promise<string> {
    const prefix = `/api/storage/objects/uploads/${userId}/`;
    if (!profilePicUrl.startsWith(prefix)) throw new InvalidProfileImageError("Profile image upload is not owned by this account.");
    const objectId = profilePicUrl.slice(prefix.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(objectId)) {
      throw new InvalidProfileImageError("Profile image upload path is invalid.");
    }

    const sourceObject = await this.getObjectEntityFile(`/objects/uploads/${userId}/${objectId}`);
    const input = await this.readImageUpload(sourceObject);
    const declaredType = (input.contentType ?? "").split(";", 1)[0].trim().toLowerCase();
    const expectedTypeByFormat: Record<string, string> = {
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
    };

    let output: Buffer;
    try {
      const image = sharp(input.bytes, {
        failOn: "warning",
        limitInputPixels: 24_000_000,
        limitInputChannels: 4,
        pages: 1,
      });
      const metadata = await image.metadata();
      if (!metadata.format || expectedTypeByFormat[metadata.format] !== declaredType) {
        throw new InvalidProfileImageError("The uploaded content does not match an allowed image type.");
      }
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > 24_000_000) {
        throw new InvalidProfileImageError("The uploaded image dimensions are invalid or too large.");
      }
      output = await image
        .rotate()
        .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 82, effort: 4 })
        .toBuffer();

      const outputMetadata = await sharp(output, { failOn: "warning", limitInputPixels: 2_000_000 }).metadata();
      if (outputMetadata.format !== "webp" || outputMetadata.exif || outputMetadata.xmp || outputMetadata.iptc) {
        throw new InvalidProfileImageError("The processed image did not meet the metadata removal policy.");
      }
      if (output.length > 3 * 1024 * 1024) throw new InvalidProfileImageError("The processed image is too large.");
    } catch (err) {
      if (err instanceof InvalidProfileImageError) throw err;
      throw new InvalidProfileImageError();
    }

    const privateObjectDir = this.getPrivateObjectDir();
    const sanitizedId = randomUUID();
    const sanitizedObject = parseObjectPath(joinObjectPath(privateObjectDir, `uploads/${userId}/${sanitizedId}`));
    await this.writePrivateImage(sanitizedObject, output);
    try {
      await this.deleteStoredObject(sourceObject);
    } catch (err) {
      await this.deleteStoredObject({ provider: sourceObject.provider, ...sanitizedObject }).catch(() => undefined);
      throw err;
    }
    return `/api/storage/objects/uploads/${userId}/${sanitizedId}`;
  }

  async deleteLawyerProfileImage(userId: number, profilePicUrl: string | null | undefined): Promise<void> {
    if (!profilePicUrl) return;
    const prefix = `/api/storage/objects/uploads/${userId}/`;
    if (!profilePicUrl.startsWith(prefix)) return;
    const objectId = profilePicUrl.slice(prefix.length);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(objectId)) return;
    const object = await this.getObjectEntityFile(`/objects/uploads/${userId}/${objectId}`);
    await this.deleteStoredObject(object);
  }

  private async readImageUpload(object: StoredObject): Promise<{ bytes: Buffer; contentType: string }> {
    let bytes: Buffer;
    let contentType = "";
    if (object.provider === "s3") {
      const result = await getS3Client().send(new GetObjectCommand({ Bucket: object.bucketName, Key: object.objectName }));
      if (!result.Body || !Number.isSafeInteger(result.ContentLength) || result.ContentLength! <= 0 || result.ContentLength! > 5 * 1024 * 1024) {
        throw new InvalidProfileImageError("Uploaded profile image must be no larger than 5 MB.");
      }
      bytes = Buffer.from(await (result.Body as { transformToByteArray(): Promise<Uint8Array> }).transformToByteArray());
      contentType = result.ContentType ?? "";
    } else {
      const file = objectStorageClient.bucket(object.bucketName).file(object.objectName);
      const [metadata] = await file.getMetadata();
      const size = Number(metadata.size);
      if (!Number.isSafeInteger(size) || size <= 0 || size > 5 * 1024 * 1024) {
        throw new InvalidProfileImageError("Uploaded profile image must be no larger than 5 MB.");
      }
      [bytes] = await file.download();
      contentType = String(metadata.contentType ?? "");
    }
    if (bytes.length <= 0 || bytes.length > 5 * 1024 * 1024) throw new InvalidProfileImageError("Uploaded profile image must be no larger than 5 MB.");
    return { bytes, contentType };
  }

  private async writePrivateImage(object: { bucketName: string; objectName: string }, bytes: Buffer, contentType = "image/webp"): Promise<void> {
    if (getStorageProvider() === "s3") {
      await getS3Client().send(new PutObjectCommand({
        Bucket: object.bucketName,
        Key: object.objectName,
        Body: bytes,
        ContentType: contentType,
        CacheControl: "private, max-age=3600",
      }));
      return;
    }
    await objectStorageClient.bucket(object.bucketName).file(object.objectName).save(bytes, {
      resumable: false,
      metadata: { contentType, cacheControl: "private, max-age=3600" },
    });
  }

  private async deleteStoredObject(object: StoredObject): Promise<void> {
    if (object.provider === "s3") {
      await getS3Client().send(new DeleteObjectCommand({ Bucket: object.bucketName, Key: object.objectName }));
      return;
    }
    await objectStorageClient.bucket(object.bucketName).file(object.objectName).delete({ ignoreNotFound: true });
  }

  normalizeObjectEntityPath(rawPath: string): string {
    if (!rawPath.startsWith("https://")) return rawPath;
    const rawObjectPath = decodeURIComponent(new URL(rawPath).pathname);
    let objectEntityDir = this.getPrivateObjectDir();
    if (!objectEntityDir.endsWith("/")) objectEntityDir += "/";
    if (!rawObjectPath.startsWith(objectEntityDir)) return rawObjectPath;
    return `/objects/${rawObjectPath.slice(objectEntityDir.length)}`;
  }

  async trySetObjectEntityAclPolicy(rawPath: string, aclPolicy: ObjectAclPolicy): Promise<string> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith("/")) return normalizedPath;
    const object = await this.getObjectEntityFile(normalizedPath);
    if (object.provider !== "replit") throw new Error("S3-compatible object visibility is controlled by configured public path prefixes.");
    await setObjectAclPolicy(objectStorageClient.bucket(object.bucketName).file(object.objectName), aclPolicy);
    return normalizedPath;
  }

  async canAccessObjectEntity({
    userId,
    objectFile,
    requestedPermission,
  }: {
    userId?: string;
    objectFile: File;
    requestedPermission?: ObjectPermission;
  }): Promise<boolean> {
    return canAccessObject({ userId, objectFile, requestedPermission: requestedPermission ?? ObjectPermission.READ });
  }

  private async objectExists(object: StoredObject): Promise<boolean> {
    if (object.provider === "s3") {
      try {
        await getS3Client().send(new HeadObjectCommand({ Bucket: object.bucketName, Key: object.objectName }));
        return true;
      } catch (err) {
        if (isStorageNotFound(err)) return false;
        throw err;
      }
    }
    const [exists] = await objectStorageClient.bucket(object.bucketName).file(object.objectName).exists();
    return exists;
  }
}

function parseObjectPath(path: string): { bucketName: string; objectName: string } {
  path = `/${path.split("/").filter(Boolean).join("/")}`;
  const pathParts = path.split("/");
  if (pathParts.length < 3 || !pathParts[1] || !pathParts.slice(2).join("/")) throw new Error("Invalid object path; expected /bucket/key.");
  return { bucketName: pathParts[1], objectName: pathParts.slice(2).join("/") };
}

function joinObjectPath(...parts: string[]): string {
  return `/${parts.flatMap((part) => part.split("/")).filter(Boolean).join("/")}`;
}
