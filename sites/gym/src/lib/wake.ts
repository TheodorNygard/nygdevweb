import { API_BASE } from './config';

/** As long as any other request gets; see `REQUEST_TIMEOUT_MS` in `lib/api`. */
const WAKE_TIMEOUT_MS = 30_000;

/**
 * Wakes the function app ahead of the first call that needs it, and says
 * whether it answered.
 *
 * The API runs on Flex Consumption and scales to zero, so the first request
 * after an idle spell waits for a worker to start. That request is normally a
 * block read, which cannot be sent until MSAL has initialised and produced a
 * token — a round trip of its own once the cached one has expired, and a whole
 * trip to Entra and back once the session has. An access token lasts about an
 * hour and so does a training session, so that is the ordinary way these apps
 * are opened rather than the unlucky one. Asking here puts the cold start
 * alongside all of it instead of after it.
 *
 * No token, and none needed. `/health` is the one route on the function app
 * that Easy Auth lets through without one (`excluded_paths` in
 * `terraform/consumption.tf`, `Health.cs` in NygDevAzure): it answers 204,
 * reads nothing and knows nothing about the caller, so there is no Cosmos read
 * and no RU behind it. Answering it means an instance has to be up, which on
 * Flex Consumption means scaling one from zero — and the worker starting with
 * it is what warms the Cosmos client before the first real call (`GymWarmup`).
 *
 * This used to ping `/gym/mesocycles/current` with no token, which Easy Auth
 * refused with a 401. That woke the instance just as well — about 1.7 s for
 * the first ping after an idle spell, measured in September 2026, and 0.1 s
 * for the ones behind it — but it left a failed request in Application
 * Insights for every app open, which is what the route was added to stop.
 * If the exemption is ever lost, this is answered 401 again and still wakes
 * the app; only the clean Failures blade goes with it.
 *
 * What was answered is never looked at, only that something was. Loading the
 * page ignores even that: the app is about to find out properly, through a
 * call whose answer it reads. `useReturn` is what wants to know.
 */
export async function wakeApi(): Promise<boolean> {
    try {
        await fetch(`${API_BASE}/health`, {
            credentials: 'omit',
            signal: AbortSignal.timeout(WAKE_TIMEOUT_MS),
        });

        return true;
    } catch {
        // Offline, blocked, or never answered.
        return false;
    }
}
