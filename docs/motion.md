# Motion

Ikuzo's animations are based on the original anYme app. Where anYme's timing made a React Native app feel slow to respond, Ikuzo uses a shorter one; the table says where. The numbers below were read from anYme's public APK (its animation resources and how its screens use them) and rebuilt from scratch with React Native Reanimated: no code or assets were copied, only the feel.

| Interaction | anYme source | Ikuzo |
| --- | --- | --- |
| Switching bottom tabs | `xfade_in`/`xfade_out`, 400 ms alpha | Tabs cross-fade over 180 ms |
| Top tabs (lists, days, anime page) | `ViewPager` + `TabLayout`, indicator 250–300 ms | Swipeable pages, the same everywhere (`lib/use-tab-swipe.ts`). Pages and underline follow the finger, then settle with a spring that starts at the finger's speed. A flick or a fifth of the screen is enough; flicking back cancels. A tapped tab slides in over 250 ms |
| Anime page header | `CollapsingToolbarLayout`, parallax image, gradient scrim, `exitUntilCollapsed` | Banner scrolls at half speed and fades, title bar fades in |
| Bars sliding in | `slide_in_from_*`, 700 ms, overshoot (tension 0.8) | Same curve, `Easing.out(Easing.back(0.8))`: 300 ms for the update sheet, 320 ms for the confirmation bar. A new message takes over a bar that is already showing instead of sliding it in again |
| Bars sliding out | `slide_out_to_bottom`, 500 ms, anticipate (tension 0.8) | Same curve, `Easing.back(0.8)`: 200 ms for the sheet, 240 ms for the bar |
| Side menu and options | `MaterialDrawer` (DrawerLayout slide + scrim) | Slides in from the side over 250 ms and out over 180 ms; the scrim fades with it |
| Lists | `RecyclerView` default item animator: 120 ms fades, 250 ms moves | No row animation: rows are recycled, so a mount animation would replay while scrolling |
| Cards and buttons | Material ripple, card press 120 ms | Buttons: native ripple. Cards light up and shrink by 1–2 % (120 ms) |
| Opening a show from a card | None | The poster and title fly from the card to their places on the page (320 ms) while the page fades in, and fly back when you close it (`lib/flight.ts`). Without a card (a notification, a link) Android's own transition plays |
| Full-screen poster |  | Pinch or double-tap to zoom; the picture eases back (250 ms) if it is dragged past its own edge |
| Favourite heart | `MaterialFavoriteButton`, 300 ms bounce | 300 ms bounce |
| Speed dial items | 150 ms in / 200 ms out, scale 0.5 to 1, rise 30 % | Not used yet |

The tokens live in `apps/mobile/src/lib/motion.ts`. Every animation is skipped when the system "Remove animations" setting is on (Reanimated's `ReduceMotion.System`).

## Keeping it smooth

- Animations and gestures run on the UI thread, so they keep moving while JavaScript loads data.
- Whatever is heavy waits for the movement to finish: a show's carousels wait for the page to slide in, and a long episode list draws one screenful first and the rest after its tab has arrived. The tabs beside the shown one are drawn in advance, so a swipe never waits for the next page.
- Whether a drag is a swipe or a scroll is decided by its angle alone. Thumbs move in arcs: with a fixed distance to cross, tilted and quick swipes get lost. A finger that stops and then moves on, without letting go, starts afresh: a scroll can become a swipe.
- `.github/scripts/android-swipes.py` counts how many tilted, short, quick and repeated swipes change the tab, on Home, Calendar and a show's page. The build fails when they get lost.
- `.github/scripts/android-motion.sh` plays the animations on the CI emulator, writes how long each frame took (`motion.txt`) and records the screen (`motion.mp4`). Both are in the build's `test-motion` artifact. The emulator has no real graphics chip, so compare the numbers between builds, not with a phone.
- While tabs are swiped, Android slides a picture of each page instead of drawing its rows again for every frame (`usePageSlide`). Home draws all its lists ahead of time, and choosing a tab does not draw them again. Rows have no shadow and do not cut off what sticks out (`overflow: "hidden"`): both make Android draw a row in several steps.
- `.github/scripts/android-lists.py` swipes between lists full of shows and counts lost frames, of the last release and of the new version on the same emulator (`lists.txt` in the build's `test-lists` artifact). The build fails when the new one loses clearly more.
- Reanimated's `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS` would save a little more work, but stays off: with it, a tap on something that has just moved can be ignored for up to a second.
- A tap on a gliding list only stops it. Android arranges that itself, but not once Gesture Handler has taken over a scroll, so lists it knows have a guard (`lib/use-glide-guard.ts`). It has to sit inside the list, around the rows. Around the list, Android took the touch away from the list as well, and a finger that caught a gliding list and stayed down could not move anything. `android-swipes.py` taps gliding lists, and catches, holds and drags them (`swipes-holds-*`), to check.
- A card waits 100 ms before it looks pressed, so rows do not light up under a finger that scrolls, and always stops by itself. It ignores a touch that ends far from where it began: Android can report a very quick flick without the movement in between (`components/touchable.tsx`). `android-swipes.py` checks all three. Gesture Handler's native buttons are no alternative: on lists a swipe may interrupt (`inPager`), they are not cancelled by scrolling, so a scroll opened shows.
- Rows that scroll sideways inside a show's page are Gesture Handler lists. With React Native's own list, a quick flick on a row changes tabs instead.
