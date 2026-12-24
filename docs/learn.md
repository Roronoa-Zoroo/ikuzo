# How Ikuzo is built

A tour of the mobile app for someone learning Expo and TanStack DB. Each section says what the pattern is, why the app uses it, and which file to read. The app is in `apps/mobile`.

Official docs to keep open: [Expo](https://docs.expo.dev) (use the page for the SDK version in `package.json`, currently 58), [TanStack DB](https://tanstack.com/db/latest/docs/overview) and [TanStack Query](https://tanstack.com/query/latest).

## Expo

### One config file, no native folders

`app.config.ts` is the whole native setup. There is no `android/` or `ios/` folder in the repository: Expo generates them when it builds (`expo prebuild`, which CI runs). Native settings are changed with **config plugins**, the `plugins` array in that file. `plugins/with-anidb-cleartext.ts` is a small plugin written for this app; read it to see what one looks like.

Install packages with `npx expo install <name>`, not `pnpm add`: it picks the version that matches the SDK. `npx expo-doctor` checks the project for mismatches.

### Screens are files

Expo Router turns files in `src/app` into screens.

| File                      | What it is                                                              |
| ------------------------- | ----------------------------------------------------------------------- |
| `_layout.tsx`             | The root: providers and the stack every screen is pushed onto           |
| `(tabs)/_layout.tsx`      | The bottom tab bar. The brackets group files without adding to the URL  |
| `(tabs)/index.tsx`        | Home, the first tab                                                     |
| `anime/[source]/[id].tsx` | A show page. `[source]` and `[id]` are read with `useLocalSearchParams` |
| `+native-intent.tsx`      | Rewrites incoming links (the sign-in redirect) before routing           |

Everything that is not a screen lives outside `src/app`, in `src/components` and `src/lib`. `experiments.typedRoutes` in the config makes `router.push` reject paths that do not exist.

### Different code per platform

A file named `kv.web.ts` replaces `kv.ts` in the web build. The app uses this for storage (`kv`, `persistence`, `secrets`), so screens never check which platform they are on.

### Keeping the screen smooth

The app has two threads that matter. JavaScript runs your components; the UI thread draws and handles touches. Animation stutters when JavaScript is busy, unless the animation runs on the UI thread.

- **Animations use Reanimated** (`useSharedValue`, `useAnimatedStyle`, `withTiming`). They run on the UI thread. See the heart in `components/poster-tile.tsx` for the smallest example, `lib/flight.ts` for a poster flying from a card to its page, and `app/anime/[source]/[id].tsx` for the collapsing header. Timings are in `lib/motion.ts`, and [motion.md](motion.md) lists every animation. Gestures run there too: swiping between tabs (`lib/use-tab-swipe.ts`) uses Gesture Handler's `usePanGesture`, whose callbacks are worklets.
- **Long lists use FlashList** (`components/row-list.tsx`). It reuses a screenful of rows instead of creating one per item. Because rows are reused, a row must not animate when it mounts and must reset anything it remembers about the previous item (`components/progress-bar.tsx`).
- **Screens you cannot see are paused.** `activityEnabled` on the stack and the tabs (`_layout.tsx` files) wraps each screen in React's `<Activity>`. A hidden screen stays drawn (so going back never flashes) but its effects and updates stop: Calendar's countdowns do not tick while you are on Home. Tabs pause as soon as you leave them; a stack screen pauses once two screens cover it, so the one right underneath is ready for the back animation. (Older guides use `freezeOnBlur`; Expo Router 58 ignores it.)
- **Preload what comes next, cheaply.** Three kinds, each free of wasted network requests:
  - Other tabs are drawn in the background after Home settles (`router.prefetch` in `app/(tabs)/_layout.tsx`). Being paused, they fetch nothing until opened.
  - Touching a show's card reads its saved page from disk (`loadSavedAnime` in `lib/queries.ts`), so it opens complete on the first frame. It never goes to the network: a finger landing on a card also starts every scroll.
  - Pull to refresh on Home stores the pages it downloads (`saveAnimePages`), so those shows open complete right after.
  - `animeQuery` uses TanStack Query's `queryOptions` so the screen and these helpers share one key and fetch function.
- **Heavy parts wait for the transition.** `lib/use-after-transition.ts` lets the show page draw its carousels after it has finished sliding in, and search opens the keyboard only then (opening it mid-slide resizes the window and stutters).
- **Animate leaving as well as arriving.** Show-page tabs use Reanimated's `entering` and `exiting` together, so the old page slides out while the new one slides in, continuing from where your finger let go. See `pageEntering`/`pageExiting` in `app/anime/[source]/[id].tsx`.
- **Show something at once.** A show page draws immediately from the card that was tapped (`placeholderData` in `lib/queries.ts`) and uses grey placeholders (`components/skeleton.tsx`) for what is still loading, so the layout does not jump. All placeholders share one pulse (`makeMutable`), so ones that appear at different moments still pulse in step.
- **Images use `expo-image`** with a `recyclingKey` in lists and `cachePolicy="memory-disk"`.
- **One text style, one button.** Google Sans has much room above and below its letters, and Android adds all of it to a text unless `includeFontPadding` is off; `TEXT_BASE` in `lib/theme.ts` does that, so use `AppText` or spread it into text fields. The web preview does not show the difference. Buttons with a label are `components/button.tsx`.
- **Readable and easy to hit.** Text needs a contrast of 4.5 to its background: white goes on `colors.primary`, not on the lighter `colors.accent`. Everything you tap is about 48 dp tall, with `hitSlop` where it looks smaller.
- **The React Compiler is on** (`experiments.reactCompiler`). It memoizes components for you, so you rarely need `memo` or `useCallback`; the `useMemo` calls in the code are for real work such as sorting the library. One trap: inside a Reanimated worklet (`useAnimatedStyle`), do not write inline callbacks such as `array.map(() => …)`. The compiler moves them out of the worklet and the app crashes. `components/tab-strip.tsx` has the comment.
- **Safe areas.** Android draws under the status and navigation bars. Top insets are applied in `components/header.tsx`; the bottom inset once, in the root layout.

### Things Hermes does not have

Hermes, the JavaScript engine on phones, lacks a few browser features. `src/polyfills.ts` adds the two this app needs (`Array.prototype.toSorted` and Web Crypto, which TanStack DB uses for ids) and is imported first in `index.ts`. Code that works on web and crashes on a phone at launch is usually this.

## Data

Two kinds of data, two libraries.

| Data | Lives | Library | File |
| --- | --- | --- | --- |
| Your list, bookmarks, favourites, notes, settings | On the phone | TanStack DB | `lib/db.ts`, `lib/store.ts` |
| Show pages, search, schedules | On AniList / MyAnimeList | TanStack Query | `lib/queries.ts` |
| The MyAnimeList account and the queue of changes to send | On the phone | zustand | `lib/account.ts` |

### TanStack DB: collections

A **collection** is a typed table held in memory. `lib/db.ts` creates one per kind of row, and `lib/persistence.ts` saves them to SQLite through TanStack DB's Expo adapter. They are loaded once at startup (`whenLibraryReady`), behind the splash screen.

### TanStack DB: reading

Components read with `useLiveQuery`, which re-renders them when the result changes. `lib/store.ts` wraps every read in a small hook (`useEntries`, `useEntry`, `useBookmarks`…) so screens never write queries themselves. Three rules, each visible in that file:

1. **A whole collection: pass the collection.** `useLiveQuery(entriesCollection)` subscribes to the collection itself and costs nothing to start.
2. **A query several screens need: create it once.** `createLiveQueryCollection(…)` at module level, then `useLiveQuery(thatCollection)`. Two components that each write the same query inline each get their own copy of the result and both pay to compute it.
3. **Inline queries stay narrow.** One show's entry, one show's notes. Run them once per screen and pass the result down as props (the show page does this with `entry` and `bookmarked`).

Why this matters, measured on this app with 1,250 shows: starting an inline query over the whole library took about 40 ms on a desktop, and five screens each did it. A narrow query takes about 1 ms.

### TanStack DB: writing

All writes go through the `library` object at the bottom of `lib/store.ts` (`library.save`, `library.update`, `library.remove`…). A write changes memory immediately, so the screen updates at once, and reaches the disk a moment later.

- `afterWrite` waits for the disk (`transaction.when("settled")`) before telling the sync engine, so a write that fails is never sent to your account.
- Changing many rows is one call (`collection.update([keys], …)`), so screens update once. See `applyPull` and `refreshSnapshots`.
- Several collections change together in one transaction in `lib/backup.ts` (`createTransaction`).
- Rows returned by TanStack DB carry extra `$…` fields. `stripVirtual` removes them before a row is written back or exported.
- `schemaVersion` in `lib/persistence.ts` must stay at 1; new fields are added as optional.

### TanStack Query: remote data

`lib/queries.ts` has one hook per request. Things worth copying:

- `staleTime` decides how long data is used before asking again; show pages use anYme's rule (an hour for upcoming shows, two weeks for old finished ones).
- A **persister** saves each show page to storage, so pages open offline. They have a database of their own (`lib/pages.ts`), which keeps the pages used last, up to about 50 MB. Android's cloud backup leaves it out (`plugins/with-backup-rules.ts`): above 25 MB Android stops backing up the app, list included.
- `onlineManager` (set up in `lib/connection.ts` with expo-network) knows when the connection is back, so pages that failed load by themselves. Without one, requests give up after 2 seconds instead of 8, so a page soon says so.
- The `signal` a query function gets is passed on for searches and the parts of a show page. When nobody waits for the answer any more, the request is dropped before it is sent.
- `networkMode: "offlineFirst"` shows saved data straight away.
- `shouldRetry` does not retry requests the server refused.

AniList allows about 30 requests a minute, so requests take turns (`createRateLimiter` in `packages/anime/src/http.ts`). The page you open goes first and background work last. Lists asked for at the same moment, such as Discover's six rows, go out as one request (`gatherList` in `anilist.ts`), and so do the shows Home refreshes.

### Local first, then online: search

`src/app/search.tsx` mixes both kinds of data in one list, the way anYme did:

- **Your shows** are filtered on every key press. The library is already in memory (`useEntries`, `useBookmarks`), so this is a plain function (`findMine`) with no debounce and no loading state. Ranking lives in `@ikuzo/anime/title-match` with unit tests.
- **From AniList** (or MyAnimeList) results use `useSearch` (an infinite TanStack query) with the text debounced by 400 ms, and only from 3 letters unless you press the search key. The query key holds the text, so going back to an earlier search shows its cached results at once.
- Both go into one FlashList as typed items (`heading`, `mine`, `online`, `notice`), with `getItemType` so a heading row is never recycled into a show row. Shows already listed under Your shows are not repeated below.

### Sync

`lib/sync.ts` sends your changes to a connected MyAnimeList account and pulls its list. The decisions (what a pull changes, what gets uploaded) are pure functions in `packages/anime/src/account-sync.ts` and `sync-queue.ts`, with unit tests beside them. Keeping them free of storage and network code is what makes them testable. `lib/sync.test.ts` tests the engine around them, with the storage and MyAnimeList replaced.

The queue is saved to the phone after every change, but not after every show sent (`lib/account-storage.ts`): uploading a list of 1,000 shows would otherwise write the whole queue 1,000 times.

Versions up to v0.1.74 could connect AniList too. `migrate` in `lib/account.ts` turns what they saved into the current shape; it runs once, because the saved `version` is then 1.

## Checks

```bash
pnpm check                      # lint and format
pnpm check-types                # TypeScript
pnpm test                       # unit tests
pnpm --filter mobile export     # bundle the app the way a release build does
cd apps/mobile && npx expo-doctor
```

CI (`.github/workflows/android-apk.yml`) runs these, builds one APK per CPU architecture (`apps/mobile/plugins/with-abi-splits.ts`), signs them with Ikuzo's own key (`.github/scripts/sign-apks.sh`; the key is in the repository's Actions secrets, so a fork needs its own key and fingerprint), launches the x86_64 one on an emulator and fails if it crashes. It then plays the animations and records them, with frame times (see [motion.md](motion.md)).
