import { useId, useRef, useState } from 'react';

import {
    alternativesFor,
    findExercise,
    loadOf,
    loadSentence,
    MAX_SWAPS_PER_EXERCISE,
    missingAt,
    recordOf,
    sessionDateLabel,
    setText,
    useDialog,
    type DatedSession,
    type ExerciseLibrary,
    type LibraryExercise,
    type SavedGym,
    type SwapsState,
} from '../lib/gym';

/** The worked-out alternatives listed under the hand-picked ones. */
const MORE_SHOWN = 8;

interface ExerciseModalProps {
    library: ExerciseLibrary | null;
    exerciseName: string;

    /** Every workout of the last year, with its sets — for last time and best. */
    sessions: readonly DatedSession[];
    days: number;
    loading: boolean;

    /** The read behind `sessions` failed — the banner says why. */
    failed: boolean;
    swaps: SwapsState;

    /** The gym this browser is filtering to, if any. */
    gym: SavedGym | null;
    onClose: () => void;
}

/** "Leg Press", "Bench and Rack", "Barbell, Bench and Rack". */
function listOf(items: readonly string[]): string {
    if (items.length <= 1) return items.join('');

    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * One exercise's page, as the phone shows it after a tap — what it trains and
 * needs, how its weight is logged, how to do it, last time and best — with the
 * room a desk has for curating its swaps: reordering them, and adding any
 * exercise at all rather than only the ones suggested.
 *
 * The swaps are the account's, so a list put together here is what the phone's
 * swap sheet opens on the next time this exercise is taken.
 */
export function ExerciseModal({
    library,
    exerciseName,
    sessions,
    days,
    loading,
    failed,
    swaps,
    gym,
    onClose,
}: ExerciseModalProps) {
    const [trail, setTrail] = useState<string[]>([exerciseName]);
    const [adding, setAdding] = useState('');
    const name = trail[trail.length - 1] ?? exerciseName;
    const previous = trail.length > 1 ? trail[trail.length - 2] : undefined;

    const panel = useRef<HTMLElement>(null);
    const root = useDialog<HTMLDivElement>(onClose, panel);
    const namesList = useId();

    const exercise = findExercise(library, name);
    const load = loadOf(exercise);
    const perSide = exercise?.perSide === true;
    const record = recordOf(sessions, name, load);

    const yours = swaps.swapsFor(name);
    const alternatives = alternativesFor(library, name, undefined, yours);
    const more = [
        ...alternatives.variations,
        ...alternatives.samePattern,
        ...alternatives.sameMuscles.map((match) => match.exercise),
        ...alternatives.sameGroup,
    ].slice(0, MORE_SHOWN);
    const missing = exercise ? missingAt(exercise, gym) : [];
    const full = yours.length >= MAX_SWAPS_PER_EXERCISE;

    // How far back the read goes, as the stats say it. A year is the
    // planner's read, and "365 days" is a number to work out.
    const span = days === 365 ? 'past year' : `last ${days} days`;
    const notFound = loading
        ? `Reading the ${span}…`
        : failed
            ? 'Your workouts could not be read just now.'
            : `Not in the ${span}`;

    function open(next: string) {
        setAdding('');
        setTrail((held) => [...held, next]);
    }

    function back() {
        setAdding('');
        setTrail((held) => (held.length > 1 ? held.slice(0, -1) : held));
    }

    function addTyped() {
        const typed = adding.trim();

        if (!typed || typed.toLowerCase() === name.toLowerCase()) return;

        // The library's spelling when it has the name, so the swap points at
        // the exercise with the history rather than at a second spelling.
        const listed = library?.exercises.find((one) => one.name.toLowerCase() === typed.toLowerCase());

        if (!swaps.isSwap(name, listed?.name ?? typed)) swaps.toggle(name, listed?.name ?? typed);

        setAdding('');
    }

    function row(other: LibraryExercise, pinned: boolean, position?: number) {
        const away = missingAt(other, gym);

        return (
            <div className="xm__alt" key={other.name}>
                <button type="button" className="xm__alt-name" onClick={() => open(other.name)}>
                    <span className="xm__alt-title">{other.name}</span>
                    <span className="xm__alt-sub">
                        {other.equipment}
                        {gym && away.length > 0 ? ` · not at ${gym.name}` : ''}
                    </span>
                </button>
                {pinned && position !== undefined && position > 0 ? (
                    <button
                        type="button"
                        className="table__act"
                        onClick={() => swaps.promote(name, other.name)}
                        aria-label={`Move ${other.name} up your swaps for ${name}`}
                    >
                        ↑ UP
                    </button>
                ) : null}
                <button
                    type="button"
                    className={pinned ? 'table__act' : 'table__act table__act--add'}
                    disabled={!pinned && full}
                    onClick={() => swaps.toggle(name, other.name)}
                    aria-label={pinned
                        ? `Remove ${other.name} from your swaps for ${name}`
                        : `Add ${other.name} to your swaps for ${name}`}
                >
                    {pinned ? 'REMOVE' : '+ SWAP'}
                </button>
            </div>
        );
    }

    const eyebrow = [
        exercise?.equipment ?? 'Custom',
        exercise?.group,
        exercise?.pattern?.replace(/-/g, ' '),
        perSide ? 'one side at a time' : undefined,
    ].filter(Boolean).join(' · ').toUpperCase();

    return (
        <div className="modal" role="dialog" aria-modal="true" aria-label={`About ${name}`} ref={root}>
            <button type="button" className="modal__scrim" aria-label="Close" onClick={onClose} />
            <section className="modal__panel modal__panel--wide" ref={panel} tabIndex={-1}>
                <div className="modal__head">
                    {previous !== undefined ? (
                        <button type="button" className="xm__back" onClick={back}>
                            ‹ {previous}
                        </button>
                    ) : null}
                    <div className="modal__title-row">
                        <div style={{ minWidth: 0 }}>
                            <div className="modal__eyebrow">{eyebrow}</div>
                            <div className="modal__title">{name}</div>
                        </div>
                        <button type="button" className="modal__done" onClick={onClose}>
                            Done
                        </button>
                    </div>
                    {exercise?.variationOf ? (
                        <p className="modal__lede">
                            A variation of{' '}
                            <button
                                type="button"
                                className="xm__link"
                                onClick={() => open(exercise.variationOf ?? name)}
                            >
                                {exercise.variationOf}
                            </button>
                            .
                        </p>
                    ) : null}
                    {!exercise ? (
                        <p className="modal__lede">
                            Not described — a name typed into a picker. Describe it from the
                            Library table and it gets the rest of this page.
                        </p>
                    ) : null}
                </div>

                <div className="modal__body modal__body--sections">
                    {gym && exercise?.needs !== undefined ? (
                        <p className={missing.length > 0 ? 'xm__where xm__where--no' : 'xm__where'}>
                            {missing.length > 0
                                ? `Not at ${gym.name}: it needs ${listOf(missing)}.`
                                : `${gym.name} has everything it needs.`}
                        </p>
                    ) : null}

                    <div className="xm__stats">
                        <div className="xm__stat">
                            <span className="modal__section">
                                LAST TIME
                                {record.last ? ` · ${sessionDateLabel(record.last.sessionId).toUpperCase()}` : ''}
                            </span>
                            {record.last ? (
                                <span className="xm__stat-value">
                                    {record.last.sets.map((set) => setText(set, load, perSide)).join(', ')}
                                </span>
                            ) : (
                                <span className="xm__stat-none">{notFound}</span>
                            )}
                        </div>
                        <div className="xm__stat">
                            <span className="modal__section">
                                {`${load === 'assisted' ? 'LEAST HELP' : 'HEAVIEST'} · ${span.toUpperCase()}`}
                            </span>
                            {record.best ? (
                                <span className="xm__stat-value">
                                    {setText(record.best.set, load, perSide)}
                                    <span className="xm__stat-none">
                                        {` · ${sessionDateLabel(record.best.sessionId)}`}
                                        {record.sessionCount > 1 ? ` · ${record.sessionCount} sessions` : ''}
                                    </span>
                                </span>
                            ) : (
                                <span className="xm__stat-none">{loading ? 'Reading…' : '—'}</span>
                            )}
                        </div>
                    </div>

                    <div className="xm__grid">
                        <div>
                            {exercise?.muscles && exercise.muscles.length > 0 ? (
                                <>
                                    <div className="modal__section">TRAINS</div>
                                    <p className="xm__text">{exercise.muscles.join(' · ')}</p>
                                </>
                            ) : null}

                            {exercise?.needs !== undefined ? (
                                <>
                                    <div className="modal__section">NEEDS</div>
                                    {exercise.needs.length === 0 ? (
                                        <p className="xm__text">Nothing — it can be done anywhere.</p>
                                    ) : (
                                        <div className="xm__kit">
                                            {exercise.needs.map((item) => (
                                                <span
                                                    key={item}
                                                    className={missing.includes(item)
                                                        ? 'xm__kit-item xm__kit-item--missing'
                                                        : 'xm__kit-item'}
                                                >
                                                    {item}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ) : null}

                            <div className="modal__section">LOGGING IT</div>
                            <p className="xm__text">{loadSentence(load, perSide)}</p>
                        </div>

                        <div>
                            {exercise?.cues && exercise.cues.length > 0 ? (
                                <>
                                    <div className="modal__section">HOW TO</div>
                                    <ol className="xm__cues">
                                        {exercise.cues.map((cue) => <li key={cue}>{cue}</li>)}
                                    </ol>
                                </>
                            ) : null}
                        </div>
                    </div>

                    <div className="modal__section">
                        YOUR SWAPS · WHAT THE PHONE OFFERS FIRST WHEN IT IS TAKEN
                    </div>
                    {alternatives.yours.length > 0 ? (
                        <div className="rows">
                            {alternatives.yours.map((other, index) => row(other, true, index))}
                        </div>
                    ) : (
                        <p className="xm__text xm__text--muted">
                            None yet. Add the ones you reach for below — they go to the top of the
                            phone&rsquo;s swap sheet, above everything it works out for itself.
                        </p>
                    )}
                    <form
                        className="xm__add"
                        onSubmit={(event) => {
                            event.preventDefault();
                            addTyped();
                        }}
                    >
                        <input
                            className="text-input"
                            value={adding}
                            onChange={(event) => setAdding(event.target.value)}
                            list={namesList}
                            placeholder={full ? `${MAX_SWAPS_PER_EXERCISE} is the most` : 'Any exercise…'}
                            disabled={full}
                            aria-label={`Add a swap for ${name}`}
                            autoComplete="off"
                        />
                        <datalist id={namesList}>
                            {(library?.exercises ?? [])
                                .filter((one) => one.name !== name)
                                .map((one) => <option key={one.name} value={one.name} />)}
                        </datalist>
                        <button type="submit" className="ghost" disabled={full || adding.trim() === ''}>
                            Add swap
                        </button>
                    </form>
                    {swaps.error ? <p className="exform__problem">{swaps.error}</p> : null}

                    {alternatives.suggested.length > 0 || more.length > 0 ? (
                        <>
                            <div className="modal__section">ALTERNATIVES</div>
                            <div className="rows">
                                {[...alternatives.suggested, ...more].map((other) => row(other, false))}
                            </div>
                        </>
                    ) : null}
                </div>
            </section>
        </div>
    );
}
