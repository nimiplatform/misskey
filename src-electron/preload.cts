import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';
import { contextBridge, ipcRenderer } from 'electron';

installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

contextBridge.exposeInMainWorld('misskeyNimiHost', {
  connect: (payload: { serverUrl: string; apiToken: string }) =>
    ipcRenderer.invoke('misskey:connect', payload),
  deleteDraft: (payload: { id: string }) => ipcRenderer.invoke('misskey:delete-draft', payload),
  disconnect: () => ipcRenderer.invoke('misskey:disconnect'),
  getConnection: () => ipcRenderer.invoke('misskey:get-connection'),
  getReconnectHint: () => ipcRenderer.invoke('misskey:get-reconnect-hint'),
  listDrafts: () => ipcRenderer.invoke('misskey:list-drafts'),
  saveDraft: (payload: {
    text: string;
    cw?: string | null;
    visibility?: 'public' | 'home' | 'followers' | 'specified';
    localOnly?: boolean;
    replyId?: string | null;
  }) => ipcRenderer.invoke('misskey:save-draft', payload),
  testConnection: (payload: { serverUrl: string; apiToken: string }) =>
    ipcRenderer.invoke('misskey:test-connection', payload),
});
