import { useCallback, useEffect, useRef, useState } from 'react';

import { messageOf } from '../lib/api';

export interface WholeListState<T> {
    /** What the screen shows: the last list written, or the server's. */
    list: T[];

    /**
     * Shows this list at once and sends it — see the hook for the order the
     * writes go out in, and what a failure does.
     */
    write: (next: T[]) => void;

    /**
     * The newest list, for handlers drawn in an older render. A row tapped
     * twice before the screen redraws has to toggle the list the first tap
     * made, not the one it was drawn with.
     */
    latest: () => T[];

    /** The API's message for the last write that failed, until one lands. */
    error: string | null;
}

/**
 * A list on the preferences document that is replaced whole and changed by a
 * tap — the stars, the user's own swaps — and the writes that change it.
 *
 * The list arrives on a block read each app already makes and is handed in
 * here as `server`. A tap changes it on screen at once, because it is one tap
 * mid-workout and a round trip in front of it would make the control feel
 * broken; what makes that safe is that the request is the whole list, so it
 * can be resent and the last one sent is the one that sticks.
 *
 * Which is why the writes go out **one at a time, newest list last**. Three
 * quick taps send the first list and then only the newest, never an older list
 * landing after a newer one and quietly undoing a tap. A failure puts the
 * screen back on the last list the server confirmed and says so.
 *
 * A list that arrives from the server while a write is in flight is not put
 * on screen: it was read before the write landed, and showing it would undo
 * what was just tapped. It is still marked as seen and becomes what a failure
 * falls back to. Otherwise it is adopted by content — `keyOf` — since a reload
 * hands over a new array holding the same things, and that is not news.
 *
 * `store` is the PUT, or null when there is no client to send it with.
 */
export function useWholeList<T>(
    server: readonly T[] | undefined,
    keyOf: (list: readonly T[]) => string,
    store: ((list: T[]) => Promise<T[]>) | null,
): WholeListState<T> {
    const [list, setList] = useState<T[]>(() => [...(server ?? [])]);
    const [error, setError] = useState<string | null>(null);

    // What the server last said the list is — what a failure goes back to.
    const confirmed = useRef<T[]>([...(server ?? [])]);

    // A write in flight, and the newest list waiting behind it.
    const sending = useRef(false);
    const waiting = useRef<T[] | null>(null);

    const serverKey = keyOf(server ?? []);
    const [adopted, setAdopted] = useState(serverKey);

    if (adopted !== serverKey) {
        // Marked as seen even mid-write. Left unmarked, it would be adopted on
        // the first render after the write landed and put the screen back on
        // a list the write has since replaced. It is still what a failed write
        // falls back to: the server kept it.
        setAdopted(serverKey);
        confirmed.current = [...(server ?? [])];

        if (!sending.current) setList([...(server ?? [])]);
    }

    const send = useCallback(async (first: T[]) => {
        if (!store) return;

        sending.current = true;

        let next: T[] | null = first;

        try {
            while (next) {
                const stored = await store(next);

                confirmed.current = stored;
                next = waiting.current;
                waiting.current = null;
            }

            setError(null);
        } catch (cause) {
            waiting.current = null;
            setList(confirmed.current);
            setError(messageOf(cause));
        } finally {
            sending.current = false;
        }
    }, [store]);

    const current = useRef(list);

    useEffect(() => { current.current = list; }, [list]);

    const write = useCallback((next: T[]) => {
        current.current = next;
        setList(next);

        if (sending.current) {
            waiting.current = next;
        } else {
            void send(next);
        }
    }, [send]);

    const latest = useCallback(() => current.current, []);

    return { list, write, latest, error };
}
