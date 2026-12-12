import { getDefaultStore } from 'jotai';
import { AppState } from 'react-native';
import {
  openSsoLoginAndAuthenticate,
  silentSsoAuthenticate,
  isReturningFromSsoRedirect,
  ssoLogout,
  isSsoSessionActive,
  fetchSsoUserInfo,
} from './sso';
import {
  apiLogout,
  fetchSession,
  NO_CALENDAR_ACCESS,
  refreshSession,
} from './auth';
import { HttpError } from './apiClient';
import { queryClient } from './queryClient';
import {
  storage,
  sessionFlag,
  isAfterLogout,
  clearDeviceData,
  markLoggedOut,
  markSessionEnded,
  clearAuthReturnState,
} from './runtime';
import type { AuthPayload, BackendUserInfo, SsoProfile } from './types';
import {
  userAtom,
  tokenAtom,
  refreshTokenAtom,
  sessionExpiresAtAtom,
  persistedSessionAtom,
  isAuthLoadingAtom,
  authErrorMsgAtom,
  type UserInfo,
} from '../atoms/auth';

// Session singleton: SSO and token refresh, ported from YFS-FrontEnd. State lives in
// atoms/auth.ts; booted once from App.tsx.

const store = getDefaultStore();

const SESSION_KEY = 'ytc_session';

// Stops a failing auto-SSO from looping; cleared on successful sign-in or explicit logout.
export const AUTO_SSO_ATTEMPTED_KEY = 'ytc_sso_auto_attempted';

// Reads the persisted session into the atoms, then keeps storage in step with them.
let persisting = false;
// Older builds kept views/comments/profile/theme on the device under this key.
// All of that is server-side now — remove the leftover copy.
const LEGACY_PROJECT_KEY = 'ytc_project_v4';

const hydrateSession = async () => {
  storage.removeItem(LEGACY_PROJECT_KEY);
  try {
    const raw = await storage.getItem(SESSION_KEY);
    if (raw) {
      const session = JSON.parse(raw);
      store.set(userAtom, session.user ?? null);
      store.set(tokenAtom, session.token ?? null);
      store.set(refreshTokenAtom, session.refreshToken ?? null);
      store.set(sessionExpiresAtAtom, session.sessionExpiresAt ?? null);
    }
  } catch {
    /* corrupt or unavailable — start signed out */
  }
  if (!persisting) {
    persisting = true;
    store.sub(persistedSessionAtom, persistSession);
  }
};

const persistSession = () => {
  const session = store.get(persistedSessionAtom);
  if (session.token) {
    storage.setItem(SESSION_KEY, JSON.stringify(session));
  } else {
    storage.removeItem(SESSION_KEY);
  }
};

const stripUndefined = <T extends object>(obj: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as Partial<T>;

// /auth/refresh and /auth/session return a subset of user_info, so merge onto what we had.
const buildUser = (
  info: BackendUserInfo,
  profile: SsoProfile | undefined,
  prev: UserInfo | null,
): UserInfo => {
  const merged = { ...prev, ...info, ...stripUndefined(profile ?? {}) };
  const fullName = [merged.first_name, merged.last_name]
    .filter(Boolean)
    .join(' ');
  return { ...merged, username: fullName || info.email.split('@')[0] };
};

const persistPayload = (payload: AuthPayload) => {
  const expiresAt = payload.expires_in
    ? Date.now() + payload.expires_in * 1000
    : store.get(sessionExpiresAtAtom);

  store.set(tokenAtom, payload.access_token);
  store.set(
    refreshTokenAtom,
    payload.refresh_token ?? store.get(refreshTokenAtom),
  );
  store.set(
    userAtom,
    buildUser(payload.user_info, payload.sso_profile, store.get(userAtom)),
  );
  store.set(sessionExpiresAtAtom, expiresAt);
  sessionFlag.clear(AUTO_SSO_ATTEMPTED_KEY);
  scheduleProactiveRefresh();
};

const clearSession = () => {
  // Every cached server response (profile, people, views, tasks) belonged to this
  // session — drop it so the next sign-in starts from the server, not from them.
  queryClient.clear();
  store.set(tokenAtom, null);
  store.set(refreshTokenAtom, null);
  store.set(userAtom, null);
  store.set(sessionExpiresAtAtom, null);
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
};

// Refresh ahead of expiry.
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
const REFRESH_SKEW_MS = 60_000;

const scheduleProactiveRefresh = () => {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
  }
  refreshTimer = null;
  const expiresAt = store.get(sessionExpiresAtAtom);
  if (!expiresAt) {
    return;
  }
  const delay = Math.max(0, expiresAt - Date.now() - REFRESH_SKEW_MS);
  refreshTimer = setTimeout(() => {
    refreshAccessToken();
  }, delay);
};

// ── Hourly SSO check ────────────────────────────────────────────────────────
// While signed in, ask SSO directly every hour (and on returning to the app once an
// hour has passed — background tabs throttle timers):
//  - validateSession: no SSO session any more (signed out elsewhere, expired,
//    revoked) → end ours too and ask to sign in again. SSO unreachable → keep the
//    session and try next time; a network blip is not a sign-out.
//  - getUserInfo: fresh profile from SSO's database → name / phone / 2FA in the app.
const SSO_CHECK_MS = 60 * 60_000;
let ssoCheckTimer: ReturnType<typeof setInterval> | null = null;
let lastSsoCheck = 0;
let ssoCheckInFlight = false;

const methodsFrom = (info: {
  is_app_2fa_enabled: boolean;
  is_sms_2fa_enabled: boolean;
  is_email_2fa_enabled: boolean;
}) =>
  [
    info.is_app_2fa_enabled && 'app',
    info.is_sms_2fa_enabled && 'sms',
    info.is_email_2fa_enabled && 'email',
  ].filter((m): m is string => !!m);

export const runSsoCheck = async () => {
  if (!store.get(tokenAtom) || ssoCheckInFlight) {
    return;
  }
  ssoCheckInFlight = true;
  lastSsoCheck = Date.now();
  try {
    let active: boolean;
    try {
      active = await isSsoSessionActive();
    } catch (err) {
      console.warn(
        'SSO session check failed; will retry at the next check',
        err,
      );
      return;
    }
    if (!active) {
      clearSession();
      markSessionEnded();
      return;
    }
    const info = await fetchSsoUserInfo().catch(() => null);
    const prev = store.get(userAtom);
    if (info && prev) {
      const profile: SsoProfile = {
        first_name: info.first_name,
        last_name: info.last_name ?? undefined,
        phone: info.primary_phone || undefined,
        two_factor_methods: methodsFrom(info),
      };
      store.set(userAtom, buildUser(prev, profile, prev));
    }
  } finally {
    ssoCheckInFlight = false;
  }
};

const startSsoChecks = () => {
  if (ssoCheckTimer) {
    return;
  }
  lastSsoCheck = Date.now();
  ssoCheckTimer = setInterval(runSsoCheck, SSO_CHECK_MS);
};

const stopSsoChecks = () => {
  if (ssoCheckTimer) {
    clearInterval(ssoCheckTimer);
    ssoCheckTimer = null;
  }
};

// Runs whenever there's a session (sign-in, restored session) and stops with it.
store.sub(tokenAtom, () =>
  store.get(tokenAtom) ? startSsoChecks() : stopSsoChecks(),
);
if (store.get(tokenAtom)) {
  startSsoChecks();
}
AppState.addEventListener('change', state => {
  if (
    state === 'active' &&
    store.get(tokenAtom) &&
    Date.now() - lastSsoCheck >= SSO_CHECK_MS
  ) {
    runSsoCheck();
  }
});

// Single-flight: concurrent 401s share one refresh.
let refreshInFlight: Promise<string | null> | null = null;

export const refreshAccessToken = (): Promise<string | null> => {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const run = (async (): Promise<string | null> => {
    const curToken = store.get(tokenAtom);
    const curRefresh = store.get(refreshTokenAtom);
    const curEmail = store.get(userAtom)?.email;
    if (!curToken || !curRefresh || !curEmail) {
      clearSession();
      return null;
    }
    try {
      const payload = await refreshSession({
        refreshToken: curRefresh,
        accessToken: curToken,
      });
      persistPayload(payload);
      return payload.access_token;
    } catch (err) {
      console.warn('Session refresh failed, signing out:', err);
      clearSession();
      store.set(
        authErrorMsgAtom,
        'Your session has expired — please sign in again',
      );
      return null;
    }
  })();

  refreshInFlight = run;
  run.finally(() => {
    refreshInFlight = null;
  });
  return run;
};

// Runs once on start. A cached session renders immediately and is verified in the background.
export const bootAuth = async (signal: { cancelled: boolean }) => {
  await hydrateSession();
  if (signal.cancelled) {
    return;
  }

  const afterLogout = isAfterLogout();
  const returningFromRedirect = isReturningFromSsoRedirect();
  const cachedToken = store.get(tokenAtom);
  const hasCachedSession = !!cachedToken && !!store.get(userAtom);

  // Render the cached session (or the login screen) right away when there's nothing to wait for.
  store.set(
    isAuthLoadingAtom,
    !hasCachedSession && (returningFromRedirect || !afterLogout),
  );

  const trySilentLogin = async () => {
    try {
      const { data } = await silentSsoAuthenticate();
      if (!signal.cancelled) {
        persistPayload(data);
      }
    } catch (err) {
      if (!signal.cancelled) {
        clearSession();
        // Signed in to SSO but Calendar isn't enabled: say why, not just the button.
        if (err instanceof Error && err.message === NO_CALENDAR_ACCESS) {
          store.set(authErrorMsgAtom, err.message);
        }
      }
    }
  };

  try {
    if (returningFromRedirect) {
      // Back from a full-page SSO redirect (web only); the cookie is set.
      try {
        const { data } = await openSsoLoginAndAuthenticate();
        if (!signal.cancelled) {
          persistPayload(data);
        }
      } catch (err) {
        console.warn('SSO redirect-return login failed:', err);
        if (!signal.cancelled) {
          clearSession();
          store.set(
            authErrorMsgAtom,
            err instanceof Error
              ? err.message
              : 'SSO sign-in could not be completed',
          );
        }
      }
    } else if (hasCachedSession) {
      scheduleProactiveRefresh();
      try {
        const info = await fetchSession(cachedToken!);
        if (!signal.cancelled) {
          store.set(userAtom, buildUser(info, undefined, store.get(userAtom)));
        }
      } catch (err) {
        if (signal.cancelled) {
          return;
        }
        if (
          err instanceof HttpError &&
          (err.status === 401 || err.status === 400)
        ) {
          const refreshed = await refreshAccessToken();
          if (!refreshed && !signal.cancelled && !afterLogout) {
            store.set(authErrorMsgAtom, null);
            await trySilentLogin();
          }
        } else {
          console.warn(
            'Could not verify cached session, keeping it for now:',
            err,
          );
        }
      }
    } else if (!afterLogout) {
      await trySilentLogin();
    }
  } finally {
    if (!signal.cancelled) {
      store.set(isAuthLoadingAtom, false);
    }
  }
};

export const loginWithSso = async () => {
  store.set(isAuthLoadingAtom, true);
  store.set(authErrorMsgAtom, null);
  try {
    const { data } = await openSsoLoginAndAuthenticate();
    persistPayload(data);
    clearAuthReturnState();
  } catch (err: unknown) {
    console.error('SSO authentication failed:', err);
    store.set(
      authErrorMsgAtom,
      err instanceof Error ? err.message : 'SSO Authentication failed',
    );
    throw err;
  } finally {
    store.set(isAuthLoadingAtom, false);
  }
};

// Tears down the YCT session, then the SSO session.
export const logout = async () => {
  store.set(isAuthLoadingAtom, true);
  const currentToken = store.get(tokenAtom);
  let apiLoggedOut = false;
  try {
    if (currentToken) {
      try {
        await apiLogout(currentToken);
        apiLoggedOut = true;
      } catch (err) {
        console.error('YCT API logout failed', err);
      }
    }
    try {
      await ssoLogout();
    } catch (err) {
      console.error('SSO logout failed', err);
    }
  } finally {
    clearSession();
    sessionFlag.clear(AUTO_SSO_ATTEMPTED_KEY);
    // After SSO's logout, which still needs its cookie. If the API refused, the
    // session above is still dropped, but nothing else is touched.
    if (apiLoggedOut) {
      await clearDeviceData();
    }
    markLoggedOut();
    store.set(isAuthLoadingAtom, false);
  }
};

export const clearError = () => store.set(authErrorMsgAtom, null);
