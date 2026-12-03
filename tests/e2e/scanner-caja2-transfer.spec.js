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
async function mockBackend(page, { pendingTransfers = [], customers = [] } = {}) {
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
    await fulfillJson(route, 200, { customers });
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

  const processedIds = new Set();
  await page.route('**/api/scanner/cart-transfers/pending', async (route) => {
    const transfers = pendingTransfers.filter((transfer) => !processedIds.has(transfer.id));
    await fulfillJson(route, 200, { ok: true, transfers });
  });

  const approveRequests = [];
  await page.route('**/api/scanner/cart-transfers/*/approve', async (route) => {
    approveRequests.push(route.request().url());
    const match = route.request().url().match(/cart-transfers\/(\d+)\/approve/);
    if (match) {
      processedIds.add(Number(match[1]));
    }
    await fulfillJson(route, 200, {
      ok: true,
      id: 1,
      saleId: 900,
      items: pendingTransfers[0]?.items || [],
      totalAmount: pendingTransfers[0]?.totalAmount || 0,
      paymentMethod: pendingTransfers[0]?.paymentMethod || 'efectivo',
      customerId: pendingTransfers[0]?.customerId || null,
      pointsUsed: pendingTransfers[0]?.pointsUsed || 0,
      pointsEarned: 0,
      createdAt: new Date().toISOString()
    });
  });

  const rejectRequests = [];
  await page.route('**/api/scanner/cart-transfers/*/reject', async (route) => {
    rejectRequests.push(route.request().url());
    const match = route.request().url().match(/cart-transfers\/(\d+)\/reject/);
    if (match) {
      processedIds.add(Number(match[1]));
    }
    await fulfillJson(route, 200, { ok: true, id: 1 });
  });

  return { transferRequests, approveRequests, rejectRequests };
}

async function addManualProduct(page, price) {
  await page
    .getByRole('group', { name: 'Productos manuales rapidos' })
    .getByRole('button', { name: 'Otros', exact: true })
    .click();
  await page.getByPlaceholder('Ej: 150').fill(String(price));
  await page.getByRole('button', { name: 'Agregar' }).click();
}

test.describe('Caja 2 arma una venta completa y la manda a aprobar', () => {
  test('mismo checkout que Caja 1 (cliente, medio de pago); al confirmar manda a aprobar y el carrito queda vacio', async ({ page }) => {
    const { transferRequests } = await mockBackend(page);

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Caja 2/i }).click();

    await addManualProduct(page, 300);
    await page.getByRole('button', { name: 'Enviar a aprobar' }).click();
    await expect(page.getByRole('dialog', { name: 'Enviar a aprobar' })).toBeVisible();

    // Mismo checkout completo que Caja 1: elige medio de pago y pone cuanto paga.
    await page.locator('#scanner-cash-received').fill('300');
    await page.getByRole('button', { name: 'Enviar a aprobar' }).last().click();

    await expect(page.getByText('Enviado a aprobar.')).toBeVisible();

    expect(transferRequests).toHaveLength(1);
    expect(transferRequests[0].paymentMethod).toBe('efectivo');
    expect(transferRequests[0].items).toHaveLength(1);
    expect(transferRequests[0].items[0].precio_venta).toBe(300);

    // El carrito de Caja 2 queda vacio: no hay mas boton para enviar.
    await expect(page.getByRole('button', { name: 'Enviar a aprobar' })).toHaveCount(0);
  });

  test('puede buscar y elegir un cliente, tanto para puntos como para cuenta corriente', async ({ page }) => {
    const { transferRequests } = await mockBackend(page, {
      customers: [
        { id: 5, name: 'Juan Perez', debtTotal: 0, loyaltyPointsBalance: 100, allowsAccountSales: true }
      ]
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Caja 2/i }).click();

    await addManualProduct(page, 300);
    await page.getByRole('button', { name: 'Enviar a aprobar' }).click();

    // Busca el cliente igual que Caja 1 (combobox por nombre/cedula).
    await page.getByLabel('Cliente (opcional)').fill('Juan');
    await page.locator('.scanner-customer-combobox-option', { hasText: 'Juan Perez' }).first().click();

    await page.locator('#scanner-cash-received').fill('300');
    await page.getByRole('button', { name: 'Enviar a aprobar' }).last().click();

    await expect(page.getByText('Enviado a aprobar.')).toBeVisible();
    expect(transferRequests).toHaveLength(1);
    expect(transferRequests[0].customerId).toBe(5);
  });
});

test.describe('Caja 1 aprueba o rechaza el pedido de Caja 2', () => {
  function buildPendingTransfer(overrides = {}) {
    return {
      id: 42,
      items: [
        { product_id: null, is_manual: 1, product_name: 'Pan', unit_price: 50, quantity: 2, line_total: 100 }
      ],
      totalAmount: 100,
      paymentMethod: 'efectivo',
      customerId: null,
      pointsUsed: 0,
      status: 'pending',
      ...overrides
    };
  }

  test('aparece el pop-up con items, medio de pago y total; "Aprobar" crea la venta', async ({ page }) => {
    const { approveRequests } = await mockBackend(page, { pendingTransfers: [buildPendingTransfer()] });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await expect(page.getByText('Llego un pedido de Caja 2')).toBeVisible();
    await expect(page.getByText('2 x Pan - $100.00')).toBeVisible();
    await expect(page.getByText('Efectivo')).toBeVisible();

    await page.getByRole('button', { name: 'Aprobar', exact: true }).click();

    await expect(page.getByText('Aprobado: la venta ya quedo registrada.')).toBeVisible();
    expect(approveRequests).toHaveLength(1);
    expect(approveRequests[0]).toContain('/cart-transfers/42/approve');
    await expect(page.getByText('Llego un pedido de Caja 2')).toHaveCount(0);
  });

  test('"No aprobar" pide confirmacion y rechaza sin crear venta', async ({ page }) => {
    const { rejectRequests, approveRequests } = await mockBackend(page, { pendingTransfers: [buildPendingTransfer()] });

    page.on('dialog', (dialog) => dialog.accept());

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await expect(page.getByText('Llego un pedido de Caja 2')).toBeVisible();
    await page.getByRole('button', { name: 'No aprobar' }).click();

    await expect(page.getByText('No aprobado. Queda registrado en Panel de Control.')).toBeVisible();
    expect(rejectRequests).toHaveLength(1);
    expect(approveRequests).toHaveLength(0);
    await expect(page.getByText('Llego un pedido de Caja 2')).toHaveCount(0);
  });
});
