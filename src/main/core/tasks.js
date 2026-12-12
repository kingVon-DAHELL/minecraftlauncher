'use strict';

const { EventEmitter } = require('events');
const { formatBytes, randomId } = require('./util');

/** Long-running jobs (installs, downloads) with progress the UI can display and cancel. */
class TaskManager extends EventEmitter {
  constructor() {
    super();
    this.tasks = new Map();
    this._timer = null;
  }

  create(title, { instanceId = null, cancellable = true } = {}) {
    const controller = new AbortController();
    const task = {
      id: randomId(10),
      title,
      instanceId,
      status: 'running',
      message: 'Starting…',
      progress: null,
      detail: '',
      cancellable,
      startedAt: Date.now(),
      error: null,
    };
    this.tasks.set(task.id, { task, controller });
    const api = {
      id: task.id,
      signal: controller.signal,
      status: (message) => {
        task.message = message;
        task.progress = null;
        task.detail = '';
        this.changed();
      },
      progress: (p) => {
        // p: { doneFiles, totalFiles, doneBytes, totalBytes }
        if (p.totalBytes > 0) {
          task.progress = Math.min(1, p.doneBytes / p.totalBytes);
          task.detail = `${formatBytes(p.doneBytes)} / ${formatBytes(p.totalBytes)} · ${p.doneFiles}/${p.totalFiles} files`;
        } else if (p.totalFiles > 0) {
          task.progress = Math.min(1, p.doneFiles / p.totalFiles);
          task.detail = `${p.doneFiles}/${p.totalFiles} files`;
        }
        this.changed();
      },
      done: (message = 'Done') => {
        task.status = 'done';
        task.message = message;
        task.progress = 1;
        task.detail = '';
        this.changed(true);
        this.expire(task.id, 4000);
      },
      fail: (err) => {
        const cancelled = err && (err.cancelled || err.name === 'AbortError');
        task.status = cancelled ? 'cancelled' : 'error';
        task.message = cancelled ? 'Cancelled' : (err && err.message) || String(err);
        task.error = task.message;
        this.changed(true);
        this.expire(task.id, cancelled ? 3000 : 15000);
      },
    };
    this.changed(true);
    return api;
  }

  cancel(id) {
    const entry = this.tasks.get(id);
    if (entry && entry.task.status === 'running') entry.controller.abort();
  }

  dismiss(id) {
    this.tasks.delete(id);
    this.changed(true);
  }

  expire(id, ms) {
    setTimeout(() => {
      const e = this.tasks.get(id);
      if (e && e.task.status !== 'running') {
        this.tasks.delete(id);
        this.changed(true);
      }
    }, ms).unref?.();
  }

  list() {
    return [...this.tasks.values()].map((e) => ({ ...e.task }));
  }

  /** Throttled change notification (progress can update hundreds of times a second). */
  changed(immediate = false) {
    if (immediate) {
      clearTimeout(this._timer);
      this._timer = null;
      this.emit('update', this.list());
      return;
    }
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.emit('update', this.list());
    }, 120);
  }
}

module.exports = { TaskManager };
