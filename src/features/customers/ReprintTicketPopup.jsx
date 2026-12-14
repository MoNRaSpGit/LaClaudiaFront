import { useCallback, useEffect, useRef, useState } from 'react';
import { listCustomers, getCustomerDetail } from './services/customers.api';
import { buildCustomerHistoryTicketPayload, formatDateTime, formatMoney } from './customers.utils';
import { printSaleTicket } from '../scanner/services/scanner.print';
import { printSaleTicketByQz } from '../scanner/services/scanner.qzPrint';

// Pop-up de reimpresion DE UNA SOLA VEZ (14/12/2026, pedido puntual del usuario):
// el ticket de un PAGO de Marianela Buslon (del dia, ~$17.9xx) habia salido cortado
// por el bug del alto fijo (ya arreglado). Esto reimprime ESE pago tal cual quedo
// registrado (sus productos cubiertos), eligiendolo de la lista. No registra ningun
// pago nuevo ni toca la deuda: solo vuelve a dibujar e imprimir el comprobante.
// Pensado para borrarse facil: todo vive en este archivo + 1 linea en CustomersFeature.
const DONE_KEY = 'laclaudia-reprint-marianela-2026-12-14-done';
const TARGET_HINT = 'buslon';

function normalize(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

function isDone() {
  try {
    return window.localStorage.getItem(DONE_KEY) === '1';
  } catch {
    return false;
  }
}

function markDone() {
  try {
    window.localStorage.setItem(DONE_KEY, '1');
  } catch {
    // Sin storage: al menos no vuelve a salir en esta misma carga.
  }
}

// Elige a Marianela Buslon entre los clientes.
function pickTarget(customers) {
  const withHint = customers.filter((customer) => normalize(customer.name).includes(TARGET_HINT));
  if (!withHint.length) {
    return null;
  }
  const preferred = withHint.filter((customer) => normalize(customer.name).includes('marianela'));
  const pool = preferred.length ? preferred : withHint;
  return pool.slice().sort((a, b) => Number(b.debtTotal || 0) - Number(a.debtTotal || 0))[0] || null;
}

function sumItemsCount(items) {
  return items.reduce((total, item) => total + Number(item?.quantity || 0), 0);
}

function isToday(iso) {
  if (!iso) {
    return false;
  }
  const date = new Date(iso);
  const now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}

function ReprintTicketPopup({ currentUser, onUnauthorized }) {
  const token = String(currentUser?.sessionToken || '').trim();
  const role = String(currentUser?.role || 'operario').trim().toLowerCase();
  const canUse = role === 'admin' || role === 'operario';

  const [hidden, setHidden] = useState(() => isDone());
  const [status, setStatus] = useState('loading'); // loading | ready | empty | printing | done | error
  const [customerName, setCustomerName] = useState('Marianela Buslon');
  const [payments, setPayments] = useState([]); // [{ id, amount, createdAt, paymentMethod, items, count }]
  const [message, setMessage] = useState('');
  const onUnauthorizedRef = useRef(onUnauthorized);

  useEffect(() => {
    onUnauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  const loadTarget = useCallback(async () => {
    setStatus('loading');
    setMessage('');
    try {
      const customers = await listCustomers({ token });
      const summary = pickTarget(customers);
      if (!summary) {
        setStatus('error');
        setMessage('No se encontro a Marianela Buslon en la lista de clientes.');
        return;
      }
      const detail = await getCustomerDetail(summary.id, { token });
      setCustomerName(String(detail?.customer?.name || summary.name || 'Marianela Buslon').trim());
      const rawPayments = Array.isArray(detail?.accountPayments) ? detail.accountPayments : [];
      // Solo pagos que tienen el detalle de productos guardado (los que se pueden reimprimir).
      const withItems = rawPayments
        .map((payment) => {
          const items = Array.isArray(payment?.coveredItems) ? payment.coveredItems.filter((item) => String(item?.name || '').trim()) : [];
          return {
            id: payment.id,
            amount: Number(payment.amount || 0),
            createdAt: payment.createdAt || null,
            paymentMethod: String(payment.paymentMethod || 'efectivo').trim(),
            items,
            count: sumItemsCount(items)
          };
        })
        .filter((payment) => payment.items.length > 0);
      if (!withItems.length) {
        setPayments([]);
        setStatus('empty');
        return;
      }
      setPayments(withItems);
      setStatus('ready');
    } catch (error) {
      if (Number(error?.status || 0) === 401) {
        onUnauthorizedRef.current?.();
        return;
      }
      setStatus('error');
      setMessage(error?.message || 'No se pudo cargar. Revisa la conexion.');
    }
  }, [token]);

  useEffect(() => {
    if (hidden || !canUse || !token) {
      return;
    }
    loadTarget();
  }, [hidden, canUse, token, loadTarget]);

  if (hidden || !canUse) {
    return null;
  }

  async function handleReprint(payment) {
    if (!payment || !payment.items.length || status === 'printing') {
      return;
    }
    setStatus('printing');
    try {
      const payload = buildCustomerHistoryTicketPayload({
        customer: { id: payment.id, name: customerName },
        coveredItems: payment.items,
        currentUser,
        ticketKind: 'payment',
        paymentMethod: payment.paymentMethod
      });
      if (!payload.hasSales) {
        setStatus('ready');
        return;
      }
      try {
        await printSaleTicketByQz(payload.ticket);
      } catch (_qzError) {
        await printSaleTicket(payload.ticket);
      }
      markDone();
      setStatus('done');
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || 'No se pudo imprimir. Proba de nuevo.');
    }
  }

  return (
    <div className="customers-delete-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="reprint-ticket-title">
      <div className="customers-delete-modal-card">
        <p className="customers-kicker mb-2">Reimpresion por unica vez</p>
        <h3 id="reprint-ticket-title" className="h5 mb-2">Reimprimir ticket</h3>

        {status === 'loading' && <p className="text-muted mb-4">Buscando los pagos de Marianela…</p>}

        {(status === 'ready' || status === 'printing') && (
          <>
            <p className="text-muted mb-3">
              Elegí el pago de <strong>{customerName}</strong> que querés reimprimir (el del día):
            </p>
            <div className="mb-4" style={{ display: 'grid', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
              {payments.map((payment) => (
                <button
                  key={payment.id}
                  type="button"
                  className="btn btn-outline-dark"
                  style={{ textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}
                  onClick={() => handleReprint(payment)}
                  disabled={status === 'printing'}
                >
                  <span>
                    {formatDateTime(payment.createdAt)}
                    {isToday(payment.createdAt) ? ' · HOY' : ''}
                    <br />
                    <small className="text-muted">{payment.count} {payment.count === 1 ? 'producto' : 'productos'}</small>
                  </span>
                  <strong>{formatMoney(payment.amount)}</strong>
                </button>
              ))}
            </div>
            {status === 'printing' && <p className="text-muted mb-2">Enviando a la impresora…</p>}
          </>
        )}

        {status === 'done' && <p className="text-muted mb-4">✓ Listo. El ticket se reimprimio completo.</p>}

        {status === 'empty' && (
          <p className="text-muted mb-4">
            <strong>{customerName}</strong> no tiene pagos con detalle de productos guardado. Avisá a Logic Lab.
          </p>
        )}

        {status === 'error' && <p className="text-danger mb-4">{message}</p>}

        <div className="customers-delete-modal-actions">
          {status === 'done' || status === 'empty' ? (
            <button type="button" className="btn btn-dark" onClick={() => setHidden(true)}>
              Cerrar
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-outline-secondary" onClick={() => setHidden(true)} disabled={status === 'printing'}>
                Ahora no
              </button>
              {status === 'error' && (
                <button type="button" className="btn btn-dark" onClick={loadTarget}>
                  Reintentar
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default ReprintTicketPopup;
