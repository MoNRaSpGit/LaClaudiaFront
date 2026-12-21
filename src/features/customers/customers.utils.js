export function parseMoneyValue(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  const normalized = Number(String(value || '').trim().replace(',', '.'));
  return Number.isFinite(normalized) ? normalized : 0;
}

export function formatMoney(value) {
  return `$${parseMoneyValue(value).toFixed(2)}`;
}

export function formatDateTime(value) {
  if (!value) {
    return '-';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return '-';
  }

  return new Intl.DateTimeFormat('es-UY', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(parsed);
}

export function formatSaleItems(items = []) {
  return items
    .filter((item) => String(item?.name || '').trim())
    .map((item) => {
      const itemName = String(item.name || '').trim();
      const quantity = Number(item.quantity || 0);
      const lineTotal = formatMoney(item.lineTotal || 0);
      const unitPrice = Number(item.unitPrice || 0) > 0 ? ` x ${formatMoney(item.unitPrice)}` : '';
      return `${itemName}${quantity > 0 ? ` x${quantity}` : ''}${unitPrice} - ${lineTotal}`;
    });
}

export function parsePositiveAmount(value) {
  const normalized = Number(String(value || '').replace(',', '.'));
  if (!Number.isFinite(normalized) || normalized <= 0) {
    return null;
  }
  return normalized;
}

export function isRouteUnavailableError(error) {
  const status = Number(error?.status || 0);
  const message = String(error?.message || '').trim().toLowerCase();
  return status === 404 || message.includes('route not found') || message.includes('not found');
}

/**
 * Arma el comprobante de "cierre de cuenta" a partir del detalle de items
 * cubiertos que devuelve el backend en la respuesta del pago (calculado en
 * la misma transaccion que registra el pago, con la deuda real al momento
 * del cobro). No usa el estado local de React: ese puede estar desactualizado
 * si se cargo otra venta a la cuenta mientras la ficha del cliente estaba
 * abierta, lo que antes generaba tickets con montos y fechas viejas.
 */
export function buildCustomerHistoryTicketPayload({
  customer,
  coveredItems = [],
  currentUser,
  ticketKind = 'payment',
  paymentMethod = '',
  amount = null,
  cashReceived = null,
  changeDue = null
}) {
  const ticketItems = coveredItems
    .filter((item) => String(item?.name || '').trim() && Number(item?.quantity || 0) > 0)
    .map((item) => {
      const quantity = Number(item.quantity || 0) || 1;
      const lineTotal = Number(item.lineTotal || 0);
      return {
        nombre: String(item.name || '').trim(),
        quantity,
        precio_venta: quantity > 0 ? lineTotal / quantity : lineTotal
      };
    });

  // Prefijo distinto segun el tipo de comprobante: "EST" es una consulta de
  // deuda pendiente (no mueve nada), "CTA" es un recibo de pago real. Asi se
  // pueden distinguir a simple vista si alguna vez se imprimen los dos.
  const prefix = ticketKind === 'statement' ? 'EST' : 'CTA';
  const isPayment = ticketKind === 'payment';
  // El monto real cobrado (amount) puede no coincidir con la suma de
  // coveredItems: un pago parcial puede no alcanzar a cubrir ninguna venta
  // entera (ver reconcileCustomerAccountPayment en el backend), y aun asi
  // hay que imprimir el comprobante por lo que efectivamente se cobro.
  const total = isPayment && amount != null
    ? Number(amount)
    : ticketItems.reduce((sum, item) => sum + item.quantity * item.precio_venta, 0);

  return {
    // Un pago (aunque no cubra ninguna venta entera) siempre es un hecho
    // real que merece comprobante; el estado de deuda sigue necesitando
    // ventas pendientes para tener sentido. Sin amount explicito, se cae al
    // chequeo viejo por coveredItems (compatibilidad con llamadas existentes).
    hasSales: isPayment
      ? (amount != null ? Number(amount) > 0 : ticketItems.length > 0)
      : ticketItems.length > 0,
    ticket: {
      storeName: 'Super Nova',
      externalId: `${prefix}-${customer?.id || '-'}`,
      chargedAtIso: new Date().toISOString(),
      operatorName: currentUser?.name || currentUser?.username || 'Operario',
      customerName: String(customer?.name || '').trim(),
      showCustomer: true,
      // Solo el comprobante de pago lleva forma de pago; el estado de deuda no.
      paymentMethod: isPayment ? paymentMethod : '',
      cashReceived: isPayment ? cashReceived : null,
      changeDue: isPayment ? changeDue : null,
      items: ticketItems,
      total
    }
  };
}
