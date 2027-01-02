import { useCallback, useEffect, useRef, useState } from 'react';
import {
    CacheLookupPolicy,
    InteractionRequiredAuthError,
    type AccountInfo,
    type AuthenticationResult,
    type IPublicClientApplication,
    type SilentRequest,
} from '@azure/msal-browser';

import { NetworkError } from '../lib/api';
import { API_SCOPE, LOGIN_SCOPES } from '../lib/config';
import {
    describeAuthError,
    isRejectedRefreshToken,
    isUnreachable,
    type AuthErrorDetail,
} from '../lib/errors';
import { REDIRECT_HANDLING, getMsalInstance } from '../lib/msal';
import { claimRenewalRedirect, releaseRenewalRedirect } from '../lib/renewal';

/**
 * How much of the refresh token's 24 hours has to be left for a quiet moment to
 * renew on it rather than go to Entra for a new one.
 *
 * At the 24-hour mark renewal is a trip to Entra that takes the page with it,
 * and left alone it falls wherever that mark does. For anyone who trains at
 * about the same time each day, that is halfway through the next workout — and
 * the set being logged, whose token it was, goes with the page. So the trip is
 * taken early, at a moment when there is nothing to lose: three hours outlasts
 * a workout, or an evening's planning, begun straight after it.
 */
const EARLY_RENEWAL_SECONDS = 3 * 60 * 60;

export interface AuthState {
    /** MSAL has initialised and any redirect response has been consumed. */
    ready: boolean;
    account: AccountInfo | null;
    error: AuthErrorDetail | null;
    signingIn: boolean;
}

export interface AuthActions {
    signIn: () => void;
    signOut: () => void;

    /**
     * Get a token by going to Entra, for a session that is already signed in.
     *
     * {@link AuthActions.getToken} now does this by itself for a renewal that
     * failed rather than was refused — a blocked third-party cookie, an iframe
     * that timed out — because top-level is the one place that round trip can
     * work. This is what is left when that has already been spent and the app
     * still has no token: the automatic attempt takes itself out of the way
     * after one try, on purpose, and what remains is a button rather than a
     * page that bounces to Entra and back under a thumb halfway through logging
     * a set.
     */
    reauthenticate: () => void;

    /**
     * An access token for the API, from the MSAL cache when it can be. Stable
     * across renders, so the API client can be constructed once.
     */
    getToken: () => Promise<string>;

    /**
     * Says that leaving the page now would cost nothing, so the next token may
     * be renewed by a trip to Entra that is not due yet; see
     * {@link EARLY_RENEWAL_SECONDS}. A page that is still loading is such a
     * moment by itself. Coming back to the app is the other one, and only the
     * app knows whether something is open.
     */
    allowEarlyRenewal: () => void;
    dismissError: () => void;
}

export function useAuth(): AuthState & AuthActions {
    const [ready, setReady] = useState(false);
    const [account, setAccount] = useState<AccountInfo | null>(null);
    const [error, setError] = useState<AuthErrorDetail | null>(null);
    const [signingIn, setSigningIn] = useState(false);

    // Not state: it never changes for the life of the page, and state would
    // re-render every consumer the moment it resolved.
    const pcaRef = useRef<IPublicClientApplication | null>(null);

    // Read inside getToken, which has to keep a stable identity — depending on
    // the account value would rebuild the API client on every sign-in and
    // restart every screen's data load with it.
    const accountRef = useRef<AccountInfo | null>(null);

    // Whether a renewal redirect is already taking this page to Entra. Every
    // screen's hooks ask for a token before they read, so a renewal that has
    // come due fails three or four calls at once — and all but the first are
    // reporting something that is already being handled.
    const renewingRef = useRef(false);

    // Whether the next token may be renewed early. True as the page loads, when
    // nothing has been opened yet, and until a token has come of it.
    const earlyRef = useRef(true);

    const adopt = useCallback((pca: IPublicClientApplication, next: AccountInfo) => {
        pca.setActiveAccount(next);
        accountRef.current = next;
        setAccount(next);
    }, []);

    useEffect(() => {
        let cancelled = false;

        void (async () => {
            try {
                const pca = await getMsalInstance();

                if (cancelled) return;

                pcaRef.current = pca;

                // Must run before anything reads the account list: coming back
                // from a redirect, this is what consumes the response in the
                // URL fragment. Skipping it leaves the token in the address bar
                // and the app looking signed out.
                const redirected: AuthenticationResult | null =
                    await pca.handleRedirectPromise(REDIRECT_HANDLING);

                if (cancelled) return;

                const next = redirected?.account
                    ?? pca.getActiveAccount()
                    ?? pca.getAllAccounts()[0]
                    ?? null;

                if (next) adopt(pca, next);
            } catch (cause) {
                if (!cancelled) setError(describeAuthError(cause));
            } finally {
                if (!cancelled) setReady(true);
            }
        })();

        return () => { cancelled = true; };
    }, [adopt]);

    const signIn = useCallback(() => {
        const pca = pcaRef.current;

        if (!pca) return;

        setError(null);
        setSigningIn(true);
        releaseRenewalRedirect();

        // Redirect rather than popup: an iOS home-screen app has no popup to
        // open. The API scope rides along with the sign-in scopes so one round
        // trip produces both the session and a token for the API.
        void pca
            .loginRedirect({ scopes: [...LOGIN_SCOPES, API_SCOPE] })
            .catch((cause: unknown) => {
                setError(describeAuthError(cause));
                setSigningIn(false);
            });
    }, []);

    const signOut = useCallback(() => {
        const pca = pcaRef.current;

        if (!pca) return;

        const active = accountRef.current;

        accountRef.current = null;
        setAccount(null);

        void pca
            .logoutRedirect(active ? { account: active } : {})
            .catch((cause: unknown) => setError(describeAuthError(cause)));
    }, []);

    const reauthenticate = useCallback(() => {
        const pca = pcaRef.current;

        if (!pca) return;

        const current = accountRef.current;

        setError(null);
        setSigningIn(true);

        // A sign-in the user asked for supersedes whatever the app tried on its
        // own, so it hands back the automatic attempt rather than spending the
        // cooldown standing between the next expiry and a renewal.
        releaseRenewalRedirect();

        const scopes = [...LOGIN_SCOPES, API_SCOPE];

        // Not a sign-out and back in, which is what the Plan tab's button does
        // and is the wrong shape for this: the *session* is fine, and only this
        // page's ability to turn it into a token is not. Naming the account
        // keeps Entra from asking which one it belongs to, so a session that
        // still holds usually comes back without a single prompt.
        //
        // Neither call returns — the browser navigates away, and the app
        // reloads into handleRedirectPromise above.
        void (current
            ? pca.acquireTokenRedirect({ scopes, account: current })
            : pca.loginRedirect({ scopes })
        ).catch((cause: unknown) => {
            setError(describeAuthError(cause));
            setSigningIn(false);
        });
    }, []);

    const getToken = useCallback(async (): Promise<string> => {
        const pca = pcaRef.current;

        if (!pca) throw new Error('Sign-in is not ready yet.');

        const current = accountRef.current;

        if (!current) throw new Error('No signed-in account.');

        // The same ask, either silently or by going there. Named once because
        // the two have to agree: a redirect for different scopes would come
        // back with a token the next silent call does not find.
        const asking = { scopes: [API_SCOPE], account: current };
        const early = earlyRef.current;

        const request: SilentRequest = {
            ...asking,

            // Treats a refresh token with less than this left as expired. Only
            // a renewal looks at it: an access token still good is served from
            // the cache either way.
            ...(early ? { refreshTokenExpirationOffsetSeconds: EARLY_RENEWAL_SECONDS } : {}),

            // The whole of the fix, and it is a subtraction.
            //
            // `Default` would, once the refresh token is gone, fall back to
            // renewing in a hidden iframe — which needs a third-party cookie
            // for `login.microsoftonline.com` and, where the browser withholds
            // one, hangs for ten seconds before failing with `timed_out`. This
            // policy stops at the refresh token.
            //
            // Stopping there costs nothing, because MSAL is not guessing.
            // Entra states the refresh token's 24-hour cap on the wire as
            // `refresh_token_expires_in` and MSAL keeps it on the cache entry,
            // so a session with nothing left to redeem is known to be one
            // *before* any frame is opened or any request is sent, and the
            // call fails in microseconds instead of ten seconds. The catch
            // below turns that into a trip to Entra, which is the renewal —
            // top-level, where the cookie is first-party and every browser
            // sends it.
            cacheLookupPolicy: CacheLookupPolicy.AccessTokenAndRefreshToken,
        };

        try {
            const result = await pca.acquireTokenSilent(request);

            earlyRef.current = false;

            // The token layer works, so a failure recorded by an earlier call
            // is stale — and it is read as "this is why nothing loads", ahead
            // of the read failures it causes. React bails out when the value is
            // already null, so this costs nothing on the ordinary path.
            setError(null);

            // The chain that may have redirected to get here ended in a token,
            // so it was a renewal and not a loop. Hand the attempt back for the
            // next expiry.
            releaseRenewalRedirect();

            return result.accessToken;
        } catch (cause) {
            // Two failures mean the session needs a trip to Entra, and both are
            // now reached in microseconds rather than after a frame times out.
            //
            // `InteractionRequiredAuthError` is Entra saying *ask the user
            // something* — consent, MFA, Conditional Access — or, far more
            // often here, MSAL saying the refresh token is expired or gone,
            // which is a session left alone overnight and is what every cold
            // start after a day away looks like.
            //
            // `invalid_grant` is the refresh token rejected rather than
            // expired: a password change, a revoked session, a policy that
            // now wants a fresh sign-in. MSAL does not class it as interaction
            // required, because the token endpoint answered — but going to
            // Entra is still what sorts it out, and it is what tells a session
            // that can come back silently from one that has to be signed in.
            //
            // Everything else Entra answered — a server error, a registration
            // that does not match — is recorded and shown, because going there
            // is not what would fix it.
            const needsEntra = cause instanceof InteractionRequiredAuthError
                || isRejectedRefreshToken(cause);

            // A parallel call is already taking the page to Entra over this
            // same expiry. Reporting it again would put a failure on screen
            // that is being handled, on a page that is navigating away.
            if (renewingRef.current) throw cause;

            // No connection to renew over, which is the network's failure and
            // not the sign-in's — so it is raised as one. That is what has the
            // session keep a set on screen and send it once the signal is back,
            // as it does for a request that fails with a good token in hand;
            // said as a sign-in failure, the set came straight back off. Nor is
            // it a moment to leave for Entra: the browser's own "no internet"
            // page has no way back to an app on the home screen.
            if (isUnreachable(cause) || (needsEntra && !navigator.onLine)) {
                throw new NetworkError(
                    cause,
                    'The sign-in could not be renewed without a connection. '
                    + 'Check the connection and try again.',
                );
            }

            // One attempt, then the banner. `claimRenewalRedirect` is what
            // keeps "redirect, come back, fail identically, redirect again"
            // from being a page that bounces to Entra on a loop — the reason
            // this used to be a button rather than something the app did.
            if (needsEntra && claimRenewalRedirect()) {
                renewingRef.current = true;
                setSigningIn(true);

                // Does not return when it works: the browser navigates away and
                // the app reloads into handleRedirectPromise above. When it
                // does not — an interaction already in progress, a navigation
                // blocked — the attempt goes back so the button can use it.
                await pca.acquireTokenRedirect({ ...asking }).catch((failure: unknown) => {
                    renewingRef.current = false;
                    releaseRenewalRedirect();
                    setSigningIn(false);
                    setError(describeAuthError(failure));
                });

                throw cause;
            }

            // The trip was only early and the one attempt is spent, so what is
            // left of the refresh token does after all.
            if (needsEntra && early) {
                earlyRef.current = false;

                return getToken();
            }

            setError(describeAuthError(cause));

            throw cause;
        }
    }, []);

    const allowEarlyRenewal = useCallback(() => { earlyRef.current = true; }, []);

    const dismissError = useCallback(() => setError(null), []);

    return {
        ready,
        account,
        error,
        signingIn,
        signIn,
        signOut,
        reauthenticate,
        getToken,
        allowEarlyRenewal,
        dismissError,
    };
}
