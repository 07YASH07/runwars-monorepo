# StrideClash security checklist (Phase 9)

What the platform enforces, how it is tested, and what to check by hand before and after a deployment.
Nothing here has been deployed yet; production is unchanged.

## 1. Configuration to set when deploying

| Variable | Value | Effect if missing |
|---|---|---|
| `JWT_SECRET` | 32+ random characters | Falls back to a key derived from `DATABASE_URL` (works, but set it) |
| `CORS_ORIGINS` | Comma-separated website and admin origins, e.g. `https://strideclash.example,https://admin.strideclash.example` | Any website may call the API (as today). No cookies are used, so no session is exposed, but scraping from other sites is possible |
| `TRUST_PROXY` | Number of proxies in front of the API (default `1` on Render) | Without it every user shares the proxy's address, so per-IP limits (registration, login) apply to everyone at once |
| `RATE_LIMIT_PER_IP_PER_MINUTE` | Optional; default `1200` | — |
| `ACCOUNT_DELETION_STORAGE_PURGE` | `1` to delete a deleted player's photos from Firebase Storage (needs `FIREBASE_SERVICE_ACCOUNT_JSON`) | Photos stay in Storage; the deletion record says `not_configured` and they must be removed by hand |

After deploying, sign in to the admin console and check that the IP in your newest audit-log entry is your own address. If it is a Render or Cloudflare address, adjust `TRUST_PROXY`.

## 2. Controls and their automated tests

Backend tests: `apps/backend/tests/integration.test.mjs` (isolated Postgres). Browser tests: `D:\build-tmp\strideclash-tests\e2e-*.mjs`.

| Control | Where | Tested by |
|---|---|---|
| Security headers (nosniff, frame DENY, no-referrer, CSP, no `X-Powered-By`, `no-store` on `/api`) | `src/security/http.ts` | backend "security headers…"; browser "admin console … under its CSP" |
| HSTS only behind a trusted proxy; spoofed `X-Forwarded-*` ignored | `trustProxyHops()` | backend "security headers…" |
| CORS allow-list (HTTP and WebSocket); requests without Origin (the app) unaffected | `corsMiddleware`, Socket.IO `allowRequest` | backend "CORS…"; all browser suites run with the allow-list on |
| Rate limits: per-IP backstop, per-account write limits, auth throttles; memory-bounded | `src/security/rateLimit.ts` | backend "rate limits…", "change password…" |
| No internal error details to clients (database messages, stack traces) | `serverError`, `jsonErrorHandler` | backend "errors…" |
| Malformed JSON → 400, oversized body → 413, unknown `/api` route → JSON 404 | `jsonErrorHandler`, `apiNotFound` | backend "errors…" |
| Socket payload validation and flood control; `playerJoin` cannot rename a player | `server.ts` | backend "socket: joining cannot rename…" |
| Socket auth checked before the client is told it is connected (no lost first event) | `io.use` in `server.ts` | backend "socket: joining…" |
| Upload URLs: only Firebase Storage objects in the caller's own folder | `isOwnStorageImageUrl` (unchanged, Phase 3) | backend upload tests |
| Website sessions 12 h, app sessions 30 days | `signUserToken` | backend "sessions…"; browser "register…" |
| Change password (current password required, other devices signed out) | `routes/account.ts` | backend + browser |
| Sign out everywhere (all tokens, sockets and admin sessions end) | `users.token_version` (v11) | backend + browser |
| Admin "Sign out" ends that session at once | `endAdminSession` | backend "admin sign-out…" |
| Admin console never restores a previous admin's session after a switch | `AdminAuthContext.tsx` | browser `e2e-gameplay`, `e2e-moderation` (user switching) |
| Deleted accounts: every token refused, sockets closed, gone from the map and offline mirror | `checkSession`, `forgetDeletedAccount` | backend + browser |
| Self-service deletion: typed DELETE + password (or fresh Google sign-in); staff refused | `routes/account.ts` | backend "delete account…" |
| Deletion removes the player's data; keeps others' records without the player's zone outline | `account/deletion.ts` | backend "delete account: removes…" |
| Admin deletion uses the same removal and leaves a record | `server.ts` | backend "admin deletion…" |
| Published seed password hash refused at login | `PUBLIC_SEED_PASSWORD_HASH` | code review (password unknown) |
| Works on the production schema (v5) before any migration | — | `premig-test.mjs` (15 checks) |
| Migration v11 additive, re-runnable, reversible | `migrate-v11-security.sql` | `mig11-test.mjs` (14 checks) |

## 3. Manual checks (pen-test list)

Run against staging, never against production data.

1. `curl -I https://<api>/api/feed`: headers from §2 present; `Strict-Transport-Security` present over HTTPS.
2. `curl -H "Origin: https://evil.example" https://<api>/api/feed` → `403 ORIGIN_NOT_ALLOWED` (once `CORS_ORIGINS` is set).
3. Twenty wrong logins for one email → `429` after 10; other accounts still sign in.
4. Use an app token, then "Sign out everywhere" on the website → the app's next request gets `401 TOKEN_REVOKED` and live play disconnects.
5. Delete a test account on the website → its app session ends, its zones leave the map, its posts leave the feed.
6. With `ACCOUNT_DELETION_STORAGE_PURGE=1` on staging: the test account's `post-images/`, `avatar-images/` and `cover-images/` folders are empty afterwards.
7. Admin: sign out, then reuse the old admin token in `curl` → `401`.
8. Send a 2 MB JSON body → `413`; send `{"email":` → `400 BAD_JSON`.
9. Firebase Storage rules (`firebase/storage.rules`): uploading to another user's folder, a non-image or a file over 5 MB is refused.

## 4. Read-only production check (owner)

Older local stores were seeded with accounts whose password hash was published in source control. Login now refuses that hash wherever it is stored. To see whether any production account has it (read-only):

```sql
SELECT id, email, display_name FROM users
WHERE password_hash = '$2a$10$wTqg.oFfOomjV856tF3Jt.63f00M2HkJZ0Q1K1Yf4cT/hX8y8jC0m';
```

If rows come back, those accounts can no longer sign in with a password; decide whether to reset or remove them.

## 5. Known limitations

- Rate limits and ended admin sessions live in memory: a restart resets them (limits only loosen; an ended admin token can work again until it expires, at most 30 minutes, renewable to 8 hours from sign-in). Fine for one instance; use a shared store if the API is scaled out.
- Before migration v11, "sign out everywhere" answers 503 and a password change leaves other devices signed in (the response says so).
- When the database is unreachable, account checks fail open (as before): an outage must not sign everyone out.
- Registration is limited to 20 per IP per 15 minutes; a group signing up on one Wi-Fi network may hit it.
- Release APK still signed with the debug keystore (A9); Android account deletion and "sign out everywhere" need an app update.
- Remaining dependency advisories: 12 moderate, mostly in the Google Cloud SDK chain under `firebase-admin` (fix = major upgrade 13 → 14); 1 high in `brace-expansion` via `nodemon`, a development watcher that production never runs.
