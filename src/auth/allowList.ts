/** The ALLOWED_USERS check: TMDb v4 account ids. An empty list allows nobody. */
export function allowList(allowed: readonly string[]): (accountId: string) => boolean {
  const set = new Set(allowed.map((entry) => entry.trim().toLowerCase()));
  return (accountId) => set.has(accountId.trim().toLowerCase());
}
