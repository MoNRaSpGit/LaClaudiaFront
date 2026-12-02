import { apiUrl, buildHeaders, fetchJson } from '../../../shared/services/httpClient';

export async function sendScannerCartTransfer(payload, { token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/cart-transfers`, {
    method: 'POST',
    headers: buildHeaders({ token, json: true }),
    body: JSON.stringify(payload)
  });
}

export async function fetchPendingScannerCartTransfers({ token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/cart-transfers/pending`, {
    headers: buildHeaders({ token })
  });
}

export async function acceptScannerCartTransfer(transferId, { token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/cart-transfers/${Number(transferId)}/accept`, {
    method: 'PATCH',
    headers: buildHeaders({ token })
  });
}
