# Object storage configuration

Adhikaar.AI supports the existing Replit object-storage integration and an S3-compatible provider. The latter is suitable for Cloudflare R2, Amazon S3, or a compatible service.

## S3-compatible provider

Set these secrets on the API server (never in the web app or a `VITE_*` variable):

```text
OBJECT_STORAGE_PROVIDER=s3
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_REGION=auto
S3_ACCESS_KEY_ID=<R2 S3 API access key>
S3_SECRET_ACCESS_KEY=<R2 S3 API secret>
PRIVATE_OBJECT_DIR=/adhikaar-assets/private
PUBLIC_OBJECT_SEARCH_PATHS=/adhikaar-assets/public
```

Create the `adhikaar-assets` bucket first. The configured paths use `/bucket/prefix` form. User uploads go below `private/uploads/<user-id>/...` and are served through the authenticated API route; public files are looked up only under the explicitly configured public prefixes. Keep the bucket private unless you have a separate reason to publish objects directly.

The client posts profile photos through the authenticated API, which writes to the private bucket. The upload accepts JPEG, PNG, or WebP up to 5 MB. Bucket CORS is unnecessary for this flow. The API limits uploads and server-side processing to 10 requests per account per hour and 40 per IP per hour. The object size and decoded image format are checked again before a profile can reference the upload.

Before a lawyer profile references an upload, the API decodes it with a 24-megapixel input limit, applies the image orientation, resizes it to at most 1200 × 1200 pixels, and writes a fresh WebP derivative with metadata removed. It deletes the private original after processing and removes replaced derivatives on a best-effort basis. Upload and processing requests lock the same account row as account deletion. If upgrading a deployment that issued direct upload links, stop the old API from issuing them and allow its 15-minute links to expire before relying on the new deletion behavior.

Before launch, review any profile photos uploaded before this processing was added. They were not automatically rewritten by this code; have affected lawyers upload replacements or remove those profile photos before making those records public.

For Cloudflare R2, use an R2 S3 API token with only the access needed for this bucket. R2 currently lists a monthly free allowance for Standard storage and operations, with free Internet egress. Keep the access key on the server. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

## Replit provider

Omit `OBJECT_STORAGE_PROVIDER` or set it to `replit` to retain the existing Replit sidecar integration. That path requires the Replit storage sidecar and is not portable to other deployment hosts.

## Provider setup still required

With the staging R2 variables set in your local shell, run `node artifacts/api-server/check-r2-storage.mjs` from the app workspace. It writes, lists, reads, and bulk-deletes one synthetic object under the private uploads prefix, then verifies removal. If cleanup cannot be confirmed, it reports the generated key for follow-up. Run the account deletion test with a synthetic staging account separately.

Create the bucket and credentials in the storage provider dashboard, then add the secrets to the API host. The API token needs permission to list, read, write, and delete objects under `private/uploads/`. Scope those permissions to this bucket and prefix. Keep private lawyer documents and profile uploads out of public prefixes. Review quotas and billing limits before onboarding users.

Account deletion removes objects under the user's private `uploads/<userId>/` prefix before deleting the account. On a Cloudflare R2 S3 endpoint, cleanup uses `ListObjectsV2` and `DeleteObjects`, and checks that the prefix is empty. Other S3-compatible endpoints need permission to list and delete object versions and delete markers, and the GCS path requests all object versions. Production account deletion fails closed if `PRIVATE_OBJECT_DIR` is missing or cleanup fails. Verify deletion with a synthetic account and an uploaded photo on the staging bucket. [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)

Application deletion does not override provider retention. For example, Cloud Storage soft delete can retain deleted objects for the bucket's configured period, and object holds or retention locks can prevent deletion. Confirm soft-delete, versioning, backup, object-lock, and retention settings with the selected provider, and disclose the actual deletion timeline before launch. Do not promise immediate physical erasure when provider policy delays it.
