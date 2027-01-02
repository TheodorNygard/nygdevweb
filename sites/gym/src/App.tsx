import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { Banner } from './components/Banner';
import { BlockSheet } from './components/BlockSheet';
import { DaySheet } from './components/DaySheet';
import { ExercisePicker } from './components/ExercisePicker';
import { ExerciseSheet } from './components/ExerciseSheet';
import { FinishSheet } from './components/FinishSheet';
import { FreeSessionSheet } from './components/FreeSessionSheet';
import { SignInGate } from './components/SignInGate';
import { StartSheet } from './components/StartSheet';
import { TabBar, type Tab } from './components/TabBar';
import { useAuth } from './hooks/useAuth';
import { useBlock } from './hooks/useBlock';
import { useBlocks } from './hooks/useBlocks';
import { useCustomExercises } from './hooks/useCustomExercises';
import { dialogOpen } from './hooks/useDialog';
import { FavoritesContext, useFavorites, type FavoritesState } from './hooks/useFavorites';
import { GymsContext, useGyms, type GymsState } from './hooks/useGyms';
import { useHistory } from './hooks/useHistory';
import { useLastSets } from './hooks/useLastSets';
import { useLibrary } from './hooks/useLibrary';
import { RECENT_DAYS, useRecentSessions } from './hooks/useRecentSessions';
import { useReturn } from './hooks/useReturn';
import { useSession } from './hooks/useSession';
import { SwapsContext, useSwaps, type SwapsState } from './hooks/useSwaps';
import { useTemplates } from './hooks/useTemplates';
import { useTheme } from './hooks/useTheme';
import { useUpdateCheck } from './hooks/useUpdateCheck';
import { GymApi, messageOf } from './lib/api';
import { currentWeek, dayLabel, progressOf, sessionsFor } from './lib/block';
import { clearBlock } from './lib/cache';
import { sessionDateLabel } from './lib/format';
import { withCustom } from './lib/library';
import { DoneScreen } from './screens/DoneScreen';
import { FreeTodayScreen } from './screens/FreeTodayScreen';
import { HistoryScreen } from './screens/HistoryScreen';
import { PlanScreen, type PlanDraft } from './screens/PlanScreen';
import { SessionScreen } from './screens/SessionScreen';
import { TodayScreen } from './screens/TodayScreen';
import type {
    DatedSession,
    DayInput,
    MesocycleSummary,
    SessionSummary,
    SessionTotals,
    Workout,
} from './lib/types';

/** Which of the three full-screen states is showing. Sheets layer over these. */
type Screen = 'tabs' | 'session' | 'done';

interface Completed {
    dayLabel: string;

    /** Null for a workout in no block. */
    week: number | null;
    totals: SessionTotals;

    /**
     * The workout just filed, as the block's list will summarise it once the
     * block is read again. Null for a workout in no block, which has no block
     * progress to count it in.
     */
    filed: SessionSummary | null;
}

/**
 * The block's sessions with one just filed counted as what it now is.
 *
 * The Done screen says how far through the block this leaves you, and the
 * block it reads that from is the one held before Submit — where the session
 * is still a draft, or not listed at all when it was started since the block
 * was last read. The reload Submit kicks off corrects it in a round trip; this
 * is what makes the first frame right, and keeps it right when that read fails
 * on the signal that made the gym the place it was logged in. Idempotent: once
 * the reload lands, the summary replaced is the one it would have been.
 */
function withFiled(sessions: SessionSummary[], filed: SessionSummary): SessionSummary[] {
    return sessions.some((one) => one.id === filed.id)
        ? sessions.map((one) => (one.id === filed.id ? filed : one))
        : [filed, ...sessions];
}

/** What the logging screen and the finish sheet call a freestanding workout. */
function freeLabel(workout: Workout): string {
    return `Workout · ${sessionDateLabel(workout.id)}`;
}

/** A stable empty list, for the recent sessions before anything wants them. */
const NO_DATED: DatedSession[] = [];

/** A stable empty list, so the lookup below does not churn before the block lands. */
const NO_SESSIONS: SessionSummary[] = [];

/**
 * The cell whose day sheet is open.
 *
 * `block` is null for the block being trained, which is every cell reached from
 * Today, and is the block itself for one reached from History. It has to be
 * carried rather than derived: a session knows its week and its day index, and
 * those mean nothing without knowing which block's week 3 is meant.
 */
interface OpenDay {
    week: number;
    dayIndex: number;
    block: MesocycleSummary | null;
}

/**
 * The three lists every exercise picker and exercise page reads — the stars,
 * the user's own swaps and the saved gyms — handed down through context, for
 * the reason `FavoritesContext` gives: the pickers open from screens that have
 * no use for the lists themselves.
 */
function ExerciseContexts({ favorites, swaps, gyms, children }: {
    favorites: FavoritesState;
    swaps: SwapsState;
    gyms: GymsState;
    children: ReactNode;
}) {
    return (
        <FavoritesContext.Provider value={favorites}>
            <SwapsContext.Provider value={swaps}>
                <GymsContext.Provider value={gyms}>{children}</GymsContext.Provider>
            </SwapsContext.Provider>
        </FavoritesContext.Provider>
    );
}

export function App() {
    const auth = useAuth();

    // One client for the life of the sign-in. `getToken` is stable, so this
    // does not churn — and it must not, because every hook below reloads when
    // the client identity changes.
    const api = useMemo(
        () => (auth.account ? new GymApi(auth.getToken) : null),
        [auth.account, auth.getToken],
    );

    const [screen, setScreen] = useState<Screen>('tabs');
    const [tab, setTab] = useState<Tab>('today');
    const [theme, pickTheme] = useTheme();

    // A newer build is deployed. Dismissed for the rest of this page's life: the
    // banner is a nudge, and a reload is what brings the new build in anyway.
    const updateAvailable = useUpdateCheck();
    const [updateDismissed, setUpdateDismissed] = useState(false);

    // Which tabs have been opened. Today is read on sign-in because the app
    // opens on it; the other two each cost a call of their own, and most
    // sign-ins are a workout logged and the tab closed again — so they are read
    // the first time they are actually looked at, and held from then on.
    //
    // A hook handed a null client does not read. That already meant "not signed
    // in"; this widens it by one case to "not wanted yet", which is the same
    // answer for the same reason.
    const [opened, setOpened] = useState<Record<Tab, boolean>>({
        today: true,
        plan: false,
        history: false,
    });

    const pickTab = useCallback((next: Tab) => {
        setTab(next);
        setOpened((seen) => (seen[next] ? seen : { ...seen, [next]: true }));
    }, []);

    // Which account's held block is readable, and the key it is stored under.
    // The server's tenancy boundary is the object id off the validated token;
    // this is the client-side half, so a second person signing in on the same
    // phone is not shown the first one's training while the server answers.
    const accountId = auth.account?.homeAccountId ?? null;

    const block = useBlock(api, accountId);

    // The starred and recently used exercises, off the block read Today already
    // makes — no call of their own. Handed to every exercise picker through
    // context; see `FavoritesContext`. Submitting a workout reloads the block,
    // which is what brings the new recent list in.
    const favorites = useFavorites(api, block.block?.favorites, block.block?.recent);

    // The user's own swaps and saved gyms come off the same read, and reach
    // the pickers and the exercise page the same way.
    const swaps = useSwaps(api, block.block?.swaps);
    const gyms = useGyms(api, block.block?.gyms);
    const session = useSession(api);
    const shippedLibrary = useLibrary();

    // The block the open session belongs to when it is not the one being
    // trained — a submitted workout opened from History to be corrected. Null
    // is the current block, which is every session Start or Resume opens. It
    // has to be carried for the same reason `OpenDay.block` is: a session's
    // week and day index mean nothing without knowing whose they are.
    const [sessionBlock, setSessionBlock] = useState<MesocycleSummary | null>(null);

    // The block list, read by Plan and History alike — so either one opening is
    // what pays for it, and the second gets it for nothing.
    const blocks = useBlocks(opened.plan || opened.history ? api : null);

    // The start sheet for a workout in no block, and which freestanding
    // session's sheet is open. Declared here because both decide what gets
    // read: the start sheet offers the templates, and either needs the recent
    // workouts below.
    const [startingFree, setStartingFree] = useState(false);
    const [openFreeId, setOpenFreeId] = useState<string | null>(null);

    // The cell whose day sheet is open. Up here for the same reason: a day
    // sheet is the step before Start, and opening one is what asks for the
    // recent workouts the logger reads last time from.
    const [openDay, setOpenDay] = useState<OpenDay | null>(null);

    // The exercise whose page is open, from a day sheet or the logger. It
    // reads last time and best off the recent workouts, so it asks for them.
    const [about, setAbout] = useState<string | null>(null);

    // The saved and built-in day plans the Plan tab drops into a day. Its own
    // errors stay inside its sheet rather than joining the banner chain below:
    // nothing else in the app reads this, and a day can still be planned by
    // hand while it is failing.
    const [wantTemplates, setWantTemplates] = useState(false);

    if (!wantTemplates && (opened.plan || startingFree)) {
        setWantTemplates(true);
    }

    const templates = useTemplates(wantTemplates ? api : null);

    // The last few months of workouts, block or not, with their sets. Only a
    // lifter with no block needs them on arrival — they *are* that Today — so
    // anyone else reads them when something asks: History, the start sheet, or
    // a workout about to be logged or being logged. The logger looks up last
    // time in them — every exercise of a freestanding workout, and in a block
    // whatever the same day's last session did not lift (see `useLastSets`) —
    // and the pickers find names typed on them. Opening a day sheet asks, so
    // the one read is under way while the sheet is looked at. Sticky once
    // wanted, as the custom exercises are.
    const [wantRecent, setWantRecent] = useState(false);

    if (!wantRecent && block.block && !block.fromCache && (
        block.block.mesocycle === null
        || opened.history
        || startingFree
        || openDay !== null
        || about !== null
        || session.workout !== null
    )) {
        setWantRecent(true);
    }

    const recent = useRecentSessions(wantRecent ? api : null);
    const recentSessions = wantRecent ? recent.data : NO_DATED;
    const freeSessions = useMemo(
        () => recentSessions.filter((one) => one.freestanding),
        [recentSessions],
    );
    const openFree = freeSessions.find((one) => one.id === openFreeId) ?? null;

    // The sessions of blocks other than the one being trained — History's
    // second half. Read per block, when the block is opened, so this one needs
    // no gate of its own.
    const history = useHistory(api);

    // What the open session's exercises were last done with. Keyed off the
    // session rather than fetched by the screen, and started as early as the
    // day sheet opening (see `prefetch` below), so it is in hand by the time
    // the first logger opens.
    const lastSets = useLastSets(
        api,
        sessionBlock
            ? history.sessions[sessionBlock.id] ?? NO_SESSIONS
            : block.block?.sessions ?? NO_SESSIONS,
        session.workout,
        recentSessions,
    );

    // Null until the block arrives: the week being trained is derived from the
    // sessions in it, and guessing 1 first would flash the wrong week.
    const [week, setWeek] = useState<number | null>(null);

    // Whether `week` is the one to keep, or is still following the block.
    //
    // The held block's sessions are last visit's, so the week derived from them
    // is provisional: a session logged on the desktop since is a different
    // current week, and without this the first derivation would stick and Today
    // would open on the wrong one for the rest of the visit. So a week derived
    // from the cache leaves this false and is derived again when the server's
    // copy lands. A week somebody picked with the arrows settles it and outranks
    // both — nothing arriving afterwards moves the screen under them.
    const [weekSettled, setWeekSettled] = useState(false);

    const chooseWeek = useCallback((next: number | null) => {
        setWeekSettled(next !== null);
        setWeek(next);
    }, []);

    // The exercises this user has described in gymbro, merged into the
    // library every screen reads — so a custom exercise gets its equipment
    // chip and its place in the swap sheet like a shipped one. Read the first
    // time something that shows exercises opens, as the Plan and History tabs
    // are, rather than on every sign-in: a day sheet is the step before Start,
    // so the list is normally in hand by the time the logger needs it.
    const [wantCustom, setWantCustom] = useState(false);

    if (!wantCustom && (
        openDay !== null || screen !== 'tabs' || opened.plan || startingFree || openFreeId !== null
    )) {
        setWantCustom(true);
    }

    const customExercises = useCustomExercises(wantCustom ? api : null);

    // Every exercise name this user has reached for lately — starred, recently
    // used, logged in the last few months, or planned in the block — so that a
    // custom name typed once is one a picker's search finds again rather than
    // one it offers to add a second time. `withCustom` keeps the ones nothing
    // else lists. The block's own `recent` rather than `favorites.recent`: the
    // block is a dependency here anyway, for the plan, and it is the same list.
    const blockData = block.block;
    const usedNames = useMemo(() => [
        ...favorites.favorites,
        ...(blockData?.recent ?? []),
        ...recentSessions.flatMap((one) => (one.entries ?? []).map((entry) => entry.exerciseName)),
        ...(blockData?.mesocycle?.days.flatMap((day) => day.plan.map((planned) => planned.exerciseName)) ?? []),
        ...swaps.swaps.flatMap((swap) => [swap.exerciseName, ...swap.to]),
    ], [favorites.favorites, blockData, recentSessions, swaps.swaps]);

    const library = useMemo(
        () => withCustom(shippedLibrary, customExercises.exercises, usedNames),
        [shippedLibrary, customExercises.exercises, usedNames],
    );
    const [daySessionId, setDaySessionId] = useState<string | null>(null);
    const [dayDetail, setDayDetail] = useState<Workout | null>(null);
    const [dayLoading, setDayLoading] = useState(false);

    // The block whose sheet is open, and the volume logged in it. The volume is
    // not on the block list because it needs the sets, which
    // `GET /gym/mesocycles` deliberately does not carry — so it is summed from
    // the sessions a screen has already read, or fetched for a block none has.
    const [openBlock, setOpenBlock] = useState<MesocycleSummary | null>(null);
    const [fetchedVolume, setFetchedVolume] = useState<number | null>(null);

    const [picking, setPicking] = useState(false);
    const [finishing, setFinishing] = useState(false);
    const [completed, setCompleted] = useState<Completed | null>(null);

    // The Plan tab's unsaved edits. Here rather than on the screen because the
    // screen unmounts on every tab switch; it decides for itself whether what
    // is held still applies to the block it is showing.
    const [planDraft, setPlanDraft] = useState<PlanDraft | null>(null);

    const [planBusy, setPlanBusy] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);

    // Coming back to the app after a while reads again whatever has been read.
    // The writes need it as much as the screens do; see `useReturn`.
    useReturn(() => {
        if (session.workout === null && planDraft === null && !dialogOpen()) {
            auth.allowEarlyRenewal();
        }

        block.reload();

        if (opened.plan || opened.history) blocks.reload();

        if (wantRecent) recent.reload();
    });

    useEffect(() => {
        if (!block.block || weekSettled) return;

        setWeek(currentWeek(block.block));

        // Left unsettled while the block is the held copy, which is what brings
        // this back once the server has answered.
        if (!block.fromCache) setWeekSettled(true);
    }, [block.block, block.fromCache, weekSettled]);

    // The entries behind a session's totals. Fetched rather than held, because
    // `/mesocycles/current` sends summaries only — and it is one read for a
    // sheet that is opened deliberately.
    useEffect(() => {
        if (!api || !daySessionId) {
            setDayDetail(null);

            return;
        }

        let cancelled = false;

        setDayLoading(true);

        void api
            .workout(daySessionId)
            .then((workout) => { if (!cancelled) setDayDetail(workout); })
            .catch(() => { if (!cancelled) setDayDetail(null); })
            .finally(() => { if (!cancelled) setDayLoading(false); });

        return () => { cancelled = true; };
    }, [api, daySessionId]);

    // The open block's sessions, where something has already read them: Today
    // holds the current block's, and History holds any block it has opened.
    // The held copy from last visit does not count — its sessions are as old
    // as that visit, and a delete confirmation should not understate what it
    // is about to take.
    const heldBlockSessions = openBlock === null
        ? null
        : openBlock.id === block.block?.mesocycle?.id
            ? (block.fromCache ? null : block.block?.sessions ?? null)
            : history.sessions[openBlock.id] ?? null;

    // What a block delete would destroy, in kilos, for a block nothing has
    // read. Fetched when the sheet opens rather than when the confirmation is
    // armed: the delete button stays disabled until this lands, so fetching it
    // early is what keeps a deliberate tap from waiting on a request it did
    // not know it started. The common case — the block being trained — is
    // already in hand and skips this entirely.
    useEffect(() => {
        setFetchedVolume(null);

        if (!api || !openBlock || heldBlockSessions) return;

        let cancelled = false;

        void api
            .sessions(openBlock.id)
            .then((sessions) => {
                if (cancelled) return;

                setFetchedVolume(sessions.reduce((total, one) => total + one.volumeKg, 0));
            })
            .catch(() => {
                // Leaving this null keeps the delete disabled, which is the
                // right failure: a cascade should not be confirmable against a
                // number nobody could read.
                if (!cancelled) setFetchedVolume(null);
            });

        return () => { cancelled = true; };
    }, [api, openBlock, heldBlockSessions]);

    const blockVolume = heldBlockSessions
        ? heldBlockSessions.reduce((total, one) => total + one.volumeKg, 0)
        : fetchedVolume;

    const closeDay = useCallback(() => {
        setOpenDay(null);
        setDaySessionId(null);
        setDayDetail(null);
    }, []);

    // Drops the held block on the way out, and this is the last chance to:
    // signing out navigates to Entra, and the page is gone by the time the
    // browser comes back. The read is keyed on the account as well, so nobody
    // is ever *shown* somebody else's block — but a phone lent to a friend who
    // signs in as themselves should not have the previous account's training
    // sitting in storage behind them either.
    const signOut = useCallback(() => {
        clearBlock();
        auth.signOut();
    }, [auth.signOut]);

    if (!auth.ready) {
        return <div className="app"><div className="spinner">GYMLOG</div></div>;
    }

    if (!auth.account) {
        return (
            <div className="app">
                <SignInGate signingIn={auth.signingIn} error={auth.error} onSignIn={auth.signIn} />
            </div>
        );
    }

    const meso = block.block?.mesocycle ?? null;
    const activeWeek = week ?? 1;

    async function startOn(dayIndex: number) {
        const started = await session.start(activeWeek, dayIndex);

        if (!started) return;

        setSessionBlock(null);
        closeDay();
        setScreen('session');
    }

    // Passes a day by without a workout, from its sheet: nothing opens, and
    // Today's "up next" moves on once the block has been read again.
    async function skipDay(dayIndex: number) {
        if (!(await session.skip(activeWeek, dayIndex))) return;

        closeDay();
        block.reload();
    }

    async function resume(sessionId: string) {
        const opened = await session.open(sessionId);

        if (!opened) return;

        setSessionBlock(null);
        closeDay();
        setOpenFreeId(null);
        setScreen('session');
    }

    // A workout in no block, empty or opened on a template's exercises.
    async function startFree(exercises: string[]) {
        const started = await session.startFree(exercises);

        if (!started) return;

        setSessionBlock(null);
        setStartingFree(false);
        setScreen('session');
    }

    async function removeFree(sessionId: string) {
        if (!api) return;

        try {
            await api.deleteWorkout(sessionId);
            setOpenFreeId(null);
            recent.reload();
        } catch (cause) {
            setActionError(messageOf(cause));
        }
    }

    // A submitted workout, opened on the logging screen to be corrected. The
    // same screen and the same guarded writes as a draft — only the finish bar
    // differs — and it may belong to a block other than the one being trained,
    // which is why the day sheet's block comes along.
    async function editSession(sessionId: string) {
        const from = openDay?.block ?? null;
        const opened = await session.open(sessionId);

        if (!opened) return;

        setSessionBlock(from);
        closeDay();
        setScreen('session');
    }

    async function removeSession(sessionId: string) {
        if (!api) return;

        // Which list the row came out of, before closing the sheet takes it
        // with it. A session deleted out of a block being read in History is
        // gone from that block's list, not from the one Today is holding.
        const from = openDay?.block?.id ?? null;

        try {
            await api.deleteWorkout(sessionId);
            closeDay();

            if (from) {
                history.reload(from);
                blocks.reload();
            } else {
                block.reload();
            }
        } catch (cause) {
            setActionError(messageOf(cause));
        }
    }

    async function submitWorkout() {
        const workout = await session.submit();

        if (!workout) return;

        // Submitted empty is a day skipped rather than a workout logged, so
        // there is nothing for the Done screen to celebrate. Straight back to
        // the week, where the day now reads as skipped. The finish sheet only
        // offers this in a block; a freestanding session has no day to skip.
        if (!workout.freestanding && workout.totals.setCount === 0) {
            setFinishing(false);
            session.close();
            setScreen('tabs');
            pickTab('today');
            block.reload();

            return;
        }

        setCompleted(workout.freestanding
            ? { dayLabel: freeLabel(workout), week: null, totals: workout.totals, filed: null }
            : {
                dayLabel: dayLabel(meso, workout.dayIndex),
                week: workout.week,
                totals: workout.totals,

                // Only the block being trained has its progress on the Done
                // screen; a draft is never in any other, but the id says so
                // rather than assuming it.
                filed: workout.mesoId === meso?.id
                    ? {
                        id: workout.id,
                        week: workout.week,
                        dayIndex: workout.dayIndex,
                        status: 'submitted',
                        ...workout.totals,
                    }
                    : null,
            });
        setFinishing(false);
        setScreen('done');
        block.reload();

        // Recently used and last time are read off this list, so a finished
        // freestanding workout has to be in it before the next one starts.
        if (wantRecent) recent.reload();
    }

    // The open draft thrown away, from the finish sheet. A draft is only ever
    // in the block being trained or in none — a session from another block is
    // opened submitted, to be corrected — so one of the two lists holds it.
    async function discardWorkout() {
        const wasFree = session.workout?.freestanding === true;

        if (!(await session.discard())) return;

        setFinishing(false);
        setScreen('tabs');
        setSessionBlock(null);

        if (wasFree) {
            recent.reload();
        } else {
            block.reload();
        }
    }

    // Every Plan-tab write is the same shape: one call, both block reads
    // refreshed behind it, and a failure in the banner. What differs is where
    // the week, the tab and the block sheet land afterwards.
    async function writePlan(action: (client: GymApi) => Promise<unknown>, after: () => void) {
        if (!api) return;

        setPlanBusy(true);

        try {
            await action(api);
            block.reload();
            blocks.reload();
            after();
        } catch (cause) {
            setActionError(messageOf(cause));
        } finally {
            setPlanBusy(false);
        }
    }

    function savePlan(patch: { name: string; weeks: number; days: DayInput[] }) {
        if (!meso) return;

        void writePlan((client) => client.updateMesocycle(meso.id, patch), () => {
            // A shortened block can leave Today on a week that no longer
            // exists, and the arrows would not let you back.
            setWeek((value) => Math.min(value ?? 1, patch.weeks));
            setWeekSettled(true);
        });
    }

    function switchBlock(mesoId: string) {
        void writePlan((client) => client.switchMesocycle(mesoId), () => {
            setOpenBlock(null);

            // The week is derived from the sessions in the block, so it has to
            // be re-derived: week 4 of the block you just left is not week 4 of
            // this one.
            chooseWeek(null);
            pickTab('today');
        });
    }

    function copyBlock(source: MesocycleSummary) {
        // No copy route needed: create takes the same three fields the source
        // is made of, plans included, and creating is also switching. The
        // sessions stay where they were logged.
        void writePlan(
            (client) => client.createMesocycle(
                `${source.name} (copy)`,
                source.weeks,
                source.days.map((day) => ({ label: day.label, plan: day.plan })),
            ),
            () => {
                setOpenBlock(null);

                // Stays on Plan rather than jumping to Today: a copy is almost
                // always renamed straight afterwards, in the field at the top
                // of this screen.
                chooseWeek(1);
            },
        );
    }

    function removeBlock(mesoId: string) {
        void writePlan((client) => client.deleteMesocycle(mesoId), () => {
            setOpenBlock(null);

            // The week goes with both lists: deleting the current block
            // repoints the pointer at whatever is newest, so what Today shows
            // is a different block than it was a moment ago.
            chooseWeek(null);
        });
    }

    function createPlan(plan: { name: string; weeks: number; days: DayInput[] }) {
        void writePlan((client) => client.createMesocycle(plan.name, plan.weeks, plan.days), () => {
            chooseWeek(1);
            pickTab('today');
        });
    }

    // A token failure while already signed in is a setup problem, not a
    // sign-out — the scope does not exist, consent was revoked, or the silent
    // renewal cannot complete — and its code and fix are the useful half, so it
    // is carried into the banner rather than left on a screen nobody reaches
    // once signed in.
    const authFailure = auth.error
        ? `${auth.error.code} — ${auth.error.message}${auth.error.fix ? ` ${auth.error.fix}` : ''}`
        : null;

    // Ahead of the read failures rather than behind them, because when the
    // token layer is down they *are* it: every hook below asks for a token
    // first, so what they report is the same failure with the diagnosis
    // stripped off. `getToken` clears this the moment a token comes back, so
    // it never masks an unrelated failure that came later.
    const banner = authFailure
        ?? actionError
        ?? session.error
        ?? block.error
        ?? blocks.error
        ?? history.error
        ?? (wantRecent ? recent.error : null);
    const bannerIsNotice = !banner && session.notice !== null;

    // The sessions behind the open cell, out of the block that cell belongs
    // to: what Today holds for the current block, what History read for any
    // other.
    const openBlockSessions = openDay === null
        ? NO_SESSIONS
        : openDay.block
            ? history.sessions[openDay.block.id] ?? NO_SESSIONS
            : block.block?.sessions ?? NO_SESSIONS;

    const cell = openDay === null
        ? []
        : sessionsFor(openBlockSessions, openDay.week, openDay.dayIndex);

    // Only the Done screen reads it, and it walks every session in the block —
    // the one just filed included, whether or not the block has been read
    // again since (see `withFiled`).
    const progress = screen === 'done' && meso && block.block
        ? progressOf(
            meso,
            completed?.filed
                ? withFiled(block.block.sessions, completed.filed)
                : block.block.sessions,
        )
        : null;

    return (
        <ExerciseContexts favorites={favorites} swaps={swaps} gyms={gyms}>
            <div className="app">
                {banner ? (
                    <Banner
                        kind="error"
                        label="Something went wrong"
                        message={banner}
                        action={auth.error ? {
                            label: auth.signingIn ? 'Opening Entra ID…' : 'Sign in again',
                            busy: auth.signingIn,
                            onClick: auth.reauthenticate,
                        } : null}
                        onDismiss={() => {
                            setActionError(null);
                            session.dismiss();
                            auth.dismissError();
                        }}
                    />
                ) : null}

                {bannerIsNotice && session.notice ? (
                    <Banner
                        kind="notice"
                        label="Heads up"
                        message={session.notice}
                        onDismiss={session.dismiss}
                    />
                ) : null}

                {updateAvailable && !updateDismissed && !banner && !bannerIsNotice ? (
                    <Banner
                        kind="notice"
                        label="Update available"
                        message="A newer version of GymLog is ready. Reload to get it."
                        action={{
                            label: 'Reload',
                            busy: false,
                            onClick: () => window.location.reload(),
                        }}
                        onDismiss={() => setUpdateDismissed(true)}
                    />
                ) : null}

                {screen === 'tabs' ? (
                    <>
                        {block.loading && !block.block ? (
                            <div className="spinner">LOADING</div>
                        ) : block.block ? (
                            <>
                                {tab === 'today' && !meso ? (
                                    <FreeTodayScreen
                                        sessions={recentSessions}
                                        loading={!wantRecent || recent.loading}
                                        busy={session.busy}
                                        onStart={() => setStartingFree(true)}
                                        onResume={(sessionId) => { void resume(sessionId); }}
                                        onOpen={(one) => setOpenFreeId(one.id)}
                                        theme={theme}
                                        onTheme={pickTheme}
                                    />
                                ) : null}

                                {tab === 'today' && meso ? (
                                    <TodayScreen
                                        block={block.block}
                                        week={activeWeek}
                                        onWeek={chooseWeek}
                                        onOpenDay={(dayIndex) => {
                                            const sessions = sessionsFor(
                                                block.block?.sessions ?? [],
                                                activeWeek,
                                                dayIndex,
                                            );

                                            setOpenDay({
                                                week: activeWeek,
                                                dayIndex,
                                                block: null,
                                            });
                                            setDaySessionId(sessions[0]?.id ?? null);

                                            // A cell of the block being trained
                                            // is one Start away from needing last
                                            // week's sets, and the sheet is open
                                            // for a second or two before that tap
                                            // — long enough for the read to land.
                                            lastSets.prefetch(
                                                block.block?.sessions ?? [],
                                                dayIndex,
                                            );
                                        }}
                                        onPlan={() => pickTab('plan')}
                                        onStartFree={() => setStartingFree(true)}
                                        theme={theme}
                                        onTheme={pickTheme}
                                    />
                                ) : null}

                                {tab === 'plan' ? (
                                    <PlanScreen
                                        block={block.block}
                                        held={planDraft}
                                        onHold={setPlanDraft}
                                        blocks={blocks.blocks}
                                        blocksLoading={blocks.loading}
                                        onOpenBlock={setOpenBlock}
                                        library={library}
                                        templates={templates}
                                        busy={planBusy}
                                        onSave={savePlan}
                                        onCreate={createPlan}
                                        onSignOut={signOut}
                                        account={auth.account.username || auth.account.name || 'this account'}
                                        theme={theme}
                                        onTheme={pickTheme}
                                    />
                                ) : null}

                                {tab === 'history' ? (
                                    <HistoryScreen
                                        block={block.block}
                                        blocks={blocks.blocks}
                                        blocksLoading={blocks.loading}
                                        sessions={history.sessions}
                                        loadingMesoIds={history.loading}
                                        onLoadBlock={history.load}
                                        onOpen={(summary, mesocycle) => {
                                            const isCurrent = mesocycle.id === meso?.id;

                                            // Only a cell of the block being
                                            // trained moves Today's week with it —
                                            // week 4 of another block is not week 4
                                            // of this one.
                                            if (isCurrent) chooseWeek(summary.week);

                                            setOpenDay({
                                                week: summary.week,
                                                dayIndex: summary.dayIndex,
                                                block: isCurrent ? null : mesocycle,
                                            });
                                            setDaySessionId(summary.id);
                                        }}
                                        free={freeSessions}
                                        onOpenFree={(one) => setOpenFreeId(one.id)}
                                    />
                                ) : null}
                            </>
                        ) : (
                            <div className={banner ? 'screen screen--cleared' : 'screen'}>
                                <h1 className="title">Nothing loaded.</h1>
                                <p className="lede">
                                    The block could not be read. The banner above says why.
                                </p>
                                <div className="stack-22">
                                    <button type="button" className="primary" onClick={block.reload}>
                                        Try again
                                    </button>
                                </div>
                            </div>
                        )}

                        <TabBar active={tab} onPick={pickTab} />
                    </>
                ) : null}

                {screen === 'session' && session.workout ? (
                    <SessionScreen
                        workout={session.workout}
                        label={session.workout.freestanding
                            ? freeLabel(session.workout)
                            : `W${session.workout.week} · ${dayLabel(sessionBlock ?? meso, session.workout.dayIndex)}`}
                        library={library}
                        plan={session.workout.freestanding
                            ? []
                            : (sessionBlock ?? meso)?.days[session.workout.dayIndex]?.plan ?? []}
                        weeks={session.workout.freestanding
                            ? 0
                            : (sessionBlock ?? meso)?.weeks ?? session.workout.week}
                        lastSets={lastSets.sets}
                        savedAt={session.savedAt}
                        waiting={session.waiting}
                        onAddExercise={() => setPicking(true)}
                        onLogSet={(entryIndex, set) => { void session.logSet(entryIndex, set); }}
                        onRemoveSet={(entryIndex, setIndex) => {
                            void session.removeSet(entryIndex, setIndex);
                        }}
                        onEditSet={(entryIndex, setIndex, set) => {
                            void session.editSet(entryIndex, setIndex, set);
                        }}
                        onSwapEntry={(entryIndex, to, withSets) => {
                            void session.swapEntry(entryIndex, to, withSets);
                        }}
                        onRemoveEntry={(entryIndex) => { void session.removeEntry(entryIndex); }}
                        onReorderEntry={(from, to) => { void session.reorderEntry(from, to); }}
                        onAbout={setAbout}
                        onFinish={() => setFinishing(true)}
                        onBack={() => {
                            const wasFree = session.workout?.freestanding === true;

                            session.close();
                            setScreen('tabs');

                            // The totals on the block map and in History are the
                            // server's, summed from the sets on every read — so a
                            // reload of whichever list holds this session is all an
                            // edit needs to show everywhere. A freestanding one is
                            // in no block, so `/current` has nothing new to say
                            // about it: the recent list is the one that holds it.
                            if (wasFree) {
                                recent.reload();
                            } else if (sessionBlock) {
                                history.reload(sessionBlock.id);
                            } else {
                                block.reload();
                            }

                            setSessionBlock(null);
                        }}
                    />
                ) : null}

                {screen === 'done' && completed && block.block ? (
                    <DoneScreen
                        dayLabel={completed.dayLabel}
                        week={completed.week}
                        weeks={meso?.weeks ?? completed.week ?? 0}
                        doneCount={progress?.doneCount ?? 0}
                        totalCount={progress?.totalCount ?? 0}
                        totals={completed.totals}
                        onHome={() => {
                            session.close();
                            setCompleted(null);
                            pickTab('today');
                            setScreen('tabs');
                        }}
                    />
                ) : null}

                {openDay !== null && screen === 'tabs' ? (
                    <DaySheet
                        week={openDay.week}
                        dayIndex={openDay.dayIndex}
                        label={dayLabel(openDay.block ?? meso, openDay.dayIndex)}
                        plan={(openDay.block ?? meso)?.days[openDay.dayIndex]?.plan ?? []}
                        weeks={(openDay.block ?? meso)?.weeks ?? openDay.week}
                        library={library}
                        sessions={cell}
                        selectedId={daySessionId}
                        detail={dayDetail}
                        loading={dayLoading}
                        canLog={openDay.block === null}
                        busy={session.busy}
                        onSelect={setDaySessionId}
                        onStart={() => { void startOn(openDay.dayIndex); }}
                        onSkip={() => { void skipDay(openDay.dayIndex); }}
                        onResume={(sessionId) => { void resume(sessionId); }}
                        onEdit={(sessionId) => { void editSession(sessionId); }}
                        onDelete={(sessionId) => { void removeSession(sessionId); }}
                        onAbout={setAbout}
                        onClose={closeDay}
                    />
                ) : null}

                {openBlock && screen === 'tabs' ? (
                    <BlockSheet
                        block={openBlock}
                        volumeKg={blockVolume}
                        busy={planBusy}
                        onSwitch={switchBlock}
                        onCopy={copyBlock}
                        onDelete={removeBlock}
                        onClose={() => setOpenBlock(null)}
                    />
                ) : null}

                {startingFree && screen === 'tabs' ? (
                    <StartSheet
                        templates={templates}
                        busy={session.busy}
                        onStart={(exercises) => { void startFree(exercises); }}
                        onClose={() => setStartingFree(false)}
                    />
                ) : null}

                {openFree && screen === 'tabs' ? (
                    <FreeSessionSheet
                        session={openFree}
                        library={library}
                        busy={session.busy}
                        onResume={(sessionId) => { void resume(sessionId); }}
                        onEdit={(sessionId) => { void resume(sessionId); }}
                        onDelete={(sessionId) => { void removeFree(sessionId); }}
                        onClose={() => setOpenFreeId(null)}
                    />
                ) : null}

                {picking && screen === 'session' ? (
                    <ExercisePicker
                        library={library}
                        busy={session.busy}
                        onPick={(name) => {
                            setPicking(false);
                            void session.addEntry(name);
                        }}
                        onClose={() => setPicking(false)}
                    />
                ) : null}

                {/* Over whatever opened it — a day sheet or the logger — and
                    after both in the page, so it is the one Escape closes. */}
                {about !== null ? (
                    <ExerciseSheet
                        key={about}
                        library={library}
                        exerciseName={about}
                        sessions={recentSessions}
                        days={RECENT_DAYS}
                        loading={!wantRecent || recent.loading}
                        excludeId={session.workout?.id ?? null}
                        onClose={() => setAbout(null)}
                    />
                ) : null}

                {finishing && session.workout ? (
                    <FinishSheet
                        label={session.workout.freestanding
                            ? 'this workout'
                            : dayLabel(meso, session.workout.dayIndex)}
                        totals={session.workout.totals}
                        inBlock={!session.workout.freestanding}
                        busy={session.busy}
                        onSubmit={() => { void submitWorkout(); }}
                        onDiscard={() => { void discardWorkout(); }}
                        onClose={() => setFinishing(false)}
                    />
                ) : null}
            </div>
        </ExerciseContexts>
    );
}
