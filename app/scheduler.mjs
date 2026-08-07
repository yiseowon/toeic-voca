export function scheduleNext(record, rating) {
  const oldInterval = record.interval ?? [0, 1, 3, 7, 14, 30, 60][record.level] ?? 0;
  const oldEase = record.ease ?? 2.3;
  const oldStreak = record.streak ?? record.level;
  const streak = rating === 0 ? 0 : oldStreak + 1;
  const ease = Math.min(2.8, Math.max(1.3, oldEase + (rating === 0 ? -0.2 : rating === 1 ? -0.08 : 0.05)));
  const interval = rating === 0
    ? 0
    : rating === 1
      ? Math.max(1, Math.round((oldInterval || 1) * 1.2))
      : streak === 1
        ? 1
        : streak === 2
          ? 3
          : Math.min(180, Math.max(4, Math.round((oldInterval || 2) * ease)));
  const level = interval >= 120 ? 6 : interval >= 60 ? 5 : interval >= 30 ? 4 : interval >= 14 ? 3 : interval >= 7 ? 2 : interval >= 1 ? 1 : 0;
  return { level, ease, interval, streak };
}
