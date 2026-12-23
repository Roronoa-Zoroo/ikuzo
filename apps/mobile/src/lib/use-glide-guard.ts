import { useRef } from "react";

/** A list that moved this recently was still gliding when the finger came down. */
const STILL_MOVING_MS = 100;

export interface GlideGuard {
  /** For the list's onScroll. */
  noteScroll: () => void;
  /**
   * For onStartShouldSetResponderCapture of a view inside the list, around what can be pressed: true
   * keeps the touch from it. Never of a view around the list: Android then takes the touch away from
   * the list too, and a finger that stays down can no longer scroll.
   */
  claimTouch: () => boolean;
}

/**
 * A touch on a gliding list stops it, and does nothing else. Android sees to that by itself, except
 * after Gesture Handler has taken over a scroll: the next touch then first ends the glide, finds the
 * list at rest, and presses whatever lies under the finger. Only for lists known to Gesture Handler:
 * React Native's own need nothing.
 */
export const useGlideGuard = (): GlideGuard => {
  const movedAt = useRef(Number.NEGATIVE_INFINITY);
  return {
    claimTouch: () => performance.now() - movedAt.current < STILL_MOVING_MS,
    noteScroll: () => {
      movedAt.current = performance.now();
    },
  };
};
