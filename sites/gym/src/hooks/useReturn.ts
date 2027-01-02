import { useEffect, useRef } from 'react';

import { wakeApi } from '../lib/wake';

/**
 * How long the app has to have been out of sight before coming back to it
 * counts. Longer than a rest between sets, so a phone locked and unlocked all
 * the way through a workout reads nothing.
 */
const AWAY_MS = 5 * 60 * 1000;

/**
 * Calls back when the app is looked at again after a while, for reading again
 * what it is showing.
 *
 * Needed for the reason `useUpdateCheck` is: an installed app is resumed rather
 * than reloaded, and a planner's tab is left open, so the reads a page load
 * makes can be days old. That is a screen showing last week — and worse, it is
 * what gets written back. The stars, the swaps and the gyms are each sent as a
 * whole list, so a star tapped on an old list sends the old list, and whatever
 * the other device changed since goes with no message anywhere.
 *
 * The API is woken first, and the callback waits for its answer. It has most
 * likely scaled to zero by now, so the time is spent either way; and an answer
 * is what says there is a connection. Without one nothing is called, because a
 * read that failed would put an error over a screen nobody asked to change —
 * and no signal is the ordinary state of a gym in a basement. The return stays
 * owed, and is tried again when the connection comes back or the app is next
 * looked at.
 *
 * The callback is read through a ref, so it always sees the app as it is when
 * the answer comes rather than as it was when the page loaded.
 */
export function useReturn(onReturn: () => void): void {
    const latest = useRef(onReturn);

    useEffect(() => { latest.current = onReturn; });

    useEffect(() => {
        const hidden = () => document.visibilityState === 'hidden';

        // When the app went out of sight, until it has come back and been read
        // again. The wall clock rather than a timer, because a phone stops a
        // suspended page's timers along with the page.
        let leftAt = hidden() ? Date.now() : null;
        let stopped = false;

        async function check() {
            if (hidden()) {
                leftAt ??= Date.now();

                return;
            }

            if (leftAt === null) return;

            if (Date.now() - leftAt < AWAY_MS) {
                leftAt = null;

                return;
            }

            const absence = leftAt;

            // Asked once per look, so two can be out at once: a phone locked
            // again straight away kills the first. Whichever answers first
            // settles this absence, and the other finds it settled.
            if (!(await wakeApi()) || stopped || leftAt !== absence) return;

            leftAt = hidden() ? Date.now() : null;
            latest.current();
        }

        const listener = () => { void check(); };

        document.addEventListener('visibilitychange', listener);
        window.addEventListener('online', listener);

        return () => {
            stopped = true;
            document.removeEventListener('visibilitychange', listener);
            window.removeEventListener('online', listener);
        };
    }, []);
}
