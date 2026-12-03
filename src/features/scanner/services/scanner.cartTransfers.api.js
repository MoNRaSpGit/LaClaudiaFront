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

export async function fetchScannerCartTransfersHistory({ token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/cart-transfers/history`, {
    headers: buildHeaders({ token })
  });
}

export async function approveScannerCartTransfer(transferId, { token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/cart-transfers/${Number(transferId)}/approve`, {
    method: 'PATCH',
    headers: buildHeaders({ token })
  });
}

export async function rejectScannerCartTransfer(transferId, { token } = {}) {
  return fetchJson(`${apiUrl}/api/scanner/cart-transfers/${Number(transferId)}/reject`, {
    method: 'PATCH',
    headers: buildHeaders({ token })
  });
}
