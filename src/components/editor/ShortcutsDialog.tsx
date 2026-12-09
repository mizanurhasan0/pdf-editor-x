'use client';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useUiStore } from '@/stores/ui';
import { SHORTCUT_GROUPS, isMac } from '@/editor/shortcuts';

export function fmtKeys(keys: string): string {
  const mac = isMac();
  return keys.replace(/Mod/g, mac ? '⌘' : 'Ctrl').replace(/Shift/g, mac ? '⇧' : 'Shift').replace(/Alt/g, mac ? '⌥' : 'Alt').replace(/\+/g, mac ? '' : '+');
}

export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsOpen);
  return (
    <Dialog open={open} onOpenChange={(v) => useUiStore.getState().set({ shortcutsOpen: v })}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Single-key tool shortcuts work when no text field is focused.</DialogDescription>
        </DialogHeader>
        <div className="grid max-h-[65vh] gap-6 overflow-y-auto pr-1 sm:grid-cols-2">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.title}</h3>
              <table className="w-full text-sm"><tbody>
                {g.items.map((it) => (
                  <tr key={it.keys} className="border-b border-border/60 last:border-0">
                    <td className="py-1.5 pr-3">{it.label}</td>
                    <td className="py-1.5 text-right"><kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{fmtKeys(it.keys)}</kbd></td>
                  </tr>
                ))}
              </tbody></table>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
