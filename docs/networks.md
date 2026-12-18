# Connecting networks

SudoHook posts through each network's official API. Four networks work as soon as your server runs. The others
only let an app post once it is registered, so whoever hosts SudoHook creates **their own developer app** on that
network (free, except X) and gives SudoHook its id and secret.

In the app, **Settings → Channels → Connect channel** shows grey cards for networks that aren't set up yet. Click one
to see exactly which settings are missing.

| Network | Developer app | Where it stays limited until the network reviews your app |
|---|---|---|
| Bluesky | none | — |
| Mastodon | none (SudoHook registers itself on each server) | — |
| Discord | none (a channel webhook) | — |
| Telegram | none (your own bot from BotFather) | — |
| YouTube | Google Cloud project | Uploads can stay **private** until Google's API audit; the consent screen says "unverified" |
| Instagram, Facebook, Threads | One Meta app | Only people with a role on the app (admins, testers) can connect until **App Review** |
| TikTok | TikTok for Developers app | Every post is **private ("only me")** until TikTok's audit |
| LinkedIn | LinkedIn developer app | Personal profile only; people reconnect every 60 days |
| Pinterest | Pinterest developer app | With **trial access**, Pins are visible only to their author |
| X | X developer app | Posting through X's API is **paid** |

## Before you start

- **Your address.** Every network sends people back to SudoHook after they log in. This is the **redirect URL** to
  paste in each developer app:

  ```
  https://YOUR-DOMAIN/connect/callback
  ```

  `YOUR-DOMAIN` is the address in `APP_URL`. Google also accepts `http://localhost:8787/connect/callback` for tests.
  Meta, TikTok, LinkedIn, Pinterest and X want **https**. Instagram, Facebook, Threads and TikTok photos also
  **download the files from your server**, so the server must be reachable from the internet over https.
- **Where the values go.** Self-hosted: in `.env`, then restart (`docker compose up -d`). On Cloudflare: public ids
  in the `vars` of `wrangler.jsonc`, secrets with `npx wrangler secret put NAME`, then `npm run deploy`.
- **Never** paste a secret into a chat, an issue or a commit.
- Dashboards change their menus often. If a button has a slightly different name, look for the same words nearby.

---

## Bluesky

Nothing to set up. Each person makes an **app password** in Bluesky (Settings → Privacy and security → App
passwords → Add) and pastes it in SudoHook. SudoHook logs in once and keeps only the session, encrypted.

## Mastodon

Nothing to set up. People type their server (for example `mastodon.social`), log in on their server's own page and
allow SudoHook. SudoHook registers itself on each server the first time.

## Discord

Nothing to set up. In Discord: Server settings → Integrations → Webhooks → New Webhook → pick the channel → Copy
Webhook URL, then paste it in SudoHook. Posts never ping @everyone.

## Telegram

Nothing to set up. In Telegram, open [@BotFather](https://t.me/BotFather), send `/newbot`, copy the token. Add the bot
to your channel as an administrator allowed to post messages. In SudoHook, type the channel name (`@mychannel`, or the
`-100…` number of a private channel) and paste the token.

---

## YouTube

Settings: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (the same pair also turns on "Continue with Google" sign-in).

1. Open the [Google Cloud console](https://console.cloud.google.com/projectcreate) and create a project (for example
   "SudoHook").
2. [Enable the YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) for it.
3. [Google Auth Platform → Branding / Audience](https://console.cloud.google.com/auth/overview): fill in the app name
   and your support email, choose **External**. While it says **Testing**, add your Google account under **Test
   users**. When you are ready, press **Publish app** (otherwise logins expire after 7 days).
4. **Data access → Add or remove scopes**, add:
   - `https://www.googleapis.com/auth/youtube.upload`
   - `https://www.googleapis.com/auth/youtube.readonly`
   - `https://www.googleapis.com/auth/youtube.force-ssl` (edit, comments, thumbnails)
5. [Clients → Create client](https://console.cloud.google.com/auth/clients/create): type **Web application**, name
   "SudoHook". Under **Authorized redirect URIs** add `https://YOUR-DOMAIN/connect/callback` and, for Google sign-in,
   `https://YOUR-DOMAIN/auth/callback/google`. Create.
6. Copy the **Client ID** and **Client secret** into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Limits: until Google verifies the app, people see an "unverified app" warning. Projects that haven't passed the
[YouTube API audit](https://support.google.com/youtube/contact/yt_api_form) may have uploads locked to **private**.
The default quota is about 6 uploads a day per project.

---

## Meta app (Instagram, Facebook, Threads)

One Meta app covers all three. Settings:

- Instagram: `META_APP_ID`, `META_APP_SECRET`, `INSTAGRAM_CONFIG_ID`
- Facebook Pages: `META_APP_ID`, `META_APP_SECRET`, `FACEBOOK_CONFIG_ID`
- Threads: `THREADS_APP_ID`, `THREADS_APP_SECRET`

Before you start: turn on two-step login on the Facebook account that will own the app. If that account gets locked,
the app goes with it. A [Meta business portfolio](https://business.facebook.com/) is needed for App Review later.

1. [developers.facebook.com/apps](https://developers.facebook.com/apps) → **Create app**. Name it, then add the use
   cases you need:
   - **Manage messaging & content on Instagram**
   - **Manage everything on your Page** (Facebook Pages)
   - **Access the Threads API**
2. **App settings → Basic**: copy the **App ID** to `META_APP_ID` and the **App secret** to `META_APP_SECRET`. Add your
   domain under **App domains**, plus a privacy policy URL (`https://YOUR-DOMAIN/privacy`) and terms URL
   (`https://YOUR-DOMAIN/terms`).

### Instagram

Works with **professional** Instagram accounts (Business or Creator; switching is free in the Instagram app).

1. In the app: **Facebook Login for Business → Configurations → Create configuration**. Name it "Instagram",
   login variation **General**, token type **User access token**, then pick the permissions:
   `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments`.
2. Copy the **Configuration ID** to `INSTAGRAM_CONFIG_ID`.
3. **Facebook Login for Business → Settings → Valid OAuth Redirect URIs**: add
   `https://YOUR-DOMAIN/connect/callback`.

Older apps that still have **Instagram API with Instagram login** can use `INSTAGRAM_APP_ID` and
`INSTAGRAM_APP_SECRET` from **Instagram → API setup with Instagram login** instead (same redirect URL there).

### Facebook

Facebook lets apps post to **Pages**, not personal profiles. Each Page becomes a channel.

1. **Facebook Login for Business → Configurations → Create configuration**, name it "Facebook Pages", token type
   **User access token**, permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`,
   `pages_manage_engagement`, `business_management`.
2. Copy the **Configuration ID** to `FACEBOOK_CONFIG_ID`. The redirect URL is the same as above.

### Threads

1. In the app, open the **Threads** use case → **Settings**. Copy the **Threads app ID** to `THREADS_APP_ID` and the
   **Threads app secret** to `THREADS_APP_SECRET`.
2. Add `https://YOUR-DOMAIN/connect/callback` to **Redirect callback URLs** (also fill the uninstall and delete
   callback fields with your domain).
3. Permissions: `threads_basic`, `threads_content_publish`, `threads_manage_replies`, `threads_delete`,
   `threads_manage_insights`.

**Until App Review:** only people with a role on the app can connect (**App roles → Roles**; Instagram and Threads
testers must accept the invite in their app settings). To let the public in, submit each permission for
[App Review](https://developers.facebook.com/docs/app-review) with a screen recording and complete business
verification. Meanwhile you can show these networks only to yourself: `WAITING_NETWORKS=instagram,facebook,threads`
and `TESTER_EMAILS=you@example.com`.

---

## TikTok

Settings: `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.

1. [developers.tiktok.com](https://developers.tiktok.com/) → **Manage apps → Connect an app**.
2. Fill in the app's icon, name, category, description, terms URL and privacy policy URL (your `/terms` and
   `/privacy` pages). Platform: **Web**, with your domain.
3. **Add products**: **Login Kit** (redirect URI `https://YOUR-DOMAIN/connect/callback`) and **Content Posting API**
   (turn on **Direct Post**).
4. Scopes: `user.info.basic`, `video.publish`, `video.upload`.
5. **URL properties**: verify your domain (TikTok gives a file or DNS record), so TikTok can download photos from it.
6. Copy the **Client key** and **Client secret**.

**Until TikTok audits the app**, every post goes out as **private ("only me")**, and only accounts you add as
target users in the sandbox can connect. Ask for the audit from the Content Posting API page when you are ready.

## LinkedIn

Settings: `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`. Posts to a person's own profile.

1. [linkedin.com/developers/apps/new](https://www.linkedin.com/developers/apps/new): name, a LinkedIn Page for your
   project (required, you can create one), logo, accept the terms.
2. **Products**: request **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn** (both are usually
   granted at once).
3. **Auth → Authorized redirect URLs**: add `https://YOUR-DOMAIN/connect/callback`. Scopes used: `openid`, `profile`,
   `w_member_social`.
4. Copy the **Client ID** and **Primary client secret**.

LinkedIn logins last 60 days; only approved partners get refresh tokens, so people reconnect every two months
(SudoHook tells them when).

## Pinterest

Settings: `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET`. Each board becomes a channel.

1. [developers.pinterest.com/apps](https://developers.pinterest.com/apps/) → **Connect app** (you need a Pinterest
   business account) and fill in the form.
2. **Redirect URIs**: add `https://YOUR-DOMAIN/connect/callback`. Scopes used: `boards:read`, `pins:read`,
   `pins:write`, `user_accounts:read`.
3. Copy the **App id** and **App secret key**.

With **trial access**, new Pins are visible only to their author. Ask Pinterest for **standard access** (with a short
video of the app) to publish publicly.

## X

Settings: `X_CLIENT_ID`, `X_CLIENT_SECRET`. X charges for posting through its API.

1. [developer.x.com](https://developer.x.com/en/portal/dashboard): sign up and choose an access level that includes
   posting.
2. In your project's app → **User authentication settings → Set up**: permissions **Read and write**, type **Web App,
   Automated App or Bot**, callback URI `https://YOUR-DOMAIN/connect/callback`, website `https://YOUR-DOMAIN`.
3. **Keys and tokens → OAuth 2.0 Client ID and Client Secret**: copy them. Scopes used: `tweet.read`, `tweet.write`,
   `users.read`, `media.write`, `offline.access`.

---

## Sign-in options

The sign-in page shows "Continue with Google" when `GOOGLE_CLIENT_ID` is set (add the redirect URI
`https://YOUR-DOMAIN/auth/callback/google`), and "Continue with Mastodon" always. Email sign-in codes need
`RESEND_API_KEY` ([resend.com](https://resend.com), with your domain verified) plus `MAIL_FROM`.
