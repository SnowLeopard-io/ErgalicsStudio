// ==========================================================================
// R6.1 — notification history with unread count, categories and task links.
// Uses the shared top-bar `.menu` chrome with compact console-style rows,
// staggered entrance and a smooth close transition.
// ==========================================================================

import { Button, IconButton } from '@ergalics/ui';
import { useEffect, useRef, useState } from 'react';
import { td, useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { BellIcon } from '@/components/icons';

type PanelPhase = 'closed' | 'open' | 'closing';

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
  const [phase, setPhase] = useState<PanelPhase>('closed');

  useEffect(() => {
    if (open) {
      setPhase('open');
      return;
    }
    setConfirmClear(false);
    setPhase((prev) => (prev === 'open' ? 'closing' : prev));
  }, [open]);

  useEffect(() => {
    if (phase !== 'closing') return;
    const timer = window.setTimeout(() => setPhase('closed'), 150);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Short window for the two-step "Clear all?" confirmation.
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
      {phase !== 'closed' && (
        <div
          className={`menu notif-menu${phase === 'closing' ? ' is-closing' : ''}`}
          role="dialog"
          aria-label={t('notify.center')}
        >
          <div className="notif-head">
            <span className="notif-head-title">
              <BellIcon size={14} />
              {t('notify.center')}
              {history.length > 0 && <span className="notif-count">{history.length}</span>}
            </span>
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
              history.map((n, i) => (
                <div
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  className={`menu-item notif-item is-${n.kind}${n.read ? '' : ' is-unread'}`}
                  style={{ animationDelay: `${Math.min(i, 8) * 24}ms` }}
                  onClick={() => markRead(n.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      markRead(n.id);
                    }
                  }}
                >
                  <span className="notif-item-dot" aria-hidden="true" />
                  <div className="notif-item-body">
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
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
