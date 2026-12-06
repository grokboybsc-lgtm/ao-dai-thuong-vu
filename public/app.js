(function () {
  'use strict';

  const logic = window.AoDaiLogic;
  const appConfig = window.AO_DAI_CONFIG || {};
  const supabaseStore =
    window.AoDaiSupabaseStore && appConfig.supabaseUrl && appConfig.supabaseKey
      ? window.AoDaiSupabaseStore.createSupabaseStore(appConfig)
      : null;

  const LOCAL_STORAGE_KEY = 'ao_dai_invoices_v1';
  const SOUND_PREF_KEY = 'ao_dai_bell_sound_v1';

  const state = {
    invoices: [],
    today: logic.toLocalDateString(new Date()),
    filter: 'all',
    search: '',
    sort: 'priority',
    historyFromDate: '',
    historyToDate: '',
    storageMode: 'api', // 'api' | 'supabase' | 'local'
    pendingPickupId: null,
    soundEnabled: localStorage.getItem(SOUND_PREF_KEY) !== 'false',
    notifiedKeys: new Set(),
    hasRungForSession: false,
  };

  // DOM References
  const el = {
    todayPill: document.getElementById('todayPill'),
    urgentBanner: document.getElementById('urgentBanner'),
    historyCountBadge: document.getElementById('historyCountBadge'),
    historySummaryBar: document.getElementById('historySummaryBar'),
    invoiceContainer: document.getElementById('invoiceContainer'),
    emptyState: document.getElementById('emptyState'),
    searchInput: document.getElementById('searchInput'),
    sortSelect: document.getElementById('sortSelect'),
    storageBadge: document.getElementById('storageBadge'),
    btnSignOut: document.getElementById('btnSignOut'),

    // Auth Modal
    authModal: document.getElementById('authModal'),
    authForm: document.getElementById('authForm'),
    authErrorBox: document.getElementById('authErrorBox'),
    authUsername: document.getElementById('authUsername'),
    authPassword: document.getElementById('authPassword'),
    btnAuthSubmit: document.getElementById('btnAuthSubmit'),

    // Notification Bell & Legend Info
    btnLegendInfo: document.getElementById('btnLegendInfo'),
    legendPanel: document.getElementById('legendPanel'),
    btnBell: document.getElementById('btnBell'),
    bellBadge: document.getElementById('bellBadge'),
    notifPanel: document.getElementById('notifPanel'),
    notifList: document.getElementById('notifList'),
    btnTestBell: document.getElementById('btnTestBell'),
    chkSoundEnabled: document.getElementById('chkSoundEnabled'),
    desktopNotifStatus: document.getElementById('desktopNotifStatus'),
    btnEnableDesktopNotif: document.getElementById('btnEnableDesktopNotif'),

    // Modal Create/Edit
    invoiceModal: document.getElementById('invoiceModal'),
    modalTitle: document.getElementById('modalTitle'),
    invoiceForm: document.getElementById('invoiceForm'),
    editingInvoiceId: document.getElementById('editingInvoiceId'),
    formErrorBox: document.getElementById('formErrorBox'),
    customerName: document.getElementById('customerName'),
    customerPhone: document.getElementById('customerPhone'),
    pickupDate: document.getElementById('pickupDate'),
    returnDate: document.getElementById('returnDate'),
    returnDateGroup: document.getElementById('returnDateGroup'),
    pickupAlertPreview: document.getElementById('pickupAlertPreview'),
    itemsContainer: document.getElementById('itemsContainer'),
    paidAmount: document.getElementById('paidAmount'),
    paymentMethod: document.getElementById('paymentMethod'),
    summaryTotal: document.getElementById('summaryTotal'),
    summaryPaid: document.getElementById('summaryPaid'),
    summaryRemaining: document.getElementById('summaryRemaining'),
    invoiceNote: document.getElementById('invoiceNote'),

    // Pickup Modal
    pickupModal: document.getElementById('pickupModal'),
    pickupModalBody: document.getElementById('pickupModalBody'),
    btnPickupAndPayAll: document.getElementById('btnPickupAndPayAll'),
    btnPickupOnly: document.getElementById('btnPickupOnly'),

    // Print Modal
    printModal: document.getElementById('printModal'),
    printReceiptArea: document.getElementById('printReceiptArea'),

    // Toast
    toast: document.getElementById('toast'),
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.add('hidden');
    }, 3200);
  }

  // --- Bell Sound (Web Audio API) & Desktop Notification ---

  let sharedAudioCtx = null;
  function getAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  }

  function playNotificationBell(level = 'red', force = false) {
    if (!force && !state.soundEnabled) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = level === 'red' ? [880, 1174.66, 880] : [659.25, 880];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.16;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  function updateDesktopNotifUI() {
    if (!('Notification' in window)) {
      el.desktopNotifStatus.textContent = 'Trình duyệt không hỗ trợ thông báo nổi';
      el.btnEnableDesktopNotif.classList.add('hidden');
      return;
    }

    const perm = Notification.permission;
    if (perm === 'granted') {
      el.desktopNotifStatus.textContent = 'Thông báo màn hình: Đã bật ✓';
      el.btnEnableDesktopNotif.textContent = 'Đã bật';
      el.btnEnableDesktopNotif.disabled = true;
    } else if (perm === 'denied') {
      el.desktopNotifStatus.textContent = 'Thông báo màn hình: Đã bị chặn trong trình duyệt';
      el.btnEnableDesktopNotif.classList.add('hidden');
    } else {
      el.desktopNotifStatus.textContent = 'Thông báo màn hình: Chưa bật';
      el.btnEnableDesktopNotif.textContent = 'Bật thông báo';
      el.btnEnableDesktopNotif.disabled = false;
      el.btnEnableDesktopNotif.classList.remove('hidden');
    }
  }

  function getUrgentAlertItems() {
    return state.invoices
      .map((inv) => ({ invoice: inv, alert: logic.getPickupAlert(inv, state.today) }))
      .filter(({ alert }) => alert.level === 'red' || alert.level === 'yellow')
      .sort((a, b) => a.alert.priority - b.alert.priority);
  }

  function notifyNewUrgentOrders(urgentItems, { allowSound = true } = {}) {
    if (urgentItems.length === 0) return;

    let hasFresh = false;
    let highestLevel = 'yellow';

    for (const { invoice, alert } of urgentItems) {
      if (alert.level === 'red') highestLevel = 'red';
      const key = `${invoice.id}:${alert.level}:${state.today}`;
      if (!state.notifiedKeys.has(key)) {
        state.notifiedKeys.add(key);
        hasFresh = true;

        if ('Notification' in window && Notification.permission === 'granted') {
          try {
            const notif = new Notification(`Tiệm Áo Dài Thương Vũ — ${alert.label}`, {
              body: `Khách ${invoice.customerName} (${invoice.code}) • Ngày lấy: ${logic.formatDateVN(invoice.pickupDate)}`,
              tag: key,
            });
            notif.onclick = () => {
              window.focus();
              state.filter = 'alerts';
              state.search = invoice.code;
              el.searchInput.value = invoice.code;
              render();
              notif.close();
            };
          } catch {
            // Ignore browser Notification constructor errors
          }
        }
      }
    }

    if (allowSound && hasFresh) {
      playNotificationBell(highestLevel);
    }
  }

  function renderNotifications() {
    const urgentItems = getUrgentAlertItems();
    const redCount = urgentItems.filter((x) => x.alert.level === 'red').length;
    const totalCount = urgentItems.length;

    el.btnBell.classList.remove('has-red', 'has-yellow');
    el.bellBadge.classList.remove('hidden', 'badge-yellow');

    if (totalCount === 0) {
      el.bellBadge.classList.add('hidden');
      el.notifList.innerHTML = '<div class="notif-empty">Hiện không có đơn nào sắp đến hạn lấy.</div>';
    } else {
      el.bellBadge.textContent = String(totalCount);
      if (redCount > 0) {
        el.btnBell.classList.add('has-red');
      } else {
        el.btnBell.classList.add('has-yellow');
        el.bellBadge.classList.add('badge-yellow');
      }

      el.notifList.innerHTML = urgentItems
        .map(({ invoice, alert }) => {
          const isRed = alert.level === 'red';
          const itemClass = isRed ? 'notif-item notif-red' : 'notif-item notif-yellow';
          const labelClass = isRed ? 'notif-item-red-text' : 'notif-item-yellow-text';
          const remainText =
            invoice.remainingAmount > 0
              ? `Còn thiếu: ${logic.formatVND(invoice.remainingAmount)}`
              : 'Đã thanh toán đủ';

          return `
            <button type="button" class="${itemClass}" data-notif-code="${escapeHtml(invoice.code)}">
              <div class="notif-item-top">
                <span class="${labelClass}">${escapeHtml(alert.label)}</span>
                <span>${escapeHtml(invoice.code)}</span>
              </div>
              <div><strong>${escapeHtml(invoice.customerName)}</strong> ${invoice.customerPhone ? `(${escapeHtml(invoice.customerPhone)})` : ''}</div>
              <div class="notif-item-meta">Ngày lấy: ${logic.formatDateVN(invoice.pickupDate)} • ${remainText}</div>
            </button>
          `;
        })
        .join('');
    }

    el.chkSoundEnabled.checked = state.soundEnabled;
    updateDesktopNotifUI();
    notifyNewUrgentOrders(urgentItems, { allowSound: true });
  }

  // --- Data Layer (Server API with automatic localStorage fallback) ---

  async function apiRequest(url, options) {
    const res = await fetch(url, {
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = Array.isArray(data.errors) ? data.errors.join(' ') : 'Lỗi kết nối máy chủ';
      throw new Error(msg);
    }
    return data;
  }

  function loadFromLocalStorage() {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveToLocalStorage(list) {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list));
  }

  function generateClientCode(existingList) {
    let maxNum = 0;
    for (const inv of existingList) {
      const match = /^AD-(\d+)$/.exec(String(inv.code || ''));
      if (match) {
        const n = Number(match[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return `AD-${String(maxNum + 1).padStart(3, '0')}`;
  }

  function buildClientInvoiceRecord(payload, existing) {
    const totals = logic.computeInvoiceTotals(
      payload.items,
      payload.paidAmount,
      payload.paymentMode
    );
    const now = new Date().toISOString();
    const orderType = payload.orderType === 'sale' ? 'sale' : 'rent';
    const returned = orderType === 'rent' && Boolean(payload.returned);
    const status = returned || payload.status === 'picked_up' ? 'picked_up' : 'reserved';

    return {
      id: existing ? existing.id : (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
      code:
        String(payload.code || '').trim() ||
        (existing ? existing.code : generateClientCode(state.invoices)),
      orderType,
      customerName: String(payload.customerName || '').trim(),
      customerPhone: String(payload.customerPhone || '').trim(),
      note: String(payload.note || '').trim(),
      ...totals,
      paymentMethod: String(payload.paymentMethod || 'Tiền mặt').trim(),
      pickupDate: String(payload.pickupDate || '').trim(),
      returnDate: orderType === 'rent' ? String(payload.returnDate || '').trim() : '',
      status,
      returned,
      returnedAt: returned ? (existing && existing.returnedAt) || now : '',
      pickedUpAt: status === 'picked_up' ? (existing && existing.pickedUpAt) || now : '',
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
  }

  function showAuthModal(message = '') {
    if (message) {
      el.authErrorBox.textContent = message;
      el.authErrorBox.classList.remove('hidden');
    } else {
      el.authErrorBox.classList.add('hidden');
    }
    el.authModal.classList.remove('hidden');
    el.authUsername.focus();
  }

  function hideAuthModal() {
    el.authModal.classList.add('hidden');
    el.authErrorBox.classList.add('hidden');
  }

  function handleSupabaseError(err) {
    if (err && err.code === 'AUTH_REQUIRED') {
      showAuthModal(err.message);
      return true;
    }
    return false;
  }

  async function loadSupabaseInvoices() {
    if (!supabaseStore || !supabaseStore.isAuthenticated()) {
      state.invoices = [];
      updateStorageBadge();
      render();
      showAuthModal();
      return;
    }
    try {
      state.invoices = await supabaseStore.listInvoices();
      state.today = logic.toLocalDateString(new Date());
      hideAuthModal();
      updateStorageBadge();
      render();
    } catch (err) {
      if (!handleSupabaseError(err)) {
        showToast(err.message || 'Lỗi tải dữ liệu từ Supabase');
      }
    }
  }

  async function fetchInvoices() {
    if (window.location.protocol === 'file:') {
      state.storageMode = 'local';
      state.invoices = loadFromLocalStorage();
      updateStorageBadge();
      render();
      return;
    }

    if (supabaseStore && window.location.hostname.endsWith('.github.io')) {
      state.storageMode = 'supabase';
      await loadSupabaseInvoices();
      return;
    }

    try {
      const data = await apiRequest('/api/invoices');
      state.storageMode = 'api';
      state.invoices = Array.isArray(data.invoices) ? data.invoices : [];
      state.today = data.today || logic.toLocalDateString(new Date());
      updateStorageBadge();
      render();
    } catch {
      if (supabaseStore) {
        state.storageMode = 'supabase';
        await loadSupabaseInvoices();
      } else {
        state.storageMode = 'local';
        state.invoices = loadFromLocalStorage();
        updateStorageBadge();
        render();
      }
    }
  }

  function updateStorageBadge() {
    el.btnSignOut.classList.toggle('hidden', state.storageMode !== 'supabase' || !supabaseStore || !supabaseStore.isAuthenticated());

    if (state.storageMode === 'local') {
      el.storageBadge.textContent =
        'Chế độ trình duyệt độc lập (lưu trong bộ nhớ trình duyệt — nên bấm Sao lưu định kỳ)';
      return;
    }

    if (state.storageMode === 'supabase') {
      const session = supabaseStore && supabaseStore.getSession();
      const userEmail = session && session.user && session.user.email;
      el.storageBadge.textContent = userEmail
        ? `Đang đồng bộ Supabase • Tài khoản: ${userEmail}`
        : 'Đang đồng bộ đám mây Supabase (dùng chung giữa điện thoại & máy tính)';
      return;
    }

    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      el.storageBadge.textContent =
        'Đang lưu trữ an toàn trên máy chủ nội bộ (data/invoices.json)';
    } else {
      el.storageBadge.textContent =
        'Đang đồng bộ đám mây (dùng chung giữa điện thoại & máy tính)';
    }
  }

  async function createInvoice(payload) {
    if (state.storageMode === 'api') {
      const data = await apiRequest('/api/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      state.invoices.unshift(data.invoice);
      return data.invoice;
    }

    const record = buildClientInvoiceRecord(payload, null);
    if (state.storageMode === 'supabase') {
      try {
        await supabaseStore.insertInvoice(record);
      } catch (err) {
        handleSupabaseError(err);
        throw err;
      }
      state.invoices.unshift(record);
      return record;
    }

    state.invoices.unshift(record);
    saveToLocalStorage(state.invoices);
    return record;
  }

  async function updateInvoice(id, payload) {
    if (state.storageMode === 'api') {
      const data = await apiRequest(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const idx = state.invoices.findIndex((i) => i.id === id);
      if (idx !== -1) state.invoices[idx] = data.invoice;
      return data.invoice;
    }

    const idx = state.invoices.findIndex((i) => i.id === id);
    if (idx === -1) throw new Error('Không tìm thấy hóa đơn.');
    const merged = { ...state.invoices[idx], ...payload };
    const updated = buildClientInvoiceRecord(merged, state.invoices[idx]);

    if (state.storageMode === 'supabase') {
      try {
        await supabaseStore.updateInvoiceRecord(updated);
      } catch (err) {
        handleSupabaseError(err);
        throw err;
      }
      state.invoices[idx] = updated;
      return updated;
    }

    state.invoices[idx] = updated;
    saveToLocalStorage(state.invoices);
    return updated;
  }

  async function deleteInvoice(id) {
    if (state.storageMode === 'api') {
      await apiRequest(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    } else if (state.storageMode === 'supabase') {
      try {
        await supabaseStore.deleteInvoiceRecord(id);
      } catch (err) {
        handleSupabaseError(err);
        throw err;
      }
    }
    state.invoices = state.invoices.filter((i) => i.id !== id);
    if (state.storageMode === 'local') saveToLocalStorage(state.invoices);
  }

  async function seedSampleData() {
    if (state.storageMode === 'api') {
      const data = await apiRequest('/api/invoices/seed', { method: 'POST' });
      state.invoices = data.invoices || [];
      render();
      showToast('Đã tạo dữ liệu mẫu thử cảnh báo Đỏ & Vàng.');
      return;
    }

    const offset = (days) => {
      const d = new Date();
      d.setDate(d.getDate() + days);
      return logic.toLocalDateString(d);
    };
    const samples = [
      {
        orderType: 'rent',
        customerName: 'Nguyễn Minh Anh',
        customerPhone: '0912 345 678',
        note: 'Kèm mấn nhung đỏ',
        items: [{ name: 'Áo dài gấm lụa Đỏ Son', variant: 'Size M', quantity: 1, unitPrice: 650000 }],
        paymentMode: 'deposit',
        paidAmount: 300000,
        paymentMethod: 'Chuyển khoản',
        pickupDate: offset(1),
        returnDate: offset(4),
        status: 'reserved',
      },
      {
        orderType: 'sale',
        customerName: 'Trần Thị Thu Hương',
        customerPhone: '0987 654 321',
        note: 'May đo riêng',
        items: [{ name: 'Áo dài lụa Vàng Đồng', variant: 'Size S', quantity: 1, unitPrice: 1850000 }],
        paymentMode: 'deposit',
        paidAmount: 900000,
        paymentMethod: 'Tiền mặt',
        pickupDate: offset(2),
        returnDate: '',
        status: 'reserved',
      },
    ];
    for (const s of samples) {
      await createInvoice(s);
    }
    render();
    showToast('Đã tạo dữ liệu mẫu.');
  }

  // --- Rendering ---

  function getFilteredAndSortedInvoices() {
    const q = state.search.trim().toLowerCase();

    const enriched = state.invoices.map((inv) => ({
      invoice: inv,
      alert: logic.getPickupAlert(inv, state.today),
    }));

    const filtered = enriched.filter(({ invoice, alert }) => {
      const isHistoryItem = invoice.orderType === 'rent' && Boolean(invoice.returned);

      if (state.filter === 'history') {
        if (!canViewHistory() || !isHistoryItem) return false;
        const histDate = logic.getHistoryDateString(invoice);
        if (!logic.isInvoiceInDateRange(histDate, state.historyFromDate, state.historyToDate)) {
          return false;
        }
      } else {
        if (isHistoryItem) return false;
        if (state.filter === 'alerts') {
          if (alert.level !== 'red' && alert.level !== 'yellow') return false;
        } else if (state.filter === 'alert_red') {
          if (alert.level !== 'red') return false;
        } else if (state.filter === 'alert_yellow') {
          if (alert.level !== 'yellow') return false;
        } else if (state.filter === 'reserved') {
          if (invoice.status !== 'reserved') return false;
        } else if (state.filter === 'picked_up') {
          if (invoice.status !== 'picked_up') return false;
        } else if (state.filter === 'unreturned') {
          if (invoice.orderType !== 'rent' || invoice.status !== 'picked_up' || invoice.returned) return false;
        } else if (state.filter === 'rent') {
          if (invoice.orderType !== 'rent') return false;
        } else if (state.filter === 'sale') {
          if (invoice.orderType !== 'sale') return false;
        }
      }

      if (!q) return true;
      const itemText = (invoice.items || [])
        .map((it) => `${it.name} ${it.variant}`)
        .join(' ')
        .toLowerCase();
      const haystack = `${invoice.code} ${invoice.customerName} ${invoice.customerPhone} ${invoice.note} ${itemText}`.toLowerCase();
      return haystack.includes(q);
    });

    filtered.sort((a, b) => {
      let diff = 0;
      if (state.sort === 'newest') {
        diff = String(b.invoice.createdAt).localeCompare(String(a.invoice.createdAt));
      } else if (state.sort === 'pickup_asc') {
        diff = String(a.invoice.pickupDate).localeCompare(String(b.invoice.pickupDate));
      } else if (state.sort === 'remaining_desc') {
        diff = (b.invoice.remainingAmount || 0) - (a.invoice.remainingAmount || 0);
      } else if (state.filter === 'history') {
        diff = String(b.invoice.returnedAt || b.invoice.updatedAt).localeCompare(
          String(a.invoice.returnedAt || a.invoice.updatedAt)
        );
      } else {
        // Default 'priority': Red -> Yellow -> Reserved nearest -> Picked up
        if (a.alert.priority !== b.alert.priority) {
          diff = a.alert.priority - b.alert.priority;
        } else {
          diff = String(a.invoice.pickupDate).localeCompare(String(b.invoice.pickupDate));
        }
      }

      if (diff !== 0) return diff;
      return String(a.invoice.code || '').localeCompare(String(b.invoice.code || ''));
    });

    return filtered;
  }

  function render() {
    el.todayPill.textContent = `Hôm nay: ${logic.formatDateVN(state.today)}`;

    const summary = logic.summarizeInvoices(state.invoices, state.today);

    // Urgent Banner
    if (summary.redAlertCount > 0 || summary.yellowAlertCount > 0) {
      el.urgentBanner.classList.remove('hidden', 'has-red', 'only-yellow');
      el.urgentBanner.classList.add(summary.redAlertCount > 0 ? 'has-red' : 'only-yellow');

      const parts = [];
      if (summary.redAlertCount > 0) {
        parts.push(`<strong>${summary.redAlertCount} đơn cảnh báo ĐỎ</strong> (trước 1 ngày / hôm nay / quá hạn lấy)`);
      }
      if (summary.yellowAlertCount > 0) {
        parts.push(`<strong>${summary.yellowAlertCount} đơn cảnh báo VÀNG</strong> (còn 2 ngày nữa tới hạn lấy)`);
      }
      el.urgentBanner.innerHTML = `
        <div>🔔 <strong>Nhắc lịch giao áo:</strong> Hiện có ${parts.join(' và ')}.</div>
        <button type="button" class="btn btn-sm btn-outline" id="btnBannerViewAlerts">Xem các đơn cần chú ý</button>
      `;
      document.getElementById('btnBannerViewAlerts').addEventListener('click', () => {
        setFilter('alerts');
      });
    } else {
      el.urgentBanner.classList.add('hidden');
    }

    const allowHistory = canViewHistory();
    if (!allowHistory && state.filter === 'history') {
      state.filter = 'all';
    }

    // Active tab highlight & history count
    const historyTabBtn = document.querySelector('.tab-btn[data-filter="history"]');
    if (historyTabBtn) {
      historyTabBtn.classList.toggle('hidden', !allowHistory);
    }

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === state.filter);
    });

    const allHistoryStats = logic.summarizeRentalHistory(state.invoices);
    el.historyCountBadge.textContent = allHistoryStats.count;

    if (state.filter === 'history' && allowHistory) {
      el.historySummaryBar.classList.remove('hidden');
      const historyStats = logic.summarizeRentalHistory(state.invoices, {
        fromDate: state.historyFromDate,
        toDate: state.historyToDate,
      });

      let rangeNote = '(tất cả thời gian)';
      if (state.historyFromDate && state.historyToDate) {
        rangeNote = `(từ ${logic.formatDateVN(state.historyFromDate)} đến ${logic.formatDateVN(state.historyToDate)})`;
      } else if (state.historyFromDate) {
        rangeNote = `(từ ngày ${logic.formatDateVN(state.historyFromDate)})`;
      } else if (state.historyToDate) {
        rangeNote = `(đến ngày ${logic.formatDateVN(state.historyToDate)})`;
      }

      const remainingHtml =
        historyStats.totalRemainingAmount > 0
          ? `<div class="history-metric-item"><span>Còn thiếu chưa thu</span><strong class="text-crimson">${logic.formatVND(historyStats.totalRemainingAmount)}</strong></div>`
          : '';
      el.historySummaryBar.innerHTML = `
        <div class="history-summary-top">
          <div class="history-summary-title">📋 Lịch sử cho thuê <span class="history-range-note">${rangeNote}</span></div>
          <div class="history-date-filter">
            <label>Từ ngày <input type="date" id="historyFromDate" value="${escapeHtml(state.historyFromDate)}" /></label>
            <label>Đến ngày <input type="date" id="historyToDate" value="${escapeHtml(state.historyToDate)}" /></label>
            <button type="button" id="btnHistoryToday" class="btn btn-xs btn-outline">Hôm nay</button>
            <button type="button" id="btnHistoryMonth" class="btn btn-xs btn-outline">Tháng này</button>
            <button type="button" id="btnHistoryAll" class="btn btn-xs btn-outline">Tất cả</button>
          </div>
        </div>
        <div class="history-summary-metrics">
          <div class="history-metric-item">
            <span>Số đơn đã trả</span>
            <strong>${historyStats.count} đơn</strong>
          </div>
          <div class="history-metric-item">
            <span>Tổng tiền đã cho thuê</span>
            <strong>${logic.formatVND(historyStats.totalRentalAmount)}</strong>
          </div>
          <div class="history-metric-item">
            <span>Đã thực thu</span>
            <strong class="text-green">${logic.formatVND(historyStats.totalPaidAmount)}</strong>
          </div>
          ${remainingHtml}
        </div>
      `;

      document.getElementById('historyFromDate').addEventListener('change', (e) => {
        state.historyFromDate = e.target.value;
        render();
      });
      document.getElementById('historyToDate').addEventListener('change', (e) => {
        state.historyToDate = e.target.value;
        render();
      });
      document.getElementById('btnHistoryToday').addEventListener('click', () => {
        state.historyFromDate = state.today;
        state.historyToDate = state.today;
        render();
      });
      document.getElementById('btnHistoryMonth').addEventListener('click', () => {
        const monthPrefix = state.today.slice(0, 7);
        state.historyFromDate = `${monthPrefix}-01`;
        state.historyToDate = state.today;
        render();
      });
      document.getElementById('btnHistoryAll').addEventListener('click', () => {
        state.historyFromDate = '';
        state.historyToDate = '';
        render();
      });
    } else {
      el.historySummaryBar.classList.add('hidden');
    }

    renderNotifications();

    const list = getFilteredAndSortedInvoices();
    if (list.length === 0) {
      el.invoiceContainer.innerHTML = '';
      el.emptyState.classList.remove('hidden');
      return;
    }

    el.emptyState.classList.add('hidden');
    el.invoiceContainer.innerHTML = list.map(({ invoice, alert }) => renderInvoiceCard(invoice, alert)).join('');
  }

  function renderInvoiceCard(inv, alert) {
    const isPickedUp = inv.status === 'picked_up';
    let cardClass = 'invoice-card';
    if (isPickedUp) {
      cardClass += ' is-picked-up';
    } else if (alert.level === 'red') {
      cardClass += ' alert-red';
    } else if (alert.level === 'yellow') {
      cardClass += ' alert-yellow';
    }

    const typeBadge =
      inv.orderType === 'sale'
        ? '<span class="badge badge-sale">Bán áo dài</span>'
        : '<span class="badge badge-rent">Cho thuê</span>';

    const statusBadge = isPickedUp
      ? inv.orderType === 'rent' && !inv.returned
        ? '<span class="badge badge-picked">✓ Đã lấy (Đang thuê)</span>'
        : inv.orderType === 'rent' && inv.returned
          ? ''
          : '<span class="badge badge-picked">✓ Đã lấy</span>'
      : '<span class="badge badge-reserved">Đặt trước</span>';

    const returnBadge =
      inv.orderType === 'rent' && isPickedUp
        ? inv.returned
          ? '<span class="badge badge-returned">✓ Đã trả áo (Hoàn tất)</span>'
          : '<span class="badge badge-unreturned">Chưa trả</span>'
        : '';

    let alertBadge = '';
    if (!isPickedUp) {
      if (alert.level === 'red') {
        alertBadge = `<span class="badge badge-alert-red">${escapeHtml(alert.label)}</span>`;
      } else if (alert.level === 'yellow') {
        alertBadge = `<span class="badge badge-alert-yellow">${escapeHtml(alert.label)}</span>`;
      } else {
        alertBadge = `<span class="badge badge-alert-normal">${escapeHtml(alert.label)}</span>`;
      }
    }

    const itemsHtml = (inv.items || [])
      .map((item) => {
        const qtyPrefix = item.quantity > 1 ? `<strong>${item.quantity}x</strong> ` : '';
        const variant = item.variant ? ` (${escapeHtml(item.variant)})` : '';
        const itemNote = item.note ? ` — <em>${escapeHtml(item.note)}</em>` : '';
        return `<li>${qtyPrefix}${escapeHtml(item.name)}${variant}${itemNote} — <span>${logic.formatVND(item.lineTotal)}</span></li>`;
      })
      .join('');

    const paymentLabel =
      inv.remainingAmount === 0
        ? '<div class="money-done">✓ Đã thanh toán đủ</div>'
        : `<div class="money-remaining">Còn thiếu: ${logic.formatVND(inv.remainingAmount)}</div>`;

    const paidLabel =
      inv.paymentMode === 'full' && inv.remainingAmount === 0
        ? 'Đã thanh toán'
        : 'Đã đặt cọc';

    const primaryAction = isPickedUp
      ? `<button type="button" class="btn btn-sm btn-secondary" data-action="revert-reserved" data-id="${escapeHtml(inv.id)}">Chuyển lại Đặt trước</button>`
      : `<button type="button" class="btn btn-sm btn-success" data-action="mark-picked" data-id="${escapeHtml(inv.id)}">✓ Xác nhận Đã lấy</button>`;

    const returnInfo =
      inv.orderType === 'rent' && inv.returnDate
        ? `<div class="return-date-text">Ngày trả dự kiến: ${logic.formatDateVN(inv.returnDate)}</div>`
        : '';

    const returnToggleHtml =
      inv.orderType === 'rent' && isPickedUp
        ? `<label class="return-toggle-label ${inv.returned ? 'is-returned' : 'is-unreturned'}">
             <input type="checkbox" data-action="toggle-returned" data-id="${escapeHtml(inv.id)}" ${inv.returned ? 'checked' : ''} />
             <span>Đã trả</span>
           </label>`
        : '';

    return `
      <article class="${cardClass}">
        <div>
          <div class="inv-head">
            <span class="inv-code">${escapeHtml(inv.code)}</span>
            ${typeBadge}
            ${statusBadge}
            ${returnBadge}
          </div>
          <div class="customer-name">${escapeHtml(inv.customerName)}</div>
          <div class="customer-meta">SĐT: ${escapeHtml(inv.customerPhone || 'Chưa có')} • ${escapeHtml(inv.paymentMethod || 'Tiền mặt')}</div>
        </div>

        <div>
          <ul class="inv-items-list">${itemsHtml}</ul>
          ${inv.note ? `<div class="inv-note">Ghi chú: ${escapeHtml(inv.note)}</div>` : ''}
        </div>

        <div class="money-block">
          <div class="money-total">Tổng: ${logic.formatVND(inv.totalAmount)}</div>
          <div class="money-paid">${paidLabel}: ${logic.formatVND(inv.paidAmount)}</div>
          ${paymentLabel}
        </div>

        <div class="pickup-block">
          <div class="pickup-date-text">Ngày lấy: ${logic.formatDateVN(inv.pickupDate)}</div>
          ${alertBadge}
          ${returnInfo}
          ${returnToggleHtml}
        </div>

        <div class="inv-actions">
          ${primaryAction}
          <div class="inv-actions-row">
            <button type="button" class="btn btn-xs btn-outline" data-action="print" data-id="${escapeHtml(inv.id)}">In phiếu</button>
            <button type="button" class="btn btn-xs btn-outline" data-action="edit" data-id="${escapeHtml(inv.id)}">Sửa</button>
            <button type="button" class="btn btn-xs btn-danger-outline" data-action="delete" data-id="${escapeHtml(inv.id)}">Xóa</button>
          </div>
        </div>
      </article>
    `;
  }

  function canViewHistory() {
    if (state.storageMode !== 'supabase') return true;
    return Boolean(supabaseStore && supabaseStore.canCurrentUserViewHistory());
  }

  function setFilter(nextFilter) {
    if (nextFilter === 'history' && !canViewHistory()) {
      state.filter = 'all';
      showToast('Tài khoản nhân viên không có quyền xem mục Lịch sử.');
      render();
      return;
    }
    state.filter = nextFilter;
    render();
  }

  // --- Form Modal Logic ---

  function createItemRow(item = {}, { autoFocus = false } = {}) {
    const row = document.createElement('div');
    row.className = 'item-row';
    const displayPrice =
      item.quantity > 1 && item.lineTotal !== undefined
        ? Number(item.lineTotal)
        : item.unitPrice !== undefined && item.unitPrice !== ''
          ? Number(item.unitPrice)
          : '';
    row.innerHTML = `
      <input type="text" class="item-name" autocomplete="off" placeholder="Tên mẫu áo" value="${escapeHtml(item.name || '')}" required />
      <input type="text" class="item-variant" autocomplete="off" placeholder="Size / Màu" value="${escapeHtml(item.variant || '')}" />
      <input type="text" class="item-note" autocomplete="off" placeholder="Ghi chú" value="${escapeHtml(item.note || '')}" />
      <input type="number" class="item-price" autocomplete="off" min="0" step="1000" placeholder="Đơn giá" value="${displayPrice}" />
      <button type="button" class="btn btn-xs btn-danger-outline btn-remove-item" title="Xóa dòng">&times;</button>
    `;

    row.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('input', updateFormTotals);
    });

    row.querySelector('.btn-remove-item').addEventListener('click', () => {
      if (el.itemsContainer.children.length > 1) {
        row.remove();
        updateFormTotals();
      } else {
        showToast('Hóa đơn cần ít nhất 1 dòng sản phẩm.');
      }
    });

    el.itemsContainer.appendChild(row);
    if (autoFocus) {
      const nameInput = row.querySelector('.item-name');
      if (nameInput) nameInput.focus();
    }
  }

  function collectFormItems() {
    const rows = Array.from(el.itemsContainer.querySelectorAll('.item-row'));
    return rows.map((row) => ({
      name: row.querySelector('.item-name').value.trim(),
      variant: row.querySelector('.item-variant').value.trim(),
      note: row.querySelector('.item-note').value.trim(),
      quantity: 1,
      unitPrice: Number(row.querySelector('.item-price').value) || 0,
    }));
  }

  function getSelectedRadio(name) {
    const checked = el.invoiceForm.querySelector(`input[name="${name}"]:checked`);
    return checked ? checked.value : '';
  }

  function setSelectedRadio(name, value) {
    const target = el.invoiceForm.querySelector(`input[name="${name}"][value="${value}"]`);
    if (target) target.checked = true;
  }

  function updateReturnDateVisibility() {
    const orderType = getSelectedRadio('orderType');
    el.returnDateGroup.classList.toggle('hidden', orderType === 'sale');
  }

  function updatePickupAlertPreview() {
    const status = getSelectedRadio('status');
    const pickupDate = el.pickupDate.value;
    const alert = logic.getPickupAlert({ status, pickupDate }, state.today);

    el.pickupAlertPreview.className = 'alert-preview';
    if (status === 'picked_up') {
      el.pickupAlertPreview.classList.add('preview-green');
      el.pickupAlertPreview.textContent = '✓ Đã lấy — không cảnh báo';
      return;
    }
    if (!pickupDate) {
      el.pickupAlertPreview.textContent = 'Chọn ngày lấy để xem cảnh báo';
      return;
    }
    if (alert.level === 'red') {
      el.pickupAlertPreview.classList.add('preview-red');
      el.pickupAlertPreview.textContent = alert.label;
    } else if (alert.level === 'yellow') {
      el.pickupAlertPreview.classList.add('preview-yellow');
      el.pickupAlertPreview.textContent = alert.label;
    } else {
      el.pickupAlertPreview.textContent = alert.label;
    }
  }

  function updateFormTotals() {
    const items = collectFormItems();
    const paymentMode = getSelectedRadio('paymentMode');
    let paidVal = el.paidAmount.value;

    const totals = logic.computeInvoiceTotals(items, paidVal, paymentMode);
    el.summaryTotal.textContent = logic.formatVND(totals.totalAmount);
    el.summaryPaid.textContent = logic.formatVND(totals.paidAmount);
    el.summaryRemaining.textContent = logic.formatVND(totals.remainingAmount);
    return totals;
  }

  function openCreateModal() {
    el.modalTitle.textContent = 'Ghi Hóa Đơn Áo Dài Mới';
    el.editingInvoiceId.value = '';
    el.formErrorBox.classList.add('hidden');
    el.invoiceForm.reset();

    setSelectedRadio('orderType', 'rent');
    setSelectedRadio('status', 'reserved');
    setSelectedRadio('paymentMode', 'deposit');

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 2);
    el.pickupDate.value = logic.toLocalDateString(tomorrow);
    el.returnDate.value = '';
    el.paidAmount.value = '0';
    el.paymentMethod.value = 'Tiền mặt';

    el.itemsContainer.innerHTML = '';
    createItemRow({ quantity: 1 });

    updateReturnDateVisibility();
    updatePickupAlertPreview();
    updateFormTotals();
    el.invoiceModal.classList.remove('hidden');
    el.customerName.focus();
  }

  function openEditModal(invoice) {
    el.modalTitle.textContent = `Chỉnh Sửa Hóa Đơn ${invoice.code}`;
    el.editingInvoiceId.value = invoice.id;
    el.formErrorBox.classList.add('hidden');

    setSelectedRadio('orderType', invoice.orderType || 'rent');
    setSelectedRadio('status', invoice.status || 'reserved');
    setSelectedRadio('paymentMode', invoice.paymentMode || 'deposit');

    el.customerName.value = invoice.customerName || '';
    el.customerPhone.value = invoice.customerPhone || '';
    el.pickupDate.value = invoice.pickupDate || state.today;
    el.returnDate.value = invoice.returnDate || '';
    el.paidAmount.value = Number(invoice.paidAmount) || 0;
    el.paymentMethod.value = invoice.paymentMethod || 'Tiền mặt';
    el.invoiceNote.value = invoice.note || '';

    el.itemsContainer.innerHTML = '';
    const items = Array.isArray(invoice.items) && invoice.items.length > 0 ? invoice.items : [{ quantity: 1 }];
    items.forEach((item) => createItemRow(item));

    updateReturnDateVisibility();
    updatePickupAlertPreview();
    updateFormTotals();
    el.invoiceModal.classList.remove('hidden');
  }

  function closeModal(modalId) {
    document.getElementById(modalId).classList.add('hidden');
  }

  // --- Print Receipt ---

  function openPrintModal(inv) {
    const typeLabel = inv.orderType === 'sale' ? 'Bán áo dài' : 'Cho thuê áo dài';
    const statusLabel = inv.status === 'picked_up' ? 'Đã lấy' : 'Đặt trước';
    const rowsHtml = (inv.items || [])
      .map(
        (item, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(item.name)}${item.variant ? ` <small>(${escapeHtml(item.variant)})</small>` : ''}</td>
        <td>${escapeHtml(item.note || '—')}</td>
        <td class="num">${logic.formatVND(item.lineTotal)}</td>
      </tr>
    `
      )
      .join('');

    el.printReceiptArea.innerHTML = `
      <div class="receipt-header">
        <h3>TIỆM ÁO DÀI THƯƠNG VŨ — PHIẾU HÓA ĐƠN</h3>
        <div>Mã đơn: <strong>${escapeHtml(inv.code)}</strong> • Hình thức: <strong>${typeLabel}</strong></div>
      </div>

      <div class="receipt-meta-grid">
        <div><strong>Khách hàng:</strong> ${escapeHtml(inv.customerName)}</div>
        <div><strong>Điện thoại:</strong> ${escapeHtml(inv.customerPhone || '—')}</div>
        <div><strong>Ngày lấy:</strong> ${logic.formatDateVN(inv.pickupDate)}</div>
        <div><strong>Trạng thái:</strong> ${statusLabel}</div>
        ${inv.orderType === 'rent' && inv.returnDate ? `<div><strong>Ngày trả dự kiến:</strong> ${logic.formatDateVN(inv.returnDate)}</div>` : ''}
        ${inv.orderType === 'rent' ? `<div><strong>Tình trạng trả áo:</strong> ${inv.returned ? 'Đã trả áo' : 'Chưa trả'}</div>` : ''}
        <div><strong>Thanh toán:</strong> ${escapeHtml(inv.paymentMethod || 'Tiền mặt')}</div>
      </div>

      <table class="receipt-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Mẫu áo dài / Phụ kiện</th>
            <th>Ghi chú</th>
            <th class="num">Thành tiền</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      ${inv.note ? `<p><strong>Ghi chú:</strong> ${escapeHtml(inv.note)}</p>` : ''}

      <div class="receipt-totals">
        <div><span>Tổng cộng:</span><strong>${logic.formatVND(inv.totalAmount)}</strong></div>
        <div><span>Đã thanh toán / Đặt cọc:</span><strong>${logic.formatVND(inv.paidAmount)}</strong></div>
        <div><span>Còn lại phải thu:</span><strong>${logic.formatVND(inv.remainingAmount)}</strong></div>
      </div>
    `;
    el.printModal.classList.remove('hidden');
  }

  // --- Event Wiring ---

  document.getElementById('btnNewInvoice').addEventListener('click', openCreateModal);
  document.getElementById('btnAddItem').addEventListener('click', () => createItemRow({}, { autoFocus: true }));
  document.getElementById('btnDoPrint').addEventListener('click', () => window.print());

  document.getElementById('btnResetFilter').addEventListener('click', () => {
    state.filter = 'all';
    state.search = '';
    el.searchInput.value = '';
    render();
  });

  document.getElementById('btnLoadDemo').addEventListener('click', seedSampleData);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setFilter(btn.dataset.filter));
  });

  el.searchInput.addEventListener('input', (e) => {
    state.search = e.target.value;
    render();
  });

  el.sortSelect.addEventListener('change', (e) => {
    state.sort = e.target.value;
    render();
  });

  el.invoiceForm.querySelectorAll('input[name="orderType"]').forEach((radio) => {
    radio.addEventListener('change', updateReturnDateVisibility);
  });

  el.invoiceForm.querySelectorAll('input[name="status"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      updateReturnDateVisibility();
      updatePickupAlertPreview();
    });
  });

  el.pickupDate.addEventListener('change', updatePickupAlertPreview);

  el.invoiceForm.querySelectorAll('input[name="paymentMode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.value === 'full' && radio.checked) {
        const currentTotals = logic.computeInvoiceTotals(collectFormItems(), 0, 'deposit');
        el.paidAmount.value = currentTotals.totalAmount;
      }
      updateFormTotals();
    });
  });

  el.paidAmount.addEventListener('input', () => {
    const currentTotals = logic.computeInvoiceTotals(collectFormItems(), 0, 'deposit');
    const paid = Number(el.paidAmount.value) || 0;
    if (currentTotals.totalAmount > 0 && paid >= currentTotals.totalAmount) {
      setSelectedRadio('paymentMode', 'full');
    } else {
      setSelectedRadio('paymentMode', 'deposit');
    }
    updateFormTotals();
  });

  document.querySelectorAll('[data-quick-pay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ratio = Number(btn.dataset.quickPay);
      const totals = logic.computeInvoiceTotals(collectFormItems(), 0, 'deposit');
      const suggested = Math.round(totals.totalAmount * ratio);
      el.paidAmount.value = suggested;
      setSelectedRadio('paymentMode', ratio >= 1 ? 'full' : 'deposit');
      updateFormTotals();
    });
  });

  el.invoiceForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    el.formErrorBox.classList.add('hidden');

    const editingId = el.editingInvoiceId.value;
    const existingInv = editingId ? state.invoices.find((i) => i.id === editingId) : null;
    const orderType = getSelectedRadio('orderType');
    const status = getSelectedRadio('status');
    const returned =
      orderType === 'rent' && status === 'picked_up' && Boolean(existingInv && existingInv.returned);

    const payload = {
      orderType,
      status,
      customerName: el.customerName.value.trim(),
      customerPhone: el.customerPhone.value.trim(),
      pickupDate: el.pickupDate.value,
      returnDate: el.returnDate.value,
      returned,
      items: collectFormItems(),
      paymentMode: getSelectedRadio('paymentMode'),
      paidAmount: Number(el.paidAmount.value) || 0,
      paymentMethod: el.paymentMethod.value,
      note: el.invoiceNote.value.trim(),
    };

    const validation = logic.validateInvoicePayload(payload);
    if (!validation.valid) {
      el.formErrorBox.textContent = validation.errors.join(' ');
      el.formErrorBox.classList.remove('hidden');
      return;
    }

    try {
      if (editingId) {
        await updateInvoice(editingId, payload);
        showToast('Đã cập nhật hóa đơn.');
      } else {
        await createInvoice(payload);
        showToast('Đã lưu hóa đơn mới.');
      }
      closeModal('invoiceModal');
      render();
    } catch (err) {
      el.formErrorBox.textContent = err.message;
      el.formErrorBox.classList.remove('hidden');
    }
  });

  // Invoice card actions via event delegation
  el.invoiceContainer.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    const inv = state.invoices.find((i) => i.id === id);
    if (!inv) return;

    if (action === 'edit') {
      openEditModal(inv);
      return;
    }

    if (action === 'print') {
      openPrintModal(inv);
      return;
    }

    if (action === 'delete') {
      const ok = window.confirm(`Bạn có chắc muốn xóa hóa đơn ${inv.code} của khách "${inv.customerName}"?`);
      if (!ok) return;
      try {
        await deleteInvoice(id);
        render();
        showToast(`Đã xóa hóa đơn ${inv.code}.`);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    if (action === 'revert-reserved') {
      try {
        await updateInvoice(id, { status: 'reserved', returned: false });
        render();
        showToast(`Đã chuyển ${inv.code} về trạng thái Đặt trước.`);
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    if (action === 'mark-picked') {
      if ((inv.remainingAmount || 0) > 0) {
        state.pendingPickupId = id;
        el.pickupModalBody.innerHTML = `
          <p>Khách hàng <strong>${escapeHtml(inv.customerName)}</strong> (đơn <strong>${escapeHtml(inv.code)}</strong>) đã thanh toán / cọc trước <strong>${logic.formatVND(inv.paidAmount)}</strong>.</p>
          <p>Số tiền còn thiếu: <strong class="text-crimson">${logic.formatVND(inv.remainingAmount)}</strong>.</p>
          <p>Bạn có muốn đánh dấu đã thu đủ số tiền còn lại khi giao áo không?</p>
        `;
        el.pickupModal.classList.remove('hidden');
      } else {
        try {
          await updateInvoice(id, { status: 'picked_up' });
          render();
          showToast(`Đơn ${inv.code} đã chuyển sang Đã lấy.`);
        } catch (err) {
          showToast(err.message);
        }
      }
    }
  });

  el.invoiceContainer.addEventListener('change', async (e) => {
    const chk = e.target.closest('input[data-action="toggle-returned"]');
    if (!chk) return;
    const id = chk.dataset.id;
    const inv = state.invoices.find((i) => i.id === id);
    if (!inv) return;

    const returned = chk.checked;
    try {
      await updateInvoice(id, {
        returned,
        status: returned ? 'picked_up' : inv.status,
      });
      render();
      showToast(
        returned
          ? `Đơn ${inv.code}: Đã trả áo và lưu vào mục Lịch sử.`
          : `Đơn ${inv.code}: Đã chuyển về danh sách Chưa trả.`
      );
    } catch (err) {
      chk.checked = !returned;
      showToast(err.message);
    }
  });

  el.btnPickupAndPayAll.addEventListener('click', async () => {
    const id = state.pendingPickupId;
    const inv = state.invoices.find((i) => i.id === id);
    if (!inv) return;
    try {
      await updateInvoice(id, {
        status: 'picked_up',
        paymentMode: 'full',
        paidAmount: inv.totalAmount,
      });
      closeModal('pickupModal');
      render();
      showToast(`Đơn ${inv.code}: Đã lấy & thu đủ tiền!`);
    } catch (err) {
      showToast(err.message);
    }
  });

  el.btnPickupOnly.addEventListener('click', async () => {
    const id = state.pendingPickupId;
    const inv = state.invoices.find((i) => i.id === id);
    if (!inv) return;
    try {
      await updateInvoice(id, { status: 'picked_up' });
      closeModal('pickupModal');
      render();
      showToast(`Đơn ${inv.code}: Đã đánh dấu Đã lấy.`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Export & Import JSON backup
  document.getElementById('btnExport').addEventListener('click', () => {
    const blob = new Blob(
      [JSON.stringify({ exportedAt: new Date().toISOString(), invoices: state.invoices }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ao-dai-hoa-don-${state.today}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Đã tải file sao lưu JSON.');
  });

  document.getElementById('inputImport').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const invoices = Array.isArray(parsed) ? parsed : parsed.invoices;
      if (!Array.isArray(invoices)) {
        throw new Error('File không đúng định dạng sao lưu.');
      }
      if (state.storageMode === 'api') {
        const res = await apiRequest('/api/invoices/import', {
          method: 'POST',
          body: JSON.stringify({ invoices }),
        });
        state.invoices = res.invoices || [];
      } else if (state.storageMode === 'supabase') {
        const normalized = [];
        for (const item of invoices) {
          normalized.push(buildClientInvoiceRecord(item, item.id ? item : null));
        }
        await supabaseStore.replaceAllInvoices(normalized);
        state.invoices = normalized;
      } else {
        state.invoices = invoices;
        saveToLocalStorage(state.invoices);
      }
      render();
      showToast(`Đã khôi phục ${state.invoices.length} hóa đơn.`);
    } catch (err) {
      showToast(`Lỗi khôi phục: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  });

  // Legend Info & Bell Notification events
  el.btnLegendInfo.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = el.legendPanel.classList.contains('hidden');
    el.legendPanel.classList.toggle('hidden', !isHidden);
    el.btnLegendInfo.setAttribute('aria-expanded', String(isHidden));
    if (isHidden) {
      el.notifPanel.classList.add('hidden');
      el.btnBell.setAttribute('aria-expanded', 'false');
    }
  });

  el.btnBell.addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = el.notifPanel.classList.contains('hidden');
    el.notifPanel.classList.toggle('hidden', !isHidden);
    el.btnBell.setAttribute('aria-expanded', String(isHidden));
    if (isHidden) {
      el.legendPanel.classList.add('hidden');
      el.btnLegendInfo.setAttribute('aria-expanded', 'false');
    }
    if (isHidden && state.soundEnabled && getUrgentAlertItems().length > 0 && !state.hasRungForSession) {
      const hasRed = getUrgentAlertItems().some((x) => x.alert.level === 'red');
      playNotificationBell(hasRed ? 'red' : 'yellow');
      state.hasRungForSession = true;
    }
  });

  document.addEventListener('click', (e) => {
    if (!el.notifPanel.classList.contains('hidden') && !e.target.closest('.notification-wrapper')) {
      el.notifPanel.classList.add('hidden');
      el.btnBell.setAttribute('aria-expanded', 'false');
    }
    if (!el.legendPanel.classList.contains('hidden') && !e.target.closest('.legend-wrapper')) {
      el.legendPanel.classList.add('hidden');
      el.btnLegendInfo.setAttribute('aria-expanded', 'false');
    }
  });

  el.chkSoundEnabled.addEventListener('change', (e) => {
    state.soundEnabled = e.target.checked;
    localStorage.setItem(SOUND_PREF_KEY, String(state.soundEnabled));
    if (state.soundEnabled) {
      playNotificationBell('yellow', true);
      showToast('Đã bật âm thanh chuông nhắc nhở.');
    } else {
      showToast('Đã tắt âm thanh chuông.');
    }
  });

  el.btnTestBell.addEventListener('click', () => {
    playNotificationBell('red', true);
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Tiệm Áo Dài Thương Vũ — Kiểm tra chuông', {
        body: 'Chuông và thông báo lịch lấy áo dài đang hoạt động tốt!',
      });
    }
    showToast('Đang phát chuông thử nghiệm!');
  });

  el.btnEnableDesktopNotif.addEventListener('click', async () => {
    if (!('Notification' in window)) return;
    const result = await Notification.requestPermission();
    updateDesktopNotifUI();
    if (result === 'granted') {
      playNotificationBell('yellow', true);
      new Notification('Tiệm Áo Dài Thương Vũ', {
        body: 'Đã bật thông báo tự động khi có đơn sắp đến hạn lấy!',
      });
      showToast('Đã bật thông báo trên màn hình.');
    } else {
      showToast('Bạn chưa cấp quyền thông báo cho trình duyệt.');
    }
  });

  el.notifList.addEventListener('click', (e) => {
    const item = e.target.closest('button[data-notif-code]');
    if (!item) return;
    const code = item.dataset.notifCode;
    state.filter = 'alerts';
    state.search = code;
    el.searchInput.value = code;
    el.notifPanel.classList.add('hidden');
    el.btnBell.setAttribute('aria-expanded', 'false');
    render();
  });

  async function syncFromServer({ showSuccessToast = false } = {}) {
    if (state.storageMode === 'local' || window.location.protocol === 'file:') return;
    try {
      if (state.storageMode === 'supabase') {
        if (!supabaseStore || !supabaseStore.isAuthenticated()) return;
        state.invoices = await supabaseStore.listInvoices();
        state.today = logic.toLocalDateString(new Date());
        render();
      } else {
        const data = await apiRequest('/api/invoices');
        state.invoices = Array.isArray(data.invoices) ? data.invoices : [];
        state.today = data.today || logic.toLocalDateString(new Date());
        render();
      }
      if (showSuccessToast) {
        showToast('Đã đồng bộ dữ liệu mới nhất.');
      }
    } catch (err) {
      handleSupabaseError(err);
      if (showSuccessToast) {
        showToast('Không thể kết nối máy chủ để đồng bộ.');
      }
    }
  }

  function hasOpenModal() {
    return (
      !el.invoiceModal.classList.contains('hidden') ||
      !el.pickupModal.classList.contains('hidden') ||
      !el.printModal.classList.contains('hidden') ||
      !el.authModal.classList.contains('hidden')
    );
  }

  el.authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!supabaseStore) return;
    el.authErrorBox.classList.add('hidden');
    el.btnAuthSubmit.disabled = true;
    el.btnAuthSubmit.textContent = 'Đang đăng nhập...';

    try {
      await supabaseStore.signIn(el.authUsername.value, el.authPassword.value);
      el.authPassword.value = '';
      await loadSupabaseInvoices();
      showToast('Đăng nhập thành công!');
    } catch (err) {
      el.authErrorBox.textContent = err.message || 'Đăng nhập thất bại.';
      el.authErrorBox.classList.remove('hidden');
    } finally {
      el.btnAuthSubmit.disabled = false;
      el.btnAuthSubmit.textContent = 'Đăng nhập';
    }
  });

  el.btnSignOut.addEventListener('click', async () => {
    if (!supabaseStore) return;
    await supabaseStore.signOut();
    state.invoices = [];
    state.filter = 'all';
    updateStorageBadge();
    render();
    showAuthModal();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !hasOpenModal()) {
      syncFromServer();
    }
  });

  // Periodic check for date change & multi-device background sync
  setInterval(() => {
    const currentToday = logic.toLocalDateString(new Date());
    if (currentToday !== state.today) {
      state.today = currentToday;
      state.hasRungForSession = false;
      render();
    }
    if (document.visibilityState === 'visible' && !hasOpenModal()) {
      syncFromServer();
    }
  }, 30000);

  // Initialize
  fetchInvoices();
})();
