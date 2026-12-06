(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AoDaiLogic = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ORDER_TYPES = {
    RENT: 'rent',
    SALE: 'sale',
  };

  const PICKUP_STATUS = {
    RESERVED: 'reserved',
    PICKED_UP: 'picked_up',
  };

  const PAYMENT_MODES = {
    DEPOSIT: 'deposit',
    FULL: 'full',
  };

  const ALERT_LEVELS = {
    RED: 'red',
    YELLOW: 'yellow',
    NONE: 'none',
  };

  /**
   * Format a Date object into local YYYY-MM-DD without UTC timezone drift.
   */
  function toLocalDateString(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /**
   * Parse YYYY-MM-DD strictly as local midnight timestamp (in days since epoch)
   * using UTC date math on the calendar components to avoid DST hour issues.
   */
  function parseCalendarDayIndex(dateStr) {
    if (typeof dateStr !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utcMs = Date.UTC(year, month - 1, day);
    const check = new Date(utcMs);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }
    return Math.floor(utcMs / 86400000);
  }

  /**
   * Return signed difference in calendar days: pickupDate - referenceDate.
   * Positive = future, 0 = today, Negative = overdue.
   */
  function getDaysUntilPickup(pickupDateStr, referenceDateStr) {
    const pickupDay = parseCalendarDayIndex(pickupDateStr);
    const refStr = referenceDateStr || toLocalDateString(new Date());
    const refDay = parseCalendarDayIndex(refStr);
    if (pickupDay === null || refDay === null) return null;
    return pickupDay - refDay;
  }

  /**
   * Compute alert level for an invoice based on status and pickup date:
   * - Only active when status === 'reserved' (Đặt trước).
   * - diffDays === 2 -> 'yellow' (cảnh báo màu vàng trước 2 ngày)
   * - diffDays === 1 -> 'red' (cảnh báo màu đỏ trước 1 ngày)
   * - diffDays === 0 -> 'red' (hôm nay đến hạn lấy)
   * - diffDays < 0   -> 'red' (quá hạn lấy)
   * - diffDays > 2   -> 'none'
   */
  function getPickupAlert(invoice, referenceDateStr) {
    if (!invoice || invoice.status === PICKUP_STATUS.PICKED_UP) {
      return {
        level: ALERT_LEVELS.NONE,
        daysUntil: null,
        label: 'Đã lấy',
        detail: 'Khách đã nhận áo',
        priority: 99,
      };
    }

    const daysUntil = getDaysUntilPickup(invoice.pickupDate, referenceDateStr);
    if (daysUntil === null) {
      return {
        level: ALERT_LEVELS.NONE,
        daysUntil: null,
        label: 'Chưa rõ ngày lấy',
        detail: '',
        priority: 50,
      };
    }

    if (daysUntil < 0) {
      const overdue = Math.abs(daysUntil);
      return {
        level: ALERT_LEVELS.RED,
        daysUntil,
        label: `Quá hạn ${overdue} ngày`,
        detail: `Quá hạn lấy ${overdue} ngày (cần liên hệ khách)`,
        priority: 0,
      };
    }

    if (daysUntil === 0) {
      return {
        level: ALERT_LEVELS.RED,
        daysUntil: 0,
        label: 'Hôm nay lấy!',
        detail: 'Đến hạn lấy trong hôm nay',
        priority: 1,
      };
    }

    if (daysUntil === 1) {
      return {
        level: ALERT_LEVELS.RED,
        daysUntil: 1,
        label: 'Cảnh báo: còn 1 ngày',
        detail: 'Ngày mai đến hạn lấy áo',
        priority: 2,
      };
    }

    if (daysUntil === 2) {
      return {
        level: ALERT_LEVELS.YELLOW,
        daysUntil: 2,
        label: 'Cảnh báo: còn 2 ngày',
        detail: 'Còn 2 ngày nữa đến hạn lấy áo',
        priority: 3,
      };
    }

    return {
      level: ALERT_LEVELS.NONE,
      daysUntil,
      label: `Còn ${daysUntil} ngày`,
      detail: `Còn ${daysUntil} ngày tới ngày lấy`,
      priority: 10 + Math.min(daysUntil, 30),
    };
  }

  function sanitizeMoney(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.round(num);
  }

  function computeInvoiceTotals(items, paidAmountInput, paymentMode) {
    const normalizedItems = Array.isArray(items)
      ? items
          .map((item) => {
            const quantity = Math.max(1, Math.round(Number(item.quantity) || 1));
            const unitPrice = sanitizeMoney(item.unitPrice);
            return {
              name: String(item.name || '').trim(),
              variant: String(item.variant || '').trim(),
              note: String(item.note || '').trim(),
              quantity,
              unitPrice,
              lineTotal: quantity * unitPrice,
            };
          })
          .filter((item) => item.name.length > 0)
      : [];

    const totalAmount = normalizedItems.reduce((sum, item) => sum + item.lineTotal, 0);

    let paidAmount = sanitizeMoney(paidAmountInput);
    if (paymentMode === PAYMENT_MODES.FULL && (paidAmountInput === undefined || paidAmountInput === null || paidAmountInput === '')) {
      paidAmount = totalAmount;
    }
    if (paidAmount > totalAmount) {
      paidAmount = totalAmount;
    }

    const remainingAmount = Math.max(0, totalAmount - paidAmount);
    const resolvedPaymentMode =
      remainingAmount === 0 && totalAmount > 0 ? PAYMENT_MODES.FULL : paymentMode === PAYMENT_MODES.FULL && remainingAmount === 0 ? PAYMENT_MODES.FULL : PAYMENT_MODES.DEPOSIT;

    return {
      items: normalizedItems,
      totalAmount,
      paidAmount,
      remainingAmount,
      paymentMode: resolvedPaymentMode,
    };
  }

  function validateInvoicePayload(payload) {
    const errors = [];
    if (!payload || typeof payload !== 'object') {
      return { valid: false, errors: ['Dữ liệu hóa đơn không hợp lệ.'] };
    }

    const customerName = String(payload.customerName || '').trim();
    if (!customerName) {
      errors.push('Vui lòng nhập tên khách hàng.');
    }

    const items = Array.isArray(payload.items) ? payload.items : [];
    const validItems = items.filter((item) => item && String(item.name || '').trim().length > 0);
    if (validItems.length === 0) {
      errors.push('Vui lòng nhập ít nhất 1 mẫu áo dài.');
    }

    for (let i = 0; i < validItems.length; i += 1) {
      const qty = Number(validItems[i].quantity);
      const price = Number(validItems[i].unitPrice);
      if (!Number.isFinite(qty) || qty <= 0) {
        errors.push(`Số lượng ở dòng ${i + 1} phải lớn hơn 0.`);
      }
      if (!Number.isFinite(price) || price < 0) {
        errors.push(`Đơn giá ở dòng ${i + 1} không hợp lệ.`);
      }
    }

    if (!payload.pickupDate || parseCalendarDayIndex(payload.pickupDate) === null) {
      errors.push('Vui lòng chọn ngày lấy hợp lệ (YYYY-MM-DD).');
    }

    if (payload.returnDate && parseCalendarDayIndex(payload.returnDate) === null) {
      errors.push('Ngày trả dự kiến không hợp lệ.');
    }

    if (
      payload.orderType &&
      payload.orderType !== ORDER_TYPES.RENT &&
      payload.orderType !== ORDER_TYPES.SALE
    ) {
      errors.push('Loại hóa đơn phải là Cho thuê hoặc Bán.');
    }

    if (
      payload.status &&
      payload.status !== PICKUP_STATUS.RESERVED &&
      payload.status !== PICKUP_STATUS.PICKED_UP
    ) {
      errors.push('Trạng thái lấy hàng phải là Đặt trước hoặc Đã lấy.');
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  function formatVND(amount) {
    const num = Math.round(Number(amount) || 0);
    return `${num.toLocaleString('vi-VN')} đ`;
  }

  function formatDateVN(dateStr) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
    if (!match) return dateStr || '—';
    return `${match[3]}/${match[2]}/${match[1]}`;
  }

  function summarizeInvoices(invoices, referenceDateStr) {
    const list = Array.isArray(invoices) ? invoices : [];
    let totalCount = list.length;
    let reservedCount = 0;
    let pickedUpCount = 0;
    let redAlertCount = 0;
    let yellowAlertCount = 0;
    let totalRevenue = 0;
    let totalCollected = 0;
    let totalRemaining = 0;

    for (const inv of list) {
      const alert = getPickupAlert(inv, referenceDateStr);
      if (inv.status === PICKUP_STATUS.PICKED_UP) {
        pickedUpCount += 1;
      } else {
        reservedCount += 1;
        if (alert.level === ALERT_LEVELS.RED) redAlertCount += 1;
        if (alert.level === ALERT_LEVELS.YELLOW) yellowAlertCount += 1;
      }
      totalRevenue += sanitizeMoney(inv.totalAmount);
      totalCollected += sanitizeMoney(inv.paidAmount);
      totalRemaining += sanitizeMoney(inv.remainingAmount);
    }

    return {
      totalCount,
      reservedCount,
      pickedUpCount,
      redAlertCount,
      yellowAlertCount,
      totalRevenue,
      totalCollected,
      totalRemaining,
    };
  }

  function getHistoryDateString(inv) {
    if (!inv) return '';
    const candidate = inv.returnedAt || inv.updatedAt || inv.pickupDate || '';
    if (!candidate) return '';
    if (parseCalendarDayIndex(candidate) !== null) return candidate.trim();
    return toLocalDateString(new Date(candidate));
  }

  function isInvoiceInDateRange(dateStr, fromDate, toDate) {
    const from = String(fromDate || '').trim();
    const to = String(toDate || '').trim();
    if (!from && !to) return true;
    if (!dateStr) return false;
    if (from && dateStr < from) return false;
    if (to && dateStr > to) return false;
    return true;
  }

  function summarizeRentalHistory(invoices, range) {
    const fromDate = range && range.fromDate ? String(range.fromDate).trim() : '';
    const toDate = range && range.toDate ? String(range.toDate).trim() : '';

    const historyList = (Array.isArray(invoices) ? invoices : []).filter((inv) => {
      if (!inv || inv.orderType !== ORDER_TYPES.RENT || !inv.returned) return false;
      if (!fromDate && !toDate) return true;
      return isInvoiceInDateRange(getHistoryDateString(inv), fromDate, toDate);
    });
    let totalRentalAmount = 0;
    let totalPaidAmount = 0;
    let totalRemainingAmount = 0;

    for (const inv of historyList) {
      totalRentalAmount += sanitizeMoney(inv.totalAmount);
      totalPaidAmount += sanitizeMoney(inv.paidAmount);
      totalRemainingAmount += sanitizeMoney(inv.remainingAmount);
    }

    return {
      count: historyList.length,
      totalRentalAmount,
      totalPaidAmount,
      totalRemainingAmount,
    };
  }

  return {
    ORDER_TYPES,
    PICKUP_STATUS,
    PAYMENT_MODES,
    ALERT_LEVELS,
    toLocalDateString,
    parseCalendarDayIndex,
    getDaysUntilPickup,
    getPickupAlert,
    computeInvoiceTotals,
    validateInvoicePayload,
    formatVND,
    formatDateVN,
    summarizeInvoices,
    getHistoryDateString,
    isInvoiceInDateRange,
    summarizeRentalHistory,
  };
});
