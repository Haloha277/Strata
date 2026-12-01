# Security Specification — StrataVault Cloud Storage

## 1. Data Invariants
1. User PII (`email`, `displayName`, `photoURL`) in `/users/{userId}` is strictly isolated to `request.auth.uid == userId`.
2. Every `/folders/{folderId}`, `/files/{fileId}`, and `/shares/{shareToken}` document must contain an immutable `ownerId` matching `request.auth.uid`.
3. Non-owners cannot `get`, `list`, `create`, `update`, or `delete` private folders or files.
4. `createdAt` and `ownerId` are immutable once created, and `createdAt`/`updatedAt` must match `request.time`.
5. String sizes, array lengths (`resourceIds.size() <= 50`), and path IDs (`^[a-zA-Z0-9_\-]+$`, max 128 chars) are strictly bounded.
6. Public share link queries (`allow list` on `/shares`) are restricted to `resource.data.ownerId == request.auth.uid`; unauthenticated callers can only `get` a specific enabled `/shares/{shareToken}` by exact token.

## 2. Dirty Dozen Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/{uid}`.
2. Cross-user `get` or `list` of `/files` belonging to another `ownerId`.
3. Cross-user `create` of `/files` with spoofed `ownerId` != `request.auth.uid`.
4. Shadow field injection (`isAdmin: true` or `extraField: 1`) on `/users/{uid}` or `/files/{fileId}`.
5. `ownerId` mutation during `/files/{fileId}` update.
6. Unverified email (`email_verified: false`) attempting write on `/files/{fileId}`.
7. Oversized `name` (> 255 chars) or `id` (> 128 chars) poisoning payload.
8. Invalid path ID (`../etc/passwd`) on `/folders/{folderId}`.
9. Client-forged `createdAt` or `updatedAt` timestamp != `request.time`.
10. Unbounded `resourceIds` array (> 50 items) on `/shares/{shareToken}`.
11. Unauthenticated `list` scraping of `/shares`.
12. Cross-user `delete` of `/folders/{folderId}` or `/shares/{shareToken}`.
