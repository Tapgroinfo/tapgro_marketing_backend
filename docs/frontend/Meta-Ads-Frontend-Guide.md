# Meta Ads — Frontend guide (easy implement)

**For:** Customer app + Manager panel  
**Requires:** `socialProvider.flowMode = zernio` + Meta Ads channel connected  
**Swagger:** `/swagger/customer` · `/swagger/backend`

| Surface | Base |
|---------|------|
| Customer | `/api/customer/v1/ads` |
| Admin | `/api/backend/v1/social/ads` |

Same paths under each base. Always send `Authorization: Bearer <token>`.

---

## 1. Screens to build (minimal)

| # | Screen | What user does |
|---|--------|----------------|
| 1 | Connect Meta Ads | OAuth (existing social connect) |
| 2 | Boost / Create | Turn a post into an ad (or create campaign) |
| 3 | Ads list | See all ads + status |
| 4 | Ad detail | Review status + pause/activate |
| 5 | Ad analytics | Spend, clicks, impressions for one ad |
| 6 | Performance | Rank ads by spend/clicks/ROAS |
| 7 | Leads | Existing `/leads` for lead-gen forms |

---

## 2. Step 0 — Connect Meta Ads (already exists)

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
2. User finishes Meta Business Login  
3. Refresh channels → find `platform === "meta_ads"` → save `channelId`  
4. You also need Meta **`adAccountId`** like `act_123…` (from Meta Business / Zernio account UI — send it on create/boost)

---

## 3. Easiest create path — Boost a post

### A) Publish organic post first

Customer: `POST /api/customer/v1/posts`  
Admin: `POST /api/backend/v1/social/posts`

```json
{
  "channelIds": ["<facebook_or_instagram_channel_id>"],
  "content": "Weekend glow-up — book now!",
  "publishNow": true,
  "mediaItems": [{ "type": "image", "url": "https://…" }]
}
```

Save returned `data._id` as `postId`.

### B) Boost it

```http
POST /api/customer/v1/ads/boost
```

```json
{
  "channelId": "<meta_ads_channel_id>",
  "adAccountId": "act_1234567890",
  "name": "Weekend glow boost",
  "goal": "engagement",
  "postId": "<post_id_from_step_A>",
  "budgetAmount": 500,
  "budgetType": "daily"
}
```

| Field | Notes |
|-------|--------|
| `goal` | `engagement` \| `traffic` \| `awareness` \| `video_views` \| `lead_generation` \| `conversions` \| `app_promotion` |
| `budgetAmount` | Whole currency units (e.g. ₹500) |
| `platformPostId` | Use instead of `postId` if you only have FB/IG post id |

**UI after boost:** show “Submitted — Meta may review this ad” → poll review endpoint.

---

## 4. Create campaign (optional advanced)

```http
POST …/ads/campaigns
```

```json
{
  "channelId": "<meta_ads_channel_id>",
  "adAccountId": "act_1234567890",
  "name": "March leads",
  "goal": "lead_generation",
  "budgetAmount": 1000,
  "budgetType": "daily"
}
```

List / get / pause campaign:

| Action | Method + path |
|--------|----------------|
| List | `GET …/ads/campaigns?channelId=` |
| Get | `GET …/ads/campaigns/:campaignId?channelId=` |
| Pause/Activate | `PUT …/ads/campaigns/:campaignId/status?channelId=` body `{ "status": "paused" \| "active" }` |

---

## 5. List ads + open one

```http
GET …/ads?channelId=<meta_ads_channel_id>&adAccountId=act_…
```

Optional: `campaignId`, `fromDate`, `toDate`, `limit`

```http
GET …/ads/:adId?channelId=
```

Show: name, status, creative thumbnail, spend if present.

---

## 6. Review status (every ad)

```http
GET …/ads/:adId/review?channelId=
```

**FE mapping ideas:**

| Status (from Meta/Zernio) | UI badge |
|---------------------------|----------|
| pending / in_review | Yellow — “In review” |
| approved / active | Green — “Live” |
| rejected / disapproved | Red — show reason if present |
| paused | Grey |

Poll every 15–30s after create until not pending.

---

## 7. Analytics for every ad

```http
GET …/ads/:adId/analytics?channelId=&fromDate=2026-11-01&toDate=2026-11-30
```

Optional: `breakdowns=age,gender` (Meta).

**UI cards:** Spend · Impressions · Clicks · CTR · Leads / conversions (if in payload).

---

## 8. Rank ads (performance board)

```http
GET …/ads/performance?channelId=&fromDate=2026-11-01&toDate=2026-11-30&sortBy=spend&limit=20
```

`sortBy`: `spend` \| `impressions` \| `clicks` \| `conversions` \| `roas`

---

## 9. Pause / activate an ad

```http
PUT …/ads/:adId/status?channelId=
{ "status": "paused" }
```

or `"active"`.

---

## 10. Leads from lead ads (already live)

When goal is lead generation and forms are set up in Meta:

```http
GET /api/customer/v1/leads
GET /api/backend/v1/leads
```

Webhook fills leads automatically (Zernio `lead.received`).

---

## 11. Copy-paste FE flow

```
1. Connect meta_ads → save channelId + ask user for adAccountId (act_…)
2. Create organic post on FB/IG → save postId
3. POST /ads/boost { channelId, adAccountId, postId, name, goal, budgetAmount }
4. GET /ads/:adId/review until not pending
5. GET /ads/:adId/analytics for charts
6. GET /ads/performance for leaderboard
7. PUT /ads/:adId/status to pause
```

---

## 12. Errors to handle

| Status | Meaning |
|--------|---------|
| 400 | Missing `postId`, wrong channel, TapGro-own mode, disconnected |
| 401 | Re-login |
| 403 | Admin missing permission |
| 404 | Channel / ad not found (or not yours) |
| 402 / 502 | Zernio / Meta upstream |

Always show API `message` in a toast.

---

## 13. Admin vs customer

| | Customer | Admin |
|--|----------|-------|
| Base | `/api/customer/v1/ads` | `/api/backend/v1/social/ads` |
| Scope | Own profile only | Any channel (pass `channelId`) |
| Permissions | Customer JWT | `read:channel` / `create:channel` / `update:channel` |

Paths after the base are **identical** — share one API client with a `baseUrl` switch.
