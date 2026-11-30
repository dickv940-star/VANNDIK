# VANNDIK CMS — AI Publishing Assistant

## Product decision

VANNDIK is an owner-operated publishing CMS. The owner supplies all source material:
- News and article drafts
- Product affiliate URLs and product photos
- Cover images and other media

The AI is an assistant to the CMS operator, not an autonomous newsroom or virtual company.

## Editorial policy

- Publication mode: explicit admin approval required.
- AI content handling: enhance, not invent.
- Preserve facts, names, dates, figures, quotations, URLs, product specifications, prices, source attributions, and the original image asset.
- AI may improve language, structure, readability, metadata, slug, tags, and SEO.
- AI must not add unsupported claims or create news/articles/products from scratch.
- AI chat cannot publish. Publication is an explicit action in the relevant CMS workspace.
- New content is stored as draft. A draft cannot be changed to published or scheduled through the ordinary edit endpoint.
- Product publication requires affiliate/source verification.

## Intended workflow

1. Admin creates a News or Article draft and supplies the source text and cover image.
2. Admin saves the draft.
3. Admin may run **Optimalkan dengan AI** from the draft editor.
4. AI returns enhanced title, slug, excerpt, body, category, tags, and SEO metadata. The original image URL and affiliate/source links are preserved.
5. The enhanced result remains a draft.
6. Admin reviews the edited content and preview.
7. Admin explicitly selects **Setujui & tayangkan**.
8. CMS records the approval event and publishes the item.
9. Growth reporting uses connected Search Console / Analytics data and first-party click tracking where available.

For affiliate products, the owner supplies the Shopee link and product image. The catalog workflow verifies available metadata, prepares the product draft, and waits for explicit approval.

## Retired behavior

- Autonomous daily news/article generation
- Daily target queues that create content without owner-supplied material
- Multi-agent virtual-company delegation
- Publishing directly from AI chat

Legacy daily-production jobs should be paused. The scheduler remains only for operational recovery and already-approved scheduled work.

## Acceptance checks

- New CMS content always enters Draft.
- AI enhancement is only available for saved News and Article drafts.
- AI enhancement cannot publish.
- AI chat cannot publish or create new content from scratch.
- Affiliate approval uses the same explicit approval endpoint.
- Drafts shorter than the minimum content threshold cannot be published.
- Every publication records an audit event with the admin approval source.
- Failed or unavailable AI providers leave the original draft unchanged.
