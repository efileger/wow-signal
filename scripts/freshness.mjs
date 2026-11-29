export const staleAfterDays = 14;

export function evidenceStaleAfter(collectedAt) {
  return new Date(
    Date.parse(collectedAt) + staleAfterDays * 86_400_000,
  ).toISOString();
}

export function evidenceIsStale(collectedAt, now) {
  return now >= Date.parse(evidenceStaleAfter(collectedAt));
}
