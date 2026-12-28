/* Shared front-end helpers for AICTE Institution 360. No build step. */
(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  async function api(path, options) {
    const opts = Object.assign({ credentials: 'same-origin', headers: {} }, options || {});
    if (opts.body && !(opts.body instanceof FormData)) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch('/api' + path, opts);
    let data = null;
    const type = res.headers.get('content-type') || '';
    if (type.indexOf('application/json') !== -1) {
      data = await res.json().catch(function () { return null; });
    }
    if (!res.ok) {
      const err = new Error((data && (data.error || data.message)) || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function fmtDate(value) {
    if (!value) return '—';
    const s = String(value).replace(' ', 'T');
    const d = new Date(s.endsWith('Z') ? s : s + 'Z');
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    window.location.href = 'login.html';
  }

  /** Redirects to the login page if there is no valid session. */
  async function requireSession() {
    try {
      const me = await api('/auth/me');
      return me.user;
    } catch (e) {
      window.location.href = 'login.html';
      return null;
    }
  }

  async function loadBureaus() {
    return api('/bureaus');
  }

  global.A360 = { escapeHtml: escapeHtml, api: api, fmtDate: fmtDate, todayISO: todayISO, logout: logout, requireSession: requireSession, loadBureaus: loadBureaus };
})(window);
