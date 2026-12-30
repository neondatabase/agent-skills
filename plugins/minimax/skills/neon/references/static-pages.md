# Serving static pages and application assets

Choose how to serve each file based on how it changes and who can read it.

- **Bundle assets with a Function** when HTML, JavaScript, CSS, and images ship with the app. One Function can serve these files alongside rendered pages and API routes on the same origin.
- **Keep large files and content updated independently of the app in Neon Object Storage.** Link public files directly and private files with short-lived presigned URLs. Stream through a Function when the app must check access on every request or control headers. See `references/static-assets.md` in the `neon-functions` skill for bundling and streaming examples.
- **Serve public files directly from a bucket** for a small page such as Swagger UI, Mastra Studio, an OAuth verification page, or a sign-in page. Use the `neon-object-storage` skill to configure a `public_read` bucket. Anyone can read its objects.

For direct bucket hosting, set the correct `Content-Type` on upload and link to the exact object path, such as `/index.html`. Buckets have no website mode (`PutBucketWebsite` returns `501 Not Implemented`), SPA fallback, custom domain, or built-in CDN. Put a CDN in front of public pages and set cache headers to reduce repeated reads and egress.
