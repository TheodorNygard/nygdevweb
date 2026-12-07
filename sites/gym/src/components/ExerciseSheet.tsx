import { useState } from 'react';

import { Sheet } from './Sheet';
import { useGymsContext } from '../hooks/useGyms';
import { useSwapsContext } from '../hooks/useSwaps';
import { loadSentence, sessionDateLabel, setText } from '../lib/format';
import { alternativesFor, findExercise, loadOf, missingAt } from '../lib/library';
import { recordOf, type SessionWithSets } from '../lib/records';
import type { ExerciseLibrary, LibraryExercise } from '../lib/types';

/**
 * How many of the worked-out alternatives are listed under the hand-picked
 * ones. The swap sheet has the rest; this is a page about one exercise.
 */
const MORE_SHOWN = 5;

interface ExerciseSheetProps {
    library: ExerciseLibrary | null;
    exerciseName: string;

    /** Sessions with their sets on, for last time and best. */
    sessions: readonly SessionWithSets[];

    /** How many days back `sessions` reach, which is what "best" means here. */
    days: number;
    loading: boolean;

    /** The session open on the logger: this time, not last time. */
    excludeId: string | null;
    onClose: () => void;
}

/** "Leg Press", "Bench and Rack", "Barbell, Bench and Rack". */
function listOf(items: readonly string[]): string {
    if (items.length <= 1) return items.join('');

    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * One exercise's page: what it is, what it takes, how it is logged and done,
 * where it stands, and what can stand in for it.
 *
 * Opened by tapping an exercise — on a day's sheet before a workout, or from
 * the logger during one — so it answers the questions asked at those moments:
 * can this gym do it, what did I do last time, how heavy have I gone, and what
 * do I do instead when it is taken. Every alternative is a tap away from its
 * own page, with a way back, and a tap away from being one of the user's own
 * swaps: what the swap sheet lists first when this exercise is taken.
 *
 * Last time and best are read from the sessions the app already holds with
 * their sets — the last few months — so opening this costs nothing, and a best
 * is said to be a best of those months rather than of all time.
 */
export function ExerciseSheet({
    library,
    exerciseName,
    sessions,
    days,
    loading,
    excludeId,
    onClose,
}: ExerciseSheetProps) {
    // The pages opened from this one, so an alternative looked at is one tap
    // from the exercise it was an alternative to.
    const [trail, setTrail] = useState<string[]>([exerciseName]);
    const name = trail[trail.length - 1] ?? exerciseName;
    const previous = trail.length > 1 ? trail[trail.length - 2] : undefined;

    const swaps = useSwapsContext();
    const gym = useGymsContext()?.current ?? null;

    const exercise = findExercise(library, name);
    const load = loadOf(exercise);
    const perSide = exercise?.perSide === true;
    const record = recordOf(sessions, name, load, excludeId ?? undefined);

    const yours = swaps?.swapsFor(name) ?? [];
    const alternatives = alternativesFor(library, name, undefined, yours);
    const more = [
        ...alternatives.variations,
        ...alternatives.samePattern,
        ...alternatives.sameMuscles.map((match) => match.exercise),
        ...alternatives.sameGroup,
    ].slice(0, MORE_SHOWN);

    const missing = exercise ? missingAt(exercise, gym) : [];

    function open(next: string) {
        setTrail((held) => [...held, next]);
    }

    function back() {
        setTrail((held) => (held.length > 1 ? held.slice(0, -1) : held));
    }

    // An alternative: its name opens its page, and the toggle beside it makes
    // it one of this exercise's swaps or stops it being one.
    function alternative(other: LibraryExercise, pinned: boolean, position?: number) {
        const away = gym ? missingAt(other, gym) : [];

        return (
            <div className="xs__alt" key={other.name}>
                <button type="button" className="xs__alt-name" onClick={() => open(other.name)}>
                    <span className="xs__alt-title">{other.name}</span>
                    <span className="xs__alt-sub">
                        {other.equipment}
                        {gym && away.length > 0 ? ` · not at ${gym.name}` : ''}
                    </span>
                </button>
                {swaps && pinned && position !== undefined && position > 0 ? (
                    <button
                        type="button"
                        className="xs__alt-act"
                        onClick={() => swaps.promote(name, other.name)}
                        aria-label={`Move ${other.name} up your swaps for ${name}`}
                    >
                        ↑
                    </button>
                ) : null}
                {swaps ? (
                    <button
                        type="button"
                        className={pinned ? 'xs__alt-act xs__alt-act--on' : 'xs__alt-act'}
                        aria-pressed={pinned}
                        onClick={() => swaps.toggle(name, other.name)}
                        aria-label={pinned
                            ? `Remove ${other.name} from your swaps for ${name}`
                            : `Add ${other.name} to your swaps for ${name}`}
                    >
                        {pinned ? '×' : '+'}
                    </button>
                ) : null}
            </div>
        );
    }

    const eyebrow = [
        exercise?.equipment ?? 'Custom',
        exercise?.group,
        perSide ? 'one side at a time' : undefined,
    ].filter(Boolean).join(' · ').toUpperCase();

    return (
        <Sheet label={`About ${name}`} onClose={onClose}>
            {previous !== undefined ? (
                <button type="button" className="xs__back" onClick={back}>
                    ‹ {previous}
                </button>
            ) : null}

            <div className="sheet__eyebrow">{eyebrow}</div>
            <div className="sheet__title">{name}</div>

            {exercise?.variationOf ? (
                <p className="xs__family">
                    A variation of{' '}
                    <button type="button" className="xs__link" onClick={() => open(exercise.variationOf ?? name)}>
                        {exercise.variationOf}
                    </button>
                </p>
            ) : null}

            {!exercise ? (
                <p className="xs__text">
                    Not in the library — a name typed on a workout. Describe it in gymbro, under
                    Library, and it gets a page like every other: what it trains, what it needs and
                    how to do it.
                </p>
            ) : null}

            {gym && exercise?.needs !== undefined ? (
                <p className={missing.length > 0 ? 'xs__where xs__where--no' : 'xs__where'}>
                    {missing.length > 0
                        ? `Not at ${gym.name}: it needs ${listOf(missing)}.`
                        : `${gym.name} has everything it needs.`}
                </p>
            ) : null}

            <div className="xs__stats">
                <div className="xs__stat">
                    <div className="tile__key">
                        LAST TIME
                        {record.last ? ` · ${sessionDateLabel(record.last.sessionId).toUpperCase()}` : ''}
                    </div>
                    {record.last ? (
                        record.last.sets.map((set, index) => (
                            <div className="xs__stat-value" key={index}>{setText(set, load, perSide)}</div>
                        ))
                    ) : (
                        <div className="xs__stat-none">
                            {loading ? 'Reading…' : `Not in the last ${days} days`}
                        </div>
                    )}
                </div>
                <div className="xs__stat">
                    {/* The window goes under the set rather than in the label:
                        "LEAST HELP · 90 DAYS" is a line longer than a tile on a
                        phone, and the two labels should sit level. */}
                    <div className="tile__key">{load === 'assisted' ? 'LEAST HELP' : 'HEAVIEST'}</div>
                    {record.best ? (
                        <>
                            <div className="xs__stat-value">{setText(record.best.set, load, perSide)}</div>
                            <div className="xs__stat-none">
                                {`${sessionDateLabel(record.best.sessionId)} · `}
                                {record.sessionCount === 1 ? 'one session' : `${record.sessionCount} sessions`}
                                {` in ${days} days`}
                            </div>
                        </>
                    ) : (
                        <div className="xs__stat-none">{loading ? 'Reading…' : '—'}</div>
                    )}
                </div>
            </div>

            {exercise?.muscles && exercise.muscles.length > 0 ? (
                <>
                    <span className="xs__label">TRAINS</span>
                    <p className="xs__text">{exercise.muscles.join(' · ')}</p>
                </>
            ) : null}

            {exercise?.needs !== undefined ? (
                <>
                    <span className="xs__label">NEEDS</span>
                    {exercise.needs.length === 0 ? (
                        <p className="xs__text">Nothing — it can be done anywhere.</p>
                    ) : (
                        <div className="xs__kit">
                            {exercise.needs.map((item) => (
                                <span
                                    key={item}
                                    className={missing.includes(item) ? 'xs__kit-item xs__kit-item--missing' : 'xs__kit-item'}
                                >
                                    {item}
                                </span>
                            ))}
                        </div>
                    )}
                </>
            ) : null}

            <span className="xs__label">LOGGING IT</span>
            <p className="xs__text">{loadSentence(load, perSide)}</p>

            {exercise?.cues && exercise.cues.length > 0 ? (
                <>
                    <span className="xs__label">HOW TO</span>
                    <ol className="xs__cues">
                        {exercise.cues.map((cue) => <li key={cue}>{cue}</li>)}
                    </ol>
                </>
            ) : null}

            {swaps?.error ? <p className="picker__note picker__note--error">{swaps.error}</p> : null}

            {alternatives.yours.length > 0 ? (
                <>
                    <span className="xs__label">YOUR SWAPS · LISTED FIRST WHEN IT IS TAKEN</span>
                    <div className="xs__alts">
                        {alternatives.yours.map((other, index) => alternative(other, true, index))}
                    </div>
                </>
            ) : null}

            {alternatives.suggested.length > 0 || more.length > 0 ? (
                <>
                    <span className="xs__label">
                        {swaps ? 'ALTERNATIVES · + MAKES ONE YOUR SWAP' : 'ALTERNATIVES'}
                    </span>
                    <div className="xs__alts">
                        {[...alternatives.suggested, ...more].map((other) => alternative(other, false))}
                    </div>
                </>
            ) : null}
        </Sheet>
    );
}
