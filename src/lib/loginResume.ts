/** Never use mere cookie presence as proof of authentication. */
export function hasSessionCookie(names: readonly string[]): boolean {
  return names.some(name => /^sb-.+-auth-token(?:\.\d+)?$/.test(name));
}

export async function shouldResumeLogin(
  explicitLogout: boolean,
  cookieNames: readonly string[],
  verifyActiveSession: () => Promise<boolean>,
): Promise<boolean> {
  if (explicitLogout || !hasSessionCookie(cookieNames)) return false;
  try {
    return await verifyActiveSession();
  } catch {
    // Transient provider errors must not clear the persistent cookie.
    return false;
  }
}
