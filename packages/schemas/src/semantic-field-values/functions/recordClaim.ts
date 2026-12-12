export const RECORD_ACTIVITY_INTERVAL_MS = 60_000;

/** 领取归属对话。先说明行被占用，即使同一版本的另一位写者刚刚抢先提交。 */
export function recordClaimFailure(id: string, revision: number, claimedBy: string | null, conversation: string | null) {
  if (!conversation) return { kind: 'caller_unavailable' } as const;
  if (claimedBy !== null && claimedBy !== conversation) {
    return { kind: 'claimed_by_other', id, currentRevision: revision } as const;
  }
  return null;
}

export function recordActivityDue(claimedBy: string | null, lastActivity: number | null, conversation: string | null, at: number) {
  return conversation !== null && claimedBy === conversation &&
    (lastActivity === null || lastActivity <= at - RECORD_ACTIVITY_INTERVAL_MS);
}
