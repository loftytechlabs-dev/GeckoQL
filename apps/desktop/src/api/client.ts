import type { IPCEvents, IPCRoutes } from '@geckoql/protocol';

export const geckoqlApi = {
  invoke<K extends keyof IPCRoutes>(
    channel: K,
    args: IPCRoutes[K]['request']
  ): Promise<IPCRoutes[K]['response']> {
    if (!window.geckoqlAPI) {
      return Promise.reject(new Error('GeckoQL Desktop IPC bridge is unavailable outside Electron.'));
    }
    return window.geckoqlAPI.invoke<IPCRoutes[K]['response']>(channel, args);
  },

  on<K extends keyof IPCEvents>(
    event: K,
    listener: (payload: IPCEvents[K]) => void
  ): () => void {
    if (!window.geckoqlAPI) {
      return () => {};
    }
    return window.geckoqlAPI.on<IPCEvents[K]>(event, listener);
  },
};
