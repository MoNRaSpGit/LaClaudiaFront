import { createScannerSale } from './scanner.api';

const STORAGE_KEY = 'scanner_sales_queue_v1';
const RETRY_DELAY_MS = 2000;
const SHIFT_CLOSED_RETRY_DELAY_MS = 10000;

let queueLoaded = false;
let queue = [];
let retryTimer = null;
let lastQueueError = null;
const queueListeners = new Set();
const queueErrorListeners = new Set();

function sanitizeSaleItemForTransport(item = {}) {
  const quantity = Number(item.quantity || 1);
  const unitPrice = Number(item.precio_venta || 0);

  return {
    id: item.id,
    productId: item.productId ?? null,
    isManual: Boolean(item.isManual),
    nombre: String(item.nombre || '').trim(),
    precio_venta: Number.isFinite(unitPrice) ? unitPrice : 0,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1
  };
}

function sanitizeSalePayload(payload = {}) {
  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const rawPaymentMethod = String(payload.paymentMethod || '').trim().toLowerCase();
  const paymentMethod = rawPaymentMethod === 'debito' || rawPaymentMethod === 'credito'
    ? 'tarjeta'
    : rawPaymentMethod;

  const pointsToUse = Number(payload.pointsToUse || 0);

  return {
    externalId: String(payload.externalId || payload.id || '').trim(),
    userId: payload.userId ?? null,
    customerId: payload.customerId ?? null,
    paymentMethod: paymentMethod || 'efectivo',
    pointsToUse: Number.isFinite(pointsToUse) && pointsToUse > 0 ? pointsToUse : 0,
    notes: payload.notes ?? null,
    items: rawItems.map(sanitizeSaleItemForTransport)
  };
}

function sanitizeQueueEntry(entry = {}) {
  return {
    payload: sanitizeSalePayload(entry.payload || {}),
    queuedAt: String(entry.queuedAt || '').trim() || new Date().toISOString()
  };
}

function isBrowser() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function loadQueueOnce() {
  if (queueLoaded) {
    return;
  }
  queueLoaded = true;
  if (!isBrowser()) {
    return;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    queue = Array.isArray(parsed) ? parsed.map(sanitizeQueueEntry) : [];
    persistQueue();
  } catch (_error) {
    queue = [];
  }
}

function persistQueue() {
  if (!isBrowser()) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
  } catch (_error) {
    // Ignore storage errors to keep checkout path non-blocking.
  }
}

function notifyQueueListeners() {
  const pending = queue.length;
  queueListeners.forEach((listener) => {
    try {
      listener(pending);
    } catch (_error) {
      // Ignore listener errors to keep queue flow resilient.
    }
  });
}

function notifyQueueErrorListeners(error) {
  lastQueueError = error
    ? {
        message: String(error?.message || '').trim() || 'Error de sincronizacion',
        status: Number(error?.status || 0),
        statusText: String(error?.statusText || '').trim(),
        endpoint: String(error?.endpoint || '').trim(),
        method: String(error?.method || '').trim(),
        flow: String(error?.flow || '').trim(),
        trigger: String(error?.trigger || '').trim(),
        errorFamily: String(error?.errorFamily || '').trim(),
        at: new Date().toISOString()
      }
    : null;

  queueErrorListeners.forEach((listener) => {
    try {
      listener(error);
    } catch (_listenerError) {
      // Ignore listener errors to keep queue flow resilient.
    }
  });
}

function enqueue(payload) {
  queue.push({
    payload: sanitizeSalePayload(payload),
    queuedAt: new Date().toISOString()
  });
  persistQueue();
  notifyQueueListeners();
}

function normalizeErrorMessage(error) {
  return String(error?.message || '').toLowerCase();
}

function isDuplicateSaleError(error) {
  const message = normalizeErrorMessage(error);
  return message.includes('duplicado') || message.includes('ya fue registrada') || message.includes('409');
}

function isUnauthorizedError(error) {
  if (Number(error?.status) === 401) {
    return true;
  }
  const message = normalizeErrorMessage(error);
  return message.includes('401') || message.includes('unauthorized') || message.includes('sesion expirada');
}

function isShiftClosedError(error) {
  return String(error?.code || '').trim() === 'SHIFT_CLOSED';
}

function scheduleRetry(token, delayMs = RETRY_DELAY_MS) {
  if (retryTimer) {
    clearTimeout(retryTimer);
  }

  retryTimer = setTimeout(() => {
    flushScannerSalesQueue({ token }).catch(() => {});
  }, delayMs);
}

export async function flushScannerSalesQueue({ token } = {}) {
  loadQueueOnce();
  if (!token || !queue.length) {
    return { pending: queue.length };
  }

  while (queue.length) {
    const current = queue[0];
    try {
      await createScannerSale(current.payload, { token });
      queue.shift();
      persistQueue();
      notifyQueueListeners();
      if (!queue.length) {
        lastQueueError = null;
      }
    } catch (error) {
      const enrichedError = error;
      enrichedError.endpoint = '/api/scanner/sales';
      enrichedError.method = 'POST';
      enrichedError.flow = 'scanner_sale_sync';
      enrichedError.trigger = 'queue_retry';

      if (isDuplicateSaleError(error)) {
        queue.shift();
        persistQueue();
        notifyQueueListeners();
        if (!queue.length) {
          lastQueueError = null;
        }
        continue;
      }

      if (isUnauthorizedError(error)) {
        notifyQueueErrorListeners(enrichedError);
        return { pending: queue.length, error: enrichedError };
      }

      if (isShiftClosedError(error)) {
        // No hay turno abierto para asociar la venta: reintentar rapido cada 2s
        // es inutil hasta que alguien abra un turno, asi que espaciamos el retry
        // y avisamos con una causa clara en vez de un error generico de red.
        enrichedError.errorFamily = 'SHIFT_CLOSED';
        scheduleRetry(token, SHIFT_CLOSED_RETRY_DELAY_MS);
        notifyQueueErrorListeners(enrichedError);
        return { pending: queue.length, error: enrichedError };
      }

      scheduleRetry(token);
      notifyQueueErrorListeners(enrichedError);
      return { pending: queue.length, error: enrichedError };
    }
  }

  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  lastQueueError = null;

  return { pending: 0 };
}

export function enqueueScannerSale({ payload, token }) {
  loadQueueOnce();
  enqueue(payload);
  flushScannerSalesQueue({ token }).catch(() => {
    scheduleRetry(token);
  });
}

export function getScannerSalesQueuePendingCount() {
  loadQueueOnce();
  return queue.length;
}

export function subscribeScannerSalesQueue(listener) {
  loadQueueOnce();
  if (typeof listener !== 'function') {
    return () => {};
  }

  queueListeners.add(listener);
  listener(queue.length);

  return () => {
    queueListeners.delete(listener);
  };
}

export function subscribeScannerSalesQueueErrors(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }

  queueErrorListeners.add(listener);
  return () => {
    queueErrorListeners.delete(listener);
  };
}

export function getScannerSalesQueueDebugSnapshot() {
  loadQueueOnce();
  return {
    pending: queue.length,
    retryScheduled: Boolean(retryTimer),
    lastError: lastQueueError
  };
}
