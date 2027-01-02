// The prototype's formatting rules, kept as functions so every screen renders a
// number the same way. Transcribed from `GymLog Graphite v2.dc.html`.

import type { Load, WorkSet } from './types';

/**
 * A number with the decimals it has and no more: 100, not 100.0; 7.5, not 7.50.
 *
 * Two at most, and not one. 61.25 kg is a bar with the smallest plates on it,
 * and shown as 61.3 it was also *saved* as 61.3: the keypad and the profile
 * form both open on this text and read it back.
 */
export function num(value: number): string {
    return String(Math.round(value * 100) / 100);
}

/** Volume, in tonnes past a thousand kilos so the number stays four characters. */
export function kg(value: number): string {
    return value >= 1000 ? `${(value / 1000).toFixed(1)}t` : `${Math.round(value)}kg`;
}

/** An average RPE, or the em dash the design uses when no set carried one. */
export function rpeLabel(value: number | null): string {
    return value === null ? '—' : value.toFixed(1);
}

/**
 * The plain-language half of the RPE slider. Reps in reserve is what the number
 * means to someone mid-set, and it is why the slider is not a number box.
 */
const RPE_NOTE: Record<string, string> = {
    '5': 'warm-up',
    '5.5': 'warm-up',
    '6': 'easy, 4+ left',
    '6.5': '4 left',
    '7': '3 reps left',
    '7.5': '2–3 left',
    '8': '2 reps left',
    '8.5': '1–2 left',
    '9': '1 rep left',
    '9.5': 'barely 1',
    '10': 'all out',
};

export function rpeNote(value: number): string {
    return RPE_NOTE[String(value)] ?? '';
}

/**
 * The top of the warm-up end of the scale.
 *
 * Read off the table above rather than picked separately: 5 and 5.5 are the two
 * values it calls "warm-up", and both have to mean it. A rule that counted only
 * a flat 5 would leave the app labelling a set "warm-up" while still counting it
 * as a working one, which is the kind of disagreement nobody thinks to look for.
 * Relabelling the scale is what changes this.
 */
const MAX_WARM_UP_RPE = 5.5;

/**
 * Whether a set was a warm-up, and so does not count toward a day's target.
 *
 * A set with **no** RPE is not a warm-up. `rpe` is optional because a set logged
 * without a rating is still a set — that is the ordinary case the API allows —
 * so an absent rating counts as working. Only a rating that says warm-up does.
 */
export function isWarmUpRpe(rpe: number | null): boolean {
    return rpe !== null && rpe <= MAX_WARM_UP_RPE;
}

/**
 * The lowest rating a *working* set can carry: the first step above the warm-up
 * band, on the same half-point scale the slider moves in.
 *
 * Exported because a week's target is aimed at this scale, and a target below
 * this line is a week that prescribes warm-ups — every set of it labelled W,
 * counted toward nothing, no day ever filling. That is what a full-tank rest
 * week used to do. Reading the floor off the warm-up rule is what keeps the two
 * from drifting apart again.
 */
export const MIN_WORKING_RPE = MAX_WARM_UP_RPE + 0.5;

/**
 * A week's intensity target in words — "2 reps in the tank", and the singular
 * at one. The same idea the RPE notes above are written in, which is the point:
 * the target and the slider under it should read as the same sentence.
 */
export function tankLabel(tank: number): string {
    return `${tank} rep${tank === 1 ? '' : 's'} in the tank`;
}

/**
 * Today as `YYYY-MM-DD` in the phone's timezone — the one field the API cannot
 * derive. Built from the local parts rather than `toISOString()`, which
 * converts to UTC and would file a 21:00 Oslo session under tomorrow.
 */
export function localDate(date: Date = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, '0');

    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `SAT 3 SEP` — the masthead date on Today. */
export function todayLabel(date: Date = new Date()): string {
    return date
        .toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
        .toUpperCase();
}

/**
 * The date a session id carries. Ids are `session_YYYY-MM-DD` with an optional
 * `_2` for a second session that day, which is what lets History show a date
 * the API never sends as a field of its own.
 */
export function sessionDate(sessionId: string): string | null {
    const match = /^session_(\d{4})-(\d{2})-(\d{2})(?:_(\d+))?$/.exec(sessionId);

    if (!match) return null;

    return `${match[1]}-${match[2]}-${match[3]}`;
}

/** `3 Sep` for a session row, or the raw id if it is not shaped like one. */
export function sessionDateLabel(sessionId: string): string {
    const date = sessionDate(sessionId);

    if (!date) return sessionId;

    return new Date(`${date}T00:00:00`)
        .toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** Which session of the day this is: 1 for `session_2026-09-03`, 2 for `…_2`. */
export function sessionOrdinal(sessionId: string): number {
    const match = /_(\d+)$/.exec(sessionId);

    return match?.[1] ? Number(match[1]) : 1;
}

/**
 * What the weight stepper is labelled for each way a weight is counted — see
 * `Load`. The number typed is the same kilogram figure whichever it is; the
 * label is what says which figure, at the moment it is typed.
 */
export function weightLabel(load: Load): string {
    switch (load) {
        case 'per-hand':
            return 'KG PER HAND';
        case 'added':
            return 'ADDED KG';
        case 'assisted':
            return 'ASSIST KG';
        default:
            return 'WEIGHT KG';
    }
}

/**
 * A logged weight as it reads for its exercise: `60 kg`, `20 kg each`,
 * `BW +10 kg`, `30 kg assist`. Bodyweight with nothing added is `BW` rather
 * than `0 kg`, which reads as a set with nothing lifted.
 */
export function weightText(weightKg: number, load: Load): string {
    switch (load) {
        case 'per-hand':
            return `${num(weightKg)} kg each`;
        case 'added':
            return weightKg === 0 ? 'BW' : `BW +${num(weightKg)} kg`;
        case 'assisted':
            return `${num(weightKg)} kg assist`;
        default:
            return `${num(weightKg)} kg`;
    }
}

/** A rep count, marked when it is each side's: `8`, or `8/side`. */
export function repsText(reps: number, perSide: boolean): string {
    return perSide ? `${num(reps)}/side` : num(reps);
}

/** A whole set as it reads for its exercise: `60 kg × 8`, `20 kg each × 10/side`. */
export function setText(set: { weightKg: number; reps: number }, load: Load, perSide: boolean): string {
    return `${weightText(set.weightKg, load)} × ${repsText(set.reps, perSide)}`;
}

/**
 * An exercise's sets in one line, for a sheet that lists a whole workout:
 * `3 × 8 · 80 kg`. Null when nothing was logged.
 *
 * Read off the working sets. The first set is usually a warm-up, and five sets
 * summed up by it — `5 × 10 · 40 kg` — describe a lift nobody did. Warm-ups
 * are what there is to say only when they are all there is.
 */
export function setsText(sets: readonly WorkSet[], load: Load, perSide: boolean): string | null {
    const working = sets.filter((set) => !isWarmUpRpe(set.rpe));
    const shown = working.length > 0 ? working : sets;
    const first = shown[0];

    return first
        ? `${shown.length} × ${repsText(first.reps, perSide)} · ${weightText(first.weightKg, load)}`
        : null;
}

/** What each way of counting a weight is called in a sentence, for an exercise's page. */
export function loadSentence(load: Load, perSide: boolean): string {
    const weight = {
        total: 'Log the whole weight: bar and plates, the stack, or the one dumbbell held.',
        'per-hand': 'Log one hand’s weight — the dumbbell or handle in each, not both together.',
        added: 'Log what is added to your bodyweight, 0 for bodyweight alone.',
        assisted: 'Log the help the machine gives, so a smaller number is the harder set.',
    }[load];

    return perSide ? `${weight} Reps are each side’s.` : weight;
}
