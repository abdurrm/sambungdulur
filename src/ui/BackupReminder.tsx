import { Icon } from './icons';
import { t } from '../i18n';

/** Changes have lived only in this browser for a while: offer to write a backup file. Never blocks the canvas. */
export function BackupReminder(props: { onSave: () => void; onLater: () => void }) {
  return (
    <aside className="onboarding" aria-labelledby="backup-title" data-testid="backup-reminder">
      <div className="onboarding-head">
        <strong id="backup-title">{t('backupTitle')}</strong>
        <button className="onboarding-x" onClick={props.onLater} aria-label={t('backupLater')} data-testid="backup-later">
          <Icon id="close" size={16} />
        </button>
      </div>
      <p>{t('backupText')}</p>
      <button className="btn primary onboarding-ok" onClick={props.onSave} data-testid="backup-save">
        {t('backupSave')}
      </button>
    </aside>
  );
}
