import { useId, useState } from 'react';

import { GROUPS, MUSCLES } from '../lib/groups';
import {
    kitGroupsFor,
    kitOf,
    loadOf,
    OWN_KIT,
    type CustomExerciseInput,
    type ExerciseLibrary,
    type Load,
} from '../lib/gym';
import {
    MAX_ALTERNATIVES,
    MAX_CUE,
    MAX_CUES,
    MAX_EXERCISE_NAME,
    MAX_MUSCLES,
    MAX_NEEDS,
    MAX_TAG,
} from '../lib/limits';

/** The ways a weight can be counted, as the form offers them. */
const LOADS: readonly { value: Load; label: string }[] = [
    { value: 'total', label: 'Whole weight' },
    { value: 'per-hand', label: 'Per hand' },
    { value: 'added', label: 'Added to bodyweight' },
    { value: 'assisted', label: 'Assistance' },
];

/** How a load reads in a sentence, for the note under the choice. */
const LOAD_NAMES: Record<Load, string> = {
    total: 'the whole weight',
    'per-hand': 'per hand',
    added: 'added to bodyweight',
    assisted: 'assistance',
};

function same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

interface ExerciseFormProps {
    /** What the form opens on: blank for a new one, the record for an edit. */
    initial: CustomExerciseInput;

    /**
     * Whether the name is settled. It is for an edit — sessions hold the name,
     * so it cannot change — and for describing a name a plan already uses,
     * where changing it would describe a different exercise from the one the
     * plan means.
     */
    nameFixed: boolean;
    editing: boolean;

    /** The merged library, for the equipment and family suggestions. */
    library: ExerciseLibrary | null;

    /** Why a name cannot be used, or null when it can. */
    refuse: (name: string) => string | null;

    busy: boolean;
    error: string | null;
    onSubmit: (input: CustomExerciseInput) => Promise<boolean>;
    onCancel: () => void;
}

/**
 * Describing an exercise of your own, in the shipped library's terms.
 *
 * Everything but the name is optional, as it is in the library — but the group
 * is the field this exists for. A name with no group counts toward nothing in
 * the builder's sets-per-group panel, which is the gap between a typed name and
 * a described one, and the form says so while it is empty.
 *
 * Group and muscles are choices rather than text: the tally and the logger's
 * swap sheet match them by spelling, so a typed "Delts" would be a description
 * that matched nothing. Equipment and the family are typed with suggestions,
 * because a kettlebell is a reasonable thing to own that the library has never
 * listed.
 *
 * The rest says what the library says of its own: the kit it needs, chosen
 * from the library's list so a gym's ticks match it — with room for kit the
 * list has never heard of — how its weight is logged, its stand-ins and how to
 * do it. Each is optional, and an edit sends every one of them, since the API
 * replaces the description whole: a field this form did not carry would be a
 * field an edit cleared.
 */
export function ExerciseForm({
    initial,
    nameFixed,
    editing,
    library,
    refuse,
    busy,
    error,
    onSubmit,
    onCancel,
}: ExerciseFormProps) {
    const [name, setName] = useState(initial.name);
    const [equipment, setEquipment] = useState(initial.equipment ?? '');
    const [group, setGroup] = useState<string | null>(initial.group ?? null);
    const [muscles, setMuscles] = useState<string[]>(initial.muscles ?? []);
    const [variationOf, setVariationOf] = useState(initial.variationOf ?? '');
    const [pattern, setPattern] = useState(initial.pattern ?? '');

    // What it needs. The API keeps an empty list as no list — "not said" —
    // which a gym filter cannot rule out, so it is also how "needs nothing"
    // is written: either way the exercise shows at every gym.
    const [needs, setNeeds] = useState<string[]>(initial.needs ?? []);
    const [otherKit, setOtherKit] = useState('');

    // Null is "from the equipment", which is what a description that does not
    // say gets — see `loadOf`.
    const [load, setLoad] = useState<Load | null>(initial.load ?? null);
    const [perSide, setPerSide] = useState(initial.perSide === true);
    const [alternatives, setAlternatives] = useState<string[]>(initial.alternatives ?? []);
    const [alternativeTyped, setAlternativeTyped] = useState('');
    const [cues, setCues] = useState((initial.cues ?? []).join('\n'));

    const equipmentList = useId();
    const familyList = useId();
    const patternList = useId();
    const exerciseList = useId();

    const trimmed = name.trim();

    // Not asked of a fixed name: it is already the one this describes.
    const refusal = nameFixed ? null : trimmed.length === 0 ? null : refuse(trimmed);
    const family = variationOf.trim();
    const selfFamily = family.length > 0 && family.toLowerCase() === trimmed.toLowerCase();

    // One cue a line; blank lines are spacing, not cues.
    const cueLines = cues.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
    const cueProblem = cueLines.length > MAX_CUES
        ? `${MAX_CUES} cues at most — the page shows them all, so fewer reads better.`
        : cueLines.some((line) => line.length > MAX_CUE)
            ? `Each cue is ${MAX_CUE} characters at most: a reminder, not a paragraph.`
            : null;
    const selfAlternative = alternatives.some((one) => same(one, trimmed));

    const canSubmit = trimmed.length > 0
        && refusal === null
        && !selfFamily
        && !selfAlternative
        && cueProblem === null
        && !busy;

    // What "from the equipment" comes to for the equipment typed so far.
    const derived = loadOf({ name: trimmed, equipment: equipment.trim() || 'Custom' });

    function toggleNeed(item: string) {
        setNeeds((current) => (
            current.some((one) => same(one, item))
                ? current.filter((one) => !same(one, item))
                : current.length >= MAX_NEEDS ? current : [...current, item]
        ));
    }

    function addOtherKit() {
        const typed = otherKit.trim();

        if (!typed || typed.length > MAX_TAG || needs.length >= MAX_NEEDS) return;

        // The list's spelling where it has the item after all, so a gym that
        // ticked it matches without anybody noticing the case was different.
        const item = kitOf(library).find((one) => same(one, typed)) ?? typed;

        if (!needs.some((one) => same(one, item))) setNeeds([...needs, item]);

        setOtherKit('');
    }

    function addAlternative() {
        const typed = alternativeTyped.trim();

        if (!typed || same(typed, trimmed) || alternatives.length >= MAX_ALTERNATIVES) return;

        // The library's spelling where it has one, so the alternative is the
        // exercise with the history rather than a second spelling of it.
        const listed = library?.exercises.find((exercise) => same(exercise.name, typed))?.name ?? typed;

        if (!alternatives.some((one) => same(one, listed))) setAlternatives([...alternatives, listed]);

        setAlternativeTyped('');
    }

    // Clicking a muscle adds it after the ones already chosen, so the order
    // of the taps is the order of the list — main muscle first, the way the
    // library writes it — and clicking one again takes it out.
    function toggleMuscle(muscle: string) {
        setMuscles((current) => (
            current.includes(muscle)
                ? current.filter((one) => one !== muscle)
                : current.length >= MAX_MUSCLES ? current : [...current, muscle]
        ));
    }

    async function submit() {
        if (!canSubmit) return;

        const input: CustomExerciseInput = { name: trimmed };

        if (equipment.trim()) input.equipment = equipment.trim();
        if (group) input.group = group;
        if (muscles.length > 0) input.muscles = muscles;
        if (family) input.variationOf = family;
        if (pattern.trim()) input.pattern = pattern.trim();
        if (needs.length > 0) input.needs = needs;
        if (load) input.load = load;
        if (perSide) input.perSide = true;
        if (alternatives.length > 0) input.alternatives = alternatives;
        if (cueLines.length > 0) input.cues = cueLines;

        if (await onSubmit(input)) onCancel();
    }

    return (
        <form
            className="panel exform"
            onSubmit={(event) => {
                event.preventDefault();
                void submit();
            }}
        >
            <div className="panel__head">
                <span className="panel__label panel__label--accent">
                    {editing ? 'EDIT EXERCISE' : 'NEW EXERCISE'}
                </span>
            </div>

            <div className="exform__row">
                <label className="field">
                    <span className="field__label">NAME</span>
                    <input
                        className="text-input"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        readOnly={nameFixed}
                        maxLength={MAX_EXERCISE_NAME}
                        placeholder="Landmine Press"
                        autoComplete="off"
                        autoFocus={!nameFixed}
                    />
                </label>
                <label className="field">
                    <span className="field__label">EQUIPMENT</span>
                    <input
                        className="text-input"
                        value={equipment}
                        onChange={(event) => setEquipment(event.target.value)}
                        list={equipmentList}
                        maxLength={MAX_TAG}
                        placeholder="Bar, Cable, Kettlebell…"
                        autoComplete="off"
                    />
                    <datalist id={equipmentList}>
                        {(library?.equipment ?? []).map((option) => (
                            <option key={option} value={option} />
                        ))}
                    </datalist>
                </label>
            </div>

            {nameFixed ? (
                <p className="panel__note">
                    {editing
                        ? 'The name is fixed: every plan and session that used it holds the name, '
                            + 'so a new name is a new exercise.'
                        : 'Describing a name your plans already use — every session logged under '
                            + 'it gets this description too.'}
                </p>
            ) : refusal ? (
                <p className="exform__problem">{refusal}</p>
            ) : null}

            <div className="exform__group">
                <span className="field__label">MUSCLE GROUP</span>
                <div className="exform__chips" role="group" aria-label="Muscle group">
                    {GROUPS.map((option) => (
                        <button
                            key={option}
                            type="button"
                            className={option === group ? 'chip chip--small chip--on' : 'chip chip--small'}
                            aria-pressed={option === group}
                            onClick={() => setGroup(option === group ? null : option)}
                        >
                            {option}
                        </button>
                    ))}
                </div>
                {group === null ? (
                    <p className="panel__note">
                        Without a group it counts toward nothing in the builder&rsquo;s sets per
                        group — which is most of the reason to describe it.
                    </p>
                ) : null}
            </div>

            <div className="exform__group">
                <span className="field__label">
                    {`TRAINS · UP TO ${MAX_MUSCLES}, MAIN ONE FIRST`}
                </span>
                <div className="exform__chips" role="group" aria-label="Muscles trained">
                    {MUSCLES.map((muscle) => {
                        const at = muscles.indexOf(muscle);

                        return (
                            <button
                                key={muscle}
                                type="button"
                                className={at >= 0 ? 'chip chip--small chip--on' : 'chip chip--small'}
                                aria-pressed={at >= 0}
                                disabled={at < 0 && muscles.length >= MAX_MUSCLES}
                                onClick={() => toggleMuscle(muscle)}
                            >
                                {at >= 0 ? `${at + 1} · ${muscle}` : muscle}
                            </button>
                        );
                    })}
                </div>
            </div>

            <label className="field exform__group">
                <span className="field__label">A VARIATION OF · OPTIONAL</span>
                <input
                    className="text-input"
                    value={variationOf}
                    onChange={(event) => setVariationOf(event.target.value)}
                    list={familyList}
                    maxLength={MAX_EXERCISE_NAME}
                    placeholder="Overhead Press"
                    autoComplete="off"
                />
                <datalist id={familyList}>
                    {(library?.exercises ?? [])
                        .filter((exercise) => exercise.variationOf === undefined)
                        .map((exercise) => <option key={exercise.name} value={exercise.name} />)}
                </datalist>
            </label>
            {selfFamily ? (
                <p className="exform__problem">An exercise cannot be a variation of itself.</p>
            ) : null}

            <div className="exform__group">
                <label className="field exform__group">
                    <span className="field__label">MOVEMENT PATTERN · OPTIONAL</span>
                    <input
                        className="text-input"
                        value={pattern}
                        onChange={(event) => setPattern(event.target.value)}
                        list={patternList}
                        maxLength={MAX_TAG}
                        placeholder="vertical-push"
                        autoComplete="off"
                    />
                    <datalist id={patternList}>
                        {[...new Set((library?.exercises ?? []).flatMap((exercise) => (
                            exercise.pattern === undefined ? [] : [exercise.pattern]
                        )))].sort().map((option) => <option key={option} value={option} />)}
                    </datalist>
                </label>
                <p className="panel__note exform__note">
                    The job it does. Exercises sharing a pattern stand in for each other in the
                    phone&rsquo;s swap sheet, even with different muscles listed.
                </p>
            </div>

            <div className="exform__group">
                <span className="field__label">HOW THE WEIGHT IS LOGGED</span>
                <div className="exform__chips" role="group" aria-label="How the weight is logged">
                    <button
                        type="button"
                        className={load === null ? 'chip chip--small chip--on' : 'chip chip--small'}
                        aria-pressed={load === null}
                        onClick={() => setLoad(null)}
                    >
                        From equipment
                    </button>
                    {LOADS.map((option) => (
                        <button
                            key={option.value}
                            type="button"
                            className={option.value === load ? 'chip chip--small chip--on' : 'chip chip--small'}
                            aria-pressed={option.value === load}
                            onClick={() => setLoad(option.value)}
                        >
                            {option.label}
                        </button>
                    ))}
                    <button
                        type="button"
                        className={perSide ? 'chip chip--small chip--on' : 'chip chip--small'}
                        aria-pressed={perSide}
                        onClick={() => setPerSide(!perSide)}
                    >
                        Reps per side
                    </button>
                </div>
                <p className="panel__note exform__note">
                    {load === null
                        ? `From the equipment, that is ${LOAD_NAMES[derived]}. `
                        : `Logged as ${LOAD_NAMES[load]}. `}
                    The phone labels its weight stepper by this, and the coaching export counts
                    volume by it.
                </p>
            </div>

            <div className="exform__group">
                <span className="field__label">
                    {`NEEDS · ${needs.length > 0 ? `${needs.length} OF UP TO ${MAX_NEEDS}` : 'NOTHING SAID'}`}
                </span>
                {kitGroupsFor(library, needs, OWN_KIT).map((kitGroup) => (
                    <div key={kitGroup.kind} className="exform__kit">
                        <span className="exform__kind">{kitGroup.kind}</span>
                        <div className="exform__chips" role="group" aria-label={kitGroup.kind}>
                            {kitGroup.items.map((item) => {
                                const on = needs.some((one) => same(one, item));

                                return (
                                    <button
                                        key={item}
                                        type="button"
                                        className={on ? 'chip chip--small chip--on' : 'chip chip--small'}
                                        aria-pressed={on}
                                        disabled={!on && needs.length >= MAX_NEEDS}
                                        onClick={() => toggleNeed(item)}
                                    >
                                        {item}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
                <div className="exform__inline">
                    <input
                        className="text-input"
                        value={otherKit}
                        onChange={(event) => setOtherKit(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                addOtherKit();
                            }
                        }}
                        maxLength={MAX_TAG}
                        placeholder="Kit the list does not have — a sled…"
                        aria-label="Other kit it needs"
                        autoComplete="off"
                    />
                    <button
                        type="button"
                        className="ghost"
                        onClick={addOtherKit}
                        disabled={!otherKit.trim() || needs.length >= MAX_NEEDS}
                    >
                        Add kit
                    </button>
                </div>
                <p className="panel__note exform__note">
                    Everything a gym has to have for it to be done there. With nothing ticked —
                    as for a move that takes no kit — a gym filter has nothing to rule it out
                    by, so it shows at every gym.
                </p>
            </div>

            <div className="exform__group">
                <span className="field__label">
                    {`ALTERNATIVES · BEST FIRST, UP TO ${MAX_ALTERNATIVES}`}
                </span>
                {alternatives.length > 0 ? (
                    <div className="exform__chips">
                        {alternatives.map((one, index) => (
                            <button
                                key={one}
                                type="button"
                                className="chip chip--small chip--on"
                                onClick={() => setAlternatives(alternatives.filter((other) => other !== one))}
                                aria-label={`Remove ${one}`}
                            >
                                {`${index + 1} · ${one} ×`}
                            </button>
                        ))}
                    </div>
                ) : null}
                <div className="exform__inline">
                    <input
                        className="text-input"
                        value={alternativeTyped}
                        onChange={(event) => setAlternativeTyped(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                addAlternative();
                            }
                        }}
                        list={exerciseList}
                        maxLength={MAX_EXERCISE_NAME}
                        placeholder="What to do when it is taken"
                        aria-label="Add an alternative"
                        disabled={alternatives.length >= MAX_ALTERNATIVES}
                        autoComplete="off"
                    />
                    <datalist id={exerciseList}>
                        {(library?.exercises ?? [])
                            .filter((exercise) => !same(exercise.name, trimmed))
                            .map((exercise) => <option key={exercise.name} value={exercise.name} />)}
                    </datalist>
                    <button
                        type="button"
                        className="ghost"
                        onClick={addAlternative}
                        disabled={!alternativeTyped.trim() || alternatives.length >= MAX_ALTERNATIVES}
                    >
                        Add
                    </button>
                </div>
                {selfAlternative ? (
                    <p className="exform__problem">An exercise cannot be its own alternative.</p>
                ) : null}
            </div>

            <label className="field exform__group">
                <span className="field__label">{`HOW TO · ONE CUE A LINE, UP TO ${MAX_CUES}`}</span>
                <textarea
                    className="text-area"
                    value={cues}
                    onChange={(event) => setCues(event.target.value)}
                    rows={4}
                    placeholder={'Brace before you lower it\nDrive through the whole foot'}
                />
            </label>
            {cueProblem ? <p className="exform__problem">{cueProblem}</p> : null}

            {error ? <p className="exform__problem">{error}</p> : null}

            <div className="exform__actions">
                <button type="button" className="ghost" onClick={onCancel}>
                    Cancel
                </button>
                <button type="submit" className="primary" disabled={!canSubmit}>
                    {busy ? 'Saving…' : editing ? 'Save changes' : 'Add exercise'}
                </button>
            </div>
        </form>
    );
}
