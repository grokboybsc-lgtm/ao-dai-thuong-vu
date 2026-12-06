import { getStore } from '@netlify/blobs';
import invoiceService from '../../lib/invoiceService.js';

const STORE_NAME = 'ao-dai-thuong-vu';
const BLOB_KEY = 'invoices';

export function createNetlifyApiHandler(
  storeFactory = () => getStore({ name: STORE_NAME, consistency: 'strong' })
) {
  return async (req) => {
    const url = new URL(req.url);
    const pathname = decodeURIComponent(url.pathname);
    const store = storeFactory();

    const storeAdapter = {
      async readInvoices() {
        const data = await store.get(BLOB_KEY, { type: 'json' });
        if (data === null || data === undefined) {
          return null;
        }
        return Array.isArray(data) ? data : [];
      },
      async writeInvoices(invoices) {
        await store.setJSON(BLOB_KEY, invoices);
      },
    };

    const result = await invoiceService.handleApiRequest({
      method: req.method,
      pathname,
      readBody: async () => {
        const text = await req.text();
        if (!text.trim()) return {};
        try {
          return JSON.parse(text);
        } catch {
          throw new Error('JSON không hợp lệ');
        }
      },
      storeAdapter,
      seedIfMissing: true,
    });

    if (!result) {
      return new Response('Not Found', { status: 404 });
    }

    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  };
}

export default createNetlifyApiHandler();

export const config = {
  path: '/api/*',
};
