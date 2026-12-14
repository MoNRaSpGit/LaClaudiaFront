import { useCallback, useEffect, useRef, useState } from 'react';
import { listCustomers, getCustomerDetail } from './services/customers.api';
import { buildCustomerHistoryTicketPayload } from './customers.utils';
import { printSaleTicket } from '../scanner/services/scanner.print';
import { printSaleTicketByQz } from '../scanner/services/scanner.qzPrint';

// Pop-up de reimpresion DE UNA SOLA VEZ (14/12/2026, pedido puntual del usuario):
// el ticket de la cuenta de Marianela Buslon habia salido cortado con el bug del
// alto fijo (ya arreglado). Esto reimprime su estado de cuenta completo una vez.
// Es solo lectura: imprime lo que debe ahora, NO registra ningun pago ni toca la
// deuda (mismo mecanismo que el boton "Imprimir" de la ficha del cliente).
// Cuando se reimprime con exito queda marcado como hecho y no vuelve a salir.
// Pensado para borrarse facil mas adelante: todo vive en este archivo + 1 linea
// en App.jsx.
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

// Elige a Marianela Buslon entre los clientes: primero la que tenga "buslon" y
// "marianela" en el nombre; si no, cualquier "buslon" con la mayor deuda.
function pickTarget(customers) {
  const withHint = customers.filter((customer) => normalize(customer.name).includes(TARGET_HINT));
  if (!withHint.length) {
    return null;
  }
  const preferred = withHint.filter((customer) => normalize(customer.name).includes('marianela'));
  const pool = preferred.length ? preferred : withHint;
  return pool.slice().sort((a, b) => Number(b.debtTotal || 0) - Number(a.debtTotal || 0))[0] || null;
}

function sumItems(items) {
  return items.reduce((total, item) => total + Number(item?.lineTotal || 0), 0);
}

function ReprintTicketPopup({ currentUser, onUnauthorized }) {
  const token = String(currentUser?.sessionToken || '').trim();
  const role = String(currentUser?.role || 'operario').trim().toLowerCase();
  const canUse = role === 'admin' || role === 'operario';

  const [hidden, setHidden] = useState(() => isDone());
  const [status, setStatus] = useState('loading'); // loading | ready | empty | printing | done | error
  const [target, setTarget] = useState(null); // { name, items, total }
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
      const items = Array.isArray(detail?.printableDebtItems) ? detail.printableDebtItems : [];
      const name = String(detail?.customer?.name || summary.name || 'Marianela Buslon').trim();
      if (!items.length) {
        setTarget({ id: summary.id, name, items: [], total: 0 });
        setStatus('empty');
        return;
      }
      setTarget({ id: summary.id, name, items, total: sumItems(items) });
      setStatus('ready');
    } catch (error) {
      if (Number(error?.status || 0) === 401) {
        onUnauthorizedRef.current?.();
        return;
      }
      setStatus('error');
      setMessage(error?.message || 'No se pudo cargar el ticket. Revisa la conexion.');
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

  async function handleReprint() {
    if (!target || !target.items.length) {
      return;
    }
    setStatus('printing');
    try {
      const payload = buildCustomerHistoryTicketPayload({
        customer: { id: target.id, name: target.name },
        coveredItems: target.items,
        currentUser,
        ticketKind: 'statement'
      });
      if (!payload.hasSales) {
        setStatus('empty');
        return;
      }
      try {
        await printSaleTicketByQz(payload.ticket);
      } catch (qzError) {
        // Respaldo: impresion del navegador si QZ falla (misma logica que la ficha).
        await printSaleTicket(payload.ticket);
      }
      markDone();
      setStatus('done');
    } catch (error) {
      setStatus('error');
      setMessage(error?.message || 'No se pudo imprimir. Proba de nuevo.');
    }
  }

  const money = (value) => `$${Number(value || 0).toFixed(2)}`;

  return (
    <div className="customers-delete-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="reprint-ticket-title">
      <div className="customers-delete-modal-card">
        <p className="customers-kicker mb-2">Reimpresion por unica vez</p>
        <h3 id="reprint-ticket-title" className="h5 mb-2">Reimprimir ticket</h3>

        {status === 'loading' && <p className="text-muted mb-4">Buscando el ticket…</p>}

        {status === 'ready' && target && (
          <p className="text-muted mb-4">
            Vas a reimprimir el ticket de <strong>{target.name}</strong>.<br />
            {target.items.length} {target.items.length === 1 ? 'producto' : 'productos'} · <strong>{money(target.total)}</strong>
          </p>
        )}

        {status === 'printing' && <p className="text-muted mb-4">Enviando a la impresora…</p>}

        {status === 'done' && (
          <p className="text-muted mb-4">✓ Listo. El ticket se reimprimio completo.</p>
        )}

        {status === 'empty' && target && (
          <p className="text-muted mb-4">
            <strong>{target.name}</strong> ya figura sin deuda pendiente para reimprimir. Si el ticket es otro,
            avisá a Logic Lab.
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
              {status === 'error' ? (
                <button type="button" className="btn btn-dark" onClick={loadTarget}>
                  Reintentar
                </button>
              ) : (
                <button type="button" className="btn btn-dark" onClick={handleReprint} disabled={status !== 'ready'}>
                  {status === 'printing' ? 'Imprimiendo…' : 'Reimprimir ticket'}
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
