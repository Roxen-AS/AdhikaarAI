# Object storage configuration

Adhikaar.AI supports the existing Replit object-storage integration and an S3-compatible provider. The latter supports Neon Object Storage, Cloudflare R2, Amazon S3, and compatible providers.

## Neon Object Storage

The linked Singapore Neon project has a private `adhikaar-assets` bucket declared in `neon.ts`. Run `neon config plan` to preview changes and `neon deploy` to reconcile only after reviewing the plan. Pull storage credentials into the ignored local environment with `neon env pull --service object-storage`. For production use a named branch credential scoped to `storage:read` and `storage:write`.

Set the following on the API server using the values from Neon:

```text
OBJECT_STORAGE_PROVIDER=s3
AWS_ENDPOINT_URL_S3=<branch storage HTTPS origin>
AWS_REGION=ap-southeast-1
AWS_ACCESS_KEY_ID=<storage credential access key>
AWS_SECRET_ACCESS_KEY=<storage credential secret>
PRIVATE_OBJECT_DIR=/adhikaar-assets/private
PUBLIC_OBJECT_SEARCH_PATHS=/adhikaar-assets/public
```

The existing explicit S3 settings take precedence when `S3_ENDPOINT` is supplied. To use the existing Render Blueprint variables, map the four AWS values to `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY` respectively. Keep credentials server-only; Neon storage credentials apply to the branch and its descendants, and cannot be scoped to individual bucket prefixes. Restrict application routes to the authenticated owner as described below.

Neon supports active object listing and bulk deletion. Account deletion verifies the current branch's upload prefix is empty. Branch snapshots, descendants and provider soft-deletion history may retain a copy; confirm the retention and recovery arrangements before publishing the final privacy notice. See [Neon storage authentication](https://neon.com/docs/storage/authentication) and [S3 compatibility](https://neon.com/docs/storage/s3-compatibility).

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

With the staging Neon or R2 variables set in your local shell, run `node artifacts/api-server/check-r2-storage.mjs` from the app workspace. It writes, lists, reads, and bulk-deletes one synthetic object under the private uploads prefix, then verifies removal. If cleanup cannot be confirmed, it reports the generated key for follow-up. Run the account deletion test with a synthetic staging account separately.

Create the bucket and credentials in the storage provider dashboard, then add the secrets to the API host. The API token needs permission to list, read, write, and delete objects under `private/uploads/`. Scope those permissions to this bucket and prefix. Keep private lawyer documents and profile uploads out of public prefixes. Review quotas and billing limits before onboarding users.

Account deletion removes objects under the user's private `uploads/<userId>/` prefix before deleting the account. On Neon and Cloudflare R2 endpoints, cleanup uses `ListObjectsV2` and `DeleteObjects`, and checks that the prefix is empty. Versioned S3-compatible endpoints need permission to list and delete object versions and delete markers, and the GCS path requests all object versions. Production account deletion fails closed if `PRIVATE_OBJECT_DIR` is missing or cleanup fails. Verify deletion with a synthetic account and an uploaded photo on the staging bucket. [R2 S3 API compatibility](https://developers.cloudflare.com/r2/api/s3/api/)

Application deletion does not override provider retention. For example, Cloud Storage soft delete can retain deleted objects for the bucket's configured period, and object holds or retention locks can prevent deletion. Confirm soft-delete, versioning, backup, object-lock, and retention settings with the selected provider, and disclose the actual deletion timeline before launch. Do not promise immediate physical erasure when provider policy delays it.
