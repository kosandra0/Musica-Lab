import type { ReactNode } from 'react';
import { Button } from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';
import { nativeFiles, pickFileNative, type FileKind } from '../state/nativeFiles';

/**
 * A button that opens a file. Desktop: the normal Windows Open dialog. Browser: the usual hidden file input.
 * `onFile` receives the chosen file in both cases.
 */
export function FilePick({ children, icon = 'upload', accept, kind, primary = false, onFile, onError }: { children: ReactNode; icon?: IconName; accept: string; kind: FileKind; primary?: boolean; onFile: (f: File) => void; onError?: (m: string) => void }) {
  if (nativeFiles()) {
    return <Button icon={icon} variant={primary ? 'primary' : ''} onClick={() => { void pickFileNative(kind).then(f => { if (f) onFile(f); }, e => onError?.(e instanceof Error ? e.message : String(e))); }}>{children}</Button>;
  }
  return (
    <label className={primary ? 'btn primary' : 'btn'} style={{ cursor: 'pointer' }}><Icon name={icon} size="sm" />{children}
      <input type="file" accept={accept} hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </label>
  );
}
