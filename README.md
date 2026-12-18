# SudoHook

SudoHook is a social media scheduler. You write a post once, pick the networks, and it goes out at the time you
chose. I made it because I post videos on several networks and wanted something like Buffer that I could shape
myself. It now runs at [sudohook.com](https://sudohook.com), and this repo is the full code so you can run your own.

I'm not a developer. I'm a creator and a design student. I decided what the app should do and designed every
screen, and the code was written by AI (Claude) following my directions, one feature at a time, with tests for each
one.

![Week calendar](docs/screenshots/calendar-week.jpg)

| Month | Comments | Phone |
|---|---|---|
| ![Month](docs/screenshots/calendar-month.jpg) | ![Comments](docs/screenshots/comments.jpg) | ![Phone](docs/screenshots/phone.jpg) |

| Home page | Connecting a network |
|---|---|
| ![Home](docs/screenshots/home.jpg) | ![Connect a channel](docs/screenshots/connect-networks.jpg) |

The screenshots use the demo workspace, a bakery I made up.

## What it does

It posts to Instagram, Facebook Pages, Threads, YouTube, TikTok, LinkedIn, Pinterest, X, Bluesky, Mastodon, Discord
and Telegram, through each network's official API.

The calendar has a week view with the posts as cards, plus hour, month and list views. You can drag a post to move
it. When you write a post, the composer checks each network's limits as you type (text length, number of photos,
video length, image ratio) so a post doesn't fail at the last minute. You can add a first comment, pick a video
cover and save ideas for later.

Each channel has its own posting times, so you can just add posts to the queue. After a post is out you can edit or
delete it on the network (when the network allows it), reuse it on other channels, and see likes and comments.
There's a page that shows which posts did best and can post them again. Comments from YouTube, Mastodon and Bluesky
come into one inbox where you can answer them.

You can invite people to a workspace as admin, editor or contributor. A contributor's posts wait for approval.

There's also a connector for AI assistants (MCP, at `/mcp`), so an assistant like Claude can draft and schedule
posts with the same rules and permissions as a person. YouTube is kept out of it on purpose.

It's in English and French, with a light and a dark theme, and it works on a phone.

## Running your own

There are two ways. Pick one.

### On your own computer or server, with Docker

```bash
git clone https://github.com/moadmaxe/sudohook.git
cd sudohook
cp .env.example .env
```

Open `.env` and fill in at least `APP_URL` and `SIGNUP_EMAILS` (put your own email there, it's who is allowed to
sign up). Then:

```bash
docker compose up -d
```

Go to `http://localhost:8787` and sign up with that email. Bluesky, Mastodon, Discord and Telegram work straight
away.

Everything is saved in the `data` folder: the database, the uploaded files, and the key that encrypts the network
logins. Back that folder up.

To use it from outside your machine, and for most networks, it needs a real domain with https. The simplest way I
know is [Caddy](https://caddyserver.com/):
`caddy reverse-proxy --from social.example.com --to localhost:8787`, then set `APP_URL=https://social.example.com`.

How it runs: the app was made for Cloudflare Workers. Cloudflare's runtime,
[workerd](https://github.com/cloudflare/workerd), is open source, so the Docker image runs that same runtime with
local storage. A small script in front of it publishes the due posts every minute and hides the runtime's internal
pages. Without Docker you can do the same with Node.js 20.12 or newer: `npm ci` then `npm run selfhost`.

### On Cloudflare (free plan)

This is how sudohook.com runs.

```bash
git clone https://github.com/moadmaxe/sudohook.git
cd sudohook
npm ci
npx wrangler login
npx wrangler d1 create sudohook
npx wrangler kv namespace create FILES
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" | npx wrangler secret put TOKEN_KEY
```

Put the two ids it gives you into `wrangler.jsonc`, along with `APP_URL` and `SIGNUP_EMAILS`, and add your domain
as a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/). Then run `npm run deploy`.

Files are stored in Workers KV, which gives 1 GB for free. If you need more, there's a comment in `wrangler.jsonc`
for R2, or you can use Backblaze B2 with `npm run storage:setup -- https://your-site`.

### For development

```bash
cp .dev.vars.example .dev.vars
npm ci
npm run dev          # http://localhost:8787, with a demo workspace and a practice network
npm test             # while the dev server is running
npm run typecheck
```

## Settings

On Docker they go in `.env`. On Cloudflare, normal values go in `vars` in `wrangler.jsonc` and secrets go through
`npx wrangler secret put NAME`.

| Setting | What it's for |
|---|---|
| `APP_URL` | Your public address. Used in links, emails and network logins. |
| `SIGNUP_EMAILS` | Who can sign up. A list of emails separated by commas, or `*` for anyone. Empty means nobody. |
| `TOKEN_KEY` | 64 hex characters, used to encrypt the network logins. Needed on Cloudflare. Docker creates one in `data/`. |
| `DEFAULT_PLAN` | `free`, `essentials` or `team`. On Docker it's `team` (the highest limits). |
| `RESEND_API_KEY`, `MAIL_FROM`, `CONTACT_EMAIL` | To send emails (sign-in codes, invitations) with [Resend](https://resend.com). |
| `WAITING_NETWORKS`, `HIDDEN_NETWORKS`, `TESTER_EMAILS` | To keep some networks for you only, for example while Meta reviews your app. |
| Network keys | See [docs/networks.md](docs/networks.md). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Only if you want to sell plans. Without them there's no billing. |
| `ADMIN_HOST`, `OWNER_EMAIL`, `ACCESS_AUD`, `ACCESS_TEAM` | An admin page on its own address, protected by [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/). Off unless you set all four. |

`public/legal.html`, `public/privacy.html` and `public/terms.html` are mine as examples. Change them before you open
your site to other people.

## Connecting networks

Bluesky, Mastodon, Discord and Telegram don't need anything. For the other ones, whoever runs the server has to
create a developer app on that network (it's free, except X) and add its id and secret to the settings. Each copy
uses its own apps. Nothing goes through sudohook.com.

[docs/networks.md](docs/networks.md) explains each network step by step: where to click, the redirect address to
paste, which permissions to ask for, and what stays limited until the network reviews your app. For example, TikTok
keeps posts private until its audit, and YouTube can keep uploads private until Google checks your project.

In the app, the networks that aren't set up yet appear in grey. Click one to see what's missing.

## How the code is organised

- `src/worker/`: the server, written in TypeScript with [Hono](https://hono.dev). Each network has its own file in
  `src/worker/networks/`.
- `migrations/`: the database (D1, which is SQLite), in plain SQL.
- `public/`: the interface, plain JavaScript, no build step. The network rules in `public/rules.js` are used by
  both the browser and the server.
- `test/`: tests for every network against fake answers, and tests that run against the dev server.

## Supporting me

I'm in my third year of a bachelor's degree, and I pay for my studies myself. I build SudoHook on my free time
because I like it and because I think it can help other creators. It's free and it will stay free. If it's useful
to you and you can spare a little, you can buy me a coffee on [Ko-fi](https://ko-fi.com/elmendili). It really helps
me get to the end of my degree. A star on the repo or sharing it also helps a lot. Thank you!

## Credits

Network logos come from [Simple Icons](https://simpleicons.org) (CC0), except LinkedIn from
[Font Awesome Free](https://fontawesome.com) (CC BY 4.0) and OpenAI from
[Lobe Icons](https://github.com/lobehub/lobe-icons) (MIT). They belong to their companies and are only there to show
which network is which. The photos on the home page are from [Unsplash](https://unsplash.com). The demo pictures were
made for this project. The font is [Figtree](https://fonts.google.com/specimen/Figtree) (OFL).

## License

MIT, see [LICENSE](LICENSE). You can use it, change it, host it, and sell it if you want.

---

## En français

SudoHook est un outil pour programmer ses publications sur les réseaux sociaux. On écrit un post une fois, on choisit
les réseaux, et il part à l'heure prévue. Je l'ai fait parce que je publie des vidéos sur plusieurs réseaux et que je
voulais un outil comme Buffer que je pouvais faire à ma façon. Il tourne sur [sudohook.com](https://sudohook.com),
et ce dépôt contient tout le code pour installer le vôtre.

Je ne suis pas développeur. Je suis créateur de contenu et étudiant en création numérique. J'ai décidé ce que
l'application devait faire et dessiné chaque écran, et le code a été écrit par une IA (Claude) en suivant mes
indications, fonctionnalité par fonctionnalité, avec des tests pour chacune.

Pour l'installer chez vous avec Docker : copiez `.env.example` en `.env`, mettez votre adresse dans `APP_URL` et
votre e-mail dans `SIGNUP_EMAILS`, lancez `docker compose up -d`, puis ouvrez `http://localhost:8787`. Bluesky,
Mastodon, Discord et Telegram marchent tout de suite. Pour les autres réseaux, il faut créer sa propre app
développeur sur chacun : le guide est dans [docs/networks.md](docs/networks.md) (en anglais).

Licence MIT : vous pouvez l'utiliser, le modifier, l'héberger et le vendre.

Je suis en Bachelor 3 et je paie mes études moi-même. Je fais SudoHook sur mon temps libre, parce que ça me plaît et
parce que ça peut aider d'autres créateurs. Il est gratuit et le restera. S'il vous est utile et que vous pouvez
donner un petit quelque chose, vous pouvez me soutenir sur [Ko-fi](https://ko-fi.com/elmendili). Ça m'aide vraiment
à finir mes études. Une étoile sur le dépôt ou un partage, ça aide aussi. Merci !
