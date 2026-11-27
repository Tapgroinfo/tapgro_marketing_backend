# Dual social flow — Zernio vs TapGro-own

**Audience:** Manager panel + customer app frontend  
**Related:** [Manager Panel](./Manager-Panel-Frontend-Guide.md) · [Customer Social](./Customer-Social-Frontend-Guide.md) · [GBP Posts/Reviews](./Google-GBP-Posts-Reviews-Frontend-Guide.md)

TapGro can talk to Meta / Google in two ways. **Customer and admin social API paths stay the same.** Only Settings changes.

| Flow | Who calls Meta/Google | Configure |
|------|----------------------|-----------|
| **Zernio** (default) | Zernio API (`apiKey`) | Existing Zernio fields |
| **TapGro-own** | This backend → Meta Graph + Google Business APIs | Meta app + Google OAuth client |

---

## 1. Manager Settings UI

`GET/PUT /api/backend/v1/settings` → section `socialProvider`

### New / important fields

```json
{
  "socialProvider": {
    "enabled": true,
    "flowMode": "zernio",
    "apiKey": "********",
    "webhookSecret": "********",
    "panelRedirectUrl": "https://admin.tapgro.com/social/callback",
    "customerRedirectUrl": "https://app.tapgro.com/social",
    "brandName": "TapGro",
    "logoUrl": "https://…/logo.png",
    "meta": {
      "appId": "123456789012345",
      "appSecret": "********",
      "graphVersion": "v21.0"
    },
    "google": {
      "clientId": "….apps.googleusercontent.com",
      "clientSecret": "********",
      "redirectUri": ""
    }
  }
}
```

| Field | UI |
|-------|-----|
| `flowMode` | Radio: **Zernio** \| **TapGro own** |
| `meta.appId` / `meta.appSecret` | Shown when TapGro own (or always under “TapGro Meta”) |
| `meta.graphVersion` | Default `v21.0` |
| `google.clientId` / `google.clientSecret` | TapGro Google |
| `google.redirectUri` | Optional. Empty = `{APP_BASE_URL}/api/public/v1/social/connect/callback` |

Secrets return as `********`; omit or send `********` to keep.

**Test:** `POST /api/backend/v1/social/provider/test` — response includes `flowMode` and, for TapGro, `metaConfigured` / `googleConfigured`.

---

## 2. Credential checklist (TapGro-own)

### Meta (Facebook + Instagram)

1. Create a Meta Developer app with **Facebook Login** + Pages / Instagram Graph products.  
2. Valid OAuth redirect URI (exact):  
   `{APP_BASE_URL}/api/public/v1/social/connect/callback`  
3. Paste App ID + App Secret into settings.  
4. Platforms: `facebook`, `instagram` (Page with linked IG professional account).

### Google Business Profile

1. Google Cloud project → OAuth client (Web).  
2. Enable Business Profile APIs (Account Management, Business Information, My Business, Performance).  
3. Authorized redirect URI = same public callback (or set `google.redirectUri` to match).  
4. Paste Client ID + Client Secret.

Also set env `SOCIAL_TOKEN_ENCRYPTION_KEY` (long random) so channel tokens are encrypted at rest.

---

## 3. Same FE flows (unchanged URLs)

Connect, posts, reviews, analytics URLs are identical for customer and admin.

```
POST …/channels/connect { "platform": "google_business" }
  → { authUrl, session }
open authUrl → OAuth → browser hits public callback
  → redirect ?social_connect=success|error&platform=&channelId=&session=
```

Backend chooses Zernio vs Meta/Google from `flowMode`.

### TapGro-own platform limits

Supported: `facebook`, `instagram`, `google_business`.  
`meta_ads` and others → **400** under TapGro-own (use Zernio or switch mode).

### Media

- **Zernio:** `POST …/media/presign` then `mediaItems[].url`.  
- **TapGro-own:** use existing `POST /api/backend/v1/upload` (or any public HTTPS URL) in `mediaItems`. Presign returns 400 in TapGro mode.

---

## 4. Migration rules (show in panel help)

- Default remains **Zernio** — production unchanged until an admin switches.  
- Channels remember their own `flowMode`. Flipping the global switch does **not** migrate tokens.  
- Profiles created under Zernio cannot start TapGro connects (and vice versa). Create a new profile after switching, or switch back.  
- To move a salon: disconnect old channels → set `flowMode` → reconnect under the new flow.

---

## 5. Suggested Settings screen copy

**Flow mode**  
- *Zernio* — Connect and publish through Zernio (recommended if you already use a Zernio API key).  
- *TapGro own* — TapGro talks to Meta and Google with your own developer apps (Facebook, Instagram, Google Business).
