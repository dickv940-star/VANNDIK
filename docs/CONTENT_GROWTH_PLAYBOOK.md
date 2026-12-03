# VANNDIK Audience Growth Playbook

## Goal
Increase qualified discovery, article reads, repeat visits, and shares without changing the CMS publishing workflow or introducing paid services.

## Public discovery layer
- The header search opens a lightweight overlay and reads only published article/news records from the existing public CMS endpoint.
- Search matches title, excerpt, category, type, and tags; an empty query presents the newest published items.
- Search result URLs use the existing `/konten/?slug=` detail route.
- The homepage invites readers to opt in to browser push notifications. Subscription remains voluntary and uses the existing VAPID-backed push endpoint.

## Existing distribution foundation
The main branch already includes:
- RSS at `/feed.xml`
- News sitemap at `/news-sitemap.xml`
- Sitemap index at `/sitemap-index.xml`
- Browser push subscription and publication-triggered dispatch
- CMS publish approval and delivery logging

Social network auto-publishing is not assumed active until each network's official app, permissions, and account credentials are connected and tested. Never put social access tokens in browser code or public repository files.

## Editorial marketing workflow
For every new publication:
1. Use a clear, specific headline that matches the reader's search intent.
2. Write a useful excerpt that explains the reader benefit, not just a teaser.
3. Select one primary category and a small set of accurate topic tags.
4. Use an original or properly licensed landscape lead image with descriptive alt text.
5. Check canonical URL, social preview image, author, and publication/update dates.
6. After publishing, verify the public detail URL, RSS item, sitemap entry, and push delivery result.
7. Share a channel-adapted post with a direct article link; do not copy identical captions everywhere.

## Suggested channel cadence
- WhatsApp Channel / community: one concise announcement per strong publication; avoid repetitive flooding.
- Facebook Page: one context-rich post with a question that invites discussion.
- Instagram: carousel or short video that summarizes the story; article link in bio/story where available.
- Threads / X: one concise insight plus a follow-up with the source link.
- Telegram: headline, two-sentence summary, image, and direct link.
- Pinterest: evergreen explainers and visual guides rather than routine breaking-news posts.

## Measurement
Review weekly in GA4 and Search Console:
- Landing-page sessions and engaged sessions for article/news URLs
- Organic search clicks, impressions, CTR, and average position
- Returning users and traffic source/medium
- Shares and push opt-ins, where measurable
- Top articles by engaged visits, not page views alone

Use campaign-specific UTM parameters for social links, for example:
`?utm_source=whatsapp&utm_medium=social&utm_campaign=article_slug`

## Safety and cost boundaries
- No schema, CMS table, publishing endpoint, content slug, or existing API contract is changed by this marketing layer.
- No new paid API or third-party publishing provider is required.
- Browser push is opt-in and depends on valid production VAPID configuration.
- Google News, Discover, and search indexing are algorithmic; sitemap submission is not a ranking or inclusion guarantee.
- Social auto-publishing requires approved official APIs and authorized account connections.
