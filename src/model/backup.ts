/** Reminder to write a backup file when changes have lived only in the browser for a while. */
export const BACKUP_REMINDER_MS = 7 * 24 * 60 * 60 * 1000;

export function backupDue(now: number, unsavedSince: number | null, snoozedUntil: number | null): boolean {
  if (!unsavedSince || now - unsavedSince < BACKUP_REMINDER_MS) return false;
  return !snoozedUntil || now >= snoozedUntil;
}
