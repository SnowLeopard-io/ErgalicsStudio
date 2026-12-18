// ==========================================================================
// Ergalics Studio — ExportArtifacts
//
// 全站唯一的导出 UI 入口。页面只声明「产物」（文件名 + 内容生成函数 +
// MIME + 工作区目标目录），本组件为**每个产物同时生成两条通道的按钮**：
//   - 下载：浏览器内 downloadBlob（桌面版走原生保存对话框）；
//   - 保存到工作区：写入当前项目骨架目录（重名自动加序号、刷新侧栏）。
//
// 这样从结构上杜绝「某页只有下载、某页只有工作区」的混乱：只要产物被
// 声明，两条通道一定成对出现，且一一对应。UI 按产物分卡片，卡片头部
// 展示产物名与文件名，卡内两枚按钮只表达通道，不再重复产物名。内容用
// 惰性函数提供——PDF / ZIP 等需要在点击时才生成的产物无需提前算好。
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useState, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { useAppStore } from '@/stores/appStore';
import { useProjectStore } from '@/stores/projectStore';
import { downloadBlob } from '@/core/download';
import {
  saveTextArtifact,
  saveBinaryArtifact,
  type ArtifactDir,
} from '@/core/workspace-artifacts';

export type ArtifactContent =
  | string
  | Uint8Array
  | Blob
  | null;

export interface ExportArtifact {
  /** Stable key for the busy state (usually the format id). */
  key: string;
  /** Button label (already translated by the caller). */
  label: string;
  /** File name written / downloaded, extension included. */
  filename: string;
  /** Lazy content producer — called on click so heavy artifacts (PDF/ZIP)
   *  are only built when actually exported. Return null to abort. */
  content: () => ArtifactContent | Promise<ArtifactContent>;
  /** MIME type, used for the download extension filter. */
  mime?: string;
  /** Target skeleton directory for the workspace channel. */
  dir: ArtifactDir;
  /** Optional data-tour hook placed on the workspace ("save") button only.
   *  Onboarding steps target a real save action; tagging the download button
   *  as well would let a non-saving click advance the step. */
  dataTour?: string;
  /** Optional format-specific control rendered inside this artifact's card. */
  extra?: ReactNode;
  /** Disable both channels (e.g. no data to export). */
  disabled?: boolean;
  /** Disable only the download channel (e.g. a workspace-only bundle whose
   *  content is produced by a custom application action). */
  downloadDisabled?: boolean;
  /** Optional custom download action (e.g. the figure exporter owns its own
   *  DPI / provenance pipeline and triggers the download itself). When
   *  present, the download button calls this instead of `downloadBlob`. */
  downloadAction?: () => void | Promise<void>;
  /** Optional custom workspace action (e.g. a multi-file bundle with state
   *  updates). When present, the workspace button calls this instead of the
   *  single-file write. The caller owns notifications. */
  workspaceAction?: () => void | Promise<void>;
}

interface Props {
  artifacts: readonly ExportArtifact[];
  /** Extra class on the root container. */
  className?: string;
}

/**
 * Labels from the i18n dictionary used to carry a verb ("Export .tex" /
 * "下载 PDF") because a single button served both channels. Strip that verb
 * so the artifact name can be recombined with the correct channel action.
 */
function artifactName(label: string): string {
  return label
    .replace(/^(下载|导出|保存|写入|存入)\s*/u, '')
    .replace(/^(download|export|save|write)\s+/i, '')
    .trim();
}

function toDownloadData(content: ArtifactContent, mime?: string): string | Blob | null {
  if (content === null) return null;
  if (content instanceof Uint8Array) {
    return new Blob([content as BlobPart], { type: mime ?? 'application/octet-stream' });
  }
  return content;
}

export function ExportArtifacts({ artifacts, className }: Props) {
  const t = useT();
  const notify = useAppStore((s) => s.notify);
  const project = useProjectStore((s) => s.project);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (
    artifact: ExportArtifact,
    channel: 'download' | 'workspace',
  ): Promise<void> => {
    if (busy || artifact.disabled) return;
    if (channel === 'workspace' && !project) {
      notify('error', t('labs.no_project'));
      return;
    }
    setBusy(`${channel}:${artifact.key}`);
    try {
      if (channel === 'workspace' && artifact.workspaceAction) {
        await artifact.workspaceAction();
        return;
      }
      if (channel === 'download' && artifact.downloadAction) {
        await artifact.downloadAction();
        return;
      }
      const content = await artifact.content();
      if (content === null) return;
      if (channel === 'download') {
        const data = toDownloadData(content, artifact.mime);
        if (data === null) return;
        await downloadBlob(artifact.filename, data, artifact.mime);
        notify('success', t('export.download_done', { name: artifact.filename }));
      } else if (project) {
        let path: string;
        if (typeof content === 'string') {
          path = await saveTextArtifact(project, artifact.dir, artifact.filename, content);
        } else if (content instanceof Blob) {
          path = await saveBinaryArtifact(
            project,
            artifact.dir,
            artifact.filename,
            new Uint8Array(await content.arrayBuffer()),
          );
        } else {
          path = await saveBinaryArtifact(project, artifact.dir, artifact.filename, content);
        }
        notify('success', t('labs.saved_ws', { path }));
      }
    } catch {
      notify('error', t('labs.save_failed'));
    } finally {
      setBusy(null);
    }
  };

  if (artifacts.length === 0) {
    return <div className={className ?? 'export-channels'}>{t('export.none')}</div>;
  }

  return (
    <div className={className ? `export-channels ${className}` : 'export-channels'}>
      {artifacts.map((a) => {
        const name = artifactName(a.label);
        const blocked = a.disabled || busy !== null;
        const downloadDisabled = blocked || a.downloadDisabled;
        const workspaceDisabled = blocked || !project;
        return (
          <article className="export-card" key={a.key}>
            <header className="export-card-head">
              <span className="export-card-title">{name}</span>
              <span className="export-card-file" title={a.filename}>{a.filename}</span>
              {a.extra}
            </header>
            <div className="export-card-actions">
              <Button
                size="sm"
                disabled={downloadDisabled}
                title={downloadDisabled ? t('export.none') : undefined}
                aria-label={t('export.btn.download', { name })}
                onClick={() => void run(a, 'download')}
              >
                {t('export.channel.download')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                data-tour={a.dataTour}
                disabled={workspaceDisabled}
                title={workspaceDisabled && !project ? t('labs.no_project') : undefined}
                aria-label={t('export.btn.save', { name })}
                onClick={() => void run(a, 'workspace')}
              >
                {t('export.channel.workspace')}
              </Button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
