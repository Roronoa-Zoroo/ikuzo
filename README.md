<p align="center"><img alt="Ikuzo icon" height="96" src="apps/mobile/assets/brand/ikuzo-icon.svg" width="96" /></p>

# Ikuzo

**行くぞ, "let's go!"** Ikuzo is a free, open-source anime tracker for Android and iOS. It needs no account, has no ads and does no tracking.

It keeps your watch lists, counts down to every next episode, notifies you when one airs and helps you find what to watch next, using data from **AniList**, **MyAnimeList** and **AniDB**.

## Install

Download the newest `Ikuzo-v….apk` from [Releases](https://github.com/Roronoa-Zoroo/ikuzo/releases) on your Android phone, open it and allow installing from your browser when asked. Updates install over the version you have and keep your list. (The `x86_64` file is only for emulators and Chromebooks.)

These are test builds. Releases after v0.1.90 are signed with Ikuzo's own key, so on Android 9 and later nobody else's build can install as an update. To check a download, compare its certificate (`apksigner verify --min-sdk-version 28 --print-certs`) with this SHA-256 fingerprint: `17d900d0fadf5d8afdf4e5f844f5a877439612d84aee960157a5fd715be8f176`.

There is no iOS download yet; you can build it yourself, see [Development](#development).

## Features

- **Lists:** Watching, Plan to watch, On hold, Completed and Dropped, with +1 episode, scores, and sorting by rating, your score, title or date, either way round
- **Calendar:** your airing shows with live countdowns, plus the full weekly schedule
- **Episode notifications:** local reminders when new episodes air, with no server involved
- **Discover:** the current season, airing now, most popular, upcoming, top rated, top movies and a random pick
- **Search:** by title, or filtered by format, status, year and genre
- **Anime pages:** info, genres, synopsis, characters and voice actors, related shows, recommendations, reviews, community stats, opening and ending songs, and AniDB episode lists
- **Personal extras:** notes per episode, bookmarks, favourite shows and characters, "continue watching", and recommendations based on your list
- **Stats:** episodes watched, time spent, your score distribution and top genres
- **Backup:** export your library as JSON and restore it on another phone
- **Smooth and quick:** pages open from the card you tapped and from saved copies while the rest loads, and swipes and animations keep moving while data arrives

## Sync with MyAnimeList

In **Settings → Account** you can connect your MyAnimeList account. It then owns your list: Ikuzo shows it and edits it (status, progress, score).

- **Your phone already has a list?** You choose: upload the shows your account does not have, or use the account's list.
- **Your changes go out automatically:** +1, status, score and deletions are sent within a couple of seconds.
- **Offline:** changes wait in a queue and are sent when the connection is back, the app is opened again or you pull to refresh.
- **Expired sign-in:** Ikuzo renews the sign-in while you use it. MyAnimeList ends it when the app stays closed for about a month; changes then stay queued until you tap **Reconnect** on Home or in Settings. Nothing is lost.
- **Shows MyAnimeList does not have yet** (often just announced) stay on your phone, and are added to your account once it has them.
- **Changes made on the website** come in when the app starts, when you return to it after a while, or when you pull to refresh Home. That includes removals; if a sync would remove many shows at once, Ikuzo asks first.

Sign-in uses MyAnimeList's OAuth flow for apps (PKCE). No client secret is involved, and the token is kept in the Android Keystore or iOS Keychain. Sign-in needs a development or release build; Expo Go cannot open the `ikuzo://` sign-in link.

## Data sources

| Source | Used for |
| --- | --- |
| AniList (default) | Browsing and details, plus exact next-episode times for every show, including MyAnimeList entries matched by ID |
| MyAnimeList (official API) | Browsing and details, plus opening and ending songs for every show; AniList adds casts, reviews, scores and search filters |
| [ani.zip](https://api.ani.zip/mappings?anilist_id=21) | Episode titles, air dates and lengths, from AniDB and TheTVDB; AniList stands in when it does not answer |
| AniDB (optional) | The same directly from AniDB, with specials |
| [ARM](https://arm.haglund.dev) | Matching the same show across AniList, MyAnimeList and AniDB |

You choose AniList or MyAnimeList for browsing in the side menu. Neither needs an account. Your list lives on the phone (SQLite through TanStack DB). Connect a MyAnimeList account and it owns the list: Ikuzo shows it, and edits go straight to it (queued while offline). Removals wait 10 seconds so they can be undone, and notes, bookmarks and favourites stay on the phone and in backups.

### Enabling AniDB

AniDB requires every app to register a client and bans clients that send too many requests:

1. Register an "HTTP API" client at <https://anidb.net/software/add>.
2. Copy `apps/mobile/.env.example` to `apps/mobile/.env` and set `EXPO_PUBLIC_ANIDB_CLIENT` and `EXPO_PUBLIC_ANIDB_CLIENT_VERSION`.

Ikuzo then waits at least 2.5 seconds between AniDB requests and caches each show for 24 hours. AniDB's API only works over plain HTTP, so a config plugin allows unencrypted traffic to `api.anidb.net` and nowhere else.

## Repository layout

| Path | What it is |
| --- | --- |
| `apps/mobile` | Expo SDK 58 app (Expo Router, TanStack Query, TanStack DB) |
| `apps/web` | Astro 7 website |
| `packages/anime` | `@ikuzo/anime`: typed clients for MyAnimeList, AniList, ani.zip and AniDB that return the same data shapes, plus ID mapping, airing-time maths and the sync planner (with unit tests) |
| `packages/typescript-config` | Shared TypeScript config |

New to Expo or TanStack DB? [docs/learn.md](docs/learn.md) walks through how the app is built and why. [docs/motion.md](docs/motion.md) lists its animations.

## Development

You need **Node 24+** and **pnpm** (`corepack enable`).

```bash
pnpm install
pnpm --filter mobile start      # Expo dev server: press a for Android, i for iOS, w for web
pnpm --filter web dev           # website on http://localhost:4321/ikuzo
```

Notifications and other native modules need a [development build](https://docs.expo.dev/develop/development-builds/introduction/) (`pnpm --filter mobile exec expo run:android`) rather than Expo Go.

### Checks

```bash
pnpm check         # oxlint + oxfmt through Ultracite
pnpm fix           # auto-fix lint and formatting
pnpm check-types   # TypeScript (tsc and astro check)
pnpm test          # unit tests (vitest)
pnpm build         # builds the website
pnpm --filter mobile export   # bundles the Android app with Metro
```

Linting and formatting use [oxc](https://oxc.rs) (oxlint with type-aware rules, and oxfmt, which also formats `.astro` files) set up by [Ultracite](https://www.ultracite.ai). Lefthook runs the fixer and the type check before each commit, and the build before each push.

On GitHub, every change to the app is also built and run on an Android emulator, which opens every screen, plays the animations and fails on any error. Builds from `main` are published as releases.

## Contributing

Issues and pull requests are welcome. Run `pnpm fix`, `pnpm check-types` and `pnpm test` before you open a PR.

## License

Ikuzo is free software under the [GNU General Public License v3.0 or later](LICENSE). You can use, study, share and change it; versions you distribute must stay open under the same licence.

## Disclaimer

Ikuzo is an independent project and is not affiliated with AniList, MyAnimeList, AniDB or ani.zip. Anime titles and artwork belong to their respective owners.
