const crypto = require('node:crypto');
const logic = require('../public/shared/invoiceLogic');

function getTodayVietnamDate() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return logic.toLocalDateString(new Date());
  }
}

function offsetVietnamDate(daysOffset) {
  const todayStr = getTodayVietnamDate();
  const [y, m, d] = todayStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + daysOffset));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildSampleInvoices() {
  const nowIso = new Date().toISOString();
  const samples = [
    {
      id: crypto.randomUUID(),
      code: 'AD-001',
      orderType: logic.ORDER_TYPES.RENT,
      customerName: 'Nguyễn Minh Anh',
      customerPhone: '0912 345 678',
      note: 'Chỉnh nhẹ eo 2cm, kèm mấn đội đầu nhung đỏ',
      items: [
        { name: 'Áo dài gấm lụa Đỏ Son thêu hạc', variant: 'Size M - Đỏ', quantity: 1, unitPrice: 650000 },
        { name: 'Mấn đội đầu nhung thêu tay', variant: 'Đỏ', quantity: 1, unitPrice: 120000 },
      ],
      paymentMode: logic.PAYMENT_MODES.DEPOSIT,
      paidAmount: 300000,
      paymentMethod: 'Chuyển khoản',
      pickupDate: offsetVietnamDate(1),
      returnDate: offsetVietnamDate(4),
      status: logic.PICKUP_STATUS.RESERVED,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      code: 'AD-002',
      orderType: logic.ORDER_TYPES.SALE,
      customerName: 'Trần Thị Thu Hương',
      customerPhone: '0987 654 321',
      note: 'May đo theo số đo riêng, gói hộp quà tặng',
      items: [
        { name: 'Áo dài lụa tơ tằm Vàng Đồng cổ điển', variant: 'Size S - Vàng kem', quantity: 1, unitPrice: 1850000 },
      ],
      paymentMode: logic.PAYMENT_MODES.DEPOSIT,
      paidAmount: 900000,
      paymentMethod: 'Tiền mặt',
      pickupDate: offsetVietnamDate(2),
      returnDate: '',
      status: logic.PICKUP_STATUS.RESERVED,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      code: 'AD-003',
      orderType: logic.ORDER_TYPES.RENT,
      customerName: 'Lê Ngọc Mai',
      customerPhone: '0903 222 456',
      note: 'Chụp ảnh kỷ yếu nhóm',
      items: [
        { name: 'Áo dài trắng học sinh lụa Nhật', variant: 'Size M - Trắng', quantity: 2, unitPrice: 250000 },
      ],
      paymentMode: logic.PAYMENT_MODES.FULL,
      paidAmount: 500000,
      paymentMethod: 'Chuyển khoản',
      pickupDate: offsetVietnamDate(0),
      returnDate: offsetVietnamDate(2),
      status: logic.PICKUP_STATUS.RESERVED,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
    {
      id: crypto.randomUUID(),
      code: 'AD-004',
      orderType: logic.ORDER_TYPES.SALE,
      customerName: 'Phạm Khánh Linh',
      customerPhone: '0938 888 119',
      note: 'Đã nhận áo và kiểm tra vừa vặn',
      items: [
        { name: 'Áo dài nhung xanh ngọc đính ngọc trai', variant: 'Size L - Xanh ngọc', quantity: 1, unitPrice: 2200000 },
      ],
      paymentMode: logic.PAYMENT_MODES.FULL,
      paidAmount: 2200000,
      paymentMethod: 'Chuyển khoản',
      pickupDate: offsetVietnamDate(-1),
      returnDate: '',
      status: logic.PICKUP_STATUS.PICKED_UP,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];

  return samples.map((inv) => {
    const totals = logic.computeInvoiceTotals(inv.items, inv.paidAmount, inv.paymentMode);
    return {
      ...inv,
      ...totals,
    };
  });
}

function generateNextCode(existingInvoices) {
  let maxNum = 0;
  for (const inv of existingInvoices) {
    const match = /^AD-(\d+)$/.exec(String(inv.code || ''));
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `AD-${String(maxNum + 1).padStart(3, '0')}`;
}

function normalizeInvoiceRecord(payload, existing, allInvoices) {
  const nowIso = new Date().toISOString();
  const paymentMode =
    payload.paymentMode === logic.PAYMENT_MODES.FULL
      ? logic.PAYMENT_MODES.FULL
      : logic.PAYMENT_MODES.DEPOSIT;

  const totals = logic.computeInvoiceTotals(
    payload.items,
    payload.paidAmount,
    paymentMode
  );

  const orderType =
    payload.orderType === logic.ORDER_TYPES.SALE
      ? logic.ORDER_TYPES.SALE
      : logic.ORDER_TYPES.RENT;

  const returned =
    orderType === logic.ORDER_TYPES.RENT && Boolean(payload.returned);

  const status =
    returned || payload.status === logic.PICKUP_STATUS.PICKED_UP
      ? logic.PICKUP_STATUS.PICKED_UP
      : logic.PICKUP_STATUS.RESERVED;

  return {
    id: existing ? existing.id : crypto.randomUUID(),
    code:
      String(payload.code || '').trim() ||
      (existing ? existing.code : generateNextCode(allInvoices)),
    orderType,
    customerName: String(payload.customerName || '').trim(),
    customerPhone: String(payload.customerPhone || '').trim(),
    note: String(payload.note || '').trim(),
    items: totals.items,
    totalAmount: totals.totalAmount,
    paidAmount: totals.paidAmount,
    remainingAmount: totals.remainingAmount,
    paymentMode: totals.paymentMode,
    paymentMethod: String(payload.paymentMethod || 'Tiền mặt').trim(),
    pickupDate: String(payload.pickupDate || '').trim(),
    returnDate:
      orderType === logic.ORDER_TYPES.RENT
        ? String(payload.returnDate || '').trim()
        : '',
    status,
    returned,
    returnedAt: returned
      ? (existing && existing.returnedAt) || nowIso
      : '',
    pickedUpAt:
      status === logic.PICKUP_STATUS.PICKED_UP
        ? (existing && existing.pickedUpAt) || nowIso
        : '',
    createdAt: existing ? existing.createdAt : nowIso,
    updatedAt: nowIso,
  };
}

async function loadInitializedInvoices(storeAdapter, seedIfMissing) {
  const existing = await storeAdapter.readInvoices();
  if (Array.isArray(existing)) {
    return existing;
  }
  const initial = seedIfMissing ? buildSampleInvoices() : [];
  await storeAdapter.writeInvoices(initial);
  return initial;
}

/**
 * Transport-agnostic API handler shared by local Node server.js and Netlify Functions.
 * Returns { status, body } or null if route is not an API route.
 */
async function handleApiRequest({ method, pathname, readBody, storeAdapter, seedIfMissing = true }) {
  if (pathname === '/api/health' && method === 'GET') {
    return {
      status: 200,
      body: { ok: true, today: getTodayVietnamDate() },
    };
  }

  if (pathname === '/api/invoices' && method === 'GET') {
    const invoices = await loadInitializedInvoices(storeAdapter, seedIfMissing);
    return {
      status: 200,
      body: {
        invoices,
        today: getTodayVietnamDate(),
      },
    };
  }

  if (pathname === '/api/invoices' && method === 'POST') {
    try {
      const body = await readBody();
      const validation = logic.validateInvoicePayload(body);
      if (!validation.valid) {
        return { status: 400, body: { errors: validation.errors } };
      }
      const invoices = await loadInitializedInvoices(storeAdapter, seedIfMissing);
      const created = normalizeInvoiceRecord(body, null, invoices);
      invoices.unshift(created);
      await storeAdapter.writeInvoices(invoices);
      return { status: 201, body: { invoice: created } };
    } catch (err) {
      return { status: 400, body: { errors: [err.message || 'Lỗi tạo hóa đơn'] } };
    }
  }

  if (pathname === '/api/invoices/import' && method === 'POST') {
    try {
      const body = await readBody();
      const list = Array.isArray(body.invoices) ? body.invoices : null;
      if (!list) {
        return {
          status: 400,
          body: { errors: ['File sao lưu phải chứa mảng invoices.'] },
        };
      }
      const normalized = [];
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        const v = logic.validateInvoicePayload(item);
        if (!v.valid) {
          return {
            status: 400,
            body: { errors: [`Dòng ${i + 1}: ${v.errors.join(' ')}`] },
          };
        }
        normalized.push(normalizeInvoiceRecord(item, item.id ? item : null, normalized));
      }
      await storeAdapter.writeInvoices(normalized);
      return { status: 200, body: { invoices: normalized } };
    } catch (err) {
      return { status: 400, body: { errors: [err.message || 'Lỗi khôi phục dữ liệu'] } };
    }
  }

  if (pathname === '/api/invoices/seed' && method === 'POST') {
    const seeded = buildSampleInvoices();
    await storeAdapter.writeInvoices(seeded);
    return { status: 200, body: { invoices: seeded } };
  }

  const idMatch = /^\/api\/invoices\/([^/]+)$/.exec(pathname);
  if (idMatch) {
    const targetId = idMatch[1];
    const invoices = await loadInitializedInvoices(storeAdapter, seedIfMissing);
    const idx = invoices.findIndex((inv) => inv.id === targetId);

    if (idx === -1) {
      return { status: 404, body: { errors: ['Không tìm thấy hóa đơn.'] } };
    }

    if (method === 'PUT') {
      try {
        const body = await readBody();
        const merged = {
          ...invoices[idx],
          ...body,
        };
        const validation = logic.validateInvoicePayload(merged);
        if (!validation.valid) {
          return { status: 400, body: { errors: validation.errors } };
        }
        const updated = normalizeInvoiceRecord(merged, invoices[idx], invoices);
        invoices[idx] = updated;
        await storeAdapter.writeInvoices(invoices);
        return { status: 200, body: { invoice: updated } };
      } catch (err) {
        return { status: 400, body: { errors: [err.message || 'Lỗi cập nhật hóa đơn'] } };
      }
    }

    if (method === 'DELETE') {
      const [removed] = invoices.splice(idx, 1);
      await storeAdapter.writeInvoices(invoices);
      return { status: 200, body: { deletedId: removed.id } };
    }
  }

  if (pathname.startsWith('/api/')) {
    return { status: 404, body: { errors: ['Không tìm thấy đường dẫn API.'] } };
  }

  return null;
}

module.exports = {
  getTodayVietnamDate,
  buildSampleInvoices,
  generateNextCode,
  normalizeInvoiceRecord,
  handleApiRequest,
};
