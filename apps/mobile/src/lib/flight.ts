import type { AnimeSummary } from "@ikuzo/anime/types";
import { useEffect, useRef } from "react";
import type { ComponentRef, RefObject } from "react";
import type { Text, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
import { create } from "zustand";

/*
 * A show's poster and title fly from the card you tapped to their places on its page, and back.
 *
 * Neither the card nor the page moves: FlightHost draws a copy of both above every screen. While it
 * is on its way the real ones are hidden, and the page fades in (or out) underneath. So nothing
 * depends on how the phone animates screens, and the copy moves on the UI thread.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Places {
  poster: Rect;
  title: Rect;
}

/** What a card gives along when it is tapped. */
interface Departure {
  key: string;
  image: string | undefined;
  name: string;
  /** Font size of the title on the card. */
  nameSize: number;
  places: Places;
  /** Where the card is now; undefined once it shows another show or has scrolled out of the list. */
  locate: () => Places | undefined;
}

export interface Flight extends Pick<Departure, "key" | "image" | "name" | "nameSize"> {
  id: number;
  direction: "there" | "back";
  from: Places;
  /** Unknown until the page has been laid out; the copy waits on the card until then. */
  to: Places | undefined;
}

interface FlightState {
  flight: Flight | undefined;
}

export const useFlight = create<FlightState>(() => ({ flight: undefined }));

/** The page did not turn up: give the card its poster back. */
const GIVE_UP_MS = 1000;

/** Cards that were tapped, by show, so its page knows where to send the poster when it closes. */
const departures = new Map<string, Departure>();
/** The card being tapped right now: openAnime runs in the same tap. */
let tapped: Departure | undefined;
let count = 0;

export const endFlight = (id: number): void => {
  if (useFlight.getState().flight?.id === id) {
    useFlight.setState({ flight: undefined });
  }
};

const start = (flight: Omit<Flight, "id">): void => {
  count += 1;
  const id = count;
  useFlight.setState({ flight: { ...flight, id } });
  setTimeout(() => {
    endFlight(id);
  }, GIVE_UP_MS);
};

/** Called by openAnime: true when a card was tapped, and its poster is now ready to go. */
export const takeOff = (anime: Pick<AnimeSummary, "source" | "id">): boolean => {
  const key = `${anime.source}:${anime.id}`;
  if (tapped?.key !== key) {
    return false;
  }
  const { image, name, nameSize, places } = tapped;
  departures.set(key, tapped);
  start({ direction: "there", from: places, image, key, name, nameSize, to: undefined });
  return true;
};

/** Called by the page as soon as it knows where its poster and title are. */
export const land = (key: string, to: Places): void => {
  const { flight } = useFlight.getState();
  if (flight?.key === key && flight.to === undefined) {
    useFlight.setState({ flight: { ...flight, to } });
  }
};

/** Called by the page before it closes. False without a card to go to: then the page just closes. */
export const flyBack = (key: string, from: Places): boolean => {
  const departure = departures.get(key);
  departures.delete(key);
  const to = departure?.locate();
  if (departure === undefined || to === undefined) {
    return false;
  }
  const { image, name, nameSize } = departure;
  start({ direction: "back", from, image, key, name, nameSize, to });
  return true;
};

interface Measurable {
  getBoundingClientRect: () => Rect;
}

/** Where a view is on the screen, or undefined if it is not on it. */
export const locate = (view: unknown): Rect | undefined => {
  if (typeof view !== "object" || view === null || !("getBoundingClientRect" in view)) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked above; React Native's types do not list it
  const { x, y, width, height } = (view as Measurable).getBoundingClientRect();
  return width > 0 && height > 0 ? { height, width, x, y } : undefined;
};

interface CardFlight {
  poster: RefObject<ComponentRef<typeof View> | null>;
  title: RefObject<ComponentRef<typeof Text> | null>;
  /** The poster and title are in the air: hide the card's own. */
  away: boolean;
  /** Wraps the card's onPress. */
  depart: (open: () => void) => void;
}

/** For a card that opens a show: attach the refs, hide the two while `away`, press through `depart`. */
export const useCardFlight = (
  key: string | undefined,
  { image, name, nameSize }: Pick<Departure, "image" | "name" | "nameSize">
): CardFlight => {
  const poster = useRef<ComponentRef<typeof View>>(null);
  const title = useRef<ComponentRef<typeof Text>>(null);
  /** Lists reuse a card for another show while scrolling: this is the one it shows now. */
  const current = useRef(key);
  const still = useReducedMotion();
  const away = useFlight(({ flight }) => flight !== undefined && flight.key === key && flight.to !== undefined);

  useEffect(() => {
    current.current = key;
  }, [key]);

  const places = (): Places | undefined => {
    const posterRect = locate(poster.current);
    const titleRect = locate(title.current);
    return posterRect === undefined || titleRect === undefined ? undefined : { poster: posterRect, title: titleRect };
  };

  const depart = (open: () => void) => {
    const now = key === undefined || still ? undefined : places();
    if (key !== undefined && now !== undefined) {
      tapped = {
        image,
        key,
        locate: () => (current.current === key ? places() : undefined),
        name,
        nameSize,
        places: now,
      };
    }
    open();
    tapped = undefined;
  };

  return { away, depart, poster, title };
};
