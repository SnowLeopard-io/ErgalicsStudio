import { Button, Input } from '@ergalics/ui';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { Modal } from '@/components/Modal';
import { SearchIcon } from '@/components/icons';
import { pluginName } from '@/stores/pluginStore';

interface FileRouterDialogProps {
  open: boolean;
  file: File | null;
  pluginIds: string[];
  onClose: () => void;
  onPick: (pluginId: string) => void;
}

export function FileRouterDialog({ open, file, pluginIds, onClose, onPick }: FileRouterDialogProps) {
  const t = useT();
  const [query, setQuery] = useState('');
  // Fresh filter state on every open — a leftover query would hide matches
  // for the next drop.
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);

  // Filter by localized display name or raw id, case-insensitive — with 40+
  // supporting plugins a bare button wall is unscannable.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pluginIds;
    return pluginIds.filter(
      (id) => id.toLowerCase().includes(q) || pluginName(id).toLowerCase().includes(q),
    );
  }, [pluginIds, query]);

  return (
    <Modal open={open} onClose={onClose} title={t('io.choose_plugin_title')} width={480}>
      <div className="file-router-body">
        <p className="modal-text">{file?.name}</p>
        <p className="empty-hint">{t('io.choose_plugin_hint')}</p>
        <div className="search-input-wrap file-router-search">
          <SearchIcon size={14} className="search-input-icon" />
          <Input
            className="search-input"
            type="search"
            value={query}
            placeholder={t('common.search')}
            aria-label={t('common.search')}
            spellCheck={false}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="file-router-options">
          {filtered.map((id) => (
            <Button key={id} fullWidth onClick={() => onPick(id)}>
              {pluginName(id)}
            </Button>
          ))}
          {filtered.length === 0 && (
            <p className="empty-hint">{t('io.choose_plugin_no_match')}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}
