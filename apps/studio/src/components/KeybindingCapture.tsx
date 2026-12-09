// ==========================================================================
// R4.1 — shortcut capture dialog with conflict confirmation.
// ==========================================================================

import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { chordFromEvent, chordConflicts } from '@/core/keybindings';
import { useKeybindingsStore } from '@/stores/keybindingsStore';
import { Modal } from './Modal';

export function KeybindingCapture() {
  const t = useT();
  const capture = useKeybindingsStore((s) => s.capture);
  const bindings = useKeybindingsStore((s) => s.bindings);
  const closeCapture = useKeybindingsStore((s) => s.closeCapture);
  const setBinding = useKeybindingsStore((s) => s.setBinding);
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => {
    setPending(null);
  }, [capture]);

  useEffect(() => {
    if (!capture) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCapture();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const chord = chordFromEvent(event);
      if (!chord) return;
      const conflicts = chordConflicts(bindings, chord, capture.commandId);
      if (conflicts.length > 0) {
        setPending(chord);
        return;
      }
      setBinding(capture.commandId, chord);
      closeCapture();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [capture, bindings, closeCapture, setBinding]);

  const conflicts = pending ? chordConflicts(bindings, pending, capture?.commandId) : [];
  const actionLabel = (id: string) =>
    useKeybindingsStore.getState().actions[id]?.label ?? id;

  return (
    <Modal
      open={Boolean(capture)}
      title={t('keybind.title')}
      onClose={closeCapture}
      width={420}
    >
      <div className="v27-keybind-capture-body">
        <p>{capture?.label}</p>
        <p className="v27-keybind-press">{t('keybind.press_keys')}</p>
        {conflicts.length > 0 && (
          <p className="v27-keybind-conflict">
            {t('keybind.conflict', { command: conflicts.map(actionLabel).join(', ') })}
          </p>
        )}
        <div className="v27-keybind-tools">
          {pending && (
            <>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (!capture) return;
                  setBinding(capture.commandId, pending);
                  closeCapture();
                }}
              >
                {t('keybind.overwrite')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setPending(null)}>
                {t('keybind.cancel')}
              </button>
            </>
          )}
          <button type="button" className="btn btn-sm" onClick={closeCapture}>
            {t('keybind.cancel')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
