import { useMemo, useState } from 'react';

import { DayPlanSheet } from '../components/DayPlanSheet';
import { GymsPanel } from '../components/GymsPanel';
import { Sheet } from '../components/Sheet';
import { Stepper } from '../components/Stepper';
import type { TemplatesState } from '../hooks/useTemplates';
import { daysForWeek, draftIn, isRestWeek, repsInTank, sessionsFor } from '../lib/block';
import { THEMES, type Theme } from '../lib/theme';
import type {
    CurrentBlock,
    DayInput,
    ExerciseLibrary,
    Mesocycle,
    MesocycleSummary,
} from '../lib/types';

/** The API's bounds, and the prototype's: 3–8 weeks of 2–6 workout days. */
const MIN_WEEKS = 3;
const MAX_WEEKS = 8;
const MIN_DAYS = 2;
const MAX_DAYS = 6;

/**
 * What a new day is called before it is named — its position, the same
 * fallback `lib/block` uses for a day with no label.
 */
function defaultLabel(index: number): string {
    return `Day ${index + 1}`;
}

interface Draft {
    name: string;
    weeks: number;

    // The whole day, plan included: `days` is replaced wholesale by the PATCH,
    // so holding only labels here is how a save would clear every plan.
    days: DayInput[];
}

function draftOf(mesocycle: Mesocycle | null): Draft {
    if (!mesocycle) {
        return {
            name: 'Block 1',
            weeks: 5,
            days: Array.from({ length: 4 }, (_, index) => ({ label: defaultLabel(index), plan: [] })),
        };
    }

    return {
        name: mesocycle.name,
        weeks: mesocycle.weeks,
        days: mesocycle.days.map((day) => ({ label: day.label, plan: day.plan })),
    };
}

/** "D1", "D1 and D3", "D1, D2 and D4". */
function listOf(items: string[]): string {
    if (items.length <= 1) return items.join('');

    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function samePlan(a: DayInput, b: DayInput): boolean {
    return a.label === b.label
        && a.plan.length === b.plan.length
        && a.plan.every((exercise, index) => {
            const other = b.plan[index];

            return other !== undefined
                && exercise.exerciseName === other.exerciseName
                && exercise.sets === other.sets;
        });
}

function sameDraft(a: Draft, b: Draft): boolean {
    return a.name === b.name
        && a.weeks === b.weeks
        && a.days.length === b.days.length
        && a.days.every((day, index) => {
            const other = b.days[index];

            return other !== undefined && samePlan(day, other);
        });
}

/**
 * The Plan tab's unsaved edits, and the day sheet open over them.
 *
 * Held by `App` rather than by this screen, because the screen is unmounted
 * whenever another tab is picked — and a half-planned block lost to a glance at
 * Today is a draft nobody trusts the tab with twice.
 *
 * `blockId` and `base` say what the edits were made against. They apply only
 * while the server still holds that: a create, a switch, a save or another
 * device moving the block under them drops them, which is the same reset the
 * screen made when it owned the draft. Compared by content rather than by
 * identity, so a reload that brings back the same block — every back-out of
 * the session screen does one — leaves the edits alone.
 */
export interface PlanDraft {
    blockId: string | null;
    base: Draft;
    draft: Draft;

    /** Which day's plan is being edited, by position. Null is the common case. */
    planningDay: number | null;
}

interface PlanScreenProps {
    block: CurrentBlock;

    /** The edits in progress, if any; see `PlanDraft`. */
    held: PlanDraft | null;
    onHold: (next: PlanDraft) => void;

    /** Every block this user has planned, newest first. */
    blocks: MesocycleSummary[];
    blocksLoading: boolean;
    onOpenBlock: (block: MesocycleSummary) => void;

    /** For the equipment chip beside a planned exercise, and the picker. */
    library: ExerciseLibrary | null;

    /** Saved and built-in day plans, for the template sheet inside the day's. */
    templates: TemplatesState;
    busy: boolean;
    onSave: (patch: { name: string; weeks: number; days: DayInput[] }) => void;
    onCreate: (plan: { name: string; weeks: number; days: DayInput[] }) => void;
    onSignOut: () => void;
    account: string;

    /** The same state the LOGBOOK mark on Today cycles through. */
    theme: Theme;
    onTheme: (theme: Theme) => void;
}

/**
 * The Plan tab owns the block: its length, how many days it holds, and what
 * they are called. Editing is safe by construction — sessions are keyed on
 * their date rather than their position, so shortening a block hides cells
 * rather than orphaning workouts.
 *
 * The draft is local until Save: a PATCH per keystroke would be a write per
 * character on a field only meaningful once it is finished.
 */
export function PlanScreen({
    block,
    held,
    onHold,
    blocks,
    blocksLoading,
    onOpenBlock,
    library,
    templates,
    busy,
    onSave,
    onCreate,
    onSignOut,
    account,
    theme,
    onTheme,
}: PlanScreenProps) {
    const saved = useMemo(() => draftOf(block.mesocycle), [block.mesocycle]);
    const blockId = block.mesocycle?.id ?? null;
    const [confirmFresh, setConfirmFresh] = useState(false);

    // The held edits, unless the saved block changed under them — a create, a
    // switch, or another device. The alternative is showing edits against a
    // block that no longer exists. Derived rather than reset, so there is no
    // render in which the stale draft is on screen; the next edit replaces it.
    const live = held !== null && held.blockId === blockId && sameDraft(held.base, saved)
        ? held
        : null;
    const draft = live?.draft ?? saved;
    const planningDay = live?.planningDay ?? null;

    function setDraft(next: Draft) {
        onHold({ blockId, base: saved, draft: next, planningDay });
    }

    function setPlanningDay(next: number | null) {
        onHold({ blockId, base: saved, draft, planningDay: next });
    }

    const dirty = !sameDraft(draft, saved);
    const exists = block.mesocycle !== null;

    function setDays(count: number) {
        const days = draft.days.slice();

        while (days.length < count) {
            days.push({
                label: defaultLabel(days.length),
                plan: [],
            });
        }

        setDraft({ ...draft, days: days.slice(0, count) });
    }

    function rename(index: number, label: string) {
        setDraft({
            ...draft,
            days: draft.days.map((existing, position) => (
                position === index ? { ...existing, label } : existing
            )),
        });
    }

    function replan(index: number, plan: DayInput['plan']) {
        setDraft({
            ...draft,
            days: draft.days.map((existing, position) => (
                position === index ? { ...existing, plan } : existing
            )),
        });
    }

    // Drawn from the *draft*, so stepping weeks up or down previews the block
    // before it is saved. Cells outside the new bounds stop being drawn, which
    // is what the API does to them rather than deleting anything.
    const rows = Array.from({ length: draft.weeks }, (_, index) => {
        const week = index + 1;

        // How many days this row actually runs: all of them, or the one or two
        // the rest week keeps.
        const runs = daysForWeek(draft.days.length, week, draft.weeks);

        return {
            week,

            // Read off the *draft's* length too, so stepping weeks up or down
            // moves the whole ramp with it — the last row is always the rest
            // week, whatever the block is being resized to.
            rest: isRestWeek(week, draft.weeks),
            tank: repsInTank(week, draft.weeks),
            cells: draft.days.map((_, dayIndex) => {
                const cell = sessionsFor(block.sessions, week, dayIndex);
                const submitted = cell.some((session) => session.status === 'submitted');

                // A day this week does not run is drawn rather than dropped, so
                // the columns stay columns — except where something is already
                // filed against it, which is a workout and reads as one.
                if (dayIndex >= runs && cell.length === 0) return { dayIndex, state: 'off' };

                return {
                    dayIndex,
                    state: submitted ? 'done' : draftIn(cell) ? 'draft' : 'planned',
                };
            }),
        };
    });

    // What the deload comes out at for this cadence, for the note under the map.
    const restRuns = daysForWeek(draft.days.length, draft.weeks, draft.weeks);

    // Every day needs a name. It does not need an exercise: a first block
    // starts with every day empty, and refusing to save until the last one was
    // planned made a plan written a day at a time unsavable — and the very
    // first block uncreatable. gymbro made the same call for the same reason.
    const unnamed = draft.days.some((day) => day.label.trim().length === 0);
    const unplanned = draft.days
        .map((day, index) => (day.plan.length === 0 ? `D${index + 1}` : null))
        .filter((badge): badge is string => badge !== null);

    const canSave = draft.name.trim().length > 0 && !unnamed;

    // Why Save is disabled, said under it rather than left to guesswork.
    const blocker = draft.name.trim().length === 0
        ? 'Name the block before saving.'
        : unnamed
            ? 'Give every day a name before saving.'
            : null;

    // Not a blocker, but still worth saying: a day with nothing in it opens in
    // the logger as a blank session, which is the problem the plan exists to
    // solve. Worded as gymbro's builder words it.
    const unplannedNote = unplanned.length > 0
        ? `${listOf(unplanned)} ${unplanned.length === 1 ? 'has' : 'have'} no exercises. `
            + 'It can still be saved, but a day with nothing on it opens in the logger as a '
            + 'blank session — which is the problem the plan exists to solve.'
        : null;

    return (
        <div className="screen">
            <h1 className="title">Mesocycle</h1>
            <p className="lede">
                3–8 weeks, 2–6 workouts per week — the last week a rest week, at half the sets
                and one or two sessions. Changing the plan never touches sessions you have
                already logged.
            </p>

            <section className="panel">
                <div className="field-label">BLOCK NAME</div>
                <input
                    className="text-input"
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                    aria-label="Block name"
                    maxLength={80}
                />

                <div className="stepper-row">
                    <Stepper
                        label="WEEKS"
                        value={String(draft.weeks)}
                        onDecrease={() => setDraft({ ...draft, weeks: draft.weeks - 1 })}
                        onIncrease={() => setDraft({ ...draft, weeks: draft.weeks + 1 })}
                        canDecrease={draft.weeks > MIN_WEEKS}
                        canIncrease={draft.weeks < MAX_WEEKS}
                    />
                    <Stepper
                        label="DAYS / WEEK"
                        value={String(draft.days.length)}
                        onDecrease={() => setDays(draft.days.length - 1)}
                        onIncrease={() => setDays(draft.days.length + 1)}
                        canDecrease={draft.days.length > MIN_DAYS}
                        canIncrease={draft.days.length < MAX_DAYS}
                    />
                </div>
            </section>

            <span className="section-label">WORKOUT DAYS</span>
            <div className="dayfields">
                {draft.days.map((day, index) => (
                    // The index is the identity, legitimately: a day *is* its
                    // position — the `dayIndex` sessions are filed under.
                    <div className="dayfield" key={index}>
                        <span className="dayfield__badge">D{index + 1}</span>
                        <input
                            className={day.label.trim().length === 0
                                ? 'dayfield__input dayfield__input--empty'
                                : 'dayfield__input'}
                            placeholder="Name this day"
                            value={day.label}
                            onChange={(event) => rename(index, event.target.value)}
                            aria-label={`Label for day ${index + 1}`}
                            maxLength={40}
                        />
                        <button
                            type="button"
                            className={day.plan.length === 0
                                ? 'dayfield__plan dayfield__plan--empty'
                                : 'dayfield__plan'}
                            onClick={() => setPlanningDay(index)}
                            aria-label={`Plan ${day.label || `day ${index + 1}`}`}
                        >
                            {day.plan.length === 0 ? '+ PLAN' : `${day.plan.length} ex`}
                        </button>
                    </div>
                ))}
            </div>

            <span className="section-label">BLOCK MAP</span>
            <div className="map">
                {rows.map((row) => (
                    <div className="map__row" key={row.week}>
                        <span className="map__week">W{row.week}</span>
                        <span className="map__cells">
                            {row.cells.map((cell) => (
                                <span
                                    key={cell.dayIndex}
                                    className={`map__cell${cell.state === 'planned' ? '' : ` map__cell--${cell.state}`}`}
                                />
                            ))}
                        </span>
                        {/* The ramp, which is the only thing that distinguishes one
                            week of the block from another now that days are shared.
                            The rest week keeps the units rather than reading REST:
                            its four is the top of the same scale, and a word in a
                            column of numbers reads as a gap in the ramp. */}
                        <span
                            className={row.rest ? 'map__tank map__tank--rest' : 'map__tank'}
                        >
                            {row.tank} LEFT
                        </span>
                    </div>
                ))}
                <div className="map__key">
                    <span>■ logged</span>
                    <span>▨ in progress</span>
                    <span>□ planned</span>
                    <span>▫ not this week</span>
                </div>
                <p className="map__note">
                    The number is reps left in the tank: how much you should have in reserve when
                    a set ends. It tightens as the block goes on and reaches nothing left in the
                    last training week. The final week is the rest week — the same exercises at
                    half the sets, stopped well short of failure, and fewer days:{' '}
                    {restRuns === 1 ? 'one session' : `${restRuns} sessions`} instead of{' '}
                    {draft.days.length}.
                </p>
            </div>

            <div className="stack-22">
                <button
                    type="button"
                    className="primary"
                    disabled={busy || !canSave || (exists && !dirty)}
                    onClick={() => {
                        const patch = {
                            name: draft.name.trim(),
                            weeks: draft.weeks,
                            days: draft.days.map((day) => ({
                                label: day.label.trim(),
                                plan: day.plan,
                            })),
                        };

                        if (exists) onSave(patch);
                        else onCreate(patch);
                    }}
                >
                    {busy
                        ? 'Saving…'
                        : exists
                            ? dirty ? 'Save changes' : 'Plan saved'
                            : 'Create mesocycle'}
                </button>
                {blocker && !busy ? <p className="save-blocker">{blocker}</p> : null}
                {!blocker && unplannedNote ? <p className="save-note">{unplannedNote}</p> : null}
            </div>

            {exists ? (
                <div className="stack-8">
                    <button
                        type="button"
                        className="secondary"
                        onClick={() => setConfirmFresh(true)}
                        disabled={busy}
                    >
                        Start a fresh mesocycle
                    </button>
                </div>
            ) : null}

            <span className="section-label">ALL BLOCKS</span>
            {blocksLoading && blocks.length === 0 ? (
                <p className="empty">Reading your blocks…</p>
            ) : blocks.length === 0 ? (
                <p className="empty">
                    Nothing planned yet. The block you create above will be the first.
                </p>
            ) : (
                <div className="rows" style={{ marginTop: 12 }}>
                    {blocks.map((entry) => (
                        <button
                            key={entry.id}
                            type="button"
                            className="row"
                            onClick={() => onOpenBlock(entry)}
                        >
                            <span>
                                <span className="row__label">
                                    {entry.name}
                                    {entry.isCurrent ? <span className="row__tag">CURRENT</span> : null}
                                </span>
                                <span className="row__sub">
                                    {entry.weeks} weeks · {entry.days.length} days
                                </span>
                            </span>
                            <span className="row__right">
                                <span className="row__value">{entry.submittedCount}</span>
                                <span className="row__unit">logged</span>
                            </span>
                        </button>
                    ))}
                </div>
            )}

            {/* Where the user trains, and what each place has — the account's,
                so the planner sees the same list. Which one this phone is at
                is chosen in the exercise picker. */}
            <span className="section-label">GYMS</span>
            <GymsPanel library={library} />

            {/* The theme as a choice that says what it is, beside the other
                preferences of this phone. The wordmark on Today is still the
                one-tap way; this is the way that does not have to be known
                about first. */}
            <span className="section-label">THEME</span>
            <div className="chips" role="group" aria-label="Theme">
                {THEMES.map((option) => (
                    <button
                        key={option.id}
                        type="button"
                        className={option.id === theme ? 'chip chip--on' : 'chip'}
                        aria-pressed={option.id === theme}
                        title={option.note}
                        onClick={() => onTheme(option.id)}
                    >
                        {option.label}
                    </button>
                ))}
            </div>

            <div className="stack-22">
                <p className="empty">Signed in as {account}.</p>
                <button type="button" className="ghost" onClick={onSignOut}>
                    Sign out
                </button>
            </div>

            {planningDay !== null && draft.days[planningDay] ? (
                <DayPlanSheet
                    label={draft.days[planningDay].label}
                    dayIndex={planningDay}
                    plan={draft.days[planningDay].plan}
                    library={library}
                    templates={templates}
                    onChange={(plan) => replan(planningDay, plan)}
                    onClose={() => setPlanningDay(null)}
                />
            ) : null}

            {confirmFresh ? (
                <Sheet label="Start a fresh mesocycle" onClose={() => setConfirmFresh(false)}>
                    <div className="sheet__question">Start a fresh mesocycle?</div>
                    <p className="lede">
                        The new block becomes the current one. Nothing logged in “{saved.name}” is
                        deleted — History keeps it, and it is still reachable by its own id.
                    </p>
                    <button
                        type="button"
                        className="sheet__action"
                        disabled={busy || !canSave}
                        onClick={() => {
                            setConfirmFresh(false);
                            onCreate({
                                name: draft.name.trim(),
                                weeks: draft.weeks,
                                days: draft.days.map((day) => ({
                                    label: day.label.trim(),
                                    plan: day.plan,
                                })),
                            });
                        }}
                    >
                        Create and switch
                    </button>
                    <button
                        type="button"
                        className="ghost stack-8"
                        onClick={() => setConfirmFresh(false)}
                    >
                        Keep the current block
                    </button>
                </Sheet>
            ) : null}
        </div>
    );
}
