import { useState } from 'react';

import { Sheet } from './Sheet';
import { useFavoritesContext } from '../hooks/useFavorites';
import { useGymsContext } from '../hooks/useGyms';
import { useSwapsContext } from '../hooks/useSwaps';
import { alternativesFor, canDoAt, foldName, missingAt, searchMatch } from '../lib/library';
import type { ExerciseLibrary, LibraryExercise } from '../lib/types';

/**
 * The exercise being swapped out, when the picker is choosing a replacement
 * rather than something to add.
 */
export interface Swapping {
    exerciseName: string;

    /**
     * What the exercise was itself swapped in for, if it was. A custom name has
     * nothing in the library to suggest alternatives from, but the planned
     * exercise it replaced usually does.
     */
    swappedFrom?: string;

    /** One line on what the swap will do here — keep the sets, change the plan. */
    note: string;

    /**
     * Whether the sets logged on the exercise go with the swap, when that is
     * the user's to choose: mid-workout, on an exercise with sets, where a swap
     * can mean either thing — the equipment is taken and the rest goes on
     * something else, or the sets already logged were done on something else.
     * Absent where only one of those is possible.
     */
    carry?: {
        withSets: boolean;
        onChange: (withSets: boolean) => void;
    };
}

/**
 * How many recently used exercises are shown above the list. A few workouts'
 * worth is stored; the picker shows what fits without pushing the library off
 * the first screen of a phone.
 */
const RECENT_SHOWN = 8;

/** One suggested exercise, and the muscles it shares when that is why. */
interface Suggestion {
    exercise: LibraryExercise;
    shared: string[] | null;
}

interface ExercisePickerProps {
    library: ExerciseLibrary | null;
    busy: boolean;

    /** Set to choose a replacement for an exercise rather than add a new one. */
    swapping?: Swapping;

    onPick: (exerciseName: string) => void;
    onClose: () => void;
}

/**
 * The exercise picker, for adding an exercise or swapping one out. The search
 * box doubles as the way to add something the shipped library does not have: a
 * custom name posts inline with the entry and lives on the session document.
 *
 * Only the name is sent — the API stores no equipment on an entry, so the chip
 * beside a result filters the library rather than travelling with the pick.
 *
 * Swapping opens on **suggestions** rather than the alphabet, because the
 * person swapping is standing next to a machine somebody else is on: the
 * user's own swaps for it first, then the library's hand-picked alternatives,
 * the exercise's own variations, other exercises doing the same job, and
 * whatever else trains the same muscles, best match first and each with the
 * muscles it shares (see `alternativesFor`). The equipment chips filter those
 * too, which is the other half of the question — "what can I do with the
 * dumbbells that are free". Swapping to a variation is therefore two taps from
 * the logging screen: the swap button, then the variation. Moving the sets
 * already logged along with it — they were done on the variation all along —
 * is one more, on the choice above the note.
 *
 * With gyms saved, a second row of chips says **where** this is: the gym
 * chosen hides everything it does not have the kit for, in every list here,
 * and is remembered on this phone for next time. Hidden is not gone — a search
 * still finds the rest, under a heading that says what each needs, and one tap
 * at the bottom of the list shows them all — because the gym's list of kit is
 * only as right as it was when it was ticked off.
 *
 * Adding opens on **your own picks** for the same reason: the starred
 * exercises, then the ones the last few workouts lifted, before the alphabet.
 * A swap keeps its suggestions first — they answer the question being asked —
 * and the favourites that fit come after them. Every row carries a star, so
 * curating the list is one tap from wherever an exercise is found.
 */
export function ExercisePicker({ library, busy, swapping, onPick, onClose }: ExercisePickerProps) {
    const [query, setQuery] = useState('');
    const [equipment, setEquipment] = useState('All');

    // Whether the chosen gym's filter is waived for this visit to the picker:
    // its kit list said no, and the person standing there says otherwise.
    const [everywhere, setEverywhere] = useState(false);
    const picks = useFavoritesContext();
    const swaps = useSwapsContext();
    const gyms = useGymsContext();
    const gym = gyms?.current ?? null;

    const filters = ['All', ...(library?.equipment ?? [])];
    const needle = query.trim().toLowerCase();
    const fitsEquipment = (exercise: LibraryExercise) => (
        equipment === 'All' || exercise.equipment === equipment
    );
    const fitsGym = (exercise: LibraryExercise) => everywhere || canDoAt(exercise, gym);
    const fitsFilter = (exercise: LibraryExercise) => fitsEquipment(exercise) && fitsGym(exercise);

    // The user's own swaps for it, and — on a substitute — for what the plan
    // asked for, since those are the things that stood in for the same job.
    const pinned = swapping && swaps
        ? [
            ...swaps.swapsFor(swapping.exerciseName),
            ...(swapping.swappedFrom === undefined ? [] : swaps.swapsFor(swapping.swappedFrom)),
        ]
        : [];

    // Suggestions only until a search is typed: a query is somebody who knows
    // what they want, and the tiers would push it down the list.
    const alternatives = swapping && !needle
        ? alternativesFor(library, swapping.exerciseName, swapping.swappedFrom, pinned)
        : null;

    const plain = (list: LibraryExercise[]) => list
        .filter(fitsFilter)
        .map((exercise) => ({ exercise, shared: null }));

    const tiers: { label: string; items: Suggestion[] }[] = alternatives
        ? [
            { label: 'YOUR SWAPS', items: plain(alternatives.yours) },
            { label: 'SUGGESTED', items: plain(alternatives.suggested) },
            { label: 'VARIATIONS', items: plain(alternatives.variations) },
            { label: 'SAME MOVEMENT', items: plain(alternatives.samePattern) },
            {
                label: 'SAME MUSCLES',
                items: alternatives.sameMuscles.filter((match) => fitsFilter(match.exercise)),
            },
            { label: 'SAME MUSCLE GROUP', items: plain(alternatives.sameGroup) },
        ].filter((tier) => tier.items.length > 0)
        : [];

    // A name the library does not list is still a favourite — one typed on a
    // workout and starred — and it is shown the way a custom name is.
    const entryFor = (name: string): LibraryExercise => (
        library?.exercises.find((exercise) => exercise.name === name) ?? { name, equipment: 'Custom' }
    );

    if (picks && !needle) {
        const offered = new Set(tiers.flatMap((tier) => tier.items.map((one) => one.exercise.name)));
        const fresh = (names: readonly string[]) => plain(
            names
                .filter((name) => name !== swapping?.exerciseName && !offered.has(name))
                .map(entryFor),
        );

        tiers.push({ label: 'FAVORITES', items: fresh(picks.favorites) });

        if (!swapping) {
            tiers.push({
                label: 'RECENT',
                items: fresh(picks.recent.filter((name) => !picks.isFavorite(name))).slice(0, RECENT_SHOWN),
            });
        }
    }

    const shownTiers = tiers.filter((tier) => tier.items.length > 0);
    const suggested = new Set(shownTiers.flatMap((tier) => tier.items.map((item) => item.exercise.name)));

    const candidates = (library?.exercises ?? []).filter((exercise) => (
        fitsEquipment(exercise)
        && exercise.name !== swapping?.exerciseName
        && !suggested.has(exercise.name)
    ));
    const here = candidates.filter(fitsGym);

    // Every word typed, in any order — see `searchMatch`. All but one of them
    // is a near miss, listed after the real matches and ahead of the button
    // that would file the typed name as something new.
    const results = here.filter((exercise) => searchMatch(exercise.name, needle) === 'full');
    const close = needle
        ? here.filter((exercise) => searchMatch(exercise.name, needle) === 'close')
        : [];

    // What a search finds that the gym chosen cannot do. Listed rather than
    // hidden, under the near misses: somebody who typed the name knows what
    // they want, and may know the gym better than its kit list does.
    const elsewhere = needle && gym && !everywhere
        ? candidates.filter((exercise) => !fitsGym(exercise) && searchMatch(exercise.name, needle) !== null)
        : [];

    // How much the gym is hiding from the lists, for the line that offers it
    // back. Counted over the library rather than over what is listed, so the
    // number does not change with which tier an exercise happened to land in.
    const hidden = gym && !everywhere && !needle
        ? (library?.exercises ?? []).filter((exercise) => (
            fitsEquipment(exercise)
            && exercise.name !== swapping?.exerciseName
            && !canDoAt(exercise, gym)
        )).length
        : 0;

    // A search has no sections, so the starred matches go first instead.
    // Stable, so the library's own order holds within each half.
    if (picks && needle) {
        results.sort((a, b) => Number(picks.isFavorite(b.name)) - Number(picks.isFavorite(a.name)));
    }

    // Offered once the query is long enough to be a name rather than a
    // half-typed search, and only when no spelling of it is listed already —
    // the library's, a described one, or one typed on an earlier workout.
    const folded = foldName(query);
    const showCustom = needle.length > 1
        && !(library?.exercises ?? []).some((exercise) => foldName(exercise.name) === folded);

    const title = swapping ? `Swap ${swapping.exerciseName}` : 'Add exercise';
    const carry = swapping?.carry;

    function item(exercise: LibraryExercise, shared: string[] | null = null) {
        const starred = picks?.isFavorite(exercise.name) ?? false;

        // Only ever non-empty while the gym's filter is waived, or for a
        // search's "not at" section: what it would take to do it here.
        const missing = missingAt(exercise, gym);

        return (
            <div className="picker__row" key={`${exercise.name}-${exercise.equipment}`}>
                <button
                    type="button"
                    className="picker__item"
                    disabled={busy}
                    onClick={() => onPick(exercise.name)}
                >
                    <span className="picker__item-body">
                        <span className="picker__item-name">{exercise.name}</span>
                        {/* Why it was suggested, for the one tier where that is
                            not obvious from the name: what it trains in common. */}
                        {shared ? (
                            <span className="picker__item-muscles">{shared.join(' · ')}</span>
                        ) : null}
                        {missing.length > 0 ? (
                            <span className="picker__item-missing">needs {missing.join(' · ')}</span>
                        ) : null}
                    </span>
                    <span className="picker__item-eq">{exercise.equipment}</span>
                </button>
                {/* Beside the row rather than in it: two nested buttons is not
                    valid HTML, and a star is not a pick. */}
                {picks ? (
                    <button
                        type="button"
                        className={starred ? 'picker__star picker__star--on' : 'picker__star'}
                        aria-pressed={starred}
                        aria-label={`Favourite ${exercise.name}`}
                        onClick={() => picks.toggle(exercise.name)}
                    >
                        {starred ? '★' : '☆'}
                    </button>
                ) : null}
            </div>
        );
    }

    return (
        <Sheet label={title} onClose={onClose} tall>
            <div className="picker__head">
                <div className="picker__bar">
                    <span className="picker__title">{title}</span>
                    <button type="button" className="picker__done" onClick={onClose}>
                        {swapping ? 'Cancel' : 'Done'}
                    </button>
                </div>
                {/* Before the suggestions rather than after a pick: the choice
                    is about the sets, not the exercise, and asking after the
                    tap would make the common swap cost one more. */}
                {carry ? (
                    <div className="picker__carry" role="group" aria-label="The sets logged on it">
                        {[false, true].map((withSets) => (
                            <button
                                key={String(withSets)}
                                type="button"
                                className={withSets === carry.withSets
                                    ? 'picker__carry-option picker__carry-option--on'
                                    : 'picker__carry-option'}
                                aria-pressed={withSets === carry.withSets}
                                onClick={() => carry.onChange(withSets)}
                            >
                                {withSets ? 'Move sets too' : 'Keep sets here'}
                            </button>
                        ))}
                    </div>
                ) : null}
                {swapping ? <p className="picker__note">{swapping.note}</p> : null}
                {picks?.error ? (
                    <p className="picker__note picker__note--error">
                        {`The star did not save: ${picks.error}`}
                    </p>
                ) : null}
                <input
                    className="picker__search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={swapping ? 'Search, or type any exercise' : 'Search or type a new exercise'}
                    aria-label="Search exercises"
                    autoComplete="off"
                    enterKeyHint="done"
                    maxLength={80}
                />
                {/* Where, above what with: the gym decides what is possible,
                    and the equipment chips narrow that down. Only once a gym is
                    saved — without one there is nothing to choose between. */}
                {gyms && gyms.gyms.length > 0 ? (
                    <div className="chips" role="group" aria-label="Where you are training">
                        {[null, ...gyms.gyms.map((one) => one.name)].map((name) => {
                            const on = name === (gym?.name ?? null);

                            return (
                                <button
                                    key={name ?? ''}
                                    type="button"
                                    className={on ? 'chip chip--on' : 'chip'}
                                    aria-pressed={on}
                                    onClick={() => {
                                        gyms.choose(name);
                                        setEverywhere(false);
                                    }}
                                >
                                    {name ?? 'Anywhere'}
                                </button>
                            );
                        })}
                    </div>
                ) : null}
                <div className="chips" role="group" aria-label="Equipment">
                    {filters.map((filter) => (
                        <button
                            key={filter}
                            type="button"
                            className={filter === equipment ? 'chip chip--on' : 'chip'}
                            onClick={() => setEquipment(filter)}
                            aria-pressed={filter === equipment}
                        >
                            {filter}
                        </button>
                    ))}
                </div>
            </div>

            <div className="picker__list">
                {shownTiers.map((tier) => (
                    <section key={tier.label} aria-label={tier.label.toLowerCase()}>
                        <span className="picker__section">{tier.label}</span>
                        {tier.items.map((suggestion) => item(suggestion.exercise, suggestion.shared))}
                    </section>
                ))}

                {shownTiers.length > 0 && results.length > 0 ? (
                    <span className="picker__section">EVERYTHING ELSE</span>
                ) : null}

                {results.map((exercise) => item(exercise))}

                {close.length > 0 ? (
                    <section aria-label="close matches">
                        <span className="picker__section">CLOSE MATCHES</span>
                        {close.map((exercise) => item(exercise))}
                    </section>
                ) : null}

                {gym && elsewhere.length > 0 ? (
                    <section aria-label={`not at ${gym.name}`}>
                        <span className="picker__section">NOT AT {gym.name.toUpperCase()}</span>
                        {elsewhere.map((exercise) => item(exercise))}
                    </section>
                ) : null}

                {/* Under what the library already has rather than over it: the
                    exercise with a history is the better pick, and a new name
                    is the answer only when nothing above is it. */}
                {showCustom ? (
                    <button
                        type="button"
                        className="picker__custom"
                        disabled={busy}
                        onClick={() => onPick(query.trim())}
                    >
                        + {swapping ? 'Swap to' : 'Add'} “{query.trim()}” as a custom exercise
                    </button>
                ) : null}

                {results.length === 0
                    && close.length === 0
                    && elsewhere.length === 0
                    && shownTiers.length === 0
                    && !showCustom ? (
                        <p className="picker__empty">
                            Nothing in the library matches. Type a name to add it as a custom exercise.
                        </p>
                    ) : null}

                {/* Last, where it does not push anything down: the way back to
                    whatever the gym's kit list ruled out. */}
                {gym && hidden > 0 ? (
                    <button type="button" className="picker__hidden" onClick={() => setEverywhere(true)}>
                        {hidden === 1 ? '1 more needs' : `${hidden} more need`} kit {gym.name} does
                        not have. Show {hidden === 1 ? 'it' : 'them'}
                    </button>
                ) : null}
                {gym && everywhere ? (
                    <button type="button" className="picker__hidden" onClick={() => setEverywhere(false)}>
                        Hide what {gym.name} cannot do
                    </button>
                ) : null}
            </div>
        </Sheet>
    );
}
