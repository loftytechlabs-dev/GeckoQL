const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_CHANNELS = new Set([
  'app:get-info',
  'app:select-directory',
  'app:select-file',
  'app:save-file',
  'app:open-external',
  'hardware:scan',
  'metrics:current',
  'logs:list',
  'logs:clear',
  'db:discover',
  'db:connect',
  'db:disconnect',
  'db:list-profiles',
  'db:save-profile',
  'db:delete-profile',
  'db:get-schema',
  'db:inspect-sql',
  'db:execute',
  'db:execute-object',
  'db:cancel',
  'db:running-queries',
  'db:explain',
  'db:preview-affected',
  'db:begin-tx',
  'db:commit-tx',
  'db:rollback-tx',
  'db:start-local-service',
  'db:stop-local-service',
  'compiler:compile',
  'compiler:fix-sql',
  'compiler:explain-sql',
  'compiler:optimize-sql',
  'models:list-catalog',
  'models:list-installed',
  'models:search-hf',
  'models:download',
  'models:pause-download',
  'models:cancel-download',
  'models:active-downloads',
  'models:import-gguf',
  'models:delete',
  'models:set-storage-dir',
  'models:record-capability',
  'runtime:status',
  'runtime:install',
  'runtime:start',
  'runtime:stop',
  'inference:chat',
  'inference:abort',
  'providers:list',
  'providers:save',
  'providers:delete',
  'providers:test',
  'routing:get',
  'routing:set',
  'history:list',
  'history:add',
  'history:toggle-pin',
  'history:delete',
  'scripts:list',
  'scripts:save',
  'scripts:delete',
  'sessions:list',
  'sessions:save',
  'sessions:delete',
  'workspaces:list',
  'workspaces:save',
  'workspaces:delete',
  'charts:list',
  'charts:save',
  'charts:delete',
  'pipelines:list',
  'pipelines:save',
  'pipelines:delete',
  'pipelines:run',
  'pipelines:cancel',
  'audit:list',
  'settings:get-all',
  'settings:set',
  'data:import-preview',
  'gecko:validation-snapshot',
  'gecko:run-validation-suite',
  'gecko:export-validation-report',
  'studio:list-dashboards',
  'studio:save-dashboard',
  'studio:delete-dashboard',
  'studio:list-versions',
  'studio:list-semantic',
  'studio:save-semantic',
  'studio:list-datasets',
  'studio:save-dataset',
  'studio:delete-dataset',
  'studio:import-dataset',
  'studio:list-assets',
  'studio:save-asset',
  'studio:delete-asset',
  'studio:export-binary',
  'studio:export-pdf',
  'studio:ai-analyze',
]);

const ALLOWED_EVENTS = new Set([
  'metrics:update',
  'logs:new',
  'runtime:state-changed',
  'download:progress',
  'inference:chunk',
  'models:updated',
]);

const geckoqlBridge = {
  invoke(channel, args) {
    if (!ALLOWED_CHANNELS.has(channel)) {
      return Promise.reject(new Error(`Unauthorized IPC channel: ${channel}`));
    }
    return ipcRenderer.invoke(channel, args);
  },
  on(event, listener) {
    if (!ALLOWED_EVENTS.has(event)) {
      throw new Error(`Unauthorized IPC event: ${event}`);
    }
    const handler = (_e, data) => listener(data);
    ipcRenderer.on(event, handler);
    return () => {
      ipcRenderer.removeListener(event, handler);
    };
  },
};

contextBridge.exposeInMainWorld('geckoqlAPI', geckoqlBridge);
