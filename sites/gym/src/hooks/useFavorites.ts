import { createContext, useCallback, useContext, useMemo } from 'react';

import { useWholeList } from './useWholeList';
import type { GymApi } from '../lib/api';

export interface FavoritesState {
    /** Starred exercise names, in the order they were starred. */
    favorites: string[];

    /**
     * What the last few finished workouts lifted, most recent first. Written
     * by Submit on the server and only read here.
     */
    recent: string[];

    isFavorite: (name: string) => boolean;
    toggle: (name: string) => void;

    /** Stars every one of these that is not starred yet — "star this block's plan". */
    addAll: (names: readonly string[]) => void;

    /** Shown where the stars are; a failed star is not worth the app-wide banner. */
    error: string | null;
}

const NONE: string[] = [];

/** A list of names by content, for `useWholeList`. */
function keyOfNames(names: readonly string[]): string {
    return names.join('\n');
}

/**
 * The starred exercises, and the writes that change them.
 *
 * The lists arrive on a block read each app already makes — `/current` for the
 * logger, `/mesocycles` for the planner — and are handed in here as `server`.
 * A star changes on screen on the tap and is sent as the whole list, one write
 * at a time with the newest last; see `useWholeList`, which the user's own
 * swaps share for the same reasons.
 */
export function useFavorites(
    api: GymApi | null,
    server: readonly string[] | undefined,
    recent: readonly string[] | undefined,
): FavoritesState {
    const store = useMemo(
        () => (api ? (list: string[]) => api.setFavorites(list) : null),
        [api],
    );

    const { list: favorites, write, latest, error } = useWholeList(server, keyOfNames, store);

    const toggle = useCallback((name: string) => {
        const list = latest();

        write(list.includes(name) ? list.filter((one) => one !== name) : [...list, name]);
    }, [latest, write]);

    const addAll = useCallback((names: readonly string[]) => {
        const list = latest();
        const added = [...new Set(names)].filter((name) => !list.includes(name));

        if (added.length > 0) write([...list, ...added]);
    }, [latest, write]);

    const isFavorite = useCallback((name: string) => favorites.includes(name), [favorites]);

    // Copied once per list the server sends rather than once per render, so a
    // consumer can depend on it without depending on every render of the app.
    const recentList = useMemo(() => (recent ? [...recent] : NONE), [recent]);

    // One object per change rather than per render: in the logger this is a
    // context value, and a fresh one every render would be a new value for
    // every consumer whether or not anything in it moved.
    return useMemo(() => ({
        favorites,
        recent: recentList,
        isFavorite,
        toggle,
        addAll,
        error,
    }), [favorites, recentList, isFavorite, toggle, addAll, error]);
}

/**
 * The logger's stars, for its exercise picker.
 *
 * Context rather than a prop because the picker opens from four places — the
 * session's Add and its swap, and the day plan's add and swap — under three
 * screens that have no use for the list themselves, and the stars are the same
 * in all of them. Null outside a provider, which the picker reads as "no
 * favourites": gymbro has its own picker and passes its stars directly.
 */
export const FavoritesContext = createContext<FavoritesState | null>(null);

export function useFavoritesContext(): FavoritesState | null {
    return useContext(FavoritesContext);
}
