// ==========================================================================
// Ergalics Studio — ExportChannels
//
// 全站统一的导出规范（与 industrial 套件的 ExportGroups 行为一致）：
// - 「下载」通道：浏览器内下载（downloadBlob），产物落在本机下载目录；
// - 「保存到工作区」通道：写入当前项目目录（figures/ · results/ ·
//   manuscript/ …），重名自动加序号并刷新文件资源管理器。
//
// 两个通道必须显式分组呈现——禁止同一按钮在无提示的情况下静默切换去向，
// 也禁止只暴露其中一个通道（labs 只读工件类页面除外，见 SaveArtifactButton）。
// 视觉约定：「保存到工作区」是应用内主推路径，用 btn-primary 强调。
// ==========================================================================

import type { ReactNode } from 'react';
import { useT } from '@/i18n';

interface Props {
  /** 下载通道内容（任意按钮/开关组合）。 */
  download: ReactNode;
  /** 保存到工作区通道内容。 */
  workspace: ReactNode;
  /** 附加到根容器的类名。 */
  className?: string;
}

export function ExportChannels({ download, workspace, className }: Props) {
  const t = useT();
  return (
    <div className={className ?? 'export-channels'}>
      <div className="export-channel">
        <span className="export-channel-label">{t('export.channel.download')}</span>
        <div className="export-channel-row">{download}</div>
      </div>
      <div className="export-channel">
        <span className="export-channel-label">{t('export.channel.workspace')}</span>
        <div className="export-channel-row">{workspace}</div>
      </div>
    </div>
  );
}
