import { useMemo, useState } from 'react';

function CustomerPaymentConfirmModal({ customer, debtTotal, isSubmitting, onCancel, onConfirm }) {
  const [paymentMethod, setPaymentMethod] = useState('efectivo');
  const normalizedDebtTotal = Number(debtTotal || 0);
  const [amountInput, setAmountInput] = useState(() => normalizedDebtTotal.toFixed(2));
  const [cashReceivedInput, setCashReceivedInput] = useState('');

  const parsedAmount = Number(String(amountInput).replace(',', '.'));
  const hasValidAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const isAmountOverDebt = hasValidAmount && parsedAmount - normalizedDebtTotal > 0.01;
  const isCashPayment = paymentMethod === 'efectivo';

  const parsedCashReceived = cashReceivedInput.trim() === ''
    ? null
    : Number(String(cashReceivedInput).replace(',', '.'));
  const hasValidCashReceived = parsedCashReceived !== null && Number.isFinite(parsedCashReceived);
  const changeDue = hasValidAmount && hasValidCashReceived
    ? Number((parsedCashReceived - parsedAmount).toFixed(2))
    : null;
  const isCashInsufficient = isCashPayment && hasValidCashReceived && changeDue < 0;

  const isConfirmDisabled = isSubmitting
    || !hasValidAmount
    || isAmountOverDebt
    || isCashInsufficient;

  const remainingAfterPayment = useMemo(() => {
    if (!hasValidAmount || isAmountOverDebt) {
      return normalizedDebtTotal;
    }
    return Math.max(0, Number((normalizedDebtTotal - parsedAmount).toFixed(2)));
  }, [hasValidAmount, isAmountOverDebt, normalizedDebtTotal, parsedAmount]);

  if (!customer) {
    return null;
  }

  function handleConfirm() {
    if (isConfirmDisabled) {
      return;
    }
    onConfirm({
      paymentMethod,
      amount: parsedAmount,
      cashReceived: isCashPayment && hasValidCashReceived ? parsedCashReceived : null,
      changeDue: isCashPayment && hasValidCashReceived ? changeDue : null
    });
  }

  return (
    <div className="customers-delete-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="customers-payment-confirm-title">
      <div className="customers-delete-modal-card">
        <p className="customers-kicker mb-2">Confirmacion</p>
        <h3 id="customers-payment-confirm-title" className="h5 mb-2">Registrar pago</h3>
        <p className="text-muted mb-3">
          <strong>{customer.name}</strong> debe <strong>${normalizedDebtTotal.toFixed(2)}</strong>.
        </p>

        <div className="mb-3">
          <label className="form-label" htmlFor="customer-payment-amount">Monto a pagar</label>
          <input
            id="customer-payment-amount"
            type="text"
            inputMode="decimal"
            className={`form-control${isAmountOverDebt ? ' is-invalid' : ''}`}
            value={amountInput}
            disabled={isSubmitting}
            onChange={(event) => setAmountInput(event.target.value)}
          />
          {isAmountOverDebt ? (
            <p className="text-danger small mb-0 mt-1">El monto no puede superar la deuda.</p>
          ) : (
            <p className="text-muted small mb-0 mt-1">
              {remainingAfterPayment > 0
                ? `Queda un saldo pendiente de $${remainingAfterPayment.toFixed(2)}.`
                : 'Esto salda toda la deuda.'}
            </p>
          )}
        </div>

        <div className="mb-3">
          <label className="form-label" htmlFor="customer-payment-method">Medio de pago</label>
          <select
            id="customer-payment-method"
            className="form-select"
            value={paymentMethod}
            disabled={isSubmitting}
            onChange={(event) => {
              setPaymentMethod(event.target.value);
              setCashReceivedInput('');
            }}
          >
            <option value="efectivo">Efectivo</option>
            <option value="tarjeta">Tarjeta</option>
          </select>
        </div>

        {isCashPayment ? (
          <div className="mb-4">
            <label className="form-label" htmlFor="customer-payment-cash-received">Entrego (efectivo)</label>
            <input
              id="customer-payment-cash-received"
              type="text"
              inputMode="decimal"
              className={`form-control${isCashInsufficient ? ' is-invalid' : ''}`}
              placeholder={`$${hasValidAmount ? parsedAmount.toFixed(2) : '0.00'}`}
              value={cashReceivedInput}
              disabled={isSubmitting}
              onChange={(event) => setCashReceivedInput(event.target.value)}
            />
            {isCashInsufficient ? (
              <p className="text-danger small mb-0 mt-1">Falta ${Math.abs(changeDue).toFixed(2)} para cubrir el monto.</p>
            ) : hasValidCashReceived ? (
              <p className="mb-0 mt-2 h5">Vuelto: ${changeDue.toFixed(2)}</p>
            ) : null}
          </div>
        ) : null}

        <div className="customers-delete-modal-actions">
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-dark"
            onClick={handleConfirm}
            disabled={isConfirmDisabled}
          >
            {isSubmitting ? 'Registrando...' : 'Confirmar pago'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default CustomerPaymentConfirmModal;
