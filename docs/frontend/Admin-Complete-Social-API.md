# TapGro Admin — Complete Social Features API

**Audience:** Manager / admin panel frontend  
**Base URL:** `/api/backend/v1`  
**Auth:** `Authorization: Bearer <admin JWT>`  
**Swagger:** `/swagger/backend`  
**Related:** [Dual Social Flow](./Dual-Social-Flow-Frontend-Guide.md) · [GBP Posts/Reviews](./Google-GBP-Posts-Reviews-Frontend-Guide.md) · **[Meta Ads FE guide](./Meta-Ads-Frontend-Guide.md)**

This file is the **full admin API map** for everything implemented: settings, platforms, profiles, connect, channels, posts, Google reviews, GBP analytics, and dual flow (Zernio / TapGro-own).

---

## 0. Auth

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| `POST` | `/adminLogin` | — | `{ email, password }` → `token`, `refresh_token` |
| `POST` | `/refreshToken` | — | `{ refresh_token }` |

Send `Authorization: Bearer <token>` on every call below.

Social permissions used:

| Permission | Used for |
|------------|----------|
| `read:settings` / `update:settings` | Settings |
| `read:channel` | List profiles/channels/posts/reviews/analytics |
| `create:channel` | Create profile, connect, create post, media presign |
| `update:channel` | Sync, update profile, test, reply review |
| `delete:channel` | Disconnect channel, delete profile/post |

---

## 1. Feature checklist (admin)

| # | Feature | Status |
|---|---------|--------|
| 1 | Social settings (Zernio + TapGro-own) | Done |
| 2 | Platforms CRUD | Done |
| 3 | Social profiles CRUD + sync | Done |
| 4 | Connect Facebook / Instagram / Google / Meta Ads | Done |
| 5 | Connect for a customer (assist) | Done |
| 6 | Channels list / test / disconnect | Done |
| 7 | Posts publish / schedule / draft / list / delete | Done |
| 8 | Media presign (Zernio mode) | Done |
| 9 | Google reviews list / reply / delete reply | Done |
| 10 | GBP performance + search keywords | Done |
| 11 | Dual flow `flowMode`: zernio \| tapgro | Done |
| 12 | Unified channel analytics (FB / IG / Google) | Done |
| 13 | Best times to post | Done |
| 14 | Channel recommendations | Done |
| 15 | Reviews summary + reply suggestions | Done |
| 16 | Analytics dashboard rollup | Done |

---

## 2. Settings — Social provider & flow mode

### Get settings
`GET /settings` · `read:settings`

### Update settings (partial)
`PUT /settings` · `update:settings`

```json
{
  "socialProvider": {
    "enabled": true,
    "provider": "zernio",
    "flowMode": "zernio",
    "apiKey": "sk_…",
    "webhookSecret": "…",
    "apiBaseUrl": "",
    "panelRedirectUrl": "https://admin.tapgro.com/social/callback",
    "customerRedirectUrl": "https://app.tapgro.com/social",
    "brandName": "TapGro",
    "logoUrl": "https://cdn…/logo.png",
    "meta": {
      "appId": "123456789012345",
      "appSecret": "…",
      "graphVersion": "v21.0"
    },
    "google": {
      "clientId": "….apps.googleusercontent.com",
      "clientSecret": "…",
      "redirectUri": ""
    }
  }
}
```

| Field | Meaning |
|-------|---------|
| `flowMode` | `zernio` = via Zernio; `tapgro` = TapGro calls Meta/Google APIs |
| `apiKey` / `webhookSecret` | Zernio secrets (masked as `********` on GET) |
| `meta.*` | TapGro-own Facebook/Instagram app |
| `google.*` | TapGro-own Google Business OAuth |
| `panelRedirectUrl` | Browser return after admin connect |
| `customerRedirectUrl` | Browser return after customer connect |

Empty / `********` secret fields keep the existing value.

### Test provider
`POST /social/provider/test` · `read:channel`

Returns `flowMode`, Zernio counts **or** `metaConfigured` / `googleConfigured`, plus `callbackUrl` / `webhookUrl`.

---

## 3. Platforms

Base under `/api/backend/v1`

| Method | Path | Permission |
|--------|------|------------|
| `GET` | `/platforms` | (see Swagger) |
| `GET` | `/platform/:id` | |
| `POST` | `/platform` | |
| `PUT` | `/platform/:id` | |
| `DELETE` | `/platform/:id` | |

Important slugs: `facebook`, `instagram`, `google_business`, `meta_ads`.  
Only **active** platforms appear for connect.

TapGro-own supports: `facebook`, `instagram`, `google_business`.  
`meta_ads` needs `flowMode=zernio`.

---

## 4. Social summary & sync

| Method | Path | Permission | Description |
|--------|------|------------|-------------|
| `GET` | `/social/summary` | `read:channel` | Counts / overview |
| `POST` | `/social/sync` | `update:channel` | Re-sync all active profiles |

---

## 5. Profiles

| Method | Path | Permission | Description |
|--------|------|------------|-------------|
| `GET` | `/social/profiles` | `read:channel` | Paginated. Query: `page`, `limit`, `search`, `sort`, `sort_attr`, `isActive`, `customerId` |
| `POST` | `/social/profile` | `create:channel` | Create profile |
| `GET` | `/social/profile/:id` | `read:channel` | Profile + channels |
| `PUT` | `/social/profile/:id` | `update:channel` | Update |
| `DELETE` | `/social/profile/:id` | `delete:channel` | All channels must be disconnected |
| `POST` | `/social/profile/:id/sync` | `update:channel` | Sync one profile |

### Create body

```json
{
  "name": "Glow Salon — Andheri",
  "description": "Pilot salon",
  "color": "#F8A5A5",
  "timezone": "Asia/Kolkata",
  "externalRef": "salon-123",
  "customerId": "665f1c0a9e2b5af0012ab34cd"
}
```

- `flowMode=zernio` → also creates Zernio cloud profile.  
- `flowMode=tapgro` → local-only profile (`provider=tapgro`).

### Ensure customer profile
`POST /social/customers/:customerId/ensure-profile` · `create:channel`

Creates a profile linked to that customer if missing.

---

## 6. Connect (OAuth)

### Start connect (admin profile)
`POST /social/profile/:id/connect` · `create:channel`

```json
{ "platform": "instagram" }
```

```json
{
  "success": true,
  "data": {
    "authUrl": "https://…",
    "session": "abc123…",
    "expiresAt": "…"
  }
}
```

### Connect for customer (manager assist)
`POST /social/customers/:customerId/connect` · `create:channel`

```json
{ "platform": "google_business" }
```

Ensures profile, starts OAuth; browser returns to **`panelRedirectUrl`**.

### Poll session
`GET /social/connect/:session` · `read:channel`

Statuses: `pending` | `connected` | `failed`.

### Browser callback (public — no JWT)
`GET /api/public/v1/social/connect/callback`

Query (Zernio): `session`, `accountId`, `error`, `error_message`  
Query (TapGro-own): `code`, `state` (session id), `error`, `error_description`

Then redirects to panel/customer URL:

```
?social_connect=success|error&platform=&session=&channelId=&message=
```

**FE:** open `authUrl` → on return parse query → optionally poll session → refresh channels.

---

## 7. Channels

| Method | Path | Permission |
|--------|------|------------|
| `GET` | `/social/channels` | `read:channel` |
| `GET` | `/social/channel/:id` | `read:channel` |
| `POST` | `/social/channel/:id/test` | `update:channel` |
| `DELETE` | `/social/channel/:id` | `delete:channel` |

### List query
`profileId`, `platform`, `status`, `page`, `limit`, `search`, `sort`, `sort_attr`

Statuses: `connected` | `warning` | `needs_reconnect` | `disconnected`

### Test body

```json
{
  "mode": "health"
}
```

```json
{
  "mode": "post",
  "content": "Test from TapGro ✅",
  "mediaUrl": "https://…/image.jpg",
  "mediaType": "image",
  "confirmPublish": true
}
```

- `mode=health` — safe token check.  
- `mode=post` — **real public post**; Instagram needs `mediaUrl`.

---

## 8. Posts

| Method | Path | Permission |
|--------|------|------------|
| `POST` | `/social/media/presign` | `create:channel` |
| `POST` | `/social/posts` | `create:channel` |
| `GET` | `/social/posts` | `read:channel` |
| `GET` | `/social/posts/:id` | `read:channel` |
| `DELETE` | `/social/posts/:id` | `delete:channel` |

### Media presign (Zernio flow only)

```json
{ "filename": "offer.jpg", "contentType": "image/jpeg", "size": 240112 }
```

→ PUT bytes to `uploadUrl`, use `publicUrl` in post.  
TapGro-own: use `POST /upload` (or any public HTTPS URL) instead.

### Create / schedule / draft

```json
{
  "channelIds": ["665f…"],
  "content": "Weekend glow-up special!",
  "publishNow": true,
  "mediaItems": [{ "type": "image", "url": "https://…" }],
  "gbp": {
    "topicType": "STANDARD",
    "callToAction": { "type": "BOOK", "url": "https://tapgro.com/book" }
  }
}
```

Schedule:

```json
{
  "channelIds": ["665f…"],
  "content": "Monday reminder",
  "publishNow": false,
  "scheduledFor": "2026-12-01T10:00:00+05:30"
}
```

Draft: `"isDraft": true`.

`gbp` applies only to `google_business` targets.  
Do not mix Zernio + TapGro-own channels in one post.

### List query
`profileId` **or** `channelId` (required for admin), plus `status`, `page`, `limit`, `cursor`, `search`, `fromDate`, `toDate`

Statuses: `draft` | `scheduled` | `publishing` | `published` | `partial` | `failed` | `cancelled`

---

## 9. Google reviews (GBP channel only)

| Method | Path | Permission |
|--------|------|------------|
| `GET` | `/social/channel/:id/reviews` | `read:channel` |
| `GET` | `/social/channel/:id/reviews/:reviewId` | `read:channel` |
| `POST` | `/social/channel/:id/reviews/:reviewId/reply` | `update:channel` |
| `DELETE` | `/social/channel/:id/reviews/:reviewId/reply` | `update:channel` |

List query: `pageSize`, `pageToken`, `locationId`

Reply body:

```json
{ "comment": "Thank you for visiting!" }
```

Useful list fields: `averageRating`, `totalReviewCount`, `nextPageToken`, `reviews[]` (`id`, `rating`, `comment`, `reviewer`, `reviewReply`).

---

## 10. GBP analytics

| Method | Path | Permission |
|--------|------|------------|
| `GET` | `/social/channel/:id/gbp/performance` | `read:channel` |
| `GET` | `/social/channel/:id/gbp/search-keywords` | `read:channel` |

Performance query: `fromDate`, `toDate` (`YYYY-MM-DD`), optional `metrics` (comma-separated).  
Keywords query: `startMonth`, `endMonth` (`YYYY-MM`), `pageToken`.

Example metrics:  
`CALL_CLICKS`, `WEBSITE_CLICKS`, `BUSINESS_DIRECTION_REQUESTS`, `BUSINESS_IMPRESSIONS_MOBILE_SEARCH`

---

## 11. Unified analytics, recommendations & review helpers

| Method | Path | Permission | Description |
|--------|------|------------|-------------|
| `GET` | `/social/channel/:id/analytics` | `read:channel` | FB/IG insights or GBP performance (`fromDate`, `toDate`, `metrics`) |
| `GET` | `/social/channel/:id/best-times` | `read:channel` | Best posting slots |
| `GET` | `/social/channel/:id/recommendations` | `read:channel` | Actionable tips (reconnect, reply reviews, post, check insights) |
| `GET` | `/social/channel/:id/reviews/summary` | `read:channel` | Star distribution + unanswered count |
| `POST` | `/social/channel/:id/reviews/:reviewId/suggest-replies` | `read:channel` | Reply templates for that review |
| `POST` | `/social/channel/:id/reviews/suggest-replies` | `read:channel` | Templates from `{ rating, reviewText, reviewerName, businessName }` |
| `GET` | `/social/analytics/dashboard?profileId=` | `read:channel` | Profile rollup (`fromDate`, `toDate`, `platform`, `recentPosts`) |

Analytics response includes `platform` + `kind` (`meta_insights` \| `gbp_performance`).

Recommendations example:

```json
{
  "success": true,
  "data": {
    "channelId": "…",
    "platform": "google_business",
    "recommendations": [
      {
        "id": "reply-reviews",
        "priority": "high",
        "category": "reviews",
        "title": "Reply to 3 unanswered reviews",
        "action": "open_reviews"
      }
    ]
  }
}
```

Suggest-replies response: `suggestions[]` with `{ id, tone, text }`.

---

## 12. End-to-end admin screens

| Screen | APIs |
|--------|------|
| Login | `POST /adminLogin` |
| Settings → Social | `GET/PUT /settings`, `POST /social/provider/test` |
| Platforms | `/platforms`, `/platform` |
| Customers → Social | `ensure-profile`, `customers/:id/connect` |
| Profiles | `/social/profiles`, `/social/profile…` |
| Channels | `/social/channels`, test, disconnect |
| Composer / calendar | `/social/posts`, media presign / upload |
| Reviews inbox | `/social/channel/:id/reviews…` |
| Insights | `/channel/:id/analytics`, `/gbp/performance`, `/gbp/search-keywords` |
| Recommendations | `/channel/:id/recommendations`, `/best-times` |
| Review inbox | list + summary + suggest-replies + reply |
| Dashboard | `/social/analytics/dashboard?profileId=` |

---

## 13. Errors (common)

| Status | Meaning |
|--------|---------|
| 400 | Validation, wrong platform for TapGro-own, disconnected channel, missing credentials |
| 401 | Bad / expired admin JWT |
| 403 | Missing role permission |
| 404 | Profile / channel / post not found |
| 402 / 502 | Zernio / Meta / Google upstream |

Always show response `message` to the user.
