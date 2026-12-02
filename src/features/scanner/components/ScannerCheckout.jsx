import { useCallback, useEffect, useRef, useState } from 'react';

const ENTER_CONFIRM_GUARD_MS = 350;

function ScannerCheckout({
  total,
  pendingSalesCount = 0,
  isChargeBlocked = false,
  chargeBlockMessage = '',
  customerOptions = [],
  isCustomerAccountsAvailable = true,
  onCharge,
  openConfirmSignal = 0,
  confirmByEnterSignal = 0,
  onConfirmModalOpenChange,
  isCaja2 = false,
  onSendToCaja1
}) {
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmOpenedAt, setConfirmOpenedAt] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('efectivo');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerSearchInput, setCustomerSearchInput] = useState('');
  const [isCustomerListOpen, setIsCustomerListOpen] = useState(false);
  const [pointsToUseInput, setPointsToUseInput] = useState('');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const lastHandledOpenSignalRef = useRef(0);
  const lastHandledConfirmSignalRef = useRef(0);
  const customerFieldRef = useRef(null);
  const isAccountPayment = paymentMethod === 'cuenta';
  const isCashPayment = paymentMethod === 'efectivo';
  const isMissingCustomer = isAccountPayment && !selectedCustomerId;
  const totalAmount = Number(total || 0);

  // A cuenta corriente solo pueden ir clientes habilitados para eso; para
  // puntos (efectivo/tarjeta) cualquier cliente activo sirve.
  const visibleCustomerOptions = isAccountPayment
    ? customerOptions.filter((customer) => customer.allowsAccountSales)
    : customerOptions;

  // Busqueda por nombre o cedula para no tener que scrollear la lista entera.
  const customerSearchTerm = customerSearchInput.trim().toLowerCase();
  const filteredCustomerOptions = customerSearchTerm
    ? visibleCustomerOptions.filter((customer) => {
      const name = String(customer.name || '').toLowerCase();
      const cedula = String(customer.cedula || '').toLowerCase();
      return name.includes(customerSearchTerm) || cedula.includes(customerSearchTerm);
    })
    : visibleCustomerOptions;

  const selectedCustomer = selectedCustomerId
    ? customerOptions.find((customer) => String(customer.id) === String(selectedCustomerId))
    : null;
  const availablePoints = Math.max(0, Math.floor(Number(selectedCustomer?.loyaltyPointsBalance || 0)));
  const maxPointsUsable = Math.min(availablePoints, Math.floor(totalAmount));
  const parsedPointsToUse = pointsToUseInput.trim() === '' ? 0 : Number.parseInt(pointsToUseInput, 10);
  const pointsToUse = selectedCustomer && Number.isFinite(parsedPointsToUse)
    ? Math.min(Math.max(0, parsedPointsToUse), maxPointsUsable)
    : 0;
  const isPointsOverLimit = selectedCustomer && Number.isFinite(parsedPointsToUse) && parsedPointsToUse > maxPointsUsable;
  const remainingAfterPoints = Number((totalAmount - pointsToUse).toFixed(2));
  const isFullyCoveredByPoints = remainingAfterPoints <= 0 && pointsToUse > 0;

  const parsedCashReceived = cashReceivedInput.trim() === ''
    ? null
    : Number(String(cashReceivedInput).replace(',', '.'));
  const hasValidCashReceived = parsedCashReceived !== null && Number.isFinite(parsedCashReceived);
  const changeDue = hasValidCashReceived ? Number((parsedCashReceived - remainingAfterPoints).toFixed(2)) : null;
  const isCashMissing = isCashPayment && !isFullyCoveredByPoints && !hasValidCashReceived;
  const isCashInsufficient = isCashPayment && !isFullyCoveredByPoints && hasValidCashReceived && changeDue < 0;
  const paymentMethodOptions = [
    { value: 'efectivo', label: 'Efectivo', className: 'scanner-payment-method-btn-cash' },
    { value: 'tarjeta', label: 'Tarjeta', className: 'scanner-payment-method-btn-card' },
    { value: 'cuenta', label: 'Cuenta', className: 'scanner-payment-method-btn-account', disabled: !isCustomerAccountsAvailable }
  ];

  const handleConfirm = useCallback(async () => {
    if (isSubmitting || isChargeBlocked || isMissingCustomer || isCashMissing || isCashInsufficient || isPointsOverLimit) {
      return;
    }
    setIsSubmitting(true);
    const ok = await onCharge({
      paymentMethod,
      customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
      pointsToUse
    });
    setIsSubmitting(false);
    if (ok) {
      setIsConfirmOpen(false);
      setPaymentMethod('efectivo');
      setSelectedCustomerId('');
      setCustomerSearchInput('');
      setPointsToUseInput('');
      setCashReceivedInput('');
    }
  }, [isChargeBlocked, isCashInsufficient, isCashMissing, isMissingCustomer, isPointsOverLimit, isSubmitting, onCharge, paymentMethod, pointsToUse, selectedCustomerId]);

  const handleSelectCustomer = useCallback((customer) => {
    setSelectedCustomerId(String(customer.id));
    setCustomerSearchInput(customer.name);
    setPointsToUseInput('');
    setIsCustomerListOpen(false);
  }, []);

  const handleClearCustomer = useCallback(() => {
    setSelectedCustomerId('');
    setCustomerSearchInput('');
    setPointsToUseInput('');
  }, []);

  useEffect(() => {
    if (openConfirmSignal <= 0) {
      return;
    }
    if (openConfirmSignal === lastHandledOpenSignalRef.current) {
      return;
    }
    if (isChargeBlocked) {
      return;
    }
    lastHandledOpenSignalRef.current = openConfirmSignal;
    setConfirmOpenedAt(Date.now());
    setIsConfirmOpen(true);
  }, [isChargeBlocked, openConfirmSignal]);

  useEffect(() => {
    if (confirmByEnterSignal <= 0) {
      return;
    }
    if (confirmByEnterSignal === lastHandledConfirmSignalRef.current) {
      return;
    }
    lastHandledConfirmSignalRef.current = confirmByEnterSignal;
    if (!isConfirmOpen) {
      return;
    }
    if (Date.now() - confirmOpenedAt < ENTER_CONFIRM_GUARD_MS) {
      return;
    }
    handleConfirm();
  }, [confirmByEnterSignal, handleConfirm, isConfirmOpen, confirmOpenedAt]);

  useEffect(() => {
    onConfirmModalOpenChange?.(isConfirmOpen);
  }, [isConfirmOpen, onConfirmModalOpenChange]);

  useEffect(() => {
    if (isConfirmOpen) {
      setCashReceivedInput('');
    }
  }, [isConfirmOpen]);

  useEffect(() => {
    if (!isCustomerAccountsAvailable && paymentMethod === 'cuenta') {
      setPaymentMethod('efectivo');
      setSelectedCustomerId('');
      setCustomerSearchInput('');
    }
  }, [isCustomerAccountsAvailable, paymentMethod]);

  useEffect(() => {
    if (isAccountPayment && selectedCustomer && !selectedCustomer.allowsAccountSales) {
      setSelectedCustomerId('');
      setCustomerSearchInput('');
      setPointsToUseInput('');
    }
  }, [isAccountPayment, selectedCustomer]);

  useEffect(() => {
    if (!isCustomerListOpen) {
      return undefined;
    }
    function handleOutsideClick(event) {
      if (customerFieldRef.current && !customerFieldRef.current.contains(event.target)) {
        setIsCustomerListOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isCustomerListOpen]);

  // Caja 2 no cobra: arma el carrito igual que siempre pero en vez de abrir
  // el modal de cobro (cliente, medio de pago, puntos, vuelto) manda los
  // items a Caja 1, que es quien termina la venta de verdad.
  if (isCaja2) {
    return (
      <div className="scanner-checkout mt-4">
        <div className="scanner-total-row mb-3">
          <span className="scanner-total-label">Total</span>
          <span className="scanner-total">${Number(total || 0).toFixed(2)}</span>
        </div>
        <button
          type="button"
          className="btn scanner-charge-btn w-100"
          disabled={isChargeBlocked || isSubmitting}
          onClick={async () => {
            if (isChargeBlocked || isSubmitting) {
              return;
            }
            setIsSubmitting(true);
            await onSendToCaja1?.();
            setIsSubmitting(false);
          }}
        >
          {isSubmitting ? 'Enviando...' : 'Enviar a Caja 1'}
        </button>
        {isChargeBlocked && chargeBlockMessage ? (
          <p className="scanner-sync-hint mt-2 mb-0">{chargeBlockMessage}</p>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div className="scanner-checkout mt-4">
        <div className="scanner-total-row mb-3">
          <span className="scanner-total-label">Total</span>
          <span className="scanner-total">${Number(total || 0).toFixed(2)}</span>
        </div>

        {pendingSalesCount > 0 ? (
          <p className="scanner-sync-hint mb-2">
            Pendientes de sincronizar: <strong>{pendingSalesCount}</strong>
          </p>
        ) : (
          <p className="scanner-sync-hint scanner-sync-hint-ok mb-2">Sincronizacion al dia</p>
        )}

        {isChargeBlocked && chargeBlockMessage ? (
          <p className="scanner-sync-hint mb-2">{chargeBlockMessage}</p>
        ) : null}

        <button
          type="button"
          className="btn scanner-charge-btn w-100"
          disabled={isChargeBlocked}
          onClick={() => {
            if (isChargeBlocked) {
              return;
            }
            setConfirmOpenedAt(Date.now());
            setIsConfirmOpen(true);
          }}
        >
          Cobrar
        </button>
      </div>

      {isConfirmOpen ? (
        <div className="scanner-modal-overlay" role="dialog" aria-modal="true" aria-label="Confirmar cobro">
          <div className="scanner-modal-card">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h2 className="h5 mb-0">Confirmar cobro</h2>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setIsConfirmOpen(false)}
                disabled={isSubmitting}
              >
                X
              </button>
            </div>

            <p className="mb-1 text-muted">Total a cobrar</p>
            <p className="h3 mb-4">${Number(total || 0).toFixed(2)}</p>

            <div className="mb-4">
              <label className="form-label fw-semibold" htmlFor="scanner-account-customer">
                Cliente {isAccountPayment ? '' : '(opcional)'}
              </label>
              <div className="scanner-customer-combobox" ref={customerFieldRef}>
                <div className="scanner-customer-combobox-input-row">
                  <input
                    id="scanner-account-customer"
                    type="text"
                    className="form-control scanner-customer-select"
                    placeholder={isAccountPayment ? 'Buscar por nombre o cedula...' : 'Sin cliente (buscar por nombre o cedula)'}
                    value={customerSearchInput}
                    disabled={isSubmitting}
                    onChange={(event) => {
                      setCustomerSearchInput(event.target.value);
                      setIsCustomerListOpen(true);
                      if (selectedCustomerId) {
                        setSelectedCustomerId('');
                        setPointsToUseInput('');
                      }
                    }}
                    onFocus={() => setIsCustomerListOpen(true)}
                    autoComplete="off"
                  />
                  {selectedCustomerId ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      onClick={handleClearCustomer}
                      disabled={isSubmitting}
                    >
                      Quitar
                    </button>
                  ) : null}
                </div>
                {isCustomerListOpen && !isSubmitting ? (
                  <div className="scanner-customer-combobox-list">
                    {filteredCustomerOptions.length ? (
                      filteredCustomerOptions.map((customer) => (
                        <button
                          key={customer.id}
                          type="button"
                          className="scanner-customer-combobox-option"
                          onClick={() => handleSelectCustomer(customer)}
                        >
                          <span>{customer.name}{customer.cedula ? ` - CI ${customer.cedula}` : ''}</span>
                          <span className="scanner-customer-combobox-option-meta">
                            {customer.debtTotal > 0 ? `Debe $${Number(customer.debtTotal || 0).toFixed(2)} ` : ''}
                            {customer.loyaltyPointsBalance > 0 ? `${customer.loyaltyPointsBalance} puntos` : ''}
                          </span>
                        </button>
                      ))
                    ) : (
                      <p className="scanner-customer-combobox-empty mb-0">Sin resultados.</p>
                    )}
                  </div>
                ) : null}
              </div>
              {isMissingCustomer ? (
                <p className="scanner-inline-error mt-2">Selecciona un cliente para cargar la venta en cuenta.</p>
              ) : null}
              {isAccountPayment && !visibleCustomerOptions.length ? (
                <p className="scanner-sync-hint mt-2 mb-0">No hay clientes habilitados para cuenta corriente todavia.</p>
              ) : null}
            </div>

            {selectedCustomer && availablePoints > 0 ? (
              <div className="mb-4">
                <label className="form-label fw-semibold" htmlFor="scanner-points-to-use">
                  Usar puntos (tiene {availablePoints})
                </label>
                <input
                  id="scanner-points-to-use"
                  type="number"
                  min="0"
                  max={maxPointsUsable}
                  step="1"
                  inputMode="numeric"
                  className="form-control"
                  placeholder="0"
                  value={pointsToUseInput}
                  disabled={isSubmitting}
                  onChange={(event) => setPointsToUseInput(event.target.value)}
                  autoComplete="off"
                />
                {isPointsOverLimit ? (
                  <p className="scanner-inline-error mt-2">Maximo {maxPointsUsable} puntos para esta compra.</p>
                ) : pointsToUse > 0 ? (
                  <p className="mb-0 mt-2">
                    Descuento de ${pointsToUse.toFixed(2)}. {isFullyCoveredByPoints ? 'Cubre toda la compra.' : `Resta cobrar $${remainingAfterPoints.toFixed(2)}.`}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="mb-4">
              <p className="mb-2 text-muted">Medio de cobro</p>
              <div className="scanner-payment-method-grid">
                {paymentMethodOptions.map((option) => (
                  <label
                    key={option.value}
                    className={`scanner-payment-method-btn ${option.className} ${paymentMethod === option.value ? 'scanner-payment-method-btn-active' : ''} ${option.disabled ? 'scanner-payment-method-btn-disabled' : ''}`}
                  >
                    <input
                      type="radio"
                      name="sale-payment-method"
                      className="scanner-payment-method-input"
                      value={option.value}
                      checked={paymentMethod === option.value}
                      disabled={isSubmitting || option.disabled}
                      onChange={(event) => setPaymentMethod(event.target.value)}
                    />
                    <span className="scanner-payment-method-label">{option.label}</span>
                  </label>
                ))}
              </div>
              {!isCustomerAccountsAvailable ? (
                <p className="scanner-sync-hint mt-2 mb-0">
                  Cuenta corriente no disponible: el backend actual todavia no publico la ruta de clientes.
                </p>
              ) : null}
            </div>

            {isCashPayment && !isFullyCoveredByPoints ? (
              <div className="mb-4">
                <label className="form-label fw-semibold" htmlFor="scanner-cash-received">
                  Paga con
                </label>
                <input
                  id="scanner-cash-received"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  className="form-control"
                  placeholder={`Ej: ${Math.ceil(remainingAfterPoints / 100) * 100 || 100}`}
                  value={cashReceivedInput}
                  disabled={isSubmitting}
                  onChange={(event) => setCashReceivedInput(event.target.value)}
                  autoComplete="off"
                  required
                />
                {isCashInsufficient ? (
                  <p className="scanner-inline-error mt-2">
                    Falta ${Math.abs(changeDue).toFixed(2)} para cubrir el total.
                  </p>
                ) : hasValidCashReceived ? (
                  <p className="mb-0 mt-2 h4">Vuelto: ${changeDue.toFixed(2)}</p>
                ) : null}
              </div>
            ) : null}

            {isCashPayment && isFullyCoveredByPoints ? (
              <p className="scanner-sync-hint mb-4">Cubierto completamente con puntos, no entra efectivo.</p>
            ) : null}

            <div className="d-flex gap-2">
              <button
                type="button"
                className="btn btn-outline-secondary w-50"
                onClick={() => {
                  setIsConfirmOpen(false);
                  setPaymentMethod('efectivo');
                  setSelectedCustomerId('');
                  setCustomerSearchInput('');
                  setPointsToUseInput('');
                }}
                disabled={isSubmitting}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-dark w-50"
                disabled={isSubmitting || isChargeBlocked || isMissingCustomer || isCashMissing || isCashInsufficient || isPointsOverLimit}
                onClick={handleConfirm}
              >
                {isSubmitting ? 'Confirmando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default ScannerCheckout;
