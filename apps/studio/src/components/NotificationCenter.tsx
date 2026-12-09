// ==========================================================================
// R6.1 — notification history with unread count, categories and task links.
// ==========================================================================

import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';

export function NotificationCenter() {
  const t = useT();
  const history = useAppStore((s) => s.notificationHistory);
  const markAll = useAppStore((s) => s.markAllNotificationsRead);
  const markRead = useAppStore((s) => s.markNotificationRead);
  const clear = useAppStore((s) => s.clearNotificationHistory);
  const [open, setOpen] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const unread = history.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!hostRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div className="v27-bell" ref={hostRef}>
      <button
        type="button"
        className="icon-btn"
        aria-label={t('notify.center')}
        title={t('notify.unread', { count: unread })}
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) markAll();
        }}
      >
        ◔
      </button>
      {unread > 0 && <span className="v27-bell-badge">{unread > 99 ? '99+' : unread}</span>}
      {open && (
        <div className="v27-notif-panel" role="dialog" aria-label={t('notify.center')}>
          <div className="v27-notif-head">
            <span>{t('notify.center')}</span>
            <button type="button" className="btn btn-sm" disabled={history.length === 0} onClick={clear}>
              {t('notify.clear')}
            </button>
          </div>
          <div className="v27-notif-list">
            {history.length === 0 ? (
              <div className="v27-notif-empty">{t('notify.empty')}</div>
            ) : (
              history.map((n) => (
                <article
                  key={n.id}
                  className={`v27-notif-item is-${n.kind}${n.read ? '' : ' is-unread'}`}
                  onClick={() => markRead(n.id)}
                >
                  <div className="v27-notif-item-head">
                    <span className="v27-notif-item-kind">
                      {t(n.action ? 'notify.task_done' : `notify.category.${n.kind}`)}
                    </span>
                    <time className="v27-notif-item-time">
                      {new Date(n.at ?? Date.now()).toLocaleTimeString()}
                    </time>
                  </div>
                  <div className="v27-notif-item-msg">{n.message}</div>
                  {n.action && (
                    <button
                      type="button"
                      onClick={() => {
                        n.action?.run();
                        setOpen(false);
                      }}
                    >
                      {n.action.label}
                    </button>
                  )}
                </article>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
