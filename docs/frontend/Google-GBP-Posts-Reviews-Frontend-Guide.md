# TapGro Marketing — Google GBP Posts, Reviews & Analytics

**Audience:** Customer app + Manager panel frontend teams  
**Related:** [Customer Social guide](./Customer-Social-Frontend-Guide.md) · [Manager Panel guide](./Manager-Panel-Frontend-Guide.md)

This doc covers the **remaining Google-first features** (after connect): posts (publish / schedule), reviews (list / reply), and GBP analytics. All calls go through TapGro; the browser never talks to Zernio or Google directly.

Backend provider is either Zernio or TapGro-own (`flowMode`) — see [Dual Social Flow](./Dual-Social-Flow-Frontend-Guide.md). API paths below are identical for both.

| Surface | Base | Auth |
|---------|------|------|
| Customer app | `/api/customer/v1` | `Authorization: Bearer <customer JWT>` |
| Manager panel | `/api/backend/v1/social` | `Authorization: Bearer <admin JWT>` + role permissions |

Swagger: `/swagger/customer` · `/swagger/backend`

---

## 1. Screens to build

| # | Screen | Customer | Manager |
|---|--------|----------|---------|
| 1 | Composer (publish / schedule) | ✓ | ✓ |
| 2 | Post calendar / list | ✓ | ✓ |
| 3 | Reviews inbox + reply | ✓ | ✓ |
| 4 | GBP insights (performance + keywords) | ✓ | ✓ |

**Prerequisite:** a connected `google_business` channel (`status=connected`). For Instagram / Facebook posts, use the same post APIs with those channel ids.

---

## 2. Media upload (before image posts)

### Customer
`POST /api/customer/v1/media/presign`

### Admin
`POST /api/backend/v1/social/media/presign`

```json
{ "filename": "weekend-offer.jpg", "contentType": "image/jpeg", "size": 240112 }
```

```json
{
  "success": true,
  "message": "PUT the file bytes to uploadUrl, then use publicUrl in mediaItems",
  "data": {
    "uploadUrl": "https://…presigned…",
    "publicUrl": "https://…/weekend-offer.jpg",
    "key": "…",
    "expiresIn": 3600
  }
}
```

**FE steps:**

1. Call presign.  
2. `PUT` raw file bytes to `uploadUrl` with the same `Content-Type`.  
3. Use `publicUrl` in `mediaItems[].url` when creating the post.

---

## 3. Create / schedule a post

### Customer
`POST /api/customer/v1/posts`

### Admin
`POST /api/backend/v1/social/posts`  
Permission: `create:channel`

```json
{
  "channelIds": ["665f1c0a9e2b5af0012ab34cd"],
  "content": "Weekend glow-up special — book now!",
  "publishNow": true,
  "mediaItems": [
    { "type": "image", "url": "https://…/weekend-offer.jpg" }
  ],
  "gbp": {
    "topicType": "STANDARD",
    "callToAction": {
      "type": "BOOK",
      "url": "https://tapgro.com/book"
    }
  }
}
```

| Field | Notes |
|-------|--------|
| `channelIds` | TapGro channel ids (same profile). Customer: must be **mine**. |
| `content` | Caption (required unless `mediaItems` only — still recommended). |
| `publishNow` | `true` = publish immediately (default when no `scheduledFor`). |
| `scheduledFor` | ISO 8601, e.g. `2026-12-01T10:00:00+05:30`. Use with `publishNow: false`. |
| `isDraft` | Save without publishing. |
| `mediaItems` | Optional for GBP/Facebook text posts; **required** for Instagram. |
| `gbp` | Only applied to `google_business` targets. |

### Schedule example

```json
{
  "channelIds": ["…"],
  "content": "Monday reminder: walk-ins welcome",
  "publishNow": false,
  "scheduledFor": "2026-12-01T10:00:00+05:30"
}
```

### GBP event / offer

```json
{
  "channelIds": ["…"],
  "content": "Launch party this Saturday",
  "publishNow": true,
  "gbp": {
    "topicType": "EVENT",
    "event": {
      "title": "Launch party",
      "schedule": {
        "startDate": { "year": 2026, "month": 12, "day": 6 },
        "endDate": { "year": 2026, "month": 12, "day": 6 },
        "startTime": { "hours": 18, "minutes": 0 },
        "endTime": { "hours": 21, "minutes": 0 }
      }
    }
  }
}
```

`topicType: "OFFER"` → send `gbp.offer` (Zernio offer object). See Swagger / Zernio docs for full offer fields.

### Response shape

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

Show per-platform status / `errorMessage` when a publish is partial.

---

## 4. List / get / delete posts

| Action | Customer | Admin |
|--------|----------|-------|
| List | `GET /posts?channelId=&status=&page=&limit=&cursor=&search=&fromDate=&toDate=` | `GET /social/posts?profileId=&channelId=&…` |
| Get | `GET /posts/:id` | `GET /social/posts/:id` |
| Delete | `DELETE /posts/:id` | `DELETE /social/posts/:id` |

- Customer list is always scoped to **my** profile (no `profileId`).  
- Admin must send `profileId` **or** `channelId`.  
- Useful statuses: `draft`, `scheduled`, `publishing`, `published`, `partial`, `failed`, `cancelled`.  
- Prefer `cursor` from `pagination.nextCursor` for deep paging.

**UI tip:** calendar view → filter `status=scheduled` + date range; “Failed” tab → `status=failed`.

---

## 5. Google reviews

Only for channels with `platform === "google_business"`.

| Action | Customer | Admin |
|--------|----------|-------|
| List | `GET /channels/:id/reviews` | `GET /social/channel/:id/reviews` |
| Get one | `GET /channels/:id/reviews/:reviewId` | `GET /social/channel/:id/reviews/:reviewId` |
| Reply | `POST /channels/:id/reviews/:reviewId/reply` | `POST /social/channel/:id/reviews/:reviewId/reply` |
| Delete reply | `DELETE /channels/:id/reviews/:reviewId/reply` | `DELETE /social/channel/:id/reviews/:reviewId/reply` |

Query (list): `pageSize` (max 50), `pageToken`, `locationId` (optional).

### Reply body

```json
{ "comment": "Thank you for visiting — we loved having you!" }
```

### List response (useful fields)

```json
{
  "success": true,
  "data": {
    "averageRating": 4.6,
    "totalReviewCount": 128,
    "nextPageToken": "…",
    "reviews": [
      {
        "id": "AIe9_BG…",
        "rating": 5,
        "starRating": "FIVE",
        "comment": "Amazing facial!",
        "createTime": "2026-11-01T…",
        "reviewer": { "displayName": "Priya S.", "profilePhotoUrl": "…" },
        "reviewReply": { "comment": "Thanks!", "updateTime": "…" }
      }
    ]
  }
}
```

**UI tips:**

- Header: average stars + total count.  
- Badge unanswered when `reviewReply` is null.  
- Reply composer → POST; “Remove reply” → DELETE.  
- Paginate with `nextPageToken`.

---

## 6. GBP analytics

| Action | Customer | Admin |
|--------|----------|-------|
| Performance | `GET /channels/:id/gbp/performance?fromDate=&toDate=&metrics=` | `GET /social/channel/:id/gbp/performance?…` |
| Search keywords | `GET /channels/:id/gbp/search-keywords?startMonth=&endMonth=&pageToken=` | `GET /social/channel/:id/gbp/search-keywords?…` |

- Dates: `fromDate` / `toDate` as `YYYY-MM-DD` (default ~last 30 days).  
- Months: `YYYY-MM`.  
- Common metrics (comma-separated `metrics` query):  
  `BUSINESS_IMPRESSIONS_DESKTOP_MAPS`, `BUSINESS_IMPRESSIONS_MOBILE_SEARCH`, `CALL_CLICKS`, `WEBSITE_CLICKS`, `BUSINESS_DIRECTION_REQUESTS`, `BUSINESS_CONVERSATIONS`.

**UI tip:** cards for Calls / Directions / Website / Impressions + a simple keyword table for SEO.

---

## 7. Permissions (manager panel)

| API | Permission |
|-----|------------|
| Create post / media presign | `create:channel` |
| List / get posts, reviews, analytics | `read:channel` |
| Reply / delete review reply | `update:channel` |
| Delete post | `delete:channel` |

Hide actions the role cannot use; still handle **403**.

---

## 8. Suggested customer app flow (Google first)

```
Connect Google (existing)
  → Reviews tab (list + reply)
  → Composer (text / image / CTA / schedule)
  → Insights (performance + keywords)
  → Later: Instagram / Facebook reuse same /posts APIs
```

---

## 9. Error handling (common)

| Status | Meaning |
|--------|---------|
| 400 | Validation / disconnected channel / wrong platform for reviews |
| 401 | Missing / expired JWT |
| 403 | Admin role missing permission |
| 404 | Channel / post / profile not found (or not yours) |
| 402 / 502 | Zernio billing / upstream — show “try again” + support |

Always surface `message` from the JSON body to the user.
