import { isWarmUpRpe } from './format';
import type { Load, SessionEntry, SessionStatus, WorkSet } from './types';

/**
 * A session with its sets on, as both apps hold one: a row of the date-range
 * list read with `include=entries`, or a block's sessions read the same way.
 */
export interface SessionWithSets {
    id: string;
    status: SessionStatus;
    entries?: SessionEntry[];
}

/** Where an exercise stands in the sessions given: last time, and best. */
export interface ExerciseRecord {
    /** The newest submitted session that lifted it, and the working sets it did. */
    last: { sessionId: string; sets: WorkSet[] } | null;

    /** Its best working set across them — see `isBetter` — and where it was lifted. */
    best: { sessionId: string; set: WorkSet } | null;

    /** How many of the sessions lifted it. */
    sessionCount: number;
}

export const NO_RECORD: ExerciseRecord = { last: null, best: null, sessionCount: 0 };

/** What two sets are compared on: the weight, and the reps at it. */
type Lifted = Pick<WorkSet, 'weightKg' | 'reps'>;

/**
 * Whether one set beats another of the same exercise: the heavier one — the
 * lighter one where the weight is assistance, since less help is the harder set
 * — and at the same weight, the one with more reps.
 *
 * Heaviest rather than an estimated one-rep max, because it is the number a
 * lifter remembers and can check, and an estimate from a set of twelve flatters
 * itself. It is also the only comparison that holds for every way a weight is
 * counted: there is no one-rep max of an assisted pull-up.
 */
export function isBetter(set: Lifted, than: Lifted, load: Load): boolean {
    if (set.weightKg !== than.weightKg) {
        return load === 'assisted' ? set.weightKg < than.weightKg : set.weightKg > than.weightKg;
    }

    return set.reps > than.reps;
}

/**
 * Last time and best for one exercise, from sessions a screen already holds.
 *
 * Submitted sessions only, and working sets only. A draft is a workout still
 * going — usually the one open on the logger, which is the "this time" these
 * are read against — and a warm-up is not what anyone means by last time or by
 * a best. `excludeId` leaves one session out besides: the one being corrected.
 *
 * Newest first by id, which carries the date (see `sessionDate`), so the
 * answer does not depend on the order the sessions were handed over in.
 */
export function recordOf(
    sessions: readonly SessionWithSets[],
    exerciseName: string,
    load: Load,
    excludeId?: string,
): ExerciseRecord {
    const newestFirst = [...sessions].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));

    let last: ExerciseRecord['last'] = null;
    let best: ExerciseRecord['best'] = null;
    let sessionCount = 0;

    for (const session of newestFirst) {
        if (session.status !== 'submitted' || session.id === excludeId) continue;

        const sets = (session.entries ?? [])
            .filter((entry) => entry.exerciseName === exerciseName)
            .flatMap((entry) => entry.sets);
        const working = sets.filter((set) => !isWarmUpRpe(set.rpe));

        if (sets.length === 0) continue;

        sessionCount += 1;

        // A session that only warmed up on it still lifted it, and its
        // warm-ups are a better "last time" than nothing.
        last ??= { sessionId: session.id, sets: working.length > 0 ? working : sets };

        for (const set of working) {
            if (!best || isBetter(set, best.set, load)) best = { sessionId: session.id, set };
        }
    }

    return { last, best, sessionCount };
}
