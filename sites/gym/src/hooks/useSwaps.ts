import { createContext, useCallback, useContext, useMemo, useState } from 'react';

import { useWholeList } from './useWholeList';
import type { GymApi } from '../lib/api';
import type { SwapPreference } from '../lib/types';

/** What the API takes, so a tap past either is refused here rather than there. */
export const MAX_SWAPS_PER_EXERCISE = 5;
export const MAX_SWAP_LISTS = 100;

export interface SwapsState {
    swaps: SwapPreference[];

    /** The user's own stand-ins for an exercise, best first; empty for none. */
    swapsFor: (exerciseName: string) => string[];

    isSwap: (exerciseName: string, to: string) => boolean;

    /** Adds `to` as the last of the exercise's swaps, or takes it off again. */
    toggle: (exerciseName: string, to: string) => void;

    /** Moves one of an exercise's swaps up a place: the list is best first. */
    promote: (exerciseName: string, to: string) => void;

    /** A write that failed, or a tap past a limit. Shown where the swaps are. */
    error: string | null;
}

const NONE: string[] = [];

/** Case aside, as the API compares two exercise names on this list. */
function same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

function keyOfSwaps(swaps: readonly SwapPreference[]): string {
    return JSON.stringify(swaps.map((swap) => [swap.exerciseName, swap.to]));
}

/**
 * The user's own swaps — for each exercise that has some, what they go to when
 * it is taken, best first — and the taps that change them.
 *
 * Read off the same block reads as the stars and written the same way: on the
 * tap, the whole list, one write at a time; see `useWholeList`. An exercise
 * whose last swap is taken off leaves the list rather than staying in it
 * empty, which is the shape the API keeps.
 *
 * These are listed first in the swap sheet, above the library's own picks —
 * see `alternativesFor` — because they are the one list that knows this gym
 * and this lifter. They are pinned from an exercise's page, where its
 * alternatives are laid out to choose from.
 */
export function useSwaps(api: GymApi | null, server: readonly SwapPreference[] | undefined): SwapsState {
    const store = useMemo(
        () => (api ? (list: SwapPreference[]) => api.setSwaps(list) : null),
        [api],
    );

    const { list: swaps, write, latest, error } = useWholeList(server, keyOfSwaps, store);

    // A tap past a limit. Separate from a failed write, because nothing was
    // sent and nothing on screen needs putting back.
    const [refused, setRefused] = useState<string | null>(null);

    const swapsFor = useCallback((exerciseName: string) => (
        swaps.find((swap) => same(swap.exerciseName, exerciseName))?.to ?? NONE
    ), [swaps]);

    const isSwap = useCallback((exerciseName: string, to: string) => (
        swapsFor(exerciseName).some((one) => same(one, to))
    ), [swapsFor]);

    /** The list with one exercise's swaps replaced — removed when there are none left. */
    const withSwaps = useCallback((list: SwapPreference[], exerciseName: string, to: string[]) => {
        const at = list.findIndex((swap) => same(swap.exerciseName, exerciseName));

        if (to.length === 0) return list.filter((_, index) => index !== at);

        if (at < 0) return [...list, { exerciseName, to }];

        return list.map((swap, index) => (index === at ? { ...swap, to } : swap));
    }, []);

    const toggle = useCallback((exerciseName: string, to: string) => {
        if (same(exerciseName, to)) return;

        const list = latest();
        const held = list.find((swap) => same(swap.exerciseName, exerciseName))?.to ?? NONE;

        if (held.some((one) => same(one, to))) {
            setRefused(null);
            write(withSwaps(list, exerciseName, held.filter((one) => !same(one, to))));

            return;
        }

        if (held.length >= MAX_SWAPS_PER_EXERCISE) {
            setRefused(
                `${exerciseName} already has ${MAX_SWAPS_PER_EXERCISE} swaps of your own. `
                + 'Take one off before adding another.',
            );

            return;
        }

        if (held.length === 0 && list.length >= MAX_SWAP_LISTS) {
            setRefused(
                `Swaps of your own are kept for ${MAX_SWAP_LISTS} exercises at most. `
                + 'Clear the ones you no longer use first.',
            );

            return;
        }

        setRefused(null);
        write(withSwaps(list, exerciseName, [...held, to]));
    }, [latest, write, withSwaps]);

    const promote = useCallback((exerciseName: string, to: string) => {
        const list = latest();
        const held = list.find((swap) => same(swap.exerciseName, exerciseName))?.to ?? NONE;
        const at = held.findIndex((one) => same(one, to));

        if (at <= 0) return;

        // Out of its place and back in one earlier, spelled as it was stored.
        const rest = held.filter((_, index) => index !== at);
        const moved = [...rest.slice(0, at - 1), held[at] ?? to, ...rest.slice(at - 1)];

        setRefused(null);
        write(withSwaps(list, exerciseName, moved));
    }, [latest, write, withSwaps]);

    const shown = refused ?? error;

    // One object per change rather than per render, for the reason
    // `useFavorites` gives: it is a context value in the logger.
    return useMemo(() => ({
        swaps,
        swapsFor,
        isSwap,
        toggle,
        promote,
        error: shown,
    }), [swaps, swapsFor, isSwap, toggle, promote, shown]);
}

/**
 * The logger's swaps, for its pickers and its exercise page. Context for the
 * reason the stars are: the swap sheet opens from screens that have no use for
 * the list themselves. Null outside a provider, which reads as "none of your
 * own" — gymbro passes its swaps directly.
 */
export const SwapsContext = createContext<SwapsState | null>(null);

export function useSwapsContext(): SwapsState | null {
    return useContext(SwapsContext);
}
