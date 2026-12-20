import { createContext, useCallback, useContext, useMemo, useState } from 'react';

import { messageOf, type GymApi } from '../lib/api';
import type { SavedGym } from '../lib/types';

/** What the API takes, so the editor can say so before sending. */
export const MAX_GYMS = 10;
export const MAX_GYM_NAME = 40;
export const MAX_KIT_PER_GYM = 100;

/**
 * Which saved gym this browser is at. Here rather than on the account, because
 * it is a fact about where the phone is: the planner at home and the phone at
 * the gym are two places at once, and a gym chosen on one should not move the
 * other. Only the name is kept, and a name the account does not have — a gym
 * since renamed elsewhere, or another account signed in — reads as no gym.
 */
const KEY = 'gymlog.gym';

function readChosen(): string | null {
    try {
        return window.localStorage.getItem(KEY);
    } catch {
        // Storage refused — a private window, or a quota. Anywhere, then.
        return null;
    }
}

function writeChosen(name: string | null): void {
    try {
        if (name === null) {
            window.localStorage.removeItem(KEY);
        } else {
            window.localStorage.setItem(KEY, name);
        }
    } catch {
        // As above: the choice lasts this visit, which is most of its use.
    }
}

export interface GymsState {
    /** The saved gyms, in the order they were added. */
    gyms: SavedGym[];

    /** The gym this browser says it is at, or null for anywhere. */
    current: SavedGym | null;

    /** Picks where this browser is training; null is anywhere. */
    choose: (name: string | null) => void;

    /** A save in flight — the editor disables its buttons on it. */
    busy: boolean;

    /** The API's own message, shown in the editor rather than the banner. */
    error: string | null;

    /**
     * Saves one gym: a new one when `was` is null, otherwise the one that was
     * called `was`. Resolves true when it landed, so the editor knows to close.
     */
    saveGym: (was: string | null, gym: SavedGym) => Promise<boolean>;

    removeGym: (name: string) => Promise<boolean>;

    /** Drops a stale error, when the editor that showed it closes. */
    dismiss: () => void;
}

const NONE: SavedGym[] = [];

function same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

function keyOfGyms(gyms: readonly SavedGym[]): string {
    return JSON.stringify(gyms.map((gym) => [gym.name, gym.has]));
}

/**
 * Where the user trains — the saved gyms and what each one has — and which of
 * them this browser is at.
 *
 * The list rides along on the block reads, as the stars do, and is handed in
 * as `server`. Unlike the stars a save is **not** optimistic: a gym is set up
 * once, in an editor, by ticking off what is on the floor, and the editor holds
 * the draft until the API has it — the profile's rule. A server read that
 * lands while nothing is being saved is adopted by content.
 *
 * Saving is per gym because editing is, but what goes out is the whole list:
 * the API replaces it whole, which makes a save its own retry. A rename keeps
 * this browser at the renamed gym, and removing the gym it is at puts it back
 * to anywhere.
 */
export function useGyms(api: GymApi | null, server: readonly SavedGym[] | undefined): GymsState {
    const [gyms, setGyms] = useState<SavedGym[]>(() => [...(server ?? NONE)]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [chosen, setChosen] = useState<string | null>(readChosen);

    const serverKey = keyOfGyms(server ?? NONE);
    const [adopted, setAdopted] = useState(serverKey);

    if (adopted !== serverKey && !busy) {
        setAdopted(serverKey);
        setGyms([...(server ?? NONE)]);
    }

    const choose = useCallback((name: string | null) => {
        setChosen(name);
        writeChosen(name);
    }, []);

    const replace = useCallback(async (next: SavedGym[]): Promise<boolean> => {
        if (!api) return false;

        setBusy(true);

        try {
            const stored = await api.setGyms(next);

            setGyms(stored);
            setAdopted(keyOfGyms(stored));
            setError(null);

            return true;
        } catch (cause) {
            setError(messageOf(cause));

            return false;
        } finally {
            setBusy(false);
        }
    }, [api]);

    const saveGym = useCallback(async (was: string | null, gym: SavedGym): Promise<boolean> => {
        const next = was === null
            ? [...gyms, gym]
            : gyms.map((existing) => (same(existing.name, was) ? gym : existing));

        const saved = await replace(next);

        if (saved && was !== null && chosen !== null && same(chosen, was)) choose(gym.name);

        return saved;
    }, [gyms, replace, chosen, choose]);

    const removeGym = useCallback(async (name: string): Promise<boolean> => {
        const saved = await replace(gyms.filter((existing) => !same(existing.name, name)));

        if (saved && chosen !== null && same(chosen, name)) choose(null);

        return saved;
    }, [gyms, replace, chosen, choose]);

    const dismiss = useCallback(() => setError(null), []);

    const current = chosen === null
        ? null
        : gyms.find((gym) => same(gym.name, chosen)) ?? null;

    // One object per change rather than per render, for the reason
    // `useFavorites` gives: it is a context value in the logger.
    return useMemo(
        () => ({ gyms, current, choose, busy, error, saveGym, removeGym, dismiss }),
        [gyms, current, choose, busy, error, saveGym, removeGym, dismiss],
    );
}

/**
 * The logger's gyms, for its pickers and its Plan tab. Context for the reason
 * the stars are; null outside a provider, which reads as "anywhere".
 */
export const GymsContext = createContext<GymsState | null>(null);

export function useGymsContext(): GymsState | null {
    return useContext(GymsContext);
}
