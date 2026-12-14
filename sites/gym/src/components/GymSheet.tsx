import { useState } from 'react';

import { Sheet } from './Sheet';
import { MAX_GYM_NAME, MAX_KIT_PER_GYM } from '../hooks/useGyms';
import { kitGroupsFor, kitOf } from '../lib/library';
import type { ExerciseLibrary, SavedGym } from '../lib/types';

interface GymSheetProps {
    library: ExerciseLibrary | null;

    /** The gym being edited, or null for a new one. */
    gym: SavedGym | null;

    /** Every other gym's name, which this one may not share, case aside. */
    taken: readonly string[];

    /** Whether this browser is at this gym — offered as a toggle here too. */
    here: boolean;
    busy: boolean;
    error: string | null;
    onSave: (gym: SavedGym) => void;
    onRemove: () => void;
    onHere: (here: boolean) => void;
    onClose: () => void;
}

function same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

/**
 * One gym: its name, and the kit it has, ticked off a list.
 *
 * A new gym starts with **everything ticked**. Most gyms are a commercial floor
 * with most of the list, and unticking the few things missing is shorter than
 * ticking the rest; a home gym is one tap on None away from the other way
 * round. Starting empty would also mean a gym saved in a hurry hid nearly the
 * whole library — the filter is only as right as this list, so the safe
 * default is the one that hides nothing.
 *
 * Nothing is sent until Save: ticking forty chips is not forty writes.
 */
export function GymSheet({
    library,
    gym,
    taken,
    here,
    busy,
    error,
    onSave,
    onRemove,
    onHere,
    onClose,
}: GymSheetProps) {
    const everything = kitOf(library);
    const [name, setName] = useState(gym?.name ?? '');
    const [has, setHas] = useState<string[]>(() => (gym ? [...gym.has] : everything));
    const [confirmingRemove, setConfirmingRemove] = useState(false);

    const groups = kitGroupsFor(library, has);
    const trimmed = name.trim();
    const clash = taken.find((other) => same(other, trimmed));

    const blocker = trimmed.length === 0
        ? 'Give the gym a name.'
        : clash !== undefined
            ? `You already have a gym called ${clash}.`
            : has.length > MAX_KIT_PER_GYM
                ? `A gym can list ${MAX_KIT_PER_GYM} items at most.`
                : null;

    function toggle(item: string) {
        setHas((held) => (held.some((one) => same(one, item))
            ? held.filter((one) => !same(one, item))
            : [...held, item]));
    }

    return (
        <Sheet label={gym ? `Edit ${gym.name}` : 'Add a gym'} onClose={onClose}>
            <div className="sheet__eyebrow">{gym ? 'GYM' : 'NEW GYM'}</div>
            <div className="sheet__title">{gym ? gym.name : 'Where you train'}</div>
            <p className="lede">
                Tick what it has. The exercise picker and the swap sheet can then hide what
                cannot be done there — choose the gym in the picker, and this phone remembers it.
            </p>

            <div className="field-label" style={{ marginTop: 18 }}>NAME</div>
            <input
                className="text-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Home, SATS Majorstuen, the hotel…"
                aria-label="Gym name"
                maxLength={MAX_GYM_NAME}
            />

            <div className="gymkit__head">
                <span className="field-label">
                    HAS {has.length} OF {everything.length}
                </span>
                <span className="gymkit__quick">
                    <button type="button" className="gymkit__all" onClick={() => setHas(everything)}>
                        All
                    </button>
                    <button type="button" className="gymkit__all" onClick={() => setHas([])}>
                        None
                    </button>
                </span>
            </div>

            {groups.map((group) => (
                <div key={group.kind} className="gymkit__group">
                    <span className="xs__label">{group.kind.toUpperCase()}</span>
                    <div className="gymkit__items" role="group" aria-label={group.kind}>
                        {group.items.map((item) => {
                            const on = has.some((one) => same(one, item));

                            return (
                                <button
                                    key={item}
                                    type="button"
                                    className={on ? 'chip chip--on' : 'chip'}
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

            {error ? <p className="picker__note picker__note--error">{error}</p> : null}

            <button
                type="button"
                className="sheet__action"
                disabled={busy || blocker !== null}
                onClick={() => onSave({ name: trimmed, has })}
            >
                {busy ? 'Saving…' : gym ? 'Save gym' : 'Add gym'}
            </button>
            {blocker && trimmed.length > 0 ? <p className="save-blocker">{blocker}</p> : null}

            {gym ? (
                <>
                    <button type="button" className="ghost stack-8" onClick={() => onHere(!here)}>
                        {here ? 'Stop filtering to this gym on this phone' : 'Train here on this phone'}
                    </button>
                    <button
                        type="button"
                        className="sheet__danger"
                        disabled={busy}
                        onClick={() => {
                            if (confirmingRemove) onRemove();
                            else setConfirmingRemove(true);
                        }}
                    >
                        {confirmingRemove ? `Tap again to delete ${gym.name}` : 'Delete this gym'}
                    </button>
                </>
            ) : null}
        </Sheet>
    );
}
