/**
 * The API's bounds on a block, from `GymLimits` in `apifunctionapp/Gym/GymModel.cs`.
 *
 * Repeated here rather than imported from the logger's Plan screen, which holds
 * its own copy for the same reason: they are the server's rule, and a client
 * that lets you build something outside them is a client whose Save fails with
 * a validation error instead of a disabled button.
 */
export const MIN_WEEKS = 3;
export const MAX_WEEKS = 8;
export const MIN_DAYS = 2;
export const MAX_DAYS = 6;

/** How many exercises one day may prescribe — lower than a session's cap. */
export const MAX_PLANNED_PER_DAY = 20;

/** Sets on one planned exercise. The stepper stops here rather than at the API's. */
export const MAX_SETS = 60;

/** What a new day is called before it is named: its position, as in the logger. */
export const DEFAULT_DAY_LABELS = ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6'];

/** Longest a block name may be — the length its `maxLength` field stops at. */
export const MAX_NAME = 80;

/** An exercise name, typed into a picker or given to a custom exercise. */
export const MAX_EXERCISE_NAME = 80;

/** A custom exercise's equipment, and each muscle — `GymLimits.MaxTagLength`. */
export const MAX_TAG = 40;

/** What a custom exercise trains, main muscle first — `GymLimits.MaxMusclesPerExercise`. */
export const MAX_MUSCLES = 3;

/** The kit a custom exercise needs — `GymLimits.MaxNeedsPerExercise`. */
export const MAX_NEEDS = 12;

/** Its hand-picked stand-ins — `GymLimits.MaxAlternativesPerExercise`. */
export const MAX_ALTERNATIVES = 6;

/** Its form cues, and how long each — `GymLimits.MaxCuesPerExercise`, `MaxCueLength`. */
export const MAX_CUES = 6;
export const MAX_CUE = 120;

/** The profile's goal and injuries, each — `GymLimits.MaxProfileTextLength`. */
export const MAX_PROFILE_TEXT = 400;

/** Bodyweight in kilograms — `GymLimits.MinBodyweightKg` and `MaxBodyweightKg`. */
export const MIN_BODYWEIGHT_KG = 20;
export const MAX_BODYWEIGHT_KG = 400;

/**
 * The working sets a week of one muscle group — planned in the builder, logged
 * in the freestanding overview — and where that sits against the range worth
 * aiming at.
 *
 * Ten to twenty working sets a week is the range most of the evidence lands in,
 * and it is a range rather than a number — so the bar reads three ways rather
 * than red/green. Below ten is muted: not wrong, just light. Above twenty is
 * accent: not wrong either, but it is the number to have decided on rather than
 * arrived at.
 */
export const GROUP_FULL_SCALE = 24;
export const GROUP_LOW = 10;
export const GROUP_HIGH = 20;
