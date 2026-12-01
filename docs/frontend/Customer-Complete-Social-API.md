# TapGro Customer App — Complete Social Features API

**Audience:** Customer / salon app frontend  
**Base URL:** `/api/customer/v1`  
**Auth:** `Authorization: Bearer <customer JWT>`  
**Swagger:** `/swagger/customer`  
**Related:** [Dual Social Flow](./Dual-Social-Flow-Frontend-Guide.md) · [GBP Posts/Reviews](./Google-GBP-Posts-Reviews-Frontend-Guide.md) · **[Meta Ads FE guide](./Meta-Ads-Frontend-Guide.md)**

This file is the **full customer API map** for everything implemented: OTP auth, profile, platforms, connect, channels, posts, Google reviews, GBP analytics. Backend may use Zernio or TapGro-own — **paths stay the same**.

---

## 0. Auth

Base: `/api/customer/v1/auth`

| Method | Path | Body | Notes |
|--------|------|------|-------|
| `POST` | `/auth/send-otp` | `{ "mobile": "9876543210" }` | Rate limited |
| `POST` | `/auth/verify-otp` | `{ mobile, otp, name?, businessName? }` | Returns `token`, `refreshToken` |
| `POST` | `/auth/refresh` | `{ "refreshToken": "…" }` | New access token |
| `POST` | `/auth/logout` | — | Invalidate refresh |
| `POST` | `/auth/logout-all` | — | All sessions |

**Header after login:** `Authorization: Bearer <token>`

Verify response shape:

```json
{
  "success": true,
  "token": "<access JWT>",
  "refreshToken": "<refresh>",
  "expiresIn": "7d",
  "data": {
    "isNewCustomer": true,
    "profileComplete": true,
    "customer": {
      "id": "…",
      "mobile": "9876543210",
      "name": "Priya",
      "businessName": "Glow Salon"
    }
  }
}
```

- `isNewCustomer: true` → collect name + business name.  
- `devOtp` only when `CUSTOMER_OTP_TEST_MODE=true` (never in production).

---

## 1. Feature checklist (customer)

| # | Feature | Status |
|---|---------|--------|
| 1 | OTP login / refresh / logout | Done |
| 2 | Me profile get / update | Done |
| 3 | Platforms list + my connections | Done |
| 4 | Connect Facebook / Instagram / Google | Done |
| 5 | Channel sync / test / disconnect | Done |
| 6 | Posts publish / schedule / draft / list / delete | Done |
| 7 | Media (presign Zernio / upload URL TapGro-own) | Done |
| 8 | Google reviews list / reply / delete reply | Done |
| 9 | GBP performance + search keywords | Done |
| 10 | Leads list / CRUD / notes | Done |
| 11 | Unified analytics (FB / IG / Google) | Done |
| 12 | Best times + recommendations | Done |
| 13 | Reviews summary + reply suggestions | Done |
| 14 | Analytics dashboard | Done |

---

## 2. Profile (me)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/me` | Current customer |
| `PUT` | `/me` | Update name, businessName, etc. |

---

## 3. Platforms & channels

### Platforms (with my connection state)
`GET /platforms`

```json
{
  "success": true,
  "data": [
    {
      "id": "…",
      "name": "Instagram",
      "slug": "instagram",
      "capabilities": ["publish", "analytics", "comments", "leads"],
      "connected": [
        {
          "id": "channelId",
          "username": "glow.salon",
          "displayName": "Glow Salon",
          "avatarUrl": "https://…",
          "status": "connected"
        }
      ],
      "needsReconnect": false
    }
  ]
}
```

Use `slug` in connect: `facebook` | `instagram` | `google_business` | `meta_ads` (admin-enabled only).

### My channels
`GET /channels?includeDisconnected=false`

### Sync health
`POST /channels/sync`

### Test channel
`POST /channels/:id/test`

```json
{ "mode": "health" }
```

```json
{
  "mode": "post",
  "content": "Test post ✅",
  "mediaUrl": "https://…/img.jpg",
  "mediaType": "image",
  "confirmPublish": true
}
```

### Disconnect
`DELETE /channels/:id`

---

## 4. Connect (OAuth) — same UX for Zernio & TapGro-own

### Start
`POST /channels/connect`

```json
{ "platform": "google_business" }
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

Backend auto-creates the customer’s social profile on first connect.

### Open authUrl
In-app browser / new tab → user logs in to Meta or Google → picks Page / location.

### Return URL
Admin-configured `customerRedirectUrl` with:

```
?social_connect=success|error&platform=&session=&channelId=&message=
```

### Poll (optional)
`GET /channels/connect/:session`

```json
{
  "success": true,
  "data": {
    "status": "connected",
    "platform": "instagram",
    "message": "…",
    "channel": { "id": "…" },
    "expiresAt": "…"
  }
}
```

Statuses: `pending` | `connected` | `failed`.

**FE flow:**

1. `POST /channels/connect`  
2. Open `authUrl`  
3. On app return → read query  
4. Poll session if needed  
5. `GET /channels` or `GET /platforms`

---

## 5. Posts

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/media/presign` | Zernio upload URL (400 in TapGro-own mode) |
| `POST` | `/posts` | Create / schedule / draft |
| `GET` | `/posts` | My posts (scoped to me) |
| `GET` | `/posts/:id` | One post |
| `DELETE` | `/posts/:id` | Delete / cancel |

### Media

**Zernio mode**

1. `POST /media/presign` `{ filename, contentType, size? }`  
2. `PUT` file to `uploadUrl`  
3. Use `publicUrl` in `mediaItems`

**TapGro-own mode**  
Use a public HTTPS image/video URL (e.g. from your upload API). Presign returns 400.

### Create post

```json
{
  "channelIds": ["665f1c0a9e2b5af0012ab34cd"],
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
  "channelIds": ["…"],
  "content": "Monday reminder",
  "publishNow": false,
  "scheduledFor": "2026-12-01T10:00:00+05:30"
}
```

Draft: `"isDraft": true`.

| Field | Notes |
|-------|--------|
| `channelIds` | Must be **my** channels (same profile) |
| `content` | Recommended always |
| `mediaItems` | Required for Instagram |
| `gbp` | Only applied to Google Business |

### List query
`channelId`, `status`, `page`, `limit`, `cursor`, `search`, `fromDate`, `toDate`

Statuses: `draft` | `scheduled` | `publishing` | `published` | `partial` | `failed` | `cancelled`

### Response (create)

```json
{
  "success": true,
  "message": "Post published",
  "data": {
    "_id": "…",
    "status": "published",
    "platforms": [
      {
        "platform": "googlebusiness",
        "accountId": "…",
        "status": "published",
        "platformPostUrl": "https://…"
      }
    ]
  }
}
```

Show per-platform `status` / `errorMessage` when partial.

---

## 6. Google reviews

Only for my `google_business` channel.

| Method | Path |
|--------|------|
| `GET` | `/channels/:id/reviews` |
| `GET` | `/channels/:id/reviews/:reviewId` |
| `POST` | `/channels/:id/reviews/:reviewId/reply` |
| `DELETE` | `/channels/:id/reviews/:reviewId/reply` |

List query: `pageSize` (max 50), `pageToken`, `locationId`

Reply:

```json
{ "comment": "Thank you for visiting — we loved having you!" }
```

List payload highlights:

```json
{
  "success": true,
  "data": {
    "averageRating": 4.6,
    "totalReviewCount": 128,
    "nextPageToken": "…",
    "reviews": [
      {
        "id": "AIe9_…",
        "rating": 5,
        "starRating": "FIVE",
        "comment": "Amazing facial!",
        "reviewer": { "displayName": "Priya S." },
        "reviewReply": null
      }
    ]
  }
}
```

**UI:** stars + count header · “Unanswered” when `reviewReply` is null · paginate with `nextPageToken`.

---

## 7. GBP analytics

| Method | Path |
|--------|------|
| `GET` | `/channels/:id/gbp/performance?fromDate=&toDate=&metrics=` |
| `GET` | `/channels/:id/gbp/search-keywords?startMonth=&endMonth=&pageToken=` |

- Dates: `YYYY-MM-DD`  
- Months: `YYYY-MM`  
- Metrics example: `CALL_CLICKS,WEBSITE_CLICKS,BUSINESS_DIRECTION_REQUESTS`

**UI:** cards for Calls / Directions / Website / Impressions + keyword table.

---

## 8. Analytics, recommendations & review helpers

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/channels/:id` | One of my channels |
| `GET` | `/channels/:id/analytics` | FB/IG insights or Google performance |
| `GET` | `/channels/:id/best-times` | Best times to post |
| `GET` | `/channels/:id/recommendations` | What to do next |
| `GET` | `/channels/:id/reviews/summary` | Stars + unanswered |
| `POST` | `/channels/:id/reviews/:reviewId/suggest-replies` | Reply templates for a review |
| `POST` | `/channels/:id/reviews/suggest-replies` | Templates from body rating/text |
| `GET` | `/analytics/dashboard` | My rollup (`fromDate`, `toDate`, `platform`) |

Query for analytics: `fromDate`, `toDate`, `metrics` (optional).

Suggest body (optional overrides):

```json
{
  "rating": 5,
  "reviewText": "Loved the facial!",
  "reviewerName": "Priya",
  "businessName": "Glow Salon"
}
```

Use `recommendations[].action` in the UI: `connect` | `test_health` | `open_reviews` | `compose_post` | `open_analytics`.

---

## 9. Leads

Base: `/api/customer/v1/leads` (see Swagger for full body)

| Method | Path |
|--------|------|
| `GET` | `/leads/summary` |
| `GET` | `/leads` |
| `GET` | `/leads/:id` |
| `POST` | `/leads` |
| `PUT` | `/leads/:id` |
| `POST` | `/leads/:id/notes` |
| `DELETE` | `/leads/:id` |

---

## 10. Suggested customer app screens

| Screen | APIs |
|--------|------|
| OTP login | `/auth/send-otp`, `/auth/verify-otp` |
| Home / Platforms | `GET /platforms` |
| Connect | `POST /channels/connect` → authUrl → return query |
| My channels | `GET /channels`, sync, test, disconnect |
| Composer | `POST /posts` (+ media) + `/best-times` |
| Calendar / posts | `GET /posts` |
| Reviews | list + summary + suggest-replies + reply |
| Insights | `/channels/:id/analytics`, GBP performance/keywords |
| Recommendations | `/channels/:id/recommendations` |
| Dashboard | `/analytics/dashboard` |
| Leads | `/leads…` |
| Profile | `GET/PUT /me` |

### Google + Meta path

```
Login → Connect Google / Facebook / Instagram
  → Recommendations hub
  → Reviews (summary + suggest reply)
  → Composer (best-times)
  → Analytics (unified)
```

---

## 11. Errors (common)

| Status | Meaning |
|--------|---------|
| 400 | Validation, disconnected channel, Instagram without media, wrong platform for reviews |
| 401 | Missing / expired customer JWT → refresh or re-login |
| 404 | Channel / post not mine or missing (connect first) |
| 402 / 502 | Upstream (Zernio / Meta / Google) — retry / support |

Always surface JSON `message` in the UI.

---

## 12. Dual flow note (FE)

Admin sets `socialProvider.flowMode` = `zernio` | `tapgro`.  
Customer app **does not** choose the flow. Same connect/posts/reviews endpoints work for both. See [Dual-Social-Flow-Frontend-Guide.md](./Dual-Social-Flow-Frontend-Guide.md).
