import { useState, useSyncExternalStore } from 'react';
import { format, zhTW as t } from '../i18n/zh-TW';
import { toCloudError, type CloudError } from './cloud';
import type { AccountControl } from './session';
import type { SyncManager } from './sync';

/** 帳號頁：登入、登出與同步狀態 */
export function AccountPage({ account, busy }: { account: AccountControl; busy: boolean }) {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<CloudError | null>(null);
  const [imported, setImported] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(toCloudError(e));
    }
  };

  const signIn = async () => {
    setWaiting(true);
    await run(account.signIn);
    setWaiting(false);
  };

  return (
    <div className="account">
      {error && <Problem code={error.code} detail={error.message} />}
      {account.user ? (
        <>
          <p>
            <strong>{format(t.account.signedIn, { email: account.user.email })}</strong>
          </p>
          {account.sync && <SyncLine sync={account.sync} />}
          <p className="muted small">{t.account.folder}</p>
          {account.guestCount > 0 && !imported && (
            <div className="notice">
              <strong>{format(t.account.importTitle, { count: account.guestCount })}</strong>
              <p>{t.account.importNote}</p>
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  void run(async () => {
                    await account.importGuest();
                    setImported(true);
                  })
                }
              >
                {t.account.import}
              </button>
            </div>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={() => void run(account.signOut)}>
            {t.account.signOut}
          </button>
          <p className="muted small">{busy ? t.account.busy : t.account.signOutNote}</p>
        </>
      ) : (
        <>
          <p>{t.account.intro}</p>
          <ul>
            {t.account.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <button type="button" className="primary" disabled={busy || waiting} onClick={() => void signIn()}>
            {t.account.signIn}
          </button>
          {busy && <p className="muted small">{t.account.busy}</p>}
        </>
      )}
      {waiting && (
        // 蓋住整個畫面：登入完成後會換成該帳號的資料，這段時間不能開始畫圖
        <div className="account-wait" role="dialog" aria-modal="true" aria-label={t.account.waitingTitle}>
          <div className="panel">
            <h2>{t.account.waitingTitle}</h2>
            <p>{t.account.waiting}</p>
            <button type="button" className="secondary" autoFocus onClick={() => void account.cancelSignIn()}>
              {t.account.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SyncLine({ sync }: { sync: SyncManager }) {
  const s = useSyncExternalStore(sync.subscribe, sync.getStatus);
  return (
    <>
      {s.phase === 'error' && <Problem code={s.error ?? 'UNKNOWN'} detail={s.detail} />}
      <div className="row account-sync">
        <span role="status">
          {s.phase === 'syncing'
            ? t.account.syncing
            : s.at
              ? format(t.account.synced, { time: s.at.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) })
              : t.account.notSynced}
        </span>
        <button
          type="button"
          className="secondary small-btn"
          disabled={s.phase === 'syncing'}
          onClick={() => void sync.now()}
        >
          {t.account.syncNow}
        </button>
      </div>
    </>
  );
}

function Problem({ code, detail }: { code: CloudError['code']; detail?: string }) {
  return (
    <>
      <p role="alert" className="error">
        {t.account.errors[code]}
      </p>
      {detail && detail !== code && (
        <details>
          <summary>{t.startup.details}</summary>
          <pre className="log">{detail}</pre>
        </details>
      )}
    </>
  );
}
