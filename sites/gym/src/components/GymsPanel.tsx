import { useState } from 'react';

import { GymSheet } from './GymSheet';
import { MAX_GYMS, useGymsContext } from '../hooks/useGyms';
import { kitOf } from '../lib/library';
import type { ExerciseLibrary } from '../lib/types';

interface GymsPanelProps {
    library: ExerciseLibrary | null;
}

/**
 * The Plan tab's list of saved gyms, and the sheet that edits one.
 *
 * On the Plan tab because a gym is set up once and rarely touched again, like
 * the block — and not in the picker, which is used mid-workout and only ever
 * needs to *choose* one. Which one this phone is at is the picker's chips, or
 * the toggle on a gym's sheet; it is marked here so the list says so.
 */
export function GymsPanel({ library }: GymsPanelProps) {
    const gyms = useGymsContext();

    // Which gym's sheet is open: its name, or '' for a new one.
    const [editing, setEditing] = useState<string | null>(null);

    if (!gyms) return null;

    const total = kitOf(library).length;
    const open = editing === null || editing === ''
        ? null
        : gyms.gyms.find((gym) => gym.name === editing) ?? null;

    function close() {
        setEditing(null);
        gyms?.dismiss();
    }

    return (
        <>
            {gyms.gyms.length === 0 ? (
                <p className="empty">
                    Save the places you train and what each one has, and the exercise picker can
                    hide what the gym you are at cannot do — and suggest swaps that it can.
                </p>
            ) : (
                <div className="rows" style={{ marginTop: 12 }}>
                    {gyms.gyms.map((gym) => (
                        <button
                            key={gym.name}
                            type="button"
                            className="row"
                            onClick={() => setEditing(gym.name)}
                        >
                            <span>
                                <span className="row__label">
                                    {gym.name}
                                    {gyms.current?.name === gym.name
                                        ? <span className="row__tag">HERE</span>
                                        : null}
                                </span>
                                <span className="row__sub">
                                    {total > 0 ? `${gym.has.length} of ${total} items` : `${gym.has.length} items`}
                                </span>
                            </span>
                        </button>
                    ))}
                </div>
            )}

            {gyms.gyms.length < MAX_GYMS ? (
                <div className="stack-8">
                    <button type="button" className="secondary" onClick={() => setEditing('')}>
                        + Add a gym
                    </button>
                </div>
            ) : null}

            {editing !== null && (editing === '' || open) ? (
                <GymSheet
                    key={editing}
                    library={library}
                    gym={open}
                    taken={gyms.gyms
                        .filter((gym) => gym.name !== open?.name)
                        .map((gym) => gym.name)}
                    here={open !== null && gyms.current?.name === open.name}
                    busy={gyms.busy}
                    error={gyms.error}
                    onSave={(gym) => {
                        void gyms.saveGym(open?.name ?? null, gym).then((saved) => {
                            if (saved) close();
                        });
                    }}
                    onRemove={() => {
                        if (!open) return;

                        void gyms.removeGym(open.name).then((removed) => {
                            if (removed) close();
                        });
                    }}
                    onHere={(here) => gyms.choose(here && open ? open.name : null)}
                    onClose={close}
                />
            ) : null}
        </>
    );
}
