import { useEffect, useState } from 'react';
import { request } from './api';

export function useTemplateConfiguration(enabled: boolean, identity: string, path: string) {
  const [state, setState] = useState<{ identity: string; count: number; error: boolean }>({ identity: '', count: 0, error: false });
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let current: AbortController | undefined;
    const refresh = async () => {
      current?.abort();
      const controller = current = new AbortController();
      try {
        const rows = await request<{ templateId: string }[]>('/templates/configuration-issues', { signal: controller.signal });
        if (!stopped && !controller.signal.aborted) setState({ identity, count: new Set(rows.map(row => row.templateId)).size, error: false });
      } catch {
        if (!stopped && !controller.signal.aborted) setState({ identity, count: 0, error: true });
      }
    };
    void refresh();
    const onRefresh = () => { void refresh(); };
    window.addEventListener('focus', onRefresh);
    window.addEventListener('procurex-catalog-updated', onRefresh);
    const timer = window.setInterval(onRefresh, 60000);
    return () => { stopped = true; current?.abort(); window.clearInterval(timer); window.removeEventListener('focus', onRefresh); window.removeEventListener('procurex-catalog-updated', onRefresh); };
  }, [enabled, identity, path]);
  return enabled && state.identity === identity ? state : { count: 0, error: false };
}
