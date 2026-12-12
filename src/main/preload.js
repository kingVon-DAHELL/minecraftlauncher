'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** Call a main-process handler; rejects with a plain Error carrying the original message. */
async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (res && res.ok) return res.data;
  const err = new Error((res && res.error) || 'Unknown error');
  err.code = res && res.code;
  err.cancelled = !!(res && res.cancelled);
  throw err;
}

function on(channel, fn) {
  const listener = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const EVENTS = [
  'tasks:update',
  'instances:changed',
  'content:changed',
  'game:log',
  'game:state',
  'game:exit',
  'launcher:log',
  'accounts:changed',
  'settings:changed',
];

contextBridge.exposeInMainWorld('lodestone', {
  call,
  on: (channel, fn) => {
    if (!EVENTS.includes(channel)) throw new Error(`Unknown event ${channel}`);
    return on(channel, fn);
  },
  /** Absolute path of a dropped File (for drag & drop imports). */
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return null;
    }
  },
});
