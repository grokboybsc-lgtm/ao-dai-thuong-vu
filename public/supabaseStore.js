(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AoDaiSupabaseStore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SESSION_KEY = 'ao_dai_supabase_session_v1';

  function extractEmailFromJwt(token) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length < 2) return '';
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const json =
        typeof Buffer !== 'undefined'
          ? Buffer.from(padded, 'base64').toString('utf8')
          : atob(padded);
      const payload = JSON.parse(json);
      return String(payload && payload.email ? payload.email : '').trim();
    } catch {
      return '';
    }
  }

  function normalizeLoginEmail(usernameOrEmail, defaultDomain) {
    const raw = String(usernameOrEmail || '').trim();
    if (!raw) return '';
    if (raw.includes('@')) return raw;
    return `${raw}@${defaultDomain || 'thuongvu.vn'}`;
  }

  function canViewHistory(email, restrictedHistoryEmails, allowedHistoryEmails) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) return false;
    const blocked = Array.isArray(restrictedHistoryEmails)
      ? restrictedHistoryEmails.map((e) => String(e || '').trim().toLowerCase())
      : ['nhanvien@gmail.com', 'quanly@gmail.com'];
    if (blocked.includes(normalizedEmail)) return false;

    if (Array.isArray(allowedHistoryEmails) && allowedHistoryEmails.length > 0) {
      const allowed = allowedHistoryEmails.map((e) => String(e || '').trim().toLowerCase());
      return allowed.includes(normalizedEmail);
    }
    return true;
  }

  function createSupabaseStore(options) {
    const baseUrl = String(options.supabaseUrl || '').replace(/\/+$/, '');
    const apiKey = String(options.supabaseKey || '');
    const defaultDomain = options.defaultEmailDomain || 'thuongvu.vn';
    const restrictedHistoryEmails =
      options.restrictedHistoryEmails || ['nhanvien@gmail.com', 'quanly@gmail.com'];
    const allowedHistoryEmails = options.allowedHistoryEmails || null;
    const fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const storage =
      options.storage ||
      (typeof localStorage !== 'undefined'
        ? localStorage
        : {
            _map: new Map(),
            getItem(k) {
              return this._map.has(k) ? this._map.get(k) : null;
            },
            setItem(k, v) {
              this._map.set(k, String(v));
            },
            removeItem(k) {
              this._map.delete(k);
            },
          });

    function getSession() {
      try {
        const raw = storage.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !parsed.access_token) return null;
        if (!parsed.user || !parsed.user.email) {
          const jwtEmail = extractEmailFromJwt(parsed.access_token);
          if (jwtEmail) {
            parsed.user = { email: jwtEmail };
          }
        }
        return parsed;
      } catch {
        return null;
      }
    }

    function saveSession(session, fallbackEmail) {
      if (!session || !session.access_token) {
        storage.removeItem(SESSION_KEY);
        return;
      }
      const resolvedEmail =
        (session.user && session.user.email) ||
        fallbackEmail ||
        extractEmailFromJwt(session.access_token);
      storage.setItem(
        SESSION_KEY,
        JSON.stringify({
          access_token: session.access_token,
          refresh_token: session.refresh_token || '',
          user: resolvedEmail ? { email: resolvedEmail } : null,
        })
      );
    }

    function clearSession() {
      storage.removeItem(SESSION_KEY);
    }

    async function signIn(usernameOrEmail, password) {
      const email = normalizeLoginEmail(usernameOrEmail, defaultDomain);
      if (!email || !password) {
        throw new Error('Vui lòng nhập đầy đủ tài khoản và mật khẩu.');
      }

      const res = await fetchFn(`${baseUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const rawMsg = data.error_description || data.msg || data.message || '';
        if (/invalid login credentials/i.test(rawMsg)) {
          throw new Error('Sai tài khoản hoặc mật khẩu.');
        }
        throw new Error(rawMsg || 'Không thể đăng nhập Supabase.');
      }

      saveSession(data, email);
      return getSession();
    }

    async function refreshSession() {
      const session = getSession();
      if (!session || !session.refresh_token) {
        clearSession();
        return null;
      }

      const res = await fetchFn(`${baseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: {
          apikey: apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) {
        clearSession();
        return null;
      }

      saveSession(data, session.user && session.user.email);
      return getSession();
    }

    async function signOut() {
      const session = getSession();
      clearSession();
      if (session && session.access_token) {
        try {
          await fetchFn(`${baseUrl}/auth/v1/logout`, {
            method: 'POST',
            headers: {
              apikey: apiKey,
              Authorization: `Bearer ${session.access_token}`,
            },
          });
        } catch {
          // Ignore logout network error after clearing local session
        }
      }
    }

    async function authedRest(path, fetchOptions = {}, retried = false) {
      const session = getSession();
      if (!session) {
        const err = new Error('Vui lòng đăng nhập.');
        err.code = 'AUTH_REQUIRED';
        throw err;
      }

      const res = await fetchFn(`${baseUrl}/rest/v1/${path}`, {
        cache: 'no-store',
        ...fetchOptions,
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
          ...(fetchOptions.headers || {}),
        },
      });

      if (res.status === 401 && !retried) {
        const refreshed = await refreshSession();
        if (refreshed) {
          return authedRest(path, fetchOptions, true);
        }
        const err = new Error('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
        err.code = 'AUTH_REQUIRED';
        throw err;
      }

      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }

      if (!res.ok) {
        const msg =
          (data && (data.message || data.hint || data.error_description)) ||
          `Lỗi Supabase (${res.status})`;
        throw new Error(msg);
      }

      return data;
    }

    async function listInvoices() {
      const rows = await authedRest('invoices?select=id,data,updated_at&order=updated_at.desc', {
        method: 'GET',
      });
      if (!Array.isArray(rows)) return [];
      return rows.map((row) => row.data).filter(Boolean);
    }

    async function insertInvoice(record) {
      await authedRest('invoices', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          id: record.id,
          data: record,
          updated_at: record.updatedAt || new Date().toISOString(),
        }),
      });
      return record;
    }

    async function updateInvoiceRecord(record) {
      await authedRest(`invoices?id=eq.${encodeURIComponent(record.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          data: record,
          updated_at: record.updatedAt || new Date().toISOString(),
        }),
      });
      return record;
    }

    async function deleteInvoiceRecord(id) {
      await authedRest(`invoices?id=eq.${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    }

    async function replaceAllInvoices(records) {
      await authedRest('invoices?id=neq.__keep_nothing__', {
        method: 'DELETE',
      });
      if (Array.isArray(records) && records.length > 0) {
        const payload = records.map((record) => ({
          id: record.id,
          data: record,
          updated_at: record.updatedAt || new Date().toISOString(),
        }));
        await authedRest('invoices', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(payload),
        });
      }
      return records;
    }

    return {
      isAuthenticated: () => Boolean(getSession()),
      getSession,
      canCurrentUserViewHistory: () => {
        const session = getSession();
        return canViewHistory(
          session && session.user && session.user.email,
          restrictedHistoryEmails,
          allowedHistoryEmails
        );
      },
      signIn,
      signOut,
      listInvoices,
      insertInvoice,
      updateInvoiceRecord,
      deleteInvoiceRecord,
      replaceAllInvoices,
    };
  }

  return {
    normalizeLoginEmail,
    canViewHistory,
    createSupabaseStore,
  };
});
