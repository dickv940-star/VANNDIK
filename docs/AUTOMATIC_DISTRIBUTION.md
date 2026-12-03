# VANNDIK Automatic Distribution

This change adds the first-party distribution foundation to the existing Cloudflare Pages + D1 CMS.

## Available after deployment and VAPID setup

- Web Push subscriptions are stored in the existing `CMS_DB` D1 database.
- The publish approval endpoint dispatches a push only after an article/news item is verified as published.
- Expired browser subscriptions (HTTP 404/410) are removed.
- `/feed.xml` exposes the latest published articles and news as RSS.
- `/news-sitemap.xml` exposes only news published in the previous two days and is referenced by `/sitemap-index.xml`.

## Required Cloudflare Pages production variables

Set these as production secrets/variables on the existing `vanndik` Pages project:

- `VAPID_PUBLIC_KEY` — base64url-encoded uncompressed P-256 public key (not secret).
- `VAPID_PRIVATE_KEY` — base64url-encoded P-256 private key (secret; never commit it).
- `VAPID_SUBJECT` — contact URI such as `mailto:admin@your-domain.example`.

Use one VAPID key pair consistently. If the pair is rotated, existing browser subscriptions must be resubscribed.

## Social channels

Social auto-publishing is not falsely marked as active. Facebook Pages, Instagram Professional, Threads, LinkedIn, Pinterest, TikTok, and YouTube each require a platform app, channel-specific permissions, and an authorized account/token. Those credentials must be connected in the VANNDIK admin environment before an adapter can publish. The public site must never receive social access tokens.

Recommended rollout:
1. Web Push + RSS + News sitemap.
2. Connect Meta (Facebook Page + Instagram Professional + Threads) and test one post.
3. Connect Telegram/LinkedIn/Pinterest as desired.
4. Add TikTok/YouTube publishing only after the platform grants the required publishing scopes/audit.

Google News is algorithmic discovery, not an API destination that accepts every published article. The news sitemap improves discovery signals but cannot guarantee inclusion or ranking.

## Endpoints

- `GET /api/push/config`
- `POST /api/push/subscribe`
- `POST /api/push/unsubscribe`
- `POST /api/push/dispatch` (CMS session required)
- `GET /api/push/stats`
- `GET /feed.xml`
- `GET /news-sitemap.xml`
