# StrideClash Platform — Phase 1 Audit & Architecture Plan

Date: 2026-11-15 · Branch: `v2-dev` (HEAD `69b031c`) · Status: **Phases 1–7 committed locally (latest 0950484; not deployed) · Phase 8 implemented locally, uncommitted · migrations v6–v10 tested only on throwaway databases**

---

## 1. What exists today (verified)

### 1.1 Repository layout
| Path | What it is | State |
|---|---|---|
| `apps/mobile` | Expo SDK 56 / RN 0.85 Android app, 5 tabs (Map, Compete, Run, Community, Profile) | Working; release APK built 2026-11-15 |
| `apps/backend` | Express + Socket.IO + `pg`, one file `src/server.ts` (2,493 lines) + `src/auth.ts` + `src/localStore.ts` | Live on Render (`runwars-v2`) |
| `apps/admin` | React 19 + Vite admin SPA: Dashboard, Analytics, UserInspector, PushBroadcaster | **Not deployed** (`/admin` → 404 in production) |
| `apps/website` | Static HTML/CSS/JS landing page (map, features, companions, how-it-works, leaderboard, beta signup) | **Not deployed**; `/` → 404 on Render |
| `packages/shared` | Shared TS types | Used by backend + mobile |
| `backend/` (root) | Old v1 backend (turf, ioredis, node-pg-migrate) | **Dead code**, not built or deployed |
| `firebase/storage.rules` | Owner-only image uploads, 5 MB, image MIME | Written, **not deployed** |

### 1.2 Database (Supabase PostgreSQL — **no PostGIS**; geometry is JSONB)
Tables: `users`, `runs`, `territories`, `posts`, `likes`, `comments`, `announcements`, `friends` (unused, superseded by `followers`), `followers`.
User columns include `avatar_url`, `cover_image_url`, `bio`, `coins`, `unlocked_colors`, `selected_avatar`, `unlocked_avatars`, `expo_push_token`, `password_hash`.
Missing for the blueprint: roles, account status, audit logs, reports, persisted battles, capture history, XP, seasons, clubs, notifications, support tickets, deletion requests.

### 1.3 Backend API (already implemented)
- **Auth:** register, login (bcrypt, no auto-create), Google token exchange, `/me`, Firebase custom token, capabilities. HS256 JWT with expiry, `requireAuth` / `optionalAuth`.
- **Social:** feed, create/delete post, like/unlike, comments (create/delete with ownership checks), follow/unfollow, follower lists, user search, nearby community, announcements.
- **Running/territory:** `POST /api/runs` (server recomputes distance, idempotent, speed anti-cheat, private routes), runs list/detail, territories, leaderboard (activity × metric × global/friends), achievements (3: first run, first zone, first post), territory boost.
- **Shop/cosmetics:** coins, unlock colours/avatars, milestones.
- **Admin (shared secret `x-admin-token`):** stats, analytics, heatmap, users list/update/delete, delete territory, reset grid, push broadcast/single/logs, health detail, announcements.
- **Socket.IO:** playerJoin, locationUpdate, runStart/Stop, territoryClaim, registerPushToken; server-decided `conflict:resolved` and `territory:stolen` events.
- **Tests:** 27 backend integration tests (isolated Postgres), all passing on 2026-11-15.

### 1.4 Problems the audit found (must fix before or during the build-out)
| # | Finding | Impact |
|---|---|---|
| A1 | `GET /territories` returns **~6 MB**: 11 owners have **base64 data-URI avatars** stored in `users.avatar_url`, repeated in every territory row | Slow map load on mobile data; heavy Render bandwidth |
| A2 | **9 of 13 territory owners have `mock-user-*` ids** | Unverified whether these are test data or real players from an older login flow (some have real-looking names and activity). Shown unchanged on the website until the owner decides |
| A3 | Admin auth is **one shared secret** stored in browser `localStorage`; no per-admin identity, no roles, no audit log. `ADMIN_SECRET_KEY` not set, so the admin API is currently disabled (safe) | Blocks RBAC/audit requirements |
| A4 | `app.use(cors())` allows any origin; **no rate limiting**, no security headers (helmet) | Brute-force on `/api/auth/login`, scraping — **fixed locally in Phase 9** (allow-list active once `CORS_ORIGINS` is set) |
| A5 | Battles are **not persisted** — results exist only as Socket.IO events; winner decided by lifetime distance | No battle history, disputes or admin review possible |
| A6 | Website calls `POST /register-tester`, which **does not exist**; website/admin aren't deployed | Broken signup form |
| A7 | No account deletion endpoint | Play Store policy + privacy requirement — **fixed locally in Phase 9** (website; Android needs an app update) |
| A8 | `server.ts` is a 2,500-line monolith | Every new feature increases risk; needs modularisation before large additions |
| A9 | Release APK signed with the **public debug keystore** | Anyone can sign a lookalike update |
| A10 | Root `backend/` folder and `friends` table are dead | Confusion; must not be revived |
| A11 | **C: drive has < 100 MB free** | **Hard blocker**: cannot install, build web apps, or build APKs |

---

## 2. Target architecture (reuse-first)

```
apps/
  mobile/        (existing)  Android app — unchanged API contract
  backend/       (existing)  Express + Socket.IO, split into modules (no rewrite)
  web/           (NEW)       React + Vite: public website + player portal (one app, two route trees)
  admin/         (existing)  React + Vite admin, upgraded to per-admin login + RBAC
packages/
  shared/        (existing)  API types shared by all clients
  ui/            (NEW)       design tokens + React components for web & admin
```

- **One backend, one database, one account system.** Web portal uses the same `/api/auth/*` JWT as the app. No second user table.
- **Backend modularisation (A8):** move routes out of `server.ts` into `src/routes/{auth,social,runs,territories,leaderboard,admin,...}.ts` and `src/services/*` **without changing URLs or responses**; the 27 integration tests guard the move.
- **Web hosting:** two Render *Static Sites* (`web`, `admin`) built from this repo, calling the API cross-origin with a strict CORS allow-list. Keeps the API service small and lets static files use Render's CDN. (Alternative: serve both from the API service — simpler, but heavier builds on the API deploy.)
- **Web auth:** JWT kept in memory + `httpOnly` refresh cookie is the CSRF-safe target; first iteration uses bearer tokens (no cookies ⇒ no CSRF surface) with short expiry.
- **Admin auth (A3):** admins are normal `users` rows with an `admin_role` (`super_admin | admin | moderator | support | analyst`). Admin login = normal login + role check + **separate short-lived admin token** (e.g. 30 min) + optional TOTP. Every `/api/admin/*` route declares a required permission; enforced server-side. The shared-secret path is retired after migration.
- **Audit log:** append-only `admin_audit_log` (actor, role, action, target type/id, reason, before/after JSON, IP, timestamp); written in the same transaction as the action.
- **Geo:** keep JSONB polygons (PostGIS is not installed). Add bounding-box columns + indexes for viewport queries; PostGIS is an optional later upgrade, only if Supabase plan allows.

### 2.1 New database objects (all additive; each needs your approval before it runs on production)
| Phase | Objects |
|---|---|
| 4 | `users.admin_role`, `users.status` (`active/suspended/banned`), `users.status_reason`, `users.deleted_at`; `admin_audit_log` |
| 6 | `battles` (+ participants, result, evidence), `territory_captures` (history), `runs.verification_status`, `runs.flags`, `runs.duration_s`, `territories.bbox_*` indexes |
| 7 | `reports` (target type/id, reporter, reason, status, resolver), `moderation_actions` |
| 8 | `xp_events` (+ `users.xp`, `users.level` derived), `seasons`, `season_standings`, `achievements` catalogue + `user_achievements`, `notifications` (in-app inbox) |
| 9 | `users.token_version`, `users.password_changed_at`, `account_deletion_requests` (built: `migrate-v11-security.sql`); `support_tickets` deferred (see §4) |
| Later | `clubs`, `club_members`, `challenges`, `tournaments`, `tournament_entries`; monetisation tables only when you approve payments |

Indexes and pagination (keyset on `created_at,id`) ship with each table. Migrations are numbered SQL files in `apps/backend/src/db/`, idempotent, tested on the isolated Postgres before production.

### 2.2 Server-side integrity rules (competitive system)
- XP, levels, streaks, rankings and battle results are **computed only on the server** from verified runs; clients never send scores.
- Run verification states: `verified` (passed speed/jump/accuracy checks), `unverified` (incomplete GPS), `flagged` (anti-cheat), `rejected`. Only `verified` counts for rankings/XP; the UI labels the rest.
- Battle outcome rules move from "lifetime distance" to a documented formula (e.g. distance inside the contested area during the window) and are stored with inputs, so disputes can be reviewed.

---

## 3. Phased implementation plan

| Phase | Scope | Reuses | Main deliverables | Prod changes needing approval |
|---|---|---|---|---|
| **0 — Unblock** | Free disk; data hygiene | — | ≥ 5 GB free on C:; decision on mock users (A2) and base64 avatars (A1) | Deleting/hiding mock data = production data change |
| **1 — Audit** | This document | — | ✅ Done | — |
| **2 — Design system + public website** ✅ built locally, awaiting deploy approval | `packages/ui`, `apps/web` public routes | Existing website copy, mobile `theme/tokens.ts` colours, `/leaderboard`, `/health`, `/api/feed` | Home, About, Features, How it works, Community, Leaderboard, Player profiles, Download, News (from `announcements`), Contact, Privacy, Terms, Account deletion page; real live stats via a new cached `GET /api/public/stats` | New Render Static Site; CORS allow-list |
| **3 — Player portal** ✅ built locally (photo uploads, Google sign-in deferred) | `apps/web` `/app/*` | All existing auth/social/runs endpoints | Login/register, profile + avatar/cover, followers, activity history, stats, achievements, territories, ranking, feed/likes/comments, settings | Minimal new endpoints (paginated history, stats aggregates) |
| **4 — Admin auth + RBAC + audit** ✅ built locally; production migration and first Super Admin await owner approval | Backend `admin` module, `apps/admin` login | Existing admin pages | Per-admin login, roles, permission middleware, audit log, retire shared secret | Migration (Phase 4 objects); you designate the first Super Admin |
| **5 — Admin dashboard** ✅ built locally; v7 index migration awaits approval | Real DAU/WAU/MAU, runs, distance, territories, posts, growth charts | Existing `/api/admin/stats`, `/analytics`, `/heatmap` | Paginated, indexed aggregate queries | — |
| **6 — User/run/territory/battle mgmt** ✅ built locally; v8 migration awaits approval | Suspend/ban with reasons, run review + flags, territory map/edit/history, battle history/disputes | Existing user inspector, run anti-cheat | Battles persisted (fixes A5) | Migration (Phase 6 objects) |
| **7 — Community & moderation** ✅ built locally (website reporting; Android Report button awaits approval); v9 migration awaits approval | Reports, content removal, moderation history; user-side "report" in app & web | Existing posts/comments | Report flow + moderation queue | Migration; small mobile update |
| **8 — Rankings, XP, achievements, notifications** ✅ built locally (website + admin; Android display needs an app release); v10 migration and XP backfill await approval | Weekly/monthly/seasonal ranks, XP/levels, streaks, achievement catalogue, in-app notifications, push campaigns with targeting + history | Existing leaderboard, 3 achievements, push broadcaster | Mobile + web UI for each | Migration; mobile release |
| **9 — Security & testing** ✅ built locally (release keystore and support tickets deferred, see §4); v11 migration awaits approval | Rate limiting, helmet, CORS allow-list, validation (zod), upload checks, session expiry, secure account deletion, release keystore (A9) | Existing auth, Storage rules | Pen-test checklist (`docs/SECURITY_CHECKLIST.md`); integration tests per module | Deploy Storage rules; new keystore = reinstall for testers; set `CORS_ORIGINS` |
| **10 — Production readiness** | Monitoring, backups, staging service, runbooks | — | Staging Render service + separate DB for pre-release testing | New Render services |
| **Later** | Clubs, team battles, tournaments, DMs/group chat, events, monetisation infrastructure (inactive) | — | Designed behind feature flags | Payments only with explicit approval |

Every phase ends with: completed work, files changed, APIs created/modified, tests passed/failed, remaining work, deployment requirements. Existing 27 tests (plus new ones) run after each phase; Android API contract stays backward-compatible.

---

## 4. Decisions needed from the owner
1. **Disk space (A11):** free ≥ 5 GB on C: (or allow building on D:). Nothing in Phases 2+ can be built until this is fixed.
2. **Mock users (A2):** delete, hide from public views, or keep? (Production data change.)
3. **Base64 avatars (A1):** approve a one-off migration that moves them to Firebase Storage URLs (production data change), or only stop serving them in list endpoints.
4. **Hosting:** separate Render Static Sites for `web` and `admin` (recommended) vs serving them from the API service.
5. **First Super Admin:** which account gets the role in Phase 4.
6. **Approval to run each phase's additive migration** on the Supabase production DB (tested first on an isolated DB).
7. **Phase 9 — v11 migration** (`migrate-v11-security.sql`): session revocation ("sign out everywhere", password change) and account deletion records. Deletion itself works without it.
8. **Phase 9 — `CORS_ORIGINS`:** the website and admin origins to allow once they are hosted (unset = open, as today).
9. **Phase 9 — photo removal on account deletion:** turn on `ACCOUNT_DELETION_STORAGE_PURGE=1` (needs `FIREBASE_SERVICE_ACCOUNT_JSON`; test on a staging bucket first), or commit to removing photos by hand within 30 days as the deletion page says.
10. **Phase 9 — release keystore (A9):** not done (Android work was out of scope this round). Needs a new upload key, Play App Signing, and testers reinstalling once.
11. **Phase 9 — support tickets:** listed in §2.1 but not in the Phase 9 scope row; deferred to a later phase unless you want them next.
12. **Phase 9 — `firebase-admin` 13 → 14:** the remaining moderate advisories (Google Cloud SDK chain) need this major upgrade; test Google sign-in and photo uploads on staging first.
