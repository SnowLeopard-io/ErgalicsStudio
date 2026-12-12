import { Modal as UiModal, type ModalProps } from '@ergalics/ui';
import { useT } from '@/i18n';
import { CloseIcon } from './icons';

export function Modal(props: Omit<ModalProps, 'closeLabel' | 'closeIcon'>) {
  const t = useT();
  return <UiModal {...props} closeLabel={t('common.close')} closeIcon={<CloseIcon size={15} />} />;
}
