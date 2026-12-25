// The app has no account server. The top-level domain `invalid` is reserved and never resolves (RFC 2606),
// so code that still builds an address from these values cannot reach a server.
// The sign-in pages of a self-hosted server (`apps/ui-server-auth`) set `VITE_SERVER_URL` in their own build.
export const SERVER_URL: string = import.meta.env.VITE_SERVER_URL || 'https://account.invalid'

/** The base address of the account services. It never resolves. */
export function getCloudUrl(): string {
  return 'https://cloud.invalid'
}
