# VANNDIK Music Video Studio — YouTube OAuth setup

This module uses the official YouTube Data API v3. OAuth tokens are encrypted with AES-GCM before being stored in the existing VANNDIK D1 database. Video uploads use resumable upload sessions and 8 MiB chunks. No Google client secret or access token is exposed to the browser.

## 1. Enable the Google API
1. Open the Google Cloud project intended for VANNDIK.
2. Enable **YouTube Data API v3**.
3. Configure the OAuth consent screen and add the scope `https://www.googleapis.com/auth/youtube.upload` under Data Access. During testing, add the Google account that owns the YouTube channel as a test user.
4. Use the existing VANNDIK Google OAuth Web application client if available (the same client used for Google Drive). You do not need to create a second client unless you prefer a separate one.
5. Add this exact Authorized redirect URI to that OAuth client:
   `https://vanndik.pages.dev/api/cms/youtube/callback`
6. The studio reuses the existing `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET` Cloudflare secrets automatically. If you use a separate client, set `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` as Cloudflare secrets instead. Never commit credentials to GitHub or paste them into source files.

For an app left in External / Testing mode, Google may expire refresh tokens after seven days for non-basic scopes. Publish/verify the OAuth app as required by Google's current policies before relying on long-lived channel access.

## 2. Add Cloudflare Pages production variables
Open **Cloudflare Dashboard → Workers & Pages → vanndik → Settings → Variables and Secrets → Production**.

| Variable | Type | Value |
|---|---|---|
| `YOUTUBE_TOKEN_ENCRYPTION_KEY` | Secret (recommended, optional) | A new random secret of at least 32 characters. If omitted, VANNDIK derives a separate YouTube key from the existing `GOOGLE_DRIVE_TOKEN_KEY` secret using a domain-separated derivation. |
| `YOUTUBE_REDIRECT_URI` | Plain text (optional) | `https://vanndik.pages.dev/api/cms/youtube/callback` |
| `YOUTUBE_CLIENT_ID` | Secret (optional) | Only if using a separate YouTube OAuth client |
| `YOUTUBE_CLIENT_SECRET` | Secret (optional) | Only if using a separate YouTube OAuth client |

If reusing the existing Drive OAuth client, no new Cloudflare secret is strictly required when `GOOGLE_DRIVE_TOKEN_KEY` already exists; VANNDIK derives a separate encryption key for YouTube. A dedicated `YOUTUBE_TOKEN_ENCRYPTION_KEY` is recommended for independent key rotation. Save and redeploy after changing any variables. Never reuse the Google client secret as the token-encryption key.

## 3. Connect the channel
1. Sign in to VANNDIK CMS as administrator.
2. Open **Music Video Studio**.
3. Click **Hubungkan akun YouTube** and sign in to the channel-owning Google account.
4. Approve the `youtube.upload` permission.
5. Return to the studio; the status should show that the account is connected.

## 4. Upload
1. Render a video, convert it to MP4/H.264, and play the MP4 preview.
2. Complete the music, lyrics, and background rights checklist. Add license evidence when any asset is licensed.
3. Set the title, description, and visibility.
4. Click **Unggah ke YouTube setelah preview** and confirm the manual upload prompt.

The rights checklist records the administrator's declaration; it is not a Content ID scan, legal review, or guarantee of monetization. YouTube may still claim, block, age-restrict, or reject content.

## Cost and data handling
- No paid API, paid encoder, or Cloudflare upgrade is required by this integration.
- FFmpeg WebAssembly is downloaded by the browser from jsDelivr on first MP4 conversion (large download; browser CPU/RAM are used).
- OAuth tokens and resumable upload URLs are encrypted before storage in D1.
- Audio/video files are processed in the browser and uploaded to YouTube only after the administrator confirms.