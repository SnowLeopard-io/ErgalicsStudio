// ==========================================================================
// R6.1 — notification history with unread count, categories and task links.
// Shares the top-bar `.menu` design language with every other dropdown.
// ==========================================================================

import { Button, IconButton } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { td, useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { BellIcon } from '@/components/icons';

export function NotificationCenter() {
  const t = useT();
  const history = useAppStore((s) => s.notificationHistory);
  const markAll = useAppStore((s) => s.markAllNotificationsRead);
  const markRead = useAppStore((s) => s.markNotificationRead);
  const clear = useAppStore((s) => s.clearNotificationHistory);
  const open = useAppStore((s) => s.notificationCenterOpen);
  const setOpen = useAppStore((s) => s.setNotificationCenterOpen);
  const hostRef = useRef<HTMLDivElement>(null);
  const unread = history.filter((n) => !n.read).length;
  const [confirmClear, setConfirmClear] = useState(false);

  // Reset the two-step clear confirmation when the panel closes or after a
  // short window, so a stale "Clear all?" never catches the user off guard.
  useEffect(() => {
    if (!open) setConfirmClear(false);
  }, [open]);
  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!hostRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open, setOpen]);

  return (
    <div className="bell" ref={hostRef}>
      <IconButton
        aria-label={t('notify.center')}
        title={t('notify.unread', { count: unread })}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) markAll();
        }}
      >
        <BellIcon size={16} />
      </IconButton>
      {unread > 0 && <span className="bell-badge">{unread > 99 ? '99+' : unread}</span>}
      {open && (
        <div className="menu notif-menu" role="dialog" aria-label={t('notify.center')}>
          <div className="notif-head">
            <span>{t('notify.center')}</span>
            <Button unstyled
              className={`menu-item notif-clear${confirmClear ? ' is-confirming' : ''}`}
              disabled={history.length === 0}
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  return;
                }
                clear();
                setConfirmClear(false);
              }}
            >
              {td(confirmClear ? 'notify.clear_confirm' : 'notify.clear')}
            </Button>
          </div>
          <div className="notif-list">
            {history.length === 0 ? (
              <div className="menu-empty">{t('notify.empty')}</div>
            ) : (
              history.map((n) => (
                <div
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  className={`menu-item notif-item is-${n.kind}${n.read ? '' : ' is-unread'}`}
                  onClick={() => markRead(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      markRead(n.id);
                    }
                  }}
                >
                  <div className="notif-item-head">
                    <span className="notif-item-kind">
                      {td(n.action ? 'notify.task_done' : `notify.category.${n.kind}`)}
                    </span>
                    <time className="notif-item-time">
                      {new Date(n.at ?? Date.now()).toLocaleTimeString()}
                    </time>
                  </div>
                  <div className="notif-item-msg">{n.message}</div>
                  {n.action && (
                    <Button unstyled
                      className="notif-item-action"
                      onClick={(e) => {
                        e.stopPropagation();
                        n.action?.run();
                        setOpen(false);
                      }}
                    >
                      {n.action.label}
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
