import { EXERCISE_LIBRARY_URL } from './config';
import bundled from './exercises.json';
import type { CustomExercise, ExerciseLibrary, KitGroup, LibraryExercise, Load, SavedGym } from './types';

/**
 * The built-in exercise library, fetched anonymously from the CDN rather than
 * the API: it is identical for every user, so it costs no function invocation,
 * no token and no RU. The blob carries `Cache-Control: public, max-age=86400`,
 * so this only avoids asking for it twice in one page load.
 */
let pending: Promise<ExerciseLibrary> | null = null;

/**
 * What the app falls back to when the CDN is unreachable: `gym/exercises.json`
 * from the NygDevAzure repo, bundled as it shipped — `exercises.json` beside
 * this file is a byte-for-byte copy, refreshed whenever that one changes.
 *
 * A gym with no signal is the normal case, and a picker with nothing in it
 * would block logging entirely; so would a swap sheet with nothing to suggest,
 * which is the moment the signal is least likely to be there. A copy of the
 * whole file rather than a hand-kept subset of it, because the subset was the
 * thing that drifted: what an exercise needs, how its weight is counted and
 * how to do it are as useful offline as its name. Custom names post with the
 * entry, so this is a convenience list rather than a source of truth.
 *
 * The cast is where the file's shape is taken on trust. A JSON import widens
 * every string — `"per-hand"` arrives as `string`, not as a `Load` — so the
 * type check cannot see the values. The rules they keep are written down in
 * that repo's `gym/README.md`, and the CDN's copy is taken on exactly the same
 * trust by `loadLibrary` below, so the two are no different.
 */
const FALLBACK: ExerciseLibrary = { ...(bundled as ExerciseLibrary), version: 'bundled' };

function isLibrary(value: unknown): value is ExerciseLibrary {
    if (typeof value !== 'object' || value === null) return false;

    const raw = value as Record<string, unknown>;

    return Array.isArray(raw['exercises']) && Array.isArray(raw['equipment']);
}

export function loadLibrary(): Promise<ExerciseLibrary> {
    pending ??= (async () => {
        try {
            // No Authorization header, deliberately: one would turn a simple
            // cross-origin GET into a preflight the blob endpoint has no CORS
            // rule for, and the file needs no token.
            const response = await fetch(EXERCISE_LIBRARY_URL, { credentials: 'omit' });

            if (!response.ok) return FALLBACK;

            const payload: unknown = await response.json();

            return isLibrary(payload) ? payload : FALLBACK;
        } catch {
            // Offline, or no CORS rule for this origin — indistinguishable, and
            // either way the picker still works.
            return FALLBACK;
        }
    })();

    return pending;
}

/**
 * The library with the user's own exercises in it.
 *
 * Merged here, once, rather than consulted beside the library everywhere it is
 * read: the equipment chip, the swap sheet's tiers, gymbro's muscle-group
 * tally and its picker all read `exercises`, and a custom exercise described
 * in the library's own shape is then treated exactly like a shipped one by
 * every one of them with no second code path.
 *
 * The shipped entry wins a name both lists hold. The planner refuses to
 * describe a library name, so that only happens when the library later ships
 * an exercise somebody had already added — and then it is the library's
 * description that the next person reading it would expect.
 *
 * Equipment the library has never heard of — a kettlebell, a landmine — is
 * added to the filter list after the shipped ones, so a custom exercise can be
 * found by its chip.
 *
 * `used` is the names this user has logged or planned that nothing describes:
 * typed on a workout once and never written up. They go in as `Custom` with no
 * group and no muscles, which is how every screen already reads a name it does
 * not know — the difference is that a search finds them. Without that, typing
 * the name again offered it as a new custom exercise, and a second spelling of
 * one machine became a second exercise with half the history. Any spelling of
 * one already listed — by the fold the API makes ids from — is left out, and
 * among themselves the first spelling given wins.
 */
export function withCustom(
    library: ExerciseLibrary | null,
    custom: readonly CustomExercise[],
    used: readonly string[] = [],
): ExerciseLibrary | null {
    if (!library || (custom.length === 0 && used.length === 0)) return library;

    const shipped = new Set(library.exercises.map((exercise) => exercise.name));
    const added: LibraryExercise[] = [];

    for (const { id: _id, ...exercise } of custom) {
        if (shipped.has(exercise.name)) continue;

        added.push({ ...exercise, equipment: exercise.equipment ?? 'Custom' });
    }

    const listed = new Set([...library.exercises, ...added].map((exercise) => foldName(exercise.name)));

    for (const name of used) {
        const folded = foldName(name);

        if (folded === '' || listed.has(folded)) continue;

        listed.add(folded);
        added.push({ name, equipment: 'Custom' });
    }

    const equipment = [...library.equipment];

    for (const exercise of added) {
        if (exercise.equipment !== 'Custom' && !equipment.includes(exercise.equipment)) {
            equipment.push(exercise.equipment);
        }
    }

    // Kit the library does not list — a sled, a sandbag — is what a gym has to
    // be able to tick for a custom exercise needing it ever to show there. It
    // goes under a heading of its own at the end, as unknown equipment does
    // above, spelled the way it was first written.
    const kit = new Set(kitOf(library).map((item) => item.toLowerCase()));
    const own: string[] = [];

    for (const exercise of added) {
        for (const item of exercise.needs ?? []) {
            if (kit.has(item.toLowerCase())) continue;

            kit.add(item.toLowerCase());
            own.push(item);
        }
    }

    return {
        ...library,
        equipment,
        ...(own.length > 0 ? { kit: [...(library.kit ?? []), { kind: OWN_KIT, items: own }] } : {}),
        exercises: [...library.exercises, ...added],
    };
}

/** The heading custom kit is listed under, after the library's own. */
export const OWN_KIT = 'Your own';

/** Every kit item the library lists, in its order, headings dropped. */
export function kitOf(library: ExerciseLibrary | null): string[] {
    return (library?.kit ?? []).flatMap((group) => group.items);
}

/**
 * The kit a gym is ticked off from, grouped as the library groups it — with
 * anything the gym already has that the list does not, so it can still be
 * unticked: kit a custom exercise needed before it was deleted, or an item the
 * library has since reworded.
 *
 * `strayKind` is the heading those go under. Describing an exercise, kit the
 * list does not have is kit just typed in, so it joins `OWN_KIT` — the same
 * heading, not a second one beside it, when other custom kit is already there.
 */
export function kitGroupsFor(
    library: ExerciseLibrary | null,
    has: readonly string[],
    strayKind = 'No longer listed',
): KitGroup[] {
    const listed = new Set(kitOf(library).map((item) => item.toLowerCase()));
    const stray = has.filter((item) => !listed.has(item.toLowerCase()));
    const groups = library?.kit ?? [];

    if (stray.length === 0) return groups;

    return groups.some((group) => group.kind === strayKind)
        ? groups.map((group) => (group.kind === strayKind ? { ...group, items: [...group.items, ...stray] } : group))
        : [...groups, { kind: strayKind, items: stray }];
}

/** An exercise by its exact name — every reference to one is a name. */
export function findExercise(library: ExerciseLibrary | null, name: string): LibraryExercise | undefined {
    return library?.exercises.find((exercise) => exercise.name === name);
}

/**
 * What an exercise needs that a gym does not have, in the order it lists its
 * needs. Empty when it can be done there — and always empty for an exercise
 * nobody has said the needs of, or for no gym at all, because a filter that
 * cannot rule something out has to leave it in.
 *
 * Matched by spelling, ignoring case, as the API compares a gym's kit.
 */
export function missingAt(exercise: LibraryExercise, gym: SavedGym | null): string[] {
    if (!gym || exercise.needs === undefined) return [];

    const has = new Set(gym.has.map((item) => item.toLowerCase()));

    return exercise.needs.filter((item) => !has.has(item.toLowerCase()));
}

/** Whether a gym has everything an exercise needs; see `missingAt`. */
export function canDoAt(exercise: LibraryExercise, gym: SavedGym | null): boolean {
    return missingAt(exercise, gym).length === 0;
}

/**
 * What the weight on a set of this exercise means. Written on the exercise
 * only where its category gets it wrong — a goblet squat holds one dumbbell —
 * and otherwise read off `equipment`: a dumbbell exercise holds one in each
 * hand, a bodyweight one logs what is added to the body, and everything else
 * logs what moved. A name nothing describes is the last of those.
 */
export function loadOf(exercise: LibraryExercise | undefined): Load {
    if (exercise?.load !== undefined) return exercise.load;

    switch (exercise?.equipment) {
        case 'Dumbbell':
            return 'per-hand';
        case 'Bodyweight':
            return 'added';
        default:
            return 'total';
    }
}

/**
 * A name as the API compares two of them: case and spacing folded, so "tricep
 * machine" and "Tricep  Machine" are one exercise. A described exercise's id is
 * made from exactly this, which makes it the test for "is this name already
 * here" — a picker that offered the second spelling as a new custom exercise
 * would be offering one exercise twice, each with half its history.
 */
export function foldName(name: string): string {
    return name.trim().split(/\s+/).join(' ').toLowerCase();
}

/**
 * The words of a search or a name, folded for matching: lowercase, split on
 * anything that is not a letter or digit — so "Reverse-Grip" is two words — and
 * a plural `s` dropped, so "triceps" finds "Tricep machine" and "curls" finds
 * "Bicep Curl". A double `s` stays, or "press" would stop matching itself.
 */
function wordsOf(text: string): string[] {
    return text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((word) => word !== '')
        .map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')
            ? word.slice(0, -1)
            : word));
}

/**
 * How a name answers a search: `full` when every word typed is in it, in any
 * order; `close` when all but one are, for a search of three words or more.
 *
 * Words rather than one string, because people type an exercise the way they
 * say it: "reverse curl" for Reverse-Grip Curl, "curl hammer" for Hammer Curl.
 * Each word only has to appear inside one of the name's, so a half-typed "pull"
 * still finds Lat Pulldown the way the old substring search did.
 *
 * `close` is for the name typed out in full and slightly wrong — "reverse bicep
 * curl" is Reverse-Grip Curl with one word too many. Shown under the real
 * matches, above the button that would add it as something new, it is the
 * chance to pick the exercise that already has a history. Two-word searches do
 * not get it: one word of two in common is half the library's curls.
 */
export function searchMatch(name: string, query: string): 'full' | 'close' | null {
    const asked = wordsOf(query);

    if (asked.length === 0) return 'full';

    const words = wordsOf(name);
    const found = asked.filter((word) => words.some((one) => one.includes(word))).length;

    if (found === asked.length) return 'full';

    return asked.length >= 3 && found >= asked.length - 1 ? 'close' : null;
}

/**
 * The equipment chip under an exercise name. The API stores the name only, so
 * this is a lookup; a name that is not in the library is one the user typed,
 * which is what the design labels "Custom".
 */
export function equipmentFor(library: ExerciseLibrary | null, name: string): string {
    const match = library?.exercises.find((exercise) => exercise.name === name);

    return match?.equipment ?? 'Custom';
}

/**
 * What can stand in for an exercise, in the order worth trying when the one you
 * wanted is taken.
 *
 * Five tiers, each excluding what an earlier one already offered:
 *
 * - **Yours** — the user's own swaps for it, best first: the one list that
 *   knows which machines this person likes. Kept even when the exercise is a
 *   name the library has never heard of, since that is exactly when nothing
 *   else has anything to say.
 * - **Suggested** — the library's hand-picked `alternatives`, best first. They
 *   are chosen to use *different* kit where they can, because the reason to
 *   swap is usually that the kit is in use.
 * - **Variations** — the same movement done another way, which is the family
 *   `variationOf` draws. Swapping within it changes the least about the
 *   workout. Library order, which keeps a family's root first.
 * - **Same movement** — different exercises doing the same job (`pattern`), so
 *   a busy squat rack offers the leg press. Library order.
 * - **Same muscles** — anything else that trains what this one trains, ranked
 *   by how much of it: see `muscleOverlap`. Each comes with the muscles it
 *   shares, which is what makes a chin-up readable as a curl's alternative.
 *
 * `sameGroup` is the coarse version of the last tier — gymbro's eight planning
 * groups — and is only filled for an exercise the library gives no muscles,
 * which is a library cached from before it did. It is not used otherwise
 * because the groups are too coarse to call anything similar: Arms holds
 * biceps and triceps both, so a curl's "same group" was a triceps pushdown.
 *
 * A name in the first two tiers that the library does not list — a custom
 * exercise pinned as a swap, or one since deleted — is offered as `Custom`,
 * the way every screen already shows a name it does not know.
 */
export interface Alternatives {
    yours: LibraryExercise[];
    suggested: LibraryExercise[];
    variations: LibraryExercise[];
    samePattern: LibraryExercise[];
    sameMuscles: MuscleMatch[];
    sameGroup: LibraryExercise[];
}

/** An exercise that trains some of the same muscles, and which ones. */
export interface MuscleMatch {
    exercise: LibraryExercise;

    /** The shared muscles, in the order the swapped exercise lists them. */
    shared: string[];
}

const NO_ALTERNATIVES: Alternatives = {
    yours: [],
    suggested: [],
    variations: [],
    samePattern: [],
    sameMuscles: [],
    sameGroup: [],
};

/**
 * How much a muscle counts by where it is listed: the main one three times what
 * a third does. Both exercises' positions count, so a curl (biceps first) is
 * closer to a chin-up (biceps second) than to a pull-up (biceps third).
 */
const MUSCLE_WEIGHTS = [3, 2, 1];

/**
 * The least overlap that is worth suggesting. A muscle one exercise trains
 * third and the other second is incidental; a muscle either one trains first,
 * shared with anything, is not.
 */
const MIN_MUSCLE_OVERLAP = 3;

/** Enough to choose from with eight people waiting; more is a second list. */
const MAX_MUSCLE_MATCHES = 6;

function muscleWeight(position: number): number {
    return MUSCLE_WEIGHTS[position] ?? 1;
}

/**
 * How much two exercises train the same muscles: for every muscle both list,
 * the product of what it weighs in each. Bench press and dip share chest first
 * and triceps second — 9 + 4 + 1 for the front delts — where bench press and an
 * overhead press share only what each trains second and third.
 */
export function muscleOverlap(
    subject: readonly string[],
    candidate: readonly string[],
): { score: number; shared: string[] } {
    let score = 0;
    const shared: string[] = [];

    subject.forEach((muscle, position) => {
        const there = candidate.indexOf(muscle);

        if (there < 0) return;

        score += muscleWeight(position) * muscleWeight(there);
        shared.push(muscle);
    });

    return { score, shared };
}

/**
 * The alternatives to `name`. `standsInFor` is the exercise a swapped entry
 * replaced: a custom name has nothing in the library to go on, but what it was
 * swapped in for usually does, and is itself the most likely thing to swap back
 * to. `pinned` is the user's own swaps, best first — see `useSwaps` for whose.
 */
export function alternativesFor(
    library: ExerciseLibrary | null,
    name: string,
    standsInFor?: string,
    pinned: readonly string[] = [],
): Alternatives {
    const exercises = library?.exercises ?? [];
    const find = (wanted: string) => exercises.find((exercise) => exercise.name === wanted);
    const subject = find(name) ?? (standsInFor === undefined ? undefined : find(standsInFor));
    const offered = new Set([name]);

    // By name, for the two hand-written tiers: each name once, and one the
    // library does not list offered as the custom name it is.
    const named = (names: readonly string[]) => {
        const found: LibraryExercise[] = [];

        for (const wanted of names) {
            if (offered.has(wanted)) continue;

            offered.add(wanted);
            found.push(find(wanted) ?? { name: wanted, equipment: 'Custom' });
        }

        return found;
    };

    const yours = named(pinned);

    if (!subject) return { ...NO_ALTERNATIVES, yours };

    const suggested = named(subject.alternatives ?? []);
    const family = subject.variationOf ?? subject.name;

    const take = (matches: (exercise: LibraryExercise) => boolean) => {
        const found: LibraryExercise[] = [];

        for (const exercise of exercises) {
            if (offered.has(exercise.name) || !matches(exercise)) continue;

            offered.add(exercise.name);
            found.push(exercise);
        }

        return found;
    };

    // Called in tier order: each one skips what the one before it took.
    const variations = take((exercise) => (exercise.variationOf ?? exercise.name) === family);
    const samePattern = subject.pattern === undefined
        ? []
        : take((exercise) => exercise.pattern === subject.pattern);

    const muscles = subject.muscles;

    if (muscles === undefined) {
        const sameGroup = subject.group === undefined
            ? []
            : take((exercise) => exercise.group === subject.group);

        return { yours, suggested, variations, samePattern, sameMuscles: [], sameGroup };
    }

    // Ranked rather than in library order: here the order is the answer. Ties
    // go first to an exercise whose own main muscle this one trains — after a
    // deadlift, a leg curl (hamstrings) before a squat (quads) — and then to
    // the library's order, so the list is stable from one swap to the next.
    const sameMuscles = exercises
        .map((exercise, order) => ({ exercise, order }))
        .filter(({ exercise }) => !offered.has(exercise.name) && exercise.muscles !== undefined)
        .map(({ exercise, order }) => {
            const main = exercise.muscles?.[0];

            return {
                exercise,
                order,
                mainShared: main !== undefined && muscles.includes(main),
                ...muscleOverlap(muscles, exercise.muscles ?? []),
            };
        })
        .filter((match) => match.score >= MIN_MUSCLE_OVERLAP)
        .sort((a, b) => b.score - a.score
            || Number(b.mainShared) - Number(a.mainShared)
            || a.order - b.order)
        .slice(0, MAX_MUSCLE_MATCHES)
        .map(({ exercise, shared }) => ({ exercise, shared }));

    return { yours, suggested, variations, samePattern, sameMuscles, sameGroup: [] };
}
