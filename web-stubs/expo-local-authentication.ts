// Web build only: no fingerprint / Face ID in the browser; the app falls back to password sign-in.
export async function hasHardwareAsync() { return false }
export async function isEnrolledAsync() { return false }
export async function authenticateAsync(_o?: unknown) { return { success: false, error: 'not_available' } }
