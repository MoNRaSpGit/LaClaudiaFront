import { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import {
  approveScannerCartTransfer,
  fetchScannerCartTransfersHistory
} from '../../scanner/services/scanner.cartTransfers.api';

const PAYMENT_METHOD_LABELS = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', cuenta: 'Cuenta corriente' };
const STATUS_LABELS = { pending: 'Pendiente', accepted: 'Aprobado', rejected: 'No aprobado' };

function formatDateTime(value) {
  if (!value) {
    return '-';
  }
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) {
    return String(value);
  }
  return new Intl.DateTimeFormat('es-UY', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function CartTransfersHistoryPanel({ currentUser }) {
  const token = String(currentUser?.sessionToken || '').trim();
  const [transfers, setTransfers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [reapprovingId, setReapprovingId] = useState(null);

  const loadHistory = useCallback(async () => {
    const result = await fetchScannerCartTransfersHistory({ token });
    setTransfers(Array.isArray(result?.transfers) ? result.transfers : []);
  }, [token]);

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }

    let isCancelled = false;
    async function load() {
      setIsLoading(true);
      try {
        await loadHistory();
      } catch (_error) {
        if (!isCancelled) {
          toast.error('No se pudo cargar el historial de Caja 2.', { toastId: 'cart-transfers-history-load-error' });
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    load();
    return () => {
      isCancelled = true;
    };
  }, [loadHistory, token]);

  async function handleReapprove(transfer) {
    if (reapprovingId) {
      return;
    }
    if (!window.confirm(`¿Reaprobar el pedido de Caja 2 por ${Number(transfer.totalAmount || 0).toFixed(2)}? Esto crea la venta real (hace falta turno abierto).`)) {
      return;
    }
    setReapprovingId(transfer.id);
    try {
      await approveScannerCartTransfer(transfer.id, { token });
      await loadHistory();
      toast.success('Reaprobado: la venta ya quedo registrada.', { toastId: `cart-transfer-reapproved-${transfer.id}` });
    } catch (error) {
      toast.error(error?.message || 'No se pudo reaprobar.', { toastId: `cart-transfer-reapprove-error-${transfer.id}` });
    } finally {
      setReapprovingId(null);
    }
  }

  return (
    <section className="panel-section mb-4">
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
        <h2 className="h5 mb-0 panel-section-title">Pedidos de Caja 2</h2>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={loadHistory} disabled={isLoading}>
          Actualizar
        </button>
      </div>

      {isLoading ? (
        <p className="text-muted mb-0">Cargando...</p>
      ) : transfers.length === 0 ? (
        <p className="text-muted mb-0">Todavia no llego ningun pedido de Caja 2.</p>
      ) : (
        <div className="cart-transfers-history-list">
          {transfers.map((transfer) => (
            <div key={transfer.id} className={`cart-transfers-history-row cart-transfers-history-row-${transfer.status}`}>
              <div className="cart-transfers-history-main">
                <span className="cart-transfers-history-date">{formatDateTime(transfer.createdAt)}</span>
                <span className="cart-transfers-history-amount">${Number(transfer.totalAmount || 0).toFixed(2)}</span>
                <span className="cart-transfers-history-meta">
                  {PAYMENT_METHOD_LABELS[transfer.paymentMethod] || transfer.paymentMethod}
                  {transfer.customerName ? ` - ${transfer.customerName}` : ''}
                </span>
                <span className="cart-transfers-history-meta">
                  Enviado por {transfer.createdByUsername || '—'}
                  {transfer.status === 'accepted' && transfer.acceptedByUsername ? ` - aprobado por ${transfer.acceptedByUsername}` : ''}
                  {transfer.status === 'rejected' && transfer.rejectedByUsername ? ` - rechazado por ${transfer.rejectedByUsername}` : ''}
                </span>
              </div>
              <div className="cart-transfers-history-side">
                <span className={`cart-transfers-history-badge cart-transfers-history-badge-${transfer.status}`}>
                  {STATUS_LABELS[transfer.status] || transfer.status}
                </span>
                {transfer.status === 'rejected' ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-dark"
                    disabled={reapprovingId === transfer.id}
                    onClick={() => handleReapprove(transfer)}
                  >
                    {reapprovingId === transfer.id ? 'Reaprobando...' : 'Reaprobar'}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default CartTransfersHistoryPanel;
