/* AgentHive — cross-page session state: leave guard and post-login pending actions. */
import { navigate, buildHash } from './router.js';

let leaveGuard = null;

/** Register a guard that returns a truthy message when leaving should be confirmed. */
export function setLeaveGuard(fn) { leaveGuard = fn; }
export function clearLeaveGuard() { leaveGuard = null; }

/** Returns null when leaving is allowed, otherwise a confirmation message. */
export function leaveGuardMessage() {
  if (!leaveGuard) return null;
  try {
    const result = leaveGuard();
    return result ? String(result) : null;
  } catch (_e) {
    return null;
  }
}

export function hasLeaveGuard() {
  return Boolean(leaveGuardMessage());
}

/* ----------------------- pending action after login ----------------------- */
let pendingAction = null;
export function setPending(action) { pendingAction = action; }
export function takePending() {
  const action = pendingAction;
  pendingAction = null;
  return action;
}

export function loginUrl(nextHash) {
  return buildHash('/login', { next: nextHash || '' });
}

export function goLogin(nextHash) {
  navigate(loginUrl(nextHash));
}

/** Redirect to login only when the visitor is not authenticated. */
export function requireLogin(isLoggedIn, nextHash) {
  if (isLoggedIn) return true;
  goLogin(nextHash);
  return false;
}
