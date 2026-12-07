import { useRef, useState } from 'react';

import {
    kitGroupsFor,
    kitOf,
    MAX_GYM_NAME,
    MAX_GYMS,
    MAX_KIT_PER_GYM,
    useDialog,
    type ExerciseLibrary,
    type GymsState,
    type SavedGym,
} from '../lib/gym';

interface GymsModalProps {
    library: ExerciseLibrary | null;
    gyms: GymsState;

    /** The gym to open on — the one the Library is filtered to, usually. */
    initial: string | null;
    onClose: () => void;
}

function same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

/**
 * The saved gyms, and what each one has: the same list the phone's Plan tab
 * edits, since it is the account's.
 *
 * One gym at a time, picked from the chips along the top, with a fresh one at
 * the end of them. A new gym starts with everything ticked, for the reason the
 * phone's does: unticking what a commercial gym lacks is shorter than ticking
 * what it has, and a gym saved in a hurry should hide nothing rather than
 * nearly everything. Nothing is sent until Save.
 */
export function GymsModal({ library, gyms, initial, onClose }: GymsModalProps) {
    // The gym being edited: its name, or null for a new one.
    const [selected, setSelected] = useState<string | null>(
        initial ?? gyms.gyms[0]?.name ?? null,
    );

    const panel = useRef<HTMLElement>(null);
    const root = useDialog<HTMLDivElement>(onClose, panel);

    const gym = selected === null
        ? null
        : gyms.gyms.find((one) => same(one.name, selected)) ?? null;

    function pick(name: string | null) {
        gyms.dismiss();
        setSelected(name);
    }

    return (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Your gyms" ref={root}>
            <button type="button" className="modal__scrim" aria-label="Close" onClick={onClose} />
            <section className="modal__panel modal__panel--wide" ref={panel} tabIndex={-1}>
                <div className="modal__head">
                    <div className="modal__title-row">
                        <div>
                            <div className="modal__eyebrow">YOUR GYMS</div>
                            <div className="modal__title">Where you train</div>
                        </div>
                        <button type="button" className="modal__done" onClick={onClose}>
                            Done
                        </button>
                    </div>
                    <p className="modal__lede">
                        Tick what each place has, and the Library here — and the phone&rsquo;s
                        picker and swap sheet — can leave out what the gym you are at cannot do.
                        The gyms are your account&rsquo;s; which one you are at is chosen on each
                        device, since the phone and this desk are seldom in the same place.
                    </p>
                    <div className="modal__chips" role="group" aria-label="Gyms">
                        {gyms.gyms.map((one) => (
                            <button
                                key={one.name}
                                type="button"
                                className={gym?.name === one.name ? 'chip chip--small chip--on' : 'chip chip--small'}
                                aria-pressed={gym?.name === one.name}
                                onClick={() => pick(one.name)}
                            >
                                {one.name}
                            </button>
                        ))}
                        {gyms.gyms.length < MAX_GYMS ? (
                            <button
                                type="button"
                                className={gym === null ? 'chip chip--small chip--on' : 'chip chip--small'}
                                aria-pressed={gym === null}
                                onClick={() => pick(null)}
                            >
                                + New gym
                            </button>
                        ) : null}
                    </div>
                </div>

                <GymEditor
                    key={gym?.name ?? ''}
                    library={library}
                    gym={gym}
                    taken={gyms.gyms.filter((one) => one !== gym).map((one) => one.name)}
                    busy={gyms.busy}
                    error={gyms.error}
                    onSave={(next) => {
                        void gyms.saveGym(gym?.name ?? null, next).then((saved) => {
                            if (saved) setSelected(next.name);
                        });
                    }}
                    onRemove={() => {
                        if (!gym) return;

                        void gyms.removeGym(gym.name).then((removed) => {
                            if (removed) setSelected(gyms.gyms.find((one) => one !== gym)?.name ?? null);
                        });
                    }}
                />
            </section>
        </div>
    );
}

interface GymEditorProps {
    library: ExerciseLibrary | null;
    gym: SavedGym | null;
    taken: readonly string[];
    busy: boolean;
    error: string | null;
    onSave: (gym: SavedGym) => void;
    onRemove: () => void;
}

/** One gym's name and kit — keyed by the gym, so switching starts it afresh. */
function GymEditor({ library, gym, taken, busy, error, onSave, onRemove }: GymEditorProps) {
    const everything = kitOf(library);
    const [name, setName] = useState(gym?.name ?? '');
    const [has, setHas] = useState<string[]>(() => (gym ? [...gym.has] : everything));
    const [arming, setArming] = useState(false);

    const trimmed = name.trim();
    const clash = taken.find((other) => same(other, trimmed));
    const problem = trimmed.length === 0
        ? null
        : clash !== undefined
            ? `You already have a gym called ${clash}.`
            : has.length > MAX_KIT_PER_GYM
                ? `A gym can list ${MAX_KIT_PER_GYM} items at most.`
                : null;
    const unchanged = gym !== null
        && gym.name === trimmed
        && gym.has.length === has.length
        && gym.has.every((item) => has.includes(item));

    function toggle(item: string) {
        setHas((held) => (held.some((one) => same(one, item))
            ? held.filter((one) => !same(one, item))
            : [...held, item]));
    }

    return (
        <form
            className="gyms__form"
            onSubmit={(event) => {
                event.preventDefault();

                if (trimmed && problem === null && !busy) onSave({ name: trimmed, has });
            }}
        >
            <div className="modal__body modal__body--sections">
                <label className="field">
                    <span className="modal__section">NAME</span>
                    <input
                        className="text-input"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        maxLength={MAX_GYM_NAME}
                        placeholder="Home, SATS Majorstuen, the hotel…"
                        autoComplete="off"
                    />
                </label>
                {problem ? <p className="exform__problem">{problem}</p> : null}

                <div className="gyms__has">
                    <span className="modal__section">HAS {has.length} OF {everything.length}</span>
                    <span className="gyms__quick">
                        <button type="button" className="table__act" onClick={() => setHas(everything)}>
                            ALL
                        </button>
                        <button type="button" className="table__act" onClick={() => setHas([])}>
                            NONE
                        </button>
                    </span>
                </div>

                {kitGroupsFor(library, has).map((group) => (
                    <div key={group.kind} className="gyms__group">
                        <div className="gyms__kind">{group.kind}</div>
                        <div className="exform__chips" role="group" aria-label={group.kind}>
                            {group.items.map((item) => {
                                const on = has.some((one) => same(one, item));

                                return (
                                    <button
                                        key={item}
                                        type="button"
                                        className={on ? 'chip chip--small chip--on' : 'chip chip--small'}
                                        aria-pressed={on}
                                        onClick={() => toggle(item)}
                                    >
                                        {item}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}

                {error ? <p className="exform__problem">{error}</p> : null}
            </div>

            <div className="modal__actions">
                {gym ? (
                    <button
                        type="button"
                        className="ghost ghost--danger gyms__delete"
                        disabled={busy}
                        onClick={() => {
                            if (arming) onRemove();
                            else setArming(true);
                        }}
                    >
                        {arming ? `Delete ${gym.name}?` : 'Delete gym'}
                    </button>
                ) : null}
                <button
                    type="submit"
                    className="primary"
                    disabled={busy || trimmed.length === 0 || problem !== null || unchanged}
                >
                    {busy ? 'Saving…' : gym ? (unchanged ? 'Saved' : 'Save gym') : 'Add gym'}
                </button>
            </div>
        </form>
    );
}
