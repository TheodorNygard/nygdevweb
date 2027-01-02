import { useEffect, useMemo, useRef, useState } from 'react';

import { Banner } from './components/Banner';
import { ExerciseModal } from './components/ExerciseModal';
import { Rail, type View } from './components/Rail';
import { SignInGate } from './components/SignInGate';
import { useBlocks } from './hooks/useBlocks';
import { useFreestanding } from './hooks/useFreestanding';
import { useProfile } from './hooks/useProfile';
import { useWorkouts } from './hooks/useWorkouts';
import { seriesOf } from './lib/analytics';
import { FREE_RANGE_DAYS } from './lib/freestanding';
import {
    currentWeek,
    dialogOpen,
    findExercise,
    GymApi,
    loadOf,
    localDate,
    messageOf,
    sessionDateLabel,
    useAuth,
    useCustomExercises,
    useFavorites,
    useGyms,
    useHistory,
    useLibrary,
    useReturn,
    useSwaps,
    useTemplates,
    useTheme,
    withCustom,
    type MesocycleSummary,
    type SessionSummary,
} from './lib/gym';
import { DEFAULT_DAY_LABELS, MAX_NAME, MIN_DAYS } from './lib/limits';
import { AnalyticsScreen } from './screens/AnalyticsScreen';
import { BlockScreen, draftOf, isDirty, isSaveable, type Draft } from './screens/BlockScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { FreeDashboardScreen } from './screens/FreeDashboardScreen';
import { LibraryScreen } from './screens/LibraryScreen';

/** Stable empties, so a lookup that misses does not churn its consumers. */
const NO_SESSIONS: SessionSummary[] = [];
const NO_IDS: string[] = [];

/** What a block starts as: five weeks of four unnamed days. */
const NEW_BLOCK_WEEKS = 5;
const NEW_BLOCK_DAYS = 4;

/** What a copied block is called until it is renamed. */
const COPY_SUFFIX = ' (copy)';

/**
 * Putting the phone back where it was after a create, which on this API is
 * also a switch. `to` is the block that was being trained; `from` is the name
 * of the one just made, for the notice that follows.
 */
interface Undo {
    to: MesocycleSummary;
    from: string;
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

    const blocks = useBlocks(api);

    // The starred and recently used exercises ride along on the block list —
    // no call of their own. Recent is written by Submit on the phone, so it is
    // as fresh as the last time this list was read.
    const favorites = useFavorites(api, blocks.favorites, blocks.recent);
    // The lifter's profile rides along on the same read, and is edited beside
    // the coaching export — the one thing that reads it.
    const profile = useProfile(api, blocks.profile);
    // The saved gyms and the user's own swaps ride along as well. The Library
    // edits the gyms and filters by one; an exercise's page edits its swaps,
    // which is the list the phone's swap sheet opens on.
    const gyms = useGyms(api, blocks.gyms);
    const swaps = useSwaps(api, blocks.swaps);
    const history = useHistory(api);
    // The user's own exercises, merged into the shipped library every view
    // reads — so the builder's tally, the picker and the Library table treat a
    // described exercise exactly like a shipped one. Read at sign-in rather
    // than when the Library view opens: the builder's groups panel needs them
    // too, and the dashboard opens on it.
    const customExercises = useCustomExercises(api);
    const shippedLibrary = useLibrary();

    const library = useMemo(
        () => withCustom(shippedLibrary, customExercises.exercises),
        [shippedLibrary, customExercises.exercises],
    );

    const [view, setView] = useState<View>('dashboard');
    const [selectedId, setSelectedIdState] = useState<string | null>(null);

    // Whether every view reads the workouts logged in no block rather than the
    // selected block. A flag beside the selection rather than a sentinel id in
    // it: the block stays selected underneath, so going back to it from the
    // rail lands where it was, draft and week included.
    const [freeSelected, setFreeSelected] = useState(false);

    // Picking a block — from the rail, or by creating or copying one — is also
    // leaving the freestanding view.
    function setSelectedId(id: string | null) {
        setSelectedIdState(id);
        setFreeSelected(false);
    }

    // Someone who has never planned a block lands on what they do have.
    useEffect(() => {
        if (!blocks.loading && !blocks.error && blocks.blocks.length === 0) setFreeSelected(true);
    }, [blocks.loading, blocks.error, blocks.blocks.length]);

    // The exercise whose page is open, from a name in the Library table.
    const [about, setAbout] = useState<string | null>(null);

    // The freestanding workouts are read the first time they are looked at,
    // and held from then on, the way the builder's templates are. An
    // exercise's page asks for the same read: it is the last year of every
    // workout, block or not, which is where last time and best come from.
    const [freeOpened, setFreeOpened] = useState(false);

    if ((freeSelected || about !== null) && !freeOpened) setFreeOpened(true);

    const free = useFreestanding(freeOpened ? api : null);

    // Every exercise name any block plans, and every one lifted in a workout
    // outside a block once those have been read. A name typed for last block
    // is offered in this block's picker rather than retyped — and misspelled,
    // which splits its history in two — and the Library view lists the ones
    // nothing describes yet, to describe.
    const knownNames = useMemo(
        () => [...new Set([
            ...blocks.blocks.flatMap((block) => (
                block.days.flatMap((day) => day.plan.map((planned) => planned.exerciseName))
            )),
            ...free.sessions.flatMap((session) => (
                (session.entries ?? []).map((entry) => entry.exerciseName)
            )),
        ])],
        [blocks.blocks, free.sessions],
    );
    const [theme, pickTheme] = useTheme();

    // Only read once the builder is first opened: templates are used by nothing
    // else here, and the built-in half is a CDN fetch a session that only reads
    // the dashboard would be paying for. Held from then on, the way the
    // logger's `opened` record holds its tabs: passing `api` only while the
    // builder was showing flipped it back to null on every other view, and the
    // hook re-read `GET /gym/templates` — a function invocation — on every
    // return. Its own writes keep the list current, and the list only changes
    // through them or the phone.
    const [builderOpened, setBuilderOpened] = useState(false);

    if (view === 'block' && !builderOpened) setBuilderOpened(true);

    const templates = useTemplates(builderOpened ? api : null);

    // Edits in flight, by block id. Keyed rather than single so that clicking
    // another block in the sidebar — the ordinary thing to do here — cannot
    // silently throw away a plan somebody was half way through writing.
    const [drafts, setDrafts] = useState<Record<string, Draft>>({});

    // Which week each block is being read at. Derived from its sessions the
    // first time they land, then whatever the block map was last clicked on.
    const [weeks, setWeeks] = useState<Record<string, number>>({});

    const [lift, setLift] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    // The way back from the switch a create made, offered on the notice that
    // says so. Lives exactly as long as that notice: any other notice, or
    // dismissing it, takes it away.
    const [undo, setUndo] = useState<Undo | null>(null);
    const [saved, setSaved] = useState(false);

    // Open on the block the phone is training, and fall back to the newest —
    // `GET /gym/mesocycles` answers newest first.
    useEffect(() => {
        if (selectedId !== null || blocks.blocks.length === 0) return;

        const current = blocks.blocks.find((block) => block.isCurrent) ?? blocks.blocks[0];

        if (current) setSelectedIdState(current.id);
    }, [blocks.blocks, selectedId]);

    // A block that is gone — deleted from the phone between reads — should not
    // leave every view rendering nothing.
    //
    // Run when the list changes and not when the selection does. Creating or
    // copying a block selects it before the list that holds it has been read
    // again, and checking that selection against the list from before the
    // create threw it away for the block being trained — so the builder opened
    // on the old block under a notice saying to name the new one.
    useEffect(() => {
        if (blocks.blocks.length === 0) return;

        setSelectedIdState((id) => {
            if (id === null || blocks.blocks.some((block) => block.id === id)) return id;

            // The block the phone opens on, if it is still there: deleting the
            // one being read is the ordinary way to land here, and the API
            // repoints the phone at the newest block left.
            const fallback = blocks.blocks.find((block) => block.isCurrent) ?? blocks.blocks[0];

            return fallback?.id ?? null;
        });
    }, [blocks.blocks]);

    // `load` is stable across renders; the state object around it is not, so
    // the dependency has to be the function rather than the hook's return.
    const { load: loadSessions, reload: reloadSessions } = history;

    useEffect(() => {
        if (selectedId) loadSessions(selectedId);
    }, [selectedId, loadSessions]);

    const selected = blocks.blocks.find((block) => block.id === selectedId) ?? null;
    const blockSessions = selectedId ? history.sessions[selectedId] ?? NO_SESSIONS : NO_SESSIONS;
    const sessionsRead = selectedId !== null && history.sessions[selectedId] !== undefined;

    // A block's sessions are read once and held, so a workout logged on the
    // phone since would never reach the dashboard, Analytics or the export.
    // The block list carries each block's counts and is read again after
    // every write here, so a fresh copy of it that disagrees with the
    // sessions held is what says they are stale. Once per copy of the list
    // rather than once per disagreement: counts that still differ after the
    // re-read — a session landing between the two reads — wait for the next
    // list instead of reading in a loop.
    const reconciled = useRef<MesocycleSummary | null>(null);

    useEffect(() => {
        if (!selected || !sessionsRead || reconciled.current === selected) return;

        reconciled.current = selected;

        const submitted = blockSessions.filter((session) => session.status === 'submitted').length;

        if (blockSessions.length !== selected.sessionCount || submitted !== selected.submittedCount) {
            reloadSessions(selected.id);
        }
    }, [selected, sessionsRead, blockSessions, reloadSessions]);

    // The week to read the block at. Not calendar-derived — days are labelled
    // rather than scheduled — so it is the latest week anything was logged in.
    useEffect(() => {
        if (!selected || !sessionsRead) return;

        setWeeks((held) => (
            held[selected.id] === undefined
                ? {
                    ...held,
                    [selected.id]: currentWeek({ mesocycle: selected, sessions: blockSessions }),
                }
                : held
        ));
    }, [selected, sessionsRead, blockSessions]);

    const draft = selected ? drafts[selected.id] ?? draftOf(selected) : null;
    const dirty = selected !== null && draft !== null && isDirty(draft, selected);

    // Any block's, not only the one on screen: the drafts are keyed so that
    // selecting another block keeps a half-written plan, and closing the tab
    // would throw away every one of them at once.
    const anyDirty = blocks.blocks.some((block) => {
        const held = drafts[block.id];

        return held !== undefined && isDirty(held, block);
    });

    // The browser's own "leave site?" while there is something to lose, and
    // only then — a prompt on every close teaches people to click through it.
    // Signing out navigates away too, and is covered by the same prompt.
    useEffect(() => {
        if (!anyDirty) return;

        function onBeforeUnload(event: BeforeUnloadEvent) {
            event.preventDefault();

            // What older Chromium and Safari still look for; the text is
            // ignored everywhere, so it is left empty.
            event.returnValue = '';
        }

        window.addEventListener('beforeunload', onBeforeUnload);

        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [anyDirty]);

    // Coming back to a tab left open reads the block list again: what the phone
    // has logged since shows, and the stars, swaps, gyms and profile that ride
    // along on it are current before anything here writes them back whole. The
    // sessions follow from its counts; see `reconciled`.
    //
    // Not over an unsaved draft. A sign-in that has run out is renewed by
    // leaving the page, and a "leave site?" nobody asked for, over half a plan,
    // is a worse welcome than a list from this morning.
    useReturn(() => {
        if (anyDirty) return;

        // The Library's form is typed into the page rather than a dialog, so
        // being on that view is what says there may be something in it.
        if (view !== 'library' && !dialogOpen()) auth.allowEarlyRenewal();

        blocks.reload();

        if (freeOpened) free.reload();
    });

    // What deleting the block would take with it, from its own sessions. Null
    // until they have been read, and the confirmation waits on it. Drafts
    // included: the delete takes them too, and the count beside this already
    // counts them — the phone's block sheet sums the same way.
    const blockVolumeKg = sessionsRead
        ? blockSessions.reduce((total, session) => total + session.volumeKg, 0)
        : null;

    // Clamped: shortening a block can leave the map pointing past its own end.
    const week = selected
        ? Math.min(weeks[selected.id] ?? 1, draft?.weeks ?? selected.weeks)
        : 1;

    // Only Analytics pays for the sessions themselves, and only while it is
    // open — one call for the whole block, rather than one per session. The ids
    // are passed so a session logged on the phone since is noticed; the read is
    // the block's, not theirs. Submitted ones alone: a draft is a workout in
    // progress, and a lift chart that dipped three sets into every session
    // would report the clock.
    const blockStats = view === 'stats' && !freeSelected;
    const analyticsIds = blockStats
        ? blockSessions
            .filter((session) => session.status === 'submitted')
            .map((session) => session.id)
        : NO_IDS;

    const workouts = useWorkouts(
        api,
        blockStats ? selectedId : null,
        analyticsIds,
    );

    // How each exercise's weight is counted, which decides its top set — the
    // least help, on an assisted machine. From the merged library, so an
    // exercise of the user's own says for itself.
    const loads = useMemo(
        () => (exerciseName: string) => loadOf(findExercise(library, exerciseName)),
        [library],
    );

    const series = useMemo(
        () => seriesOf(workouts.sessions, sessionDateLabel, loads),
        [workouts.sessions, loads],
    );

    // The same chart over the workouts in no block. Drafts are dropped inside
    // `seriesOf`, as they are for a block.
    const freeSeries = useMemo(
        () => seriesOf(free.sessions, sessionDateLabel, loads),
        [free.sessions, loads],
    );

    // What Analytics' coaching export writes out: the block as saved — not a
    // draft in the builder, which nobody has trained — with every set it holds.
    // Null until those sets are in hand, which is what keeps the buttons off.
    const coaching = useMemo(
        () => (selected && !workouts.loading && workouts.sessions.length > 0
            ? {
                kind: 'block' as const,
                block: selected,
                sessions: workouts.sessions,
                library,
                custom: customExercises.exercises,
                profile: profile.profile,
                exportedOn: localDate(),
            }
            : null),
        [selected, workouts.loading, workouts.sessions, library, customExercises.exercises, profile.profile],
    );

    const freeCoaching = useMemo(
        () => (!free.loading && free.sessions.length > 0
            ? {
                kind: 'free' as const,
                sessions: free.sessions,
                from: free.from,
                to: free.to,
                library,
                custom: customExercises.exercises,
                profile: profile.profile,
                exportedOn: localDate(),
            }
            : null),
        [free.loading, free.sessions, free.from, free.to, library, customExercises.exercises, profile.profile],
    );

    function setDraft(next: Draft) {
        if (!selected) return;

        setSaved(false);
        setDrafts((held) => ({ ...held, [selected.id]: next }));
    }

    // Every write here is the same shape: one call under the busy flag, and a
    // failure in the banner. What differs is what the answer changes.
    async function write(action: (client: GymApi) => Promise<void>) {
        if (!api) return;

        setBusy(true);

        try {
            await action(api);
        } catch (cause) {
            setActionError(messageOf(cause));
        } finally {
            setBusy(false);
        }
    }

    function save() {
        if (!selected || !draft) return;

        void write(async (client) => {
            await client.updateMesocycle(selected.id, {
                name: draft.name.trim(),
                weeks: draft.weeks,
                days: draft.days.map((day) => ({ label: day.label.trim(), plan: day.plan })),
            });

            // Dropped rather than replaced: the block list is about to be read
            // again, and what it answers with is the authority on what was
            // saved. A draft left behind would be a second copy racing it.
            setDrafts((held) => {
                const { [selected.id]: _dropped, ...rest } = held;

                return rest;
            });

            setSaved(true);
            blocks.reload();
        });
    }

    /** A notice, and the undo that goes with it if there is one. Null clears both. */
    function announce(message: string | null, offer: Undo | null = null) {
        setNotice(message);
        setUndo(offer);
    }

    // The block the phone opens on before a create moves it. Null for the
    // very first block, which has nothing to go back to.
    function trainedNow(): MesocycleSummary | null {
        return blocks.blocks.find((block) => block.isCurrent) ?? null;
    }

    function undoSwitch(offer: Undo) {
        void write(async (client) => {
            await client.switchMesocycle(offer.to.id);
            blocks.reload();
            announce(
                `The phone opens on ${offer.to.name} again. ${offer.from} stays in the list, `
                + 'and Train this block moves the phone to it whenever you mean it to.',
            );
        });
    }

    function createBlock() {
        const previous = trainedNow();

        void write(async (client) => {
            const created = await client.createMesocycle(
                `Block ${blocks.blocks.length + 1}`,
                NEW_BLOCK_WEEKS,
                DEFAULT_DAY_LABELS.slice(0, Math.max(MIN_DAYS, NEW_BLOCK_DAYS))
                    .map((label) => ({ label, plan: [] })),
            );

            setSelectedId(created.id);
            setView('block');
            blocks.reload();

            // Worth saying out loud: create is also switch on this API, so a
            // block started at the desk is the one the phone opens on from
            // now — which is not what "new" implies on its own.
            announce(
                'Block created, and the phone now opens on it. Name it and plan the days here; '
                + 'the block you were training is still in the list.',
                previous ? { to: previous, from: created.name } : null,
            );
        });
    }

    /**
     * A new block from the plan on screen — drafted edits included — the way the
     * logger's "copy its shape" does it: create takes the same three fields the
     * source is made of, plans and all, so there is no copy route. The source
     * keeps whatever it was, draft and all; creating is also switching, which is
     * why the notice says so.
     */
    function copyBlock(from: Draft) {
        const name = `${from.name.trim().slice(0, MAX_NAME - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
        const previous = trainedNow();

        void write(async (client) => {
            const created = await client.createMesocycle(
                name,
                from.weeks,
                from.days.map((day) => ({ label: day.label.trim(), plan: day.plan })),
            );

            setSelectedId(created.id);
            blocks.reload();
            announce(
                `Copied to ${created.name}, and the phone now opens on it. Rename it in the `
                + 'block name field; the original is unchanged.',
                previous ? { to: previous, from: created.name } : null,
            );
        });
    }

    function removeBlock() {
        if (!selected) return;

        const gone = selected;

        void write(async (client) => {
            await client.deleteMesocycle(gone.id);

            setDrafts((held) => {
                const { [gone.id]: _dropped, ...rest } = held;

                return rest;
            });

            // The list still holds it until the read below lands, and the effect
            // above moves the selection off a block that is gone.
            blocks.reload();
            announce(
                `Deleted ${gone.name} and `
                + (gone.sessionCount === 1 ? '1 logged session.' : `${gone.sessionCount} logged sessions.`),
            );
        });
    }

    function makeCurrent() {
        if (!selected) return;

        void write(async (client) => {
            await client.switchMesocycle(selected.id);
            blocks.reload();
            announce(`The phone now opens on ${selected.name}.`);
        });
    }

    if (!auth.ready) {
        return <div className="spinner">GYMBRO</div>;
    }

    if (!auth.account) {
        return (
            <SignInGate signingIn={auth.signingIn} error={auth.error} onSignIn={auth.signIn} />
        );
    }

    // A token failure while already signed in is a setup problem, not a
    // sign-out — the scope does not exist, consent was revoked, or this origin
    // is not on the registration — and its AADSTS fix is the useful half.
    const authFailure = auth.error
        ? `${auth.error.code} — ${auth.error.message}${auth.error.fix ? ` ${auth.error.fix}` : ''}`
        : null;

    // Ahead of the read failures rather than behind them, because when the
    // token layer is down they *are* it: every read asks for a token first, so
    // what they report is the same failure with the diagnosis stripped off.
    // `getToken` clears this the moment a token comes back, so it never masks
    // an unrelated failure that came later.
    const failure = authFailure
        ?? actionError
        ?? blocks.error
        ?? history.error
        ?? (freeSelected ? free.error : view === 'stats' ? workouts.error : null);

    const exerciseCount = library?.exercises.length ?? 0;

    const heading: Record<View, [string, string]> = {
        dashboard: [
            freeSelected ? 'OUTSIDE A BLOCK' : selected?.isCurrent ? 'CURRENT BLOCK' : 'SELECTED BLOCK',
            'Overview',
        ],
        block: ['MESOCYCLE', 'Block builder'],
        library: ['EXERCISE LIBRARY', exerciseCount === 0 ? 'Exercises' : `${exerciseCount} exercises`],
        stats: ['PROGRESSION', 'Analytics'],
    };

    const [eyebrow, title] = heading[view];

    const syncLine = dirty
        ? 'unsaved draft'
        : busy
            ? 'saving…'
            : saved
                ? 'saved'
                : blocks.loading
                    ? 'reading…'
                    : 'in sync';

    return (
        <div className="shell">
            <Rail
                view={view}
                onView={setView}
                blocks={blocks.blocks}
                blocksLoading={blocks.loading}
                selectedId={selectedId}
                onSelect={setSelectedId}
                freeSelected={freeSelected}
                freeCount={freeOpened && !free.loading
                    ? free.sessions.filter((session) => session.status === 'submitted').length
                    : null}
                onSelectFree={() => setFreeSelected(true)}
                onCreate={createBlock}
                busy={busy}
                theme={theme}
                onTheme={pickTheme}
                account={auth.account.username || auth.account.name || 'this account'}
                onSignOut={auth.signOut}
            />

            <main className="main">
                {failure ? (
                    <Banner
                        kind="error"
                        label="Something went wrong"
                        message={failure}
                        action={auth.error ? {
                            label: auth.signingIn ? 'Opening Entra ID…' : 'Sign in again',
                            busy: auth.signingIn,
                            onClick: auth.reauthenticate,
                        } : null}
                        onDismiss={() => {
                            setActionError(null);
                            auth.dismissError();
                        }}
                    />
                ) : notice ? (
                    <Banner
                        kind="notice"
                        label="Heads up"
                        message={notice}
                        action={undo ? {
                            label: `Undo: keep training ${undo.to.name}`,
                            busy,
                            onClick: () => undoSwitch(undo),
                        } : null}
                        onDismiss={() => announce(null)}
                    />
                ) : null}

                <header className="masthead">
                    <div style={{ minWidth: 0 }}>
                        <div className="masthead__eyebrow">{eyebrow}</div>
                        <h1 className="masthead__title">{title}</h1>
                    </div>
                    <div className="masthead__side">
                        <div className="sync">
                            <span className={dirty ? 'sync__dot sync__dot--idle' : 'sync__dot'} />
                            <span className="sync__text">{syncLine}</span>
                        </div>
                        {dirty && draft && !freeSelected ? (
                            <button
                                type="button"
                                className="primary"
                                onClick={save}
                                disabled={busy || !isSaveable(draft)}
                            >
                                {isSaveable(draft) ? 'Save changes' : 'Add the missing names'}
                            </button>
                        ) : null}
                    </div>
                </header>

                <div className="canvas">
                    {freeSelected ? (
                        view === 'dashboard' ? (
                            <FreeDashboardScreen
                                sessions={free.sessions}
                                library={library}
                                loading={free.loading}
                            />
                        ) : view === 'block' ? (
                            <section className="panel">
                                <span className="panel__label">NOTHING TO PLAN</span>
                                <p className="empty" style={{ paddingLeft: 0 }}>
                                    Freestanding workouts follow no plan, so there is no block to
                                    build. Pick a block in the sidebar to plan it, or start a new one
                                    — five weeks of four days, ramping toward a deload.
                                </p>
                            </section>
                        ) : view === 'library' ? (
                            <LibraryScreen
                                library={library}
                                block={null}
                                knownNames={knownNames}
                                custom={customExercises}
                                favorites={favorites}
                                gyms={gyms}
                                onAbout={setAbout}
                            />
                        ) : (
                            <AnalyticsScreen
                                series={freeSeries}
                                selected={lift}
                                onSelect={setLift}
                                loading={free.loading}
                                coaching={freeCoaching}
                                subject="free"
                                profile={profile}
                            />
                        )
                    ) : blocks.loading && blocks.blocks.length === 0 ? (
                        <p className="empty">Reading your blocks…</p>
                    ) : !selected || !draft ? (
                        <p className="empty" style={{ paddingLeft: 0 }}>
                            No blocks yet. Start one from the sidebar — five weeks of four days,
                            renamed and planned from there.
                        </p>
                    ) : view === 'dashboard' ? (
                        <DashboardScreen
                            block={selected}
                            library={library}
                            sessions={blockSessions}
                            loading={history.loading.has(selected.id)}
                            week={week}
                            onWeek={(next) => setWeeks((held) => ({ ...held, [selected.id]: next }))}
                            onEditPlan={() => setView('block')}
                        />
                    ) : view === 'block' ? (
                        <BlockScreen
                            block={selected}
                            draft={draft}
                            onDraft={setDraft}
                            library={library}
                            week={week}
                            templates={templates}
                            volumeKg={blockVolumeKg}
                            busy={busy}
                            onMakeCurrent={makeCurrent}
                            onCopy={copyBlock}
                            onDelete={removeBlock}
                            knownNames={knownNames}
                            favorites={favorites}
                        />
                    ) : view === 'library' ? (
                        <LibraryScreen
                            library={library}
                            block={selected}
                            knownNames={knownNames}
                            custom={customExercises}
                            favorites={favorites}
                            gyms={gyms}
                            onAbout={setAbout}
                        />
                    ) : (
                        <AnalyticsScreen
                            series={series}
                            selected={lift}
                            onSelect={setLift}
                            loading={workouts.loading}
                            coaching={coaching}
                            subject="block"
                            profile={profile}
                        />
                    )}
                </div>
            </main>

            {about !== null ? (
                <ExerciseModal
                    key={about}
                    library={library}
                    exerciseName={about}
                    sessions={free.all}
                    days={FREE_RANGE_DAYS}
                    loading={free.loading}
                    failed={free.error !== null}
                    swaps={swaps}
                    gym={gyms.current}
                    onClose={() => setAbout(null)}
                />
            ) : null}
        </div>
    );
}
