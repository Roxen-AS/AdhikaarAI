import { randomUUID } from "node:crypto";
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

async function checkStorage() {
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, PRIVATE_OBJECT_DIR } = process.env;
  const endpoint = URL.parse(S3_ENDPOINT ?? "");
  if (!endpoint || endpoint.protocol !== "https:" || !endpoint.hostname.endsWith(".r2.cloudflarestorage.com")
    || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
    throw new Error("Set S3_ENDPOINT to the staging bucket's R2 HTTPS API origin.");
  }
  const directory = /^\/([a-z0-9-]+)\/([a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)\/?$/.exec(PRIVATE_OBJECT_DIR ?? "");
  if (!directory || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
    throw new Error("Set PRIVATE_OBJECT_DIR and both staging S3 credentials.");
  }

  const [, Bucket, privatePrefix] = directory;
  const Key = `${privatePrefix}/uploads/_probe/${randomUUID()}`;
  const body = "Adhikaar.AI synthetic storage probe";
  const client = new S3Client({
    endpoint: endpoint.origin,
    region: S3_REGION || "auto",
    credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
    forcePathStyle: true,
    maxAttempts: 2,
  });
  const sendOptions = () => ({ abortSignal: AbortSignal.timeout(15_000) });
  const list = () => client.send(new ListObjectsV2Command({ Bucket, Prefix: Key, MaxKeys: 1 }), sendOptions());
  let failure;
  try {
    await client.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType: "text/plain" }), sendOptions());
    if (!(await list()).Contents?.some((object) => object.Key === Key)) throw new Error("Probe was not listed.");
    const stored = await client.send(new GetObjectCommand({ Bucket, Key }), sendOptions());
    if (await stored.Body?.transformToString() !== body) throw new Error("Probe contents did not match.");
  } catch (error) {
    failure = error;
  } finally {
    try {
      const deleted = await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: [{ Key }], Quiet: true } }), sendOptions());
      if (deleted.Errors?.length || (await list()).Contents?.length) throw new Error("Probe still present.");
    } catch {
      console.error(`Could not verify cleanup. Check the synthetic object key: ${Key}`);
      process.exitCode = 1;
    } finally {
      client.destroy();
    }
  }
  if (failure) {
    const status = failure.$metadata?.httpStatusCode;
    throw new Error(`Storage write, list, or read failed${Number.isInteger(status) ? ` (HTTP ${status})` : ""}.`);
  }
  if (!process.exitCode) console.log("R2 write, list, read, and bulk deletion passed. The synthetic object was removed.");
}

try {
  await checkStorage();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
