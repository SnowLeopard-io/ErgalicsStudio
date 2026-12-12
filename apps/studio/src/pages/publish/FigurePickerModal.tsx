// ==========================================================================
// Ergalics Studio — LaTeX figure picker
//
// One window for both figure sources: generated Figure Studio sheets and
// image files already stored in the project workspace. Both columns use the
// shared two-column FilePickerPanel, so filtering/empty states/keyboard
// behaviour match the data-file surfaces instead of inventing a third list.
// ==========================================================================

import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { Modal } from '@/components/Modal';
import { FilePickerPanel, type FilePickerColumn } from '@/components/FilePicker';
import { getProjectRepoPath, useProjectStore } from '@/stores/projectStore';
import { listWorkspaceImages, type WorkspaceImage } from '@/core/workspace/images';
import { formatBytes } from '@/core/storage';
import type { FigureSheet } from '@/types/project';

export type PickedFigure =
  | { kind: 'sheet'; id: string }
  | { kind: 'image'; path: string };

interface FigurePickerModalProps {
  open: boolean;
  onClose: () => void;
  sheets: readonly FigureSheet[];
  onPick: (figure: PickedFigure) => void;
}

export function FigurePickerModal({ open, onClose, sheets, onPick }: FigurePickerModalProps) {
  const t = useT();
  const project = useProjectStore((s) => s.project);
  const [images, setImages] = useState<WorkspaceImage[] | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    if (!project) {
      setImages([]);
      return undefined;
    }
    let alive = true;
    setImages(null);
    void listWorkspaceImages(getProjectRepoPath(project)).then((list) => {
      if (alive) setImages(list);
    });
    return () => {
      alive = false;
    };
  }, [open, project]);

  const columns: FilePickerColumn[] = [
    {
      key: 'sheets',
      title: t('publish.latex.figure_picker_sheets'),
      empty: t('publish.latex.figure_picker_sheets_empty'),
      items: sheets.map((sheet) => ({
        id: `sheet:${sheet.id}`,
        name: sheet.name,
        description: sheet.caption || undefined,
        title: sheet.name,
      })),
    },
    {
      key: 'images',
      title: t('publish.latex.figure_picker_images'),
      empty: images === null
        ? t('publish.latex.figure_picker_loading')
        : t('publish.latex.figure_picker_images_empty'),
      items: (images ?? []).map((image) => {
        const base = image.path.slice(image.path.lastIndexOf('/') + 1);
        return {
          id: `image:${image.path}`,
          name: base,
          description: image.path === base ? undefined : image.path,
          meta: image.size > 0 ? formatBytes(image.size) : undefined,
          title: image.path,
        };
      }),
    },
  ];

  return (
    <Modal
      open={open}
      title={t('publish.latex.insert_figure')}
      onClose={onClose}
      width={760}
    >
      <FilePickerPanel
        columns={columns}
        onChoose={(item) => {
          if (item.id.startsWith('sheet:')) {
            onPick({ kind: 'sheet', id: item.id.slice('sheet:'.length) });
          } else {
            onPick({ kind: 'image', path: item.id.slice('image:'.length) });
          }
        }}
      />
    </Modal>
  );
}
