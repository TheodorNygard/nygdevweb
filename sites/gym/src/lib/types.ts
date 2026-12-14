// The wire shapes of func-nygdev-api's /gym routes, transcribed from
// `apifunctionapp/Gym/README.md` and `GymModel.cs` in the NygDevAzure repo.
// Written as the API answers them rather than as the screens want them, so a
// change on the wire shows up here as a type error rather than as a value that
// is quietly the wrong thing three files away.

/** One logged set. Array position is its order; there is no id. */
export interface WorkSet {
    weightKg: number;
    reps: number;

    // Optional on purpose: a warm-up logged without an RPE is not the same as
    // one logged at 5.
    rpe: number | null;
}

/**
 * One exercise inside a session. No equipment — the API stores the name only,
 * so the chip under the name is looked up in the shipped library.
 */
export interface SessionEntry {
    exerciseName: string;

    /**
     * The exercise this one was swapped in for, when it was — always the
     * *original*, so a second swap still names what the plan asked for. Absent
     * rather than null on every other entry, which is how the API sends it.
     */
    swappedFrom?: string;

    sets: WorkSet[];
}

export interface SessionTotals {
    exerciseCount: number;
    setCount: number;
    volumeKg: number;
    avgRpe: number | null;
}

export type SessionStatus = 'draft' | 'submitted';

interface WorkoutBase {
    id: string;
    status: SessionStatus;
    entries: SessionEntry[];
    totals: SessionTotals;
}

/** A workout logged against a cell of a block: which block, which week, which day. */
export interface BlockWorkout extends WorkoutBase {
    mesoId: string;
    week: number;
    dayIndex: number;
    freestanding?: undefined;
}

/**
 * A workout in no block — for someone who does not train in blocks, so no
 * ramp across weeks and no deload. The API leaves `mesoId`, `week` and
 * `dayIndex` off and sends `freestanding: true` in their place.
 */
export interface FreeWorkout extends WorkoutBase {
    freestanding: true;
}

/**
 * A session in full — what the logging screen edits. A union rather than
 * optional fields, so a screen cannot read a week off a workout that has none
 * without first asking which kind it holds.
 */
export type Workout = BlockWorkout | FreeWorkout;

/**
 * A session as the block map and History see it: totals flattened onto the
 * summary rather than nested under `totals`, which is how the API sends it.
 */
export interface SessionSummary {
    id: string;
    week: number;
    dayIndex: number;
    status: SessionStatus;
    exerciseCount: number;
    setCount: number;
    volumeKg: number;
    avgRpe: number | null;
}

/**
 * The same summary with the sets left on it — `GET /gym/workouts?include=entries`.
 *
 * A separate type rather than an optional field on the summary above, because
 * the key is present exactly when it was asked for: a screen holding one of
 * these knows it has the sets, and the block map cannot accidentally read a
 * `?.entries` that is never populated for it.
 *
 * The API derives every total by walking these, so including them costs the
 * bytes and nothing else. That is what makes charting a block one call rather
 * than one call per session — see `hooks/useWorkouts` in the planner.
 */
export interface SessionDetail extends SessionSummary {
    entries: SessionEntry[];
}

/** What every row of the date-range list has, block or not. */
interface DatedBase {
    id: string;
    status: SessionStatus;
    exerciseCount: number;
    setCount: number;
    volumeKg: number;
    avgRpe: number | null;
    entries?: SessionEntry[];
}

/**
 * One row of `GET /gym/workouts?from=&to=`: every session in a date range,
 * whichever block it was in or none. A session in a block names it; a
 * freestanding one says so instead and has no week or day.
 */
export type DatedSession =
    | (DatedBase & { mesoId: string; week: number; dayIndex: number; freestanding?: undefined })
    | (DatedBase & { freestanding: true });

/**
 * One exercise a day prescribes: a name and a number of sets.
 *
 * Deliberately no target weight and — since reps stopped being planned — no
 * target reps. Both are what a session discovers rather than what a programme
 * decides, and a prescribed one is wrong the moment it is beaten. How hard the
 * sets should be comes from the week instead: see `repsInTank` in `lib/block`.
 *
 * Blocks saved while reps were planned still carry a `reps` on the wire. It is
 * not in this type because nothing reads it, and the API ignores it on the way
 * back in.
 */
export interface PlannedExercise {
    exerciseName: string;
    sets: number;
}

/**
 * A labelled day of the block, and what it plans. The plan hangs off the day
 * rather than off a cell, so every week's "Upper A" shares it — days are
 * labelled, not scheduled. `plan` is empty on a day that prescribes nothing.
 */
export interface MesoDay {
    dayIndex: number;
    label: string;
    plan: PlannedExercise[];
}

/** What create and patch send for a day: the label, and what it prescribes. */
export interface DayInput {
    label: string;
    plan: PlannedExercise[];
}

export interface Mesocycle {
    id: string;
    name: string;
    weeks: number;
    days: MesoDay[];
}

/**
 * A block as the Plan tab's list sees it. The counts are what make the row
 * readable and the delete answerable. No volume here on purpose: it needs the
 * sets, so the delete confirmation fetches it for the one block it is asking
 * about rather than every row paying for it on every list.
 */
export interface MesocycleSummary extends Mesocycle {
    isCurrent: boolean;
    sessionCount: number;
    submittedCount: number;
}

/**
 * The exercises a user reaches for: the ones they starred, in the order they
 * starred them, and the ones their last few finished workouts lifted, most
 * recent first. Names, as every reference to an exercise is. They ride along
 * on both block reads rather than having a route of their own.
 */
export interface ExercisePicks {
    favorites: string[];
    recent: string[];
}

/**
 * A place this user trains, and the kit it has — every item spelled as the
 * library's `kit` spells it, or as a custom exercise's `needs` does. An
 * exercise can be done there when the gym has everything it needs; see
 * `canDoAt` in `lib/library`.
 */
export interface SavedGym {
    name: string;
    has: string[];
}

/**
 * The user's own stand-ins for one exercise, best first. Listed in the swap
 * sheet above the library's hand-picked `alternatives` and everything worked
 * out from muscles and movement, because it is the one list that knows which
 * machines this person likes.
 */
export interface SwapPreference {
    exerciseName: string;
    to: string[];
}

/**
 * Where the user trains and what they swap to: the other two lists on the
 * preferences document, riding along on the same two block reads as the picks.
 */
export interface ExerciseSetup {
    gyms: SavedGym[];
    swaps: SwapPreference[];
}

/**
 * `GET /gym/mesocycles/current`. A null mesocycle is a first run, not a fault.
 *
 * The picks and the setup are optional here because a copy of this held in
 * storage from before they existed has none of them, and absent means empty.
 */
export interface CurrentBlock extends Partial<ExercisePicks>, Partial<ExerciseSetup> {
    mesocycle: Mesocycle | null;
    sessions: SessionSummary[];
}

/** How long the lifter has trained, as the profile's closed vocabulary spells it. */
export type Experience = 'beginner' | 'intermediate' | 'advanced';

/**
 * What a coach should know about the lifter that no session records. Every
 * field optional, and absent rather than null when not given, which is how
 * `PUT /gym/profile` answers. Written by the planner and read by its coaching
 * export, which pre-fills its *Goals and context* from it; nothing on the
 * phone shows it.
 */
export interface LifterProfile {
    experience?: Experience;
    bodyweightKg?: number;
    goal?: string;
    injuries?: string;
}

/**
 * `GET /gym/mesocycles`: every block, the same picks and setup `/current`
 * carries, and the lifter's profile — `{}` until one is saved.
 */
export interface BlockList extends ExercisePicks, ExerciseSetup {
    mesocycles: MesocycleSummary[];
    profile: LifterProfile;
}

/** `POST /gym/workouts` — `resumed` says whether this Start found a draft. */
export interface StartedWorkout {
    resumed: boolean;
    workout: Workout;
}

/** `POST …/entries`. `alreadyRecorded` is a success, not a failure. */
export interface EntryResult {
    alreadyRecorded: boolean;
    entryIndex: number;
    entryCount: number;
    exerciseName: string;
}

/** `POST …/sets`. Same rule: `alreadyRecorded` means the first attempt landed. */
export interface SetResult {
    alreadyRecorded: boolean;
    entryIndex: number;
    setIndex: number;
    setCount: number;
}

export interface RemoveSetResult {
    alreadyRemoved: boolean;
    entryIndex: number;
    setCount: number;
}

/**
 * `DELETE …/entries/{i}`. Same rule again: `alreadyRemoved` means the first
 * attempt landed.
 *
 * Only an entry with no sets can be removed — an exercise that was lifted is a
 * logged workout, and no call here deletes one as a side effect. That is where
 * the screen's rule comes from rather than the other way round: the × appears
 * on an exercise once its last set is gone.
 */
export interface RemoveEntryResult {
    alreadyRemoved: boolean;
    entryIndex: number;
    entryCount: number;
}

/**
 * `POST …/entries/swap`. `entryIndex` is where the substitute now sits; `replaced`
 * says whether it took the original's place (nothing was logged on it) or went in
 * straight after it (something was, and stays where it was lifted).
 */
export interface SwapEntryResult {
    alreadyApplied: boolean;
    entryIndex: number;
    entryCount: number;
    replaced: boolean;
    exerciseName: string;
}

/** `PUT …/sets/{j}`. `alreadyApplied` means the set already held these values. */
export interface EditSetResult {
    alreadyApplied: boolean;
    entryIndex: number;
    setIndex: number;
    setCount: number;
}

/**
 * `POST …/entries/move`. `alreadyApplied` is the same rule as `alreadyRecorded`
 * elsewhere: it means this exact move already landed, not that it failed.
 *
 * There is no `order` field anywhere in this API, on this or on a workout or a
 * plan — array position **is** the order, on the wire and in storage alike, and
 * a client that wants it reads the `entries` array as it stands.
 */
export interface EntryMoveResult {
    alreadyApplied: boolean;
    from: number;
    to: number;
    entryCount: number;
}

/**
 * One exercise in the shipped library.
 *
 * A variation is an exercise of its own with `variationOf` naming its family's
 * root — `Preacher Curl` → `Bicep Curl` — rather than an attribute on one. An
 * entry stores a name, so a variation has its own history and its own top sets
 * for free, and what it counts toward is read off `group` and `variationOf`
 * rather than written anywhere.
 *
 * Every descriptive field is optional: a library cached from before it existed
 * still works, and simply has less to say — nothing to suggest a swap from, no
 * kit to filter by, no cues to show.
 *
 * `equipment` is the coarse category the filter chips are made of, one per
 * exercise. What an exercise physically needs is `needs`, which is finer and
 * can name several things: a bench press is a `Bar` exercise that needs a
 * barbell, a bench and a rack.
 */
export interface LibraryExercise {
    name: string;
    equipment: string;

    /** The family's root, for a variation. Never another variation. */
    variationOf?: string;

    /** The job the movement does — `horizontal-push`, `hinge`, `curl`. */
    pattern?: string;

    /** The muscle group it is planned against, one of gymbro's eight. */
    group?: string;

    /**
     * The muscles it trains, the main one first — `Chin-up` is lats, then
     * biceps. Finer than `group`, which puts biceps and triceps both under
     * Arms: this is what tells a curl's alternatives from a pushdown's.
     */
    muscles?: string[];

    /**
     * Everything it needs, spelled as the library's `kit` spells it. Empty is
     * "needs nothing" — a push-up — and absent is "nobody said", which a gym
     * filter treats as doable anywhere rather than hiding it.
     */
    needs?: string[];

    /** How the weight on a set is counted. Absent is derived; see `loadOf`. */
    load?: Load;

    /** One side at a time: the reps on a set are each side's. */
    perSide?: boolean;

    /** Hand-picked stand-ins, best first. Names, as every reference is. */
    alternatives?: string[];

    /** Two to four short reminders of how to do it well, in the order done. */
    cues?: string[];
}

/**
 * What the number on a set is.
 *
 * - `total` — everything moved: a barbell with its plates, a machine's stack, a
 *   single dumbbell or kettlebell held in both hands.
 * - `per-hand` — one of two dumbbells, so the load moved is twice it.
 * - `added` — on top of bodyweight: a dip belt, a vest, a plate held. Zero is
 *   bodyweight alone, which is a set and not an empty one.
 * - `assisted` — taken off bodyweight by the machine, so a smaller number is
 *   the harder set.
 */
export type Load = 'total' | 'per-hand' | 'added' | 'assisted';

/** One heading of the library's kit list, and the items under it. */
export interface KitGroup {
    kind: string;
    items: string[];
}

/** The library published on the CDN, not by the API. */
export interface ExerciseLibrary {
    version: string;
    equipment: string[];

    /** The vocabulary `needs` and a gym's `has` are spelled in, grouped for a picker. */
    kit?: KitGroup[];

    exercises: LibraryExercise[];
}

/**
 * An exercise of the user's own, from `GET /gym/exercises`: the library's shape
 * with an id, and equipment optional because the API stores it that way.
 *
 * A description of a name rather than a thing plans point at. Plans and
 * sessions hold exercises by name and still do, so describing one describes
 * every session that already used it, and deleting the description leaves
 * them all as they were. The name cannot change for the same reason — the id
 * is derived from it.
 *
 * Every field the library describes an exercise with can be given here too,
 * and means the same; `perSide` is only ever sent as true.
 */
export interface CustomExercise {
    id: string;
    name: string;
    equipment?: string;
    group?: string;
    muscles?: string[];
    variationOf?: string;
    pattern?: string;
    needs?: string[];
    load?: Load;
    perSide?: boolean;
    alternatives?: string[];
    cues?: string[];
}

/** What is sent to describe one: all of it but the id, which the API derives from the name. */
export type CustomExerciseInput = Omit<CustomExercise, 'id'>;

/**
 * A saved day plan: a name, and the exercises it drops into a day.
 *
 * The same shape as a day's `plan` and deliberately not a richer one, because
 * applying a template is a copy into the Plan tab's draft and nothing else.
 * Nothing on a block records where a day's exercises came from, so renaming or
 * deleting a template never reaches back into a block filled from it.
 *
 * Both halves of the picker are this type. A built-in one has an id like
 * `builtin_push` and comes from the CDN; a saved one has `template_01k4…` and
 * comes from the API. They stay in separate lists rather than being merged and
 * sorted out again by their prefix, because only one of the two can be edited.
 */
export interface DayTemplate {
    id: string;
    name: string;
    plan: PlannedExercise[];
}

/** The built-in templates published on the CDN, not by the API. */
export interface TemplateLibrary {
    version: string;
    templates: DayTemplate[];
}
