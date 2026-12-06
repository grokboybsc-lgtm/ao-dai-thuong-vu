const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const logic = require('../public/shared/invoiceLogic');
const { createRequestHandler } = require('../server');

async function invokeHandler(handler, method, url, body) {
  const payload = body !== undefined ? JSON.stringify(body) : null;
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost' };

  return new Promise((resolve, reject) => {
    let statusCode = 200;
    const chunks = [];
    const res = {
      writeHead(code) {
        statusCode = code;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = text;
        }
        resolve({ status: statusCode, data: json });
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test('getPickupAlert triggers yellow 2 days before and red 1 day before (or due/overdue)', () => {
  const ref = '2026-12-06';

  // 3 days before -> no alert
  assert.equal(
    logic.getPickupAlert({ status: 'reserved', pickupDate: '2026-12-09' }, ref).level,
    'none'
  );

  // 2 days before -> YELLOW alert
  const twoDays = logic.getPickupAlert({ status: 'reserved', pickupDate: '2026-12-08' }, ref);
  assert.equal(twoDays.level, 'yellow');
  assert.equal(twoDays.daysUntil, 2);
  assert.equal(twoDays.label, 'Cảnh báo: còn 2 ngày');

  // 1 day before -> RED alert
  const oneDay = logic.getPickupAlert({ status: 'reserved', pickupDate: '2026-12-07' }, ref);
  assert.equal(oneDay.level, 'red');
  assert.equal(oneDay.daysUntil, 1);
  assert.equal(oneDay.label, 'Cảnh báo: còn 1 ngày');

  // Today -> RED alert
  const today = logic.getPickupAlert({ status: 'reserved', pickupDate: '2026-12-06' }, ref);
  assert.equal(today.level, 'red');
  assert.equal(today.daysUntil, 0);

  // Overdue -> RED alert
  const overdue = logic.getPickupAlert({ status: 'reserved', pickupDate: '2026-12-04' }, ref);
  assert.equal(overdue.level, 'red');
  assert.equal(overdue.daysUntil, -2);

  // Already picked up -> NO alert regardless of date
  assert.equal(
    logic.getPickupAlert({ status: 'picked_up', pickupDate: '2026-12-07' }, ref).level,
    'none'
  );
  assert.equal(
    logic.getPickupAlert({ status: 'picked_up', pickupDate: '2026-12-04' }, ref).level,
    'none'
  );
});

test('summarizeRentalHistory calculates count and total rental amount for returned rentals and date ranges', () => {
  const sampleHistory = [
    { orderType: 'rent', status: 'picked_up', returned: true, returnedAt: '2026-12-01', totalAmount: 650000, paidAmount: 650000, remainingAmount: 0 },
    { orderType: 'rent', status: 'picked_up', returned: true, returnedAt: '2026-12-05', totalAmount: 500000, paidAmount: 300000, remainingAmount: 200000 },
    { orderType: 'rent', status: 'picked_up', returned: true, returnedAt: '2026-12-10', totalAmount: 400000, paidAmount: 400000, remainingAmount: 0 },
    // Picked up (currently rented) but NOT returned yet -> must NOT enter history
    { orderType: 'rent', status: 'picked_up', returned: false, totalAmount: 900000, paidAmount: 400000, remainingAmount: 500000 },
    { orderType: 'sale', status: 'picked_up', returned: false, totalAmount: 2200000, paidAmount: 2200000, remainingAmount: 0 },
  ];

  const allResult = logic.summarizeRentalHistory(sampleHistory);
  assert.equal(allResult.count, 3);
  assert.equal(allResult.totalRentalAmount, 1550000);
  assert.equal(allResult.totalPaidAmount, 1350000);
  assert.equal(allResult.totalRemainingAmount, 200000);

  const rangeResult = logic.summarizeRentalHistory(sampleHistory, {
    fromDate: '2026-12-01',
    toDate: '2026-12-06',
  });
  assert.equal(rangeResult.count, 2);
  assert.equal(rangeResult.totalRentalAmount, 1150000);
  assert.equal(rangeResult.totalPaidAmount, 950000);
  assert.equal(rangeResult.totalRemainingAmount, 200000);

  const singleDay = logic.summarizeRentalHistory(sampleHistory, {
    fromDate: '2026-12-10',
    toDate: '2026-12-10',
  });
  assert.equal(singleDay.count, 1);
  assert.equal(singleDay.totalRentalAmount, 400000);
});

test('computeInvoiceTotals calculates deposit, full payment, and remaining balance accurately', () => {
  const items = [
    { name: 'Áo dài gấm đỏ', variant: 'Size M', note: 'Bóp eo 2cm', quantity: 2, unitPrice: 500000 },
    { name: 'Mấn đội đầu', variant: 'Đỏ', quantity: 1, unitPrice: 150000 },
  ];

  const depositResult = logic.computeInvoiceTotals(items, 400000, 'deposit');
  assert.equal(depositResult.items[0].note, 'Bóp eo 2cm');
  assert.equal(depositResult.totalAmount, 1150000);
  assert.equal(depositResult.paidAmount, 400000);
  assert.equal(depositResult.remainingAmount, 750000);
  assert.equal(depositResult.paymentMode, 'deposit');

  const fullResult = logic.computeInvoiceTotals(items, 1150000, 'full');
  assert.equal(fullResult.totalAmount, 1150000);
  assert.equal(fullResult.paidAmount, 1150000);
  assert.equal(fullResult.remainingAmount, 0);
  assert.equal(fullResult.paymentMode, 'full');

  // Caps overpayment to totalAmount
  const capped = logic.computeInvoiceTotals(items, 2000000, 'deposit');
  assert.equal(capped.paidAmount, 1150000);
  assert.equal(capped.remainingAmount, 0);
});

test('validateInvoicePayload rejects missing required fields and accepts valid invoices', () => {
  const invalid = logic.validateInvoicePayload({
    customerName: '',
    items: [],
    pickupDate: 'not-a-date',
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 2);

  const valid = logic.validateInvoicePayload({
    orderType: 'rent',
    status: 'reserved',
    customerName: 'Nguyễn Thị Hoa',
    items: [{ name: 'Áo dài lụa trắng', quantity: 1, unitPrice: 300000 }],
    pickupDate: '2026-12-08',
  });
  assert.equal(valid.valid, true);
});

test('HTTP API supports create, list, update status to picked_up, and delete', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ao-dai-test-'));
  const dataFile = path.join(tempDir, 'invoices.json');
  const handler = createRequestHandler({ dataFile, seedIfMissing: false });

  try {
    // 1. Initial list is empty
    const list1 = await invokeHandler(handler, 'GET', '/api/invoices');
    assert.equal(list1.status, 200);
    assert.deepEqual(list1.data.invoices, []);

    // 2. Create invoice
    const createRes = await invokeHandler(handler, 'POST', '/api/invoices', {
      orderType: 'rent',
      status: 'reserved',
      customerName: 'Lê Thảo Vy',
      customerPhone: '0909111222',
      items: [{ name: 'Áo dài cưới ren trắng', variant: 'Size S', quantity: 1, unitPrice: 1500000 }],
      paymentMode: 'deposit',
      paidAmount: 500000,
      pickupDate: '2026-12-07',
      returnDate: '2026-12-10',
    });
    assert.equal(createRes.status, 201);
    const { invoice: created } = createRes.data;
    assert.equal(created.code, 'AD-001');
    assert.equal(created.totalAmount, 1500000);
    assert.equal(created.remainingAmount, 1000000);
    assert.equal(created.status, 'reserved');
    assert.equal(created.returned, false);

    // 3. Update status to picked_up, full payment, and mark returned
    const putRes = await invokeHandler(handler, 'PUT', `/api/invoices/${created.id}`, {
      status: 'picked_up',
      paymentMode: 'full',
      paidAmount: 1500000,
      returned: true,
    });
    assert.equal(putRes.status, 200);
    const { invoice: updated } = putRes.data;
    assert.equal(updated.status, 'picked_up');
    assert.equal(updated.remainingAmount, 0);
    assert.equal(updated.returned, true);

    // 4. Static index.html serves cleanly
    const indexRes = await invokeHandler(handler, 'GET', '/');
    assert.equal(indexRes.status, 200);
    assert.match(String(indexRes.data), /Tiệm Áo Dài Thương Vũ/);

    // 5. Delete invoice
    const delRes = await invokeHandler(handler, 'DELETE', `/api/invoices/${created.id}`);
    assert.equal(delRes.status, 200);

    const list2 = await invokeHandler(handler, 'GET', '/api/invoices');
    assert.equal(list2.data.invoices.length, 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Netlify Function API syncs invoices via Netlify Blobs store across requests', async () => {
  const { createNetlifyApiHandler } = await import('../netlify/functions/api.mjs');

  const blobMemory = new Map();
  const mockStore = {
    async get(key) {
      return blobMemory.has(key) ? JSON.parse(blobMemory.get(key)) : null;
    },
    async setJSON(key, value) {
      blobMemory.set(key, JSON.stringify(value));
    },
  };

  const apiHandler = createNetlifyApiHandler(() => mockStore);

  // 1. First request seeds sample data into Blobs
  const initRes = await apiHandler(new Request('https://shop.netlify.app/api/invoices'));
  assert.equal(initRes.status, 200);
  const initData = await initRes.json();
  assert.equal(initData.invoices.length, 4);

  // 2. Device A creates a new invoice
  const postRes = await apiHandler(
    new Request('https://shop.netlify.app/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderType: 'sale',
        status: 'reserved',
        customerName: 'Đặng Bảo Ngọc',
        items: [{ name: 'Áo dài gấm vàng', quantity: 1, unitPrice: 1200000 }],
        paymentMode: 'deposit',
        paidAmount: 500000,
        pickupDate: '2026-12-08',
      }),
    })
  );
  assert.equal(postRes.status, 201);
  const { invoice: created } = await postRes.json();
  assert.equal(created.code, 'AD-005');

  // 3. Device B reads list and immediately sees Device A's invoice
  const syncRes = await apiHandler(new Request('https://shop.netlify.app/api/invoices'));
  const syncData = await syncRes.json();
  assert.equal(syncData.invoices.length, 5);
  assert.equal(syncData.invoices[0].customerName, 'Đặng Bảo Ngọc');
});

test('Supabase store normalizes username, signs in, refreshes expired token, and syncs invoices', async () => {
  const { normalizeLoginEmail, canViewHistory, createSupabaseStore } = require('../public/supabaseStore');

  assert.equal(normalizeLoginEmail('aodaithuongvu', 'gmail.com'), 'aodaithuongvu@gmail.com');
  assert.equal(normalizeLoginEmail('shop@example.com', 'gmail.com'), 'shop@example.com');
  assert.equal(canViewHistory('nhanvien@gmail.com', ['nhanvien@gmail.com', 'quanly@gmail.com'], ['aodaithuongvu@gmail.com']), false);
  assert.equal(canViewHistory('quanly@gmail.com', ['nhanvien@gmail.com', 'quanly@gmail.com'], ['aodaithuongvu@gmail.com']), false);
  assert.equal(canViewHistory('NhanVien@gmail.com', ['nhanvien@gmail.com', 'quanly@gmail.com'], ['aodaithuongvu@gmail.com']), false);
  assert.equal(canViewHistory('other@gmail.com', ['nhanvien@gmail.com', 'quanly@gmail.com'], ['aodaithuongvu@gmail.com']), false);
  assert.equal(canViewHistory('aodaithuongvu@gmail.com', ['nhanvien@gmail.com', 'quanly@gmail.com'], ['aodaithuongvu@gmail.com']), true);

  const rows = [];
  let tokenVersion = 1;
  let forceExpiredOnce = true;

  const mockFetch = async (url, init = {}) => {
    if (url.includes('/auth/v1/token?grant_type=password')) {
      const body = JSON.parse(init.body);
      assert.equal(body.email, 'aodaithuongvu@thuongvu.vn');
      assert.equal(body.password, '123456');
      return new Response(
        JSON.stringify({
          access_token: 'tok_v1',
          refresh_token: 'ref_1',
          user: { email: body.email },
        }),
        { status: 200 }
      );
    }

    if (url.includes('/auth/v1/token?grant_type=refresh_token')) {
      tokenVersion = 2;
      return new Response(
        JSON.stringify({
          access_token: 'tok_v2',
          refresh_token: 'ref_2',
          user: { email: 'aodaithuongvu@thuongvu.vn' },
        }),
        { status: 200 }
      );
    }

    if (url.includes('/rest/v1/invoices')) {
      assert.equal(init.headers.apikey, 'sb_publishable_test');
      if (forceExpiredOnce && init.headers.Authorization === 'Bearer tok_v1') {
        forceExpiredOnce = false;
        return new Response(JSON.stringify({ message: 'JWT expired' }), { status: 401 });
      }
      assert.equal(init.headers.Authorization, `Bearer tok_v${tokenVersion}`);

      if (init.method === 'POST') {
        const body = JSON.parse(init.body);
        rows.unshift(body);
        return new Response('', { status: 201 });
      }
      if (init.method === 'GET') {
        return new Response(JSON.stringify(rows), { status: 200 });
      }
    }

    return new Response('Not found', { status: 404 });
  };

  const store = createSupabaseStore({
    supabaseUrl: 'https://example.supabase.co',
    supabaseKey: 'sb_publishable_test',
    defaultEmailDomain: 'thuongvu.vn',
    fetchFn: mockFetch,
  });

  await store.signIn('aodaithuongvu', '123456');
  assert.equal(store.isAuthenticated(), true);

  await store.insertInvoice({ id: 'inv-1', code: 'AD-001', customerName: 'Lan', updatedAt: '2026-12-06T00:00:00Z' });
  const list = await store.listInvoices();
  assert.equal(list.length, 1);
  assert.equal(list[0].customerName, 'Lan');
  assert.equal(tokenVersion, 2);

  // Verify email is preserved from JWT / session even if refresh response omits user object
  const jwtPayload = Buffer.from(JSON.stringify({ email: 'aodaithuongvu@gmail.com' })).toString('base64url');
  const store2 = createSupabaseStore({
    supabaseUrl: 'https://example.supabase.co',
    supabaseKey: 'sb_publishable_test',
    defaultEmailDomain: 'gmail.com',
    allowedHistoryEmails: ['aodaithuongvu@gmail.com'],
    restrictedHistoryEmails: ['nhanvien@gmail.com', 'quanly@gmail.com'],
    fetchFn: async (url) => {
      if (url.includes('/auth/v1/token?grant_type=password')) {
        return new Response(
          JSON.stringify({ access_token: `hdr.${jwtPayload}.sig`, refresh_token: 'r1' }),
          { status: 200 }
        );
      }
      return new Response('[]', { status: 200 });
    },
  });
  await store2.signIn('aodaithuongvu@gmail.com', '123456');
  assert.equal(store2.canCurrentUserViewHistory(), true);
});
