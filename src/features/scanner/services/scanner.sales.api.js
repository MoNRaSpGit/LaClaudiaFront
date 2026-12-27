import { apiUrl, buildHeaders, fetchJson } from '../../../shared/services/httpClient';

export async function updateScannerSalePaymentMethod(saleId, paymentMethod, { token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/sales/${Number(saleId)}/payment-method`, {
    method: 'PATCH',
    headers: buildHeaders({ token, json: true }),
    body: JSON.stringify({ paymentMethod })
  });
}

export async function voidScannerSale(saleId, { token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/sales/${Number(saleId)}`, {
    method: 'DELETE',
    headers: buildHeaders({ token })
  });
}
