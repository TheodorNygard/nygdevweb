import { API_BASE } from './config';
import type {
    BlockList,
    CurrentBlock,
    CustomExercise,
    CustomExerciseInput,
    DatedSession,
    DayInput,
    DayTemplate,
    EditSetResult,
    EntryMoveResult,
    EntryResult,
    LifterProfile,
    Mesocycle,
    PlannedExercise,
    RemoveEntryResult,
    RemoveSetResult,
    SavedGym,
    SessionDetail,
    SessionSummary,
    SetResult,
    StartedWorkout,
    SwapEntryResult,
    SwapPreference,
    Workout,
} from './types';
import { newUlid } from './ulid';

/**
 * A failure the API described. `code` is the machine-readable `error` field —
 * branch on that; `message` is written by the API to be shown or logged as-is,
 * which is why it goes on screen unedited.
 */
export class ApiError extends Error {
    readonly status: number;

    readonly code: string;

    readonly detail: unknown;

    constructor(status: number, code: string, message: string, detail?: unknown) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
        this.detail = detail;
    }

    /**
     * The client's copy of a count is stale. Nothing was written, so the fix is
     * to re-read the workout and log again from what it holds — which is what
     * the session hook does rather than surfacing this to the user.
     */
    get isCountMismatch(): boolean {
        return this.code === 'count_mismatch';
    }

    /**
     * A drag's guard did not hold — the session moved under it some other way.
     * Nothing was written, and the fix is the same shape as a stale count: the
     * session hook re-reads and resyncs rather than showing this as a failure.
     */
    get isReorderConflict(): boolean {
        return this.code === 'reorder_conflict';
    }

    /**
     * A removal's, a swap's or a set edit's guard did not hold — the session
     * holds a different number of exercises, a different one at that index, or
     * a different number of sets on it. Nothing was written, and like the two
     * above the fix is a re-read rather than a message.
     */
    get isEntryConflict(): boolean {
        return this.code === 'entry_conflict';
    }
}

/**
 * Reaching the network failed — offline, DNS, a blocked CORS preflight — or the
 * API never answered; see {@link REQUEST_TIMEOUT_MS}.
 */
export class NetworkError extends Error {
    constructor(
        cause: unknown,
        message = 'The network request did not complete. Check the connection and try again.',
    ) {
        super(message);
        this.name = 'NetworkError';
        this.cause = cause;
    }
}

/**
 * How long a request may go unanswered before it is given up on, and treated
 * as the network failing.
 *
 * `fetch` has no deadline of its own, and on a phone a connection that stalls
 * — the signal dropping mid-request by the squat rack, a gym's captive portal
 * swallowing it — can leave a request pending for minutes rather than failing.
 * That is worse than failing. The session's writes go out one at a time, so a
 * request that never answers holds every set tapped after it: the header keeps
 * showing the *previous* "Saved" time, because nothing has failed to say
 * otherwise, the sets behind it queue where nobody can see them, and Submit
 * waits on it indefinitely. Timed out, it is a `NetworkError` like any other,
 * which `useSession` retries with backoff and the header counts as waiting —
 * and a retry is safe for the reason every retry here is: the count the API
 * guards each write with turns a repeat into `alreadyRecorded`.
 *
 * Thirty seconds because the API answers within ten or says why — it abandons
 * anything that runs longer and answers 503 (`GymEndpoint` in NygDevAzure).
 * The rest is room for a cold start on top of that and a slow connection
 * underneath, so the only request this cuts off is one that is not coming back.
 */
const REQUEST_TIMEOUT_MS = 30_000;

/** A failed exchange, said as what it was: no answer in time, or no connection. */
function networkFailure(cause: unknown): NetworkError {
    return cause instanceof DOMException && cause.name === 'TimeoutError'
        ? new NetworkError(
            cause,
            `The API did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds. `
            + 'Check the connection and try again.',
        )
        : new NetworkError(cause);
}

/**
 * What to show for a failure. The API writes its `message` to be shown as-is,
 * which is why nothing on this side rewords it.
 */
export function messageOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause);
}

/**
 * How long a create that was never answered is remembered; see
 * `GymApi.createOnce`. Long enough to read the message and tap again, short
 * enough that the same request later is a new one.
 */
const RESEND_WINDOW_MS = 10 * 60_000;

/**
 * Whether a failed write may have landed anyway: no answer arrived, or the API
 * gave up waiting on its database. A 4xx is an answer, and nothing was stored.
 */
function mayHaveLanded(cause: unknown): boolean {
    return cause instanceof NetworkError || (cause instanceof ApiError && cause.status >= 500);
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface Call {
    method: Method;
    path: string;
    body?: unknown;
}

/**
 * The gym API, bound to one token source.
 *
 * The token is fetched per call rather than held, because MSAL renews it and a
 * captured string would be the expired one an hour into a training block.
 * `getToken` is expected to serve from cache when it can — it is called on
 * every logged set.
 */
export class GymApi {
    private readonly getToken: () => Promise<string>;

    /** Creates that may have landed without an answer, by what they sent. */
    private readonly unanswered = new Map<string, { id: string; until: number }>();

    constructor(getToken: () => Promise<string>) {
        this.getToken = getToken;
    }

    private async send<T>({ method, path, body }: Call): Promise<T> {
        const token = await this.getToken();

        const headers: Record<string, string> = { Authorization: `Bearer ${token}` };

        if (body !== undefined) headers['Content-Type'] = 'application/json';

        let response: Response;

        try {
            response = await fetch(`${API_BASE}${path}`, {
                method,
                headers,

                // No cookies, and none wanted: every request carries its own
                // bearer token, and support_credentials is off in the function
                // app's CORS block for the same reason.
                credentials: 'omit',

                // One deadline for the whole exchange, the body included: an
                // answer whose headers arrived and whose body then stalls is
                // the same stuck request. Started after the token, so a token
                // renewal does not spend it.
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            });
        } catch (cause) {
            throw networkFailure(cause);
        }

        // Every response this API gives is JSON, errors included. A body that
        // does not parse is the platform answering rather than the function —
        // most often Easy Auth rejecting the token before any code ran.
        let payload: unknown;

        try {
            payload = await response.json();
        } catch (cause) {
            // A body that stopped arriving — the connection dropped, or the
            // deadline passed — is the network failing rather than the platform
            // answering, and the request it belonged to may well have landed.
            // Said as an ApiError it would be final, and a set that reached the
            // server would come back off the screen; said as this, it is
            // retried, and the retry finds it `alreadyRecorded`. Only a body
            // that arrived whole and is not JSON is a parse failure.
            if (!(cause instanceof SyntaxError)) throw networkFailure(cause);

            throw new ApiError(
                response.status,
                response.status === 401 ? 'not_signed_in' : 'unreadable_response',
                `The API answered ${response.status} with a body that is not JSON. `
                + 'That is the platform answering rather than the function — most often Easy '
                + 'Auth rejecting the token before the request reached any code.',
            );
        }

        const envelope = payload as Record<string, unknown>;

        if (!response.ok || envelope['ok'] === false) {
            throw new ApiError(
                response.status,
                typeof envelope['error'] === 'string' ? envelope['error'] : 'unknown_error',
                typeof envelope['message'] === 'string'
                    ? envelope['message']
                    : `The API answered ${response.status}.`,
                envelope['detail'],
            );
        }

        return payload as T;
    }

    /**
     * A create that can be sent again without making a second copy.
     *
     * Blocks and templates have no natural key, so the id is what tells a
     * resend from a second request: it is made here, and the API answers an id
     * it has already stored with what it stored. When an attempt fails without
     * saying whether it landed, its id is kept, and the same request sent again
     * — the button tapped again under the error — goes out under the same id.
     */
    private async createOnce<T>(path: string, prefix: string, body: object): Promise<T> {
        const key = `${path} ${JSON.stringify(body)}`;
        const earlier = this.unanswered.get(key);
        const id = earlier && earlier.until > Date.now() ? earlier.id : `${prefix}${newUlid()}`;

        this.unanswered.delete(key);

        try {
            return await this.send<T>({ method: 'POST', path, body: { ...body, id } });
        } catch (cause) {
            if (mayHaveLanded(cause)) {
                this.unanswered.set(key, { id, until: Date.now() + RESEND_WINDOW_MS });
            }

            throw cause;
        }
    }

    /** Everything Today and the block map need, in one call. */
    currentBlock(): Promise<CurrentBlock> {
        return this.send<CurrentBlock>({ method: 'GET', path: '/gym/mesocycles/current' });
    }

    /**
     * Every block this user has planned, newest first.
     *
     * Separate from `currentBlock()` rather than folded into it: only the Plan
     * tab reads this, and Today reloads after every submitted session. One call
     * out of the two would put the list's cost on the hot path.
     */
    async mesocycles(): Promise<BlockList> {
        const body = await this.send<Partial<BlockList>>({
            method: 'GET',
            path: '/gym/mesocycles',
        });

        return {
            mesocycles: body.mesocycles ?? [],

            // Absent from an API deployed before favourites; empty is right.
            favorites: body.favorites ?? [],
            recent: body.recent ?? [],

            // Likewise from one deployed before the profile.
            profile: body.profile ?? {},

            // And before the saved gyms and the user's own swaps.
            gyms: body.gyms ?? [],
            swaps: body.swaps ?? [],
        };
    }

    /**
     * Replaces the saved gyms with these, whole — the favourites' rule, and
     * for the same reason: the request is its own retry. The answer is the
     * list as stored.
     */
    async setGyms(gyms: SavedGym[]): Promise<SavedGym[]> {
        const body = await this.send<{ gyms: SavedGym[] }>({
            method: 'PUT',
            path: '/gym/gyms',
            body: { gyms },
        });

        return body.gyms;
    }

    /**
     * Replaces the user's own swaps with these, whole. An exercise with no
     * swaps left is simply not in the list.
     */
    async setSwaps(swaps: SwapPreference[]): Promise<SwapPreference[]> {
        const body = await this.send<{ swaps: SwapPreference[] }>({
            method: 'PUT',
            path: '/gym/swaps',
            body: { swaps },
        });

        return body.swaps;
    }

    /**
     * Replaces the lifter's profile, whole: a field left off is cleared. The
     * answer is the profile as stored, unknown fields left off.
     */
    async setProfile(profile: LifterProfile): Promise<LifterProfile> {
        const body = await this.send<{ profile: LifterProfile }>({
            method: 'PUT',
            path: '/gym/profile',
            body: profile,
        });

        return body.profile;
    }

    /**
     * Replaces the starred list with this one, whole. Whole rather than a
     * star at a time, so the request is its own retry: sending it twice
     * stores the same list.
     */
    async setFavorites(favorites: string[]): Promise<string[]> {
        const body = await this.send<{ favorites: string[] }>({
            method: 'PUT',
            path: '/gym/favorites',
            body: { favorites },
        });

        return body.favorites;
    }

    /**
     * Opens an existing block. Idempotent — switching to the one you are
     * already on writes what is already there.
     */
    async switchMesocycle(mesoId: string): Promise<Mesocycle> {
        const body = await this.send<{ mesocycle: Mesocycle }>({
            method: 'PUT',
            path: '/gym/mesocycles/current',
            body: { mesoId },
        });

        return body.mesocycle;
    }

    /**
     * Deletes a block **and every session logged in it**.
     *
     * The one call here that destroys training history. Everything else is
     * guarded so a retry cannot do damage; this is guarded only by the
     * confirmation in front of it, because there is no undo on the other end.
     * `BlockSheet` names the count before it offers the button.
     *
     * `currentMesoId` is where the pointer landed — null both when nothing
     * moved and when no block is left, which is why the caller reloads rather
     * than reasoning about it.
     */
    deleteMesocycle(
        mesoId: string,
    ): Promise<{ sessionsDeleted: number; currentMesoId: string | null }> {
        return this.send({
            method: 'DELETE',
            path: `/gym/mesocycles/${encodeURIComponent(mesoId)}`,
        });
    }

    /** Creating is also switching — the new block is current in the same transaction. */
    async createMesocycle(name: string, weeks: number, days: DayInput[]): Promise<Mesocycle> {
        const body = await this.createOnce<{ mesocycle: Mesocycle }>(
            '/gym/mesocycles',
            '',
            { name, weeks, days },
        );

        return body.mesocycle;
    }

    /**
     * All three fields optional; an absent one is left alone. `days` is
     * replaced wholesale when sent, plans included — which is why the Plan tab
     * sends back the whole array it is holding rather than a diff.
     */
    async updateMesocycle(
        mesoId: string,
        patch: { name?: string; weeks?: number; days?: DayInput[] },
    ): Promise<Mesocycle> {
        const body = await this.send<{ mesocycle: Mesocycle }>({
            method: 'PATCH',
            path: `/gym/mesocycles/${encodeURIComponent(mesoId)}`,
            body: patch,
        });

        return body.mesocycle;
    }

    /**
     * The day templates this user has saved, newest first.
     *
     * Only the saved ones. The built-in templates are a CDN blob — see
     * `lib/templates` — and the sheet shows both lists together.
     *
     * There is no call for *applying* a template and there should not be:
     * dropping one into a day is an assignment on the Plan tab's local draft,
     * which `updateMesocycle` then saves along with everything else on that
     * screen. A route for it would be a second way to write `days`.
     */
    async templates(): Promise<DayTemplate[]> {
        const body = await this.send<{ templates: DayTemplate[] }>({
            method: 'GET',
            path: '/gym/templates',
        });

        return body.templates;
    }

    /** Saves a day plan under a name. */
    async saveTemplate(name: string, plan: PlannedExercise[]): Promise<DayTemplate> {
        const body = await this.createOnce<{ template: DayTemplate }>(
            '/gym/templates',
            'template_',
            { name, plan },
        );

        return body.template;
    }

    /**
     * Re-saves a template in place. Both fields are always sent — a template is
     * two of them — and `plan` replaces wholesale.
     *
     * No block changes as a result. A day filled from this template copied the
     * exercises at the time, which is what makes re-saving safe to do without
     * asking what it might disturb.
     */
    async replaceTemplate(
        templateId: string,
        name: string,
        plan: PlannedExercise[],
    ): Promise<DayTemplate> {
        const body = await this.send<{ template: DayTemplate }>({
            method: 'PUT',
            path: `/gym/templates/${encodeURIComponent(templateId)}`,
            body: { name, plan },
        });

        return body.template;
    }

    /**
     * Removes a saved template. Nothing cascades: what is destroyed is the
     * shortcut, never a planned day or a logged session.
     */
    deleteTemplate(templateId: string): Promise<{ id: string; deleted: boolean }> {
        return this.send({
            method: 'DELETE',
            path: `/gym/templates/${encodeURIComponent(templateId)}`,
        });
    }

    /**
     * The exercises this user has described, by name. Merged into the CDN's
     * library on the client — see `withCustom` in `lib/library`.
     */
    async customExercises(): Promise<CustomExercise[]> {
        const body = await this.send<{ exercises: CustomExercise[] }>({
            method: 'GET',
            path: '/gym/exercises',
        });

        return body.exercises;
    }

    /**
     * Describes an exercise under a new name. A name already described — case
     * and spacing aside — is a 409 `exercise_exists`, which is also what a
     * create retried after a lost response gets.
     */
    async createExercise(input: CustomExerciseInput): Promise<CustomExercise> {
        const body = await this.send<{ exercise: CustomExercise }>({
            method: 'POST',
            path: '/gym/exercises',
            body: input,
        });

        return body.exercise;
    }

    /**
     * Re-describes one. The whole record is sent, name included, and the name
     * must be the one it was created with: sessions hold it, so it cannot move.
     */
    async replaceExercise(exerciseId: string, input: CustomExerciseInput): Promise<CustomExercise> {
        const body = await this.send<{ exercise: CustomExercise }>({
            method: 'PUT',
            path: `/gym/exercises/${encodeURIComponent(exerciseId)}`,
            body: input,
        });

        return body.exercise;
    }

    /** Removes a description. Every plan and session keeps the name. */
    deleteExercise(exerciseId: string): Promise<{ id: string; deleted: boolean }> {
        return this.send({
            method: 'DELETE',
            path: `/gym/exercises/${encodeURIComponent(exerciseId)}`,
        });
    }

    /**
     * Start. `date` is the phone's local date, and has to be: the API runs in
     * UTC, so a 21:00 session in Oslo is already tomorrow there for half the
     * year and a server-derived date would file it under the wrong day.
     */
    startWorkout(date: string, week: number, dayIndex: number): Promise<StartedWorkout> {
        return this.send<StartedWorkout>({
            method: 'POST',
            path: '/gym/workouts',
            body: { date, week, dayIndex },
        });
    }

    /**
     * Start, in no block. No week and no day — nothing ramps, nothing deloads
     * — and `exercises` opens it with those already in place, usually from a
     * template. Works before any block has been planned.
     */
    startFreestanding(date: string, exercises: string[] = []): Promise<StartedWorkout> {
        return this.send<StartedWorkout>({
            method: 'POST',
            path: '/gym/workouts',
            body: { date, freestanding: true, exercises },
        });
    }

    /**
     * Every session from `from` to `to`, both local dates included, newest
     * first — freestanding ones and those in any block. The only list that can
     * see a freestanding session; at most 366 days at a time.
     */
    async sessionsBetween(from: string, to: string, withEntries = false): Promise<DatedSession[]> {
        const include = withEntries ? '&include=entries' : '';
        const body = await this.send<{ sessions: DatedSession[] }>({
            method: 'GET',
            path: `/gym/workouts?from=${from}&to=${to}${include}`,
        });

        return body.sessions;
    }

    async workout(sessionId: string): Promise<Workout> {
        const body = await this.send<{ workout: Workout }>({
            method: 'GET',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}`,
        });

        return body.workout;
    }

    /** History. Without a mesoId, the current block. Newest first. */
    async sessions(mesoId?: string): Promise<SessionSummary[]> {
        const query = mesoId ? `?mesoId=${encodeURIComponent(mesoId)}` : '';
        const body = await this.send<{ sessions: SessionSummary[] }>({
            method: 'GET',
            path: `/gym/workouts${query}`,
        });

        return body.sessions;
    }

    /**
     * The same list with every session's sets on it, in one call.
     *
     * For the one question a summary cannot answer: which exercise a session's
     * volume came from. The API reads the sets to derive the totals either way,
     * so asking for them back costs the bytes rather than a second read — where
     * fetching each session with `workout()` would be a round trip and a point
     * read per session, up to forty-eight of them for one block.
     */
    async sessionDetails(mesoId?: string): Promise<SessionDetail[]> {
        const block = mesoId ? `mesoId=${encodeURIComponent(mesoId)}&` : '';
        const body = await this.send<{ sessions: SessionDetail[] }>({
            method: 'GET',
            path: `/gym/workouts?${block}include=entries`,
        });

        return body.sessions;
    }

    /**
     * The picker. `expectedEntryCount` is how many exercises the session held
     * before the tap, so a retried request cannot add the exercise twice.
     */
    addEntry(
        sessionId: string,
        exerciseName: string,
        expectedEntryCount: number,
    ): Promise<EntryResult> {
        return this.send<EntryResult>({
            method: 'POST',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/entries`,
            body: { exerciseName, expectedEntryCount },
        });
    }

    /**
     * The tap. `expectedSetCount` is the guard that makes "Log same again" safe
     * to hammer: a request whose response was lost comes back
     * `alreadyRecorded`, not a second set.
     */
    logSet(
        sessionId: string,
        set: {
            entryIndex: number;
            expectedSetCount: number;
            weightKg: number;
            reps: number;
            rpe: number | null;
        },
    ): Promise<SetResult> {
        return this.send<SetResult>({
            method: 'POST',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/sets`,
            body: set,
        });
    }

    /**
     * `expectedSetCount` matters more here than elsewhere: an unguarded
     * remove-by-index is the one call a retry could turn into deleting a set
     * the user did do.
     */
    removeSet(
        sessionId: string,
        entryIndex: number,
        setIndex: number,
        expectedSetCount: number,
    ): Promise<RemoveSetResult> {
        return this.send<RemoveSetResult>({
            method: 'DELETE',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/entries/${entryIndex}`
                + `/sets/${setIndex}?expectedSetCount=${expectedSetCount}`,
        });
    }

    /**
     * Corrects a logged set in place, on a draft or a submitted session alike.
     *
     * Guarded by which exercise the entry is and how many sets it holds — the
     * two things that change what `setIndex` points at. No confirmation is
     * asked for on screen and none is needed: the old values are what the
     * user is looking at as they change them, and nothing derived is stored, so
     * the next read of any total is already right.
     */
    editSet(
        sessionId: string,
        entryIndex: number,
        setIndex: number,
        edit: {
            exerciseName: string;
            expectedSetCount: number;
            weightKg: number;
            reps: number;
            rpe: number | null;
        },
    ): Promise<EditSetResult> {
        return this.send<EditSetResult>({
            method: 'PUT',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/entries/${entryIndex}`
                + `/sets/${setIndex}`,
            body: edit,
        });
    }

    /**
     * Swaps one exercise for another. Nothing logged on it: replaced where it
     * stands. Sets logged on it: they stay, and `to` is inserted after it — a
     * set is never moved onto an exercise it was not lifted on.
     *
     * Unless it was: `withSets` says the sets logged on it were done on `to`,
     * so it is replaced where it stands and they go with it — fixing the name
     * the sets were recorded under. Always the swap a finished workout makes,
     * where there is nothing left to log; mid-workout, when the user says so.
     *
     * `expectedSetCount` is part of the guard and decides that shape, so the
     * caller says which one it is asking for; a set still in flight when the
     * swap lands makes the counts disagree and the swap is refused rather than
     * applied to the wrong shape.
     */
    swapEntry(
        sessionId: string,
        swap: {
            entryIndex: number;
            exerciseName: string;
            expectedEntryCount: number;
            expectedSetCount: number;
            to: string;
            withSets: boolean;
        },
    ): Promise<SwapEntryResult> {
        return this.send<SwapEntryResult>({
            method: 'POST',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/entries/swap`,
            body: swap,
        });
    }

    /**
     * Takes an exercise back out of the session — the picker's undo.
     *
     * Guarded by two things rather than one. The count is the same guard every
     * write here carries; the name is what an index alone cannot say once the
     * list has been added to or dragged, and it is what lets a retry after a
     * lost response come back `alreadyRemoved` instead of removing a second
     * exercise.
     *
     * The API refuses this for an entry that still holds sets — a lifted
     * exercise is a logged workout, and nothing deletes one as a side effect —
     * so the screen only offers it once the last set is gone.
     */
    removeEntry(
        sessionId: string,
        entryIndex: number,
        exerciseName: string,
        expectedEntryCount: number,
    ): Promise<RemoveEntryResult> {
        return this.send<RemoveEntryResult>({
            method: 'DELETE',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/entries/${entryIndex}`
                + `?expectedEntryCount=${expectedEntryCount}`
                + `&exerciseName=${encodeURIComponent(exerciseName)}`,
        });
    }

    /**
     * The drag handle. `to` is where the exercise lands, not a swap partner —
     * same splice semantics as `reordered()` in `hooks/useDragReorder`, so the
     * pair a drag produces is sent through unchanged.
     *
     * `exerciseName` is what the caller believes sits at `from` right now. It
     * is the guard: unlike a set append, a move cannot be told apart from its
     * own retry by a count alone, since a move never changes how many entries
     * there are. The server checks this name against what is actually at
     * `from`, and — for the retry case — at `to`.
     */
    moveEntry(
        sessionId: string,
        move: {
            from: number;
            to: number;
            exerciseName: string;
            expectedEntryCount: number;
        },
    ): Promise<EntryMoveResult> {
        return this.send<EntryMoveResult>({
            method: 'POST',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/entries/move`,
            body: move,
        });
    }

    /**
     * draft → submitted. One patch, idempotent, safe to retry.
     *
     * Answers whether this workout became the day's plan. A day can be left
     * unplanned when a block is written, and the first session submitted
     * against one is what fills it in — the exercises that were lifted, with
     * the sets they got — so the week after opens seeded rather than empty.
     * False on every submit after that, which is nearly all of them.
     */
    async submit(sessionId: string): Promise<boolean> {
        const body = await this.send<{ planned?: boolean }>({
            method: 'POST',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}/submit`,
        });

        return body.planned === true;
    }

    /** The answer to the duplicate a cell can now collect. */
    async deleteWorkout(sessionId: string): Promise<void> {
        await this.send({
            method: 'DELETE',
            path: `/gym/workouts/${encodeURIComponent(sessionId)}`,
        });
    }
}
