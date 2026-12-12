// ==========================================================================
// Ergalics Studio — performance dashboard dialog (性能看板弹窗)
//
// The perf monitor lives in the top bar; clicking the entry opens this
// dialog with the full live metric grid (see PerfOverlay).
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useT } from '@/i18n';
import { Modal } from '@/components/Modal';
import { PerfOverlay } from '@/components/PerfOverlay';

interface PerfDialogProps {
  open: boolean;
  onClose: () => void;
}

export function PerfDialog({ open, onClose }: PerfDialogProps) {
  const t = useT();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('workbench.perf.title')}
      width={560}
      footer={
        <Button onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="perf-dialog">
        <PerfOverlay />
      </div>
    </Modal>
  );
}
