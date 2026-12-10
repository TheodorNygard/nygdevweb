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
// No token, and none needed: `GET /health` is the one route Easy Auth lets
// through unauthenticated (`excluded_paths` in `terraform/consumption.tf`), and
// it answers 204 without reading anything — no Cosmos read, no RU. A plain GET
// with no headers of its own, so there is no CORS preflight in front of it
// either. The response is never read; the instance starting is the whole point.
//
// Before that route existed this pinged `/gym/mesocycles/current` without a
// token. Easy Auth's 401 woke the instance just the same — measured in
// September 2026: about 1.7 s for the first ping after an idle spell, about
// 0.1 s for the ones behind it — but left a failed request in Application
// Insights for every app open. `apifunctionapp/Health.cs` has the rest.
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
