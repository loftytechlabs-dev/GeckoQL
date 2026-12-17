export interface GeckoqlBridge {
  invoke<T = unknown>(channel: string, args?: unknown): Promise<T>;
  on<T = unknown>(event: string, listener: (data: T) => void): () => void;
}

declare global {
  interface Window {
    geckoqlAPI?: GeckoqlBridge;
  }
}
