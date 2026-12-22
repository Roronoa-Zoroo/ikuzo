# Motion

Ikuzo's animations are based on the original anYme app. Where anYme's timing made a React Native app feel slow to respond, Ikuzo uses a shorter one; the table says where. The numbers below were read from anYme's public APK (its animation resources and how its screens use them) and rebuilt from scratch with React Native Reanimated: no code or assets were copied, only the feel.

| Interaction | anYme source | Ikuzo |
| --- | --- | --- |
| Switching bottom tabs | `xfade_in`/`xfade_out`, 400 ms alpha | Tabs cross-fade over 180 ms |
| Top tabs (lists, days, anime page) | `ViewPager` + `TabLayout`, indicator 250–300 ms | Swipeable pages; the underline follows the finger, moved on the UI thread. On the anime page the old tab slides out as the new one slides in (250 ms), continuing from where the finger let go; flicking back before letting go cancels the swipe |
| Anime page header | `CollapsingToolbarLayout`, parallax image, gradient scrim, `exitUntilCollapsed` | Banner scrolls at half speed and fades, title bar fades in |
| Bars sliding in | `slide_in_from_*`, 700 ms, overshoot (tension 0.8) | Same curve, `Easing.out(Easing.back(0.8))`: 300 ms for the update sheet, 320 ms for the confirmation bar. A new message takes over a bar that is already showing instead of sliding it in again |
| Bars sliding out | `slide_out_to_bottom`, 500 ms, anticipate (tension 0.8) | Same curve, `Easing.back(0.8)`: 200 ms for the sheet, 240 ms for the bar |
| Side menu and options | `MaterialDrawer` (DrawerLayout slide + scrim) | Slides in from the side over 250 ms and out over 180 ms; the scrim fades with it |
| Lists | `RecyclerView` default item animator: 120 ms fades, 250 ms moves | No row animation: rows are recycled, so a mount animation would replay while scrolling |
| Cards and buttons | Material ripple, card press 120 ms | Native ripple plus a slight press scale. Cards wait 60 ms, as Android does, so they stay still when a finger starts a scroll |
| Full-screen poster |  | Pinch or double-tap to zoom; the picture eases back (250 ms) if it is dragged past its own edge |
| Favourite heart | `MaterialFavoriteButton`, 300 ms bounce | 300 ms bounce |
| Speed dial items | 150 ms in / 200 ms out, scale 0.5 to 1, rise 30 % | Not used yet |

The tokens live in `apps/mobile/src/lib/motion.ts`. Every animation is skipped when the system "Remove animations" setting is on (Reanimated's `ReduceMotion.System`).

## Keeping it smooth

- Animations and gestures run on the UI thread, so they keep moving while JavaScript loads data.
- Whatever is heavy waits for the movement to finish: a show's carousels wait for the page to slide in, and a long episode list draws one screenful first and the rest after its tab has arrived.
- `.github/scripts/android-motion.sh` plays the animations on the CI emulator, writes how long each frame took (`motion.txt`) and records the screen (`motion.mp4`). Both are in the build's `smoke-test` artifact. The emulator has no real graphics chip, so compare the numbers between builds, not with a phone.
- Rows that scroll sideways inside a show's page are Gesture Handler lists. With React Native's own list, a quick flick on a row changes tabs instead.
