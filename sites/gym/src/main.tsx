import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App';
import { API_BASE } from './lib/config';
import { applyTheme, readTheme } from './lib/theme';
import './styles.css';

// Before anything renders, so the first paint is already in the chosen theme
// rather than Graphite for a frame. Not an inline script in index.html: the
// CSP admits no inline scripts, and this module runs before the root is
// populated anyway, which is as early as the page has anything to paint.
applyTheme(readTheme());

// Wakes the function app now, rather than when the first real call needs it.
//
// The API runs on Flex Consumption and scales to zero, so the first request
// after an idle spell waits for a worker to start. That request is normally
// `GET /gym/mesocycles/current`, which cannot be sent until MSAL has
// initialised and produced a token — and when the cached access token has
// expired, producing one is a hidden-iframe round trip to Entra through
// `auth.html`. An access token lasts about an hour and so does a training
// session, so that is the ordinary way this app is opened rather than the
// unlucky one. Firing here puts the cold start alongside all of it instead of
// after it.
//
// No token, and none needed. `/health` is the one route on the function app
// that Easy Auth lets through without one (`excluded_paths` in
// `terraform/consumption.tf`, `Health.cs` in NygDevAzure): it answers 204,
// reads nothing and knows nothing about the caller, so there is no Cosmos read
// and no RU behind it. Answering it means an instance has to be up, which on
// Flex Consumption means scaling one from zero — and the worker starting with
// it is what warms the Cosmos client before the first real call (`GymWarmup`).
// The response is never read; the instance starting is the whole point.
//
// This used to ping `/gym/mesocycles/current` with no token, which Easy Auth
// refused with a 401. That woke the instance just as well — about 1.7 s for
// the first ping after an idle spell, measured in September 2026, and 0.1 s
// for the ones behind it — but it left a failed request in Application
// Insights for every app open, which is what the route was added to stop.
// If the exemption is ever lost, this is answered 401 again and still wakes
// the app; only the clean Failures blade goes with it.
void fetch(`${API_BASE}/health`, { credentials: 'omit' })
    .catch(() => {
        // Offline, blocked, or refused. The app is about to find that out
        // properly through a call whose answer it actually reads.
    });

const container = document.getElementById('root');

if (!container) throw new Error('#root is missing from index.html');

createRoot(container).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
