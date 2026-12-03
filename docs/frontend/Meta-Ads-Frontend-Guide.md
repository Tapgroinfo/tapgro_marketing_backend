# Meta Ads — Frontend guide (easy implement)

**For:** Customer app + Manager panel  
**Dual flow:** Works with **Zernio** *and* **TapGro-own** (`socialProvider.flowMode`)  
**Swagger:** `/swagger/customer` · `/swagger/backend`

| Surface | Base |
|---------|------|
| Customer | `/api/customer/v1/ads` |
| Admin | `/api/backend/v1/social/ads` |

Same paths under each base. Always send `Authorization: Bearer <token>`.

FE does **not** choose Zernio vs TapGro — admin sets `flowMode` in settings. Same `/ads` URLs work for both; responses may include `source: "zernio" | "tapgro"`.

---

## 1. Screens to build (minimal)

| # | Screen | What user does |
|---|--------|----------------|
| 1 | Connect Meta Ads | OAuth |
| 2 | Boost / Create | Turn a post into an ad (or create campaign) |
| 3 | Ads list | See all ads + status |
| 4 | Ad detail | Review status + pause/activate |
| 5 | Ad analytics | Spend, clicks, impressions for one ad |
| 6 | Performance | Rank ads by spend |
| 7 | Leads | Existing `/leads` (lead forms; best with Zernio webhook) |

---

## 2. Settings (admin)

`PUT /api/backend/v1/settings`

```json
{
  "socialProvider": {
    "enabled": true,
    "flowMode": "zernio",
    "apiKey": "…",
    "meta": { "appId": "…", "appSecret": "…", "graphVersion": "v21.0" }
  }
}
```

| flowMode | Ads backend |
|----------|-------------|
| `zernio` | Zernio ads APIs (needs Zernio `apiKey`) |
| `tapgro` | TapGro → Meta Marketing API (needs `meta.appId` / `meta.appSecret`) |

For TapGro-own Meta app: enable **Ads Management**, add redirect  
`{APP_BASE_URL}/api/public/v1/social/connect/callback`.

---

## 3. Connect Meta Ads

**Customer**

```http
POST /api/customer/v1/channels/connect
{ "platform": "meta_ads" }
```

**Admin (for a customer)**

```http
POST /api/backend/v1/social/customers/:customerId/connect
{ "platform": "meta_ads" }
```

1. Open `authUrl`  
2. Finish OAuth  
3. Refresh channels → `platform === "meta_ads"` → save `channelId`  
4. Prefer `adAccountId` like `act_123…`  
   - TapGro-own: often stored on channel as `externalAccountId` after connect (still pass it if you have it)  
   - Zernio: pass from Meta Business / Zernio UI  

---

## 4. Easiest create — Boost a post

### A) Publish organic post

```http
POST /api/customer/v1/posts
```

```json
{
  "channelIds": ["<facebook_channel_id>"],
  "content": "Weekend glow-up — book now!",
  "publishNow": true,
  "mediaItems": [{ "type": "image", "url": "https://…" }]
}
```

### B) Boost

```http
POST /api/customer/v1/ads/boost
```

```json
{
  "channelId": "<meta_ads_channel_id>",
  "adAccountId": "act_1234567890",
  "name": "Weekend glow boost",
  "goal": "engagement",
  "postId": "<post_id>",
  "budgetAmount": 500,
  "budgetType": "daily"
}
```

Or send `platformPostId`: `"<pageId>_<postId>"` (required if TapGro local post has no FB id yet).

| Field | Notes |
|-------|--------|
| `goal` | `engagement` \| `traffic` \| `awareness` \| `video_views` \| `lead_generation` \| `conversions` \| `app_promotion` |
| `budgetAmount` | Whole currency units (e.g. ₹500) |

**After boost**

- TapGro-own: ad is created **PAUSED** → call status `active` when ready; Meta may still review.  
- Zernio: may enter review immediately — poll review endpoint.

---

## 5. Campaigns / ads / review / analytics

| Action | Call |
|--------|------|
| List campaigns | `GET …/ads/campaigns?channelId=&adAccountId=` |
| Create campaign | `POST …/ads/campaigns` |
| Get campaign | `GET …/ads/campaigns/:campaignId?channelId=` |
| Pause campaign | `PUT …/ads/campaigns/:id/status?channelId=` `{ "status":"paused"\|"active" }` |
| List ads | `GET …/ads?channelId=` |
| Get ad | `GET …/ads/:adId?channelId=` |
| Review | `GET …/ads/:adId/review?channelId=` |
| Analytics | `GET …/ads/:adId/analytics?channelId=&fromDate=&toDate=` |
| Performance | `GET …/ads/performance?channelId=&fromDate=&toDate=&sortBy=spend` |
| Pause ad | `PUT …/ads/:adId/status?channelId=` `{ "status":"paused"\|"active" }` |

### Review UI badges

| Status | Badge |
|--------|--------|
| PENDING_REVIEW / in_review | Yellow — In review |
| ACTIVE / approved | Green — Live |
| DISAPPROVED / rejected | Red — show reason |
| PAUSED | Grey |

---

## 6. Copy-paste FE flow

```
1. Admin sets flowMode (zernio or tapgro) + credentials
2. Connect meta_ads → channelId (+ adAccountId / externalAccountId)
3. POST /posts on Facebook Page → postId or platformPostId
4. POST /ads/boost
5. GET /ads/:adId/review (poll)
6. PUT /ads/:adId/status { "status": "active" }  // especially TapGro-own
7. GET /ads/:adId/analytics
8. GET /ads/performance
```

---

## 7. Errors

| Status | Meaning |
|--------|---------|
| 400 | Missing post id / adAccountId, disconnected, Meta app not configured |
| 401 | Re-login |
| 403 | Admin missing permission |
| 404 | Channel / ad not yours |
| 502 | Meta / Zernio upstream |

Show API `message` in a toast.

---

## 8. Admin vs customer

| | Customer | Admin |
|--|----------|-------|
| Base | `/api/customer/v1/ads` | `/api/backend/v1/social/ads` |
| Scope | Own profile | Any `channelId` |

Share one API client; only swap `baseUrl`.
