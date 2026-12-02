import { expect, test } from '@playwright/test';

function buildOpenShift() {
  const nowIso = new Date().toISOString();
  return {
    id: 1,
    businessDate: '2026-11-04',
    shiftType: 'manana',
    shiftLabel: 'Manana',
    status: 'open',
    isOpen: true,
    openingCash: 1000,
    shiftOpeningCash: 1000,
    salesTotal: 0,
    salesCount: 0,
    cashSalesTotal: 0,
    cashCustomerAccountPaymentsTotal: 0,
    cashDepositsTotal: 0,
    cashPaymentsTotal: 0,
    cashExpectedTotal: 1000,
    cashCurrentTotal: 1000,
    cashTotal: 1000,
    paymentSummary: { efectivo: 0, tarjeta: 0, credito: 0, puntos: 0 },
    openedAt: nowIso,
    closedAt: null,
    openedBy: { id: 77, username: 'operario', displayName: 'Operario Test' },
    closedBy: null
  };
}

// El backend mockeado esta en otro origin que el preview server: hace falta
// CORS en la respuesta real para que el browser no descarte el fetch.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*'
};

async function fulfillJson(route, status, body) {
  if (route.request().method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: CORS_HEADERS });
    return;
  }
  await route.fulfill({ status, contentType: 'application/json', headers: CORS_HEADERS, body: JSON.stringify(body) });
}

// A diferencia del mock de otros specs (login fijo a operario), este login
// devuelve el rol segun el usuario que se mande - hace falta para loguear
// como Caja 2 o como Operario en el mismo helper.
async function mockBackend(page, { pendingTransfers = [] } = {}) {
  await page.route('**/api/**', async (route) => {
    await fulfillJson(route, 200, { ok: true });
  });

  await page.route('**/api/health', async (route) => {
    await fulfillJson(route, 200, { ok: true });
  });

  await page.route('**/api/auth/login', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    const isCaja2 = String(body.username || '') === 'caja2';
    await fulfillJson(route, 200, {
      user: {
        id: isCaja2 ? 88 : 77,
        username: isCaja2 ? 'caja2' : 'operario',
        display_name: isCaja2 ? 'Caja 2' : 'Operario Test',
        role: isCaja2 ? 'caja2' : 'operario'
      },
      session: { token: isCaja2 ? 'e2e-token-caja2' : 'e2e-token-operario' }
    });
  });

  const openShift = buildOpenShift();
  await page.route('**/api/scanner/shifts/current*', async (route) => {
    await fulfillJson(route, 200, { shiftState: { date: openShift.businessDate, shifts: [openShift], activeShift: openShift } });
  });

  await page.route('**/api/scanner/customers', async (route) => {
    await fulfillJson(route, 200, { customers: [] });
  });

  await page.route('**/api/scanner/live-state', async (route) => {
    await fulfillJson(route, 200, { ok: true });
  });

  const transferRequests = [];
  await page.route('**/api/scanner/cart-transfers', async (route) => {
    if (route.request().method() !== 'POST') {
      await fulfillJson(route, 200, { ok: true });
      return;
    }
    const body = JSON.parse(route.request().postData() || '{}');
    transferRequests.push(body);
    await fulfillJson(route, 200, { ok: true, transfer: { id: 1 } });
  });

  const acceptedIds = new Set();
  await page.route('**/api/scanner/cart-transfers/pending', async (route) => {
    const transfers = pendingTransfers.filter((transfer) => !acceptedIds.has(transfer.id));
    await fulfillJson(route, 200, { ok: true, transfers });
  });

  const acceptRequests = [];
  await page.route('**/api/scanner/cart-transfers/*/accept', async (route) => {
    acceptRequests.push(route.request().url());
    const match = route.request().url().match(/cart-transfers\/(\d+)\/accept/);
    if (match) {
      acceptedIds.add(Number(match[1]));
    }
    await fulfillJson(route, 200, { ok: true, id: 1 });
  });

  return { transferRequests, acceptRequests };
}

async function addManualProduct(page, price) {
  await page
    .getByRole('group', { name: 'Productos manuales rapidos' })
    .getByRole('button', { name: 'Otros', exact: true })
    .click();
  await page.getByPlaceholder('Ej: 150').fill(String(price));
  await page.getByRole('button', { name: 'Agregar' }).click();
}

test.describe('Caja 2 envia el carrito a Caja 1', () => {
  test('Caja 2 arma el carrito, lo envia y le queda vacio (sin pedir cliente ni medio de pago)', async ({ page }) => {
    const { transferRequests } = await mockBackend(page);

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Caja 2/i }).click();

    await addManualProduct(page, 300);
    await expect(page.getByRole('button', { name: 'Enviar a Caja 1' })).toBeVisible();

    // Caja 2 nunca ve selector de cliente ni medio de pago.
    await expect(page.getByText('Medio de cobro')).toHaveCount(0);

    await page.getByRole('button', { name: 'Enviar a Caja 1' }).click();
    await expect(page.getByText('Enviado a Caja 1.')).toBeVisible();

    expect(transferRequests).toHaveLength(1);
    expect(transferRequests[0].items).toHaveLength(1);
    expect(transferRequests[0].items[0].precio_venta).toBe(300);

    // El carrito de Caja 2 queda vacio: no hay boton de enviar ni cobrar.
    await expect(page.getByRole('button', { name: 'Enviar a Caja 1' })).toHaveCount(0);
  });
});

test.describe('Caja 1 recibe el pedido de Caja 2', () => {
  test('aparece el pop-up con los items y el total, y "Agregar a la caja" lo suma al carrito de Caja 1', async ({ page }) => {
    const pendingTransfer = {
      id: 42,
      items: [
        { id: 'manual-line-1', productId: null, isManual: true, nombre: 'Pan', precio_venta: 50, quantity: 2 }
      ],
      totalAmount: 100,
      status: 'pending'
    };
    const { acceptRequests } = await mockBackend(page, { pendingTransfers: [pendingTransfer] });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await expect(page.getByText('Llego un pedido de Caja 2')).toBeVisible();
    await expect(page.getByText('2 x Pan - $100.00')).toBeVisible();

    await page.getByRole('button', { name: 'Agregar a la caja' }).click();

    await expect(page.getByText('Agregado a la caja.')).toBeVisible();
    expect(acceptRequests).toHaveLength(1);
    expect(acceptRequests[0]).toContain('/cart-transfers/42/accept');

    // El pop-up se cierra y el item quedo sumado al carrito de Caja 1.
    await expect(page.getByText('Llego un pedido de Caja 2')).toHaveCount(0);
    await expect(page.getByText('Pan')).toBeVisible();
  });
});
