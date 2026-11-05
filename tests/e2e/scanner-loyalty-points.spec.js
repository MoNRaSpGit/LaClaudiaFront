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

// El backend mockeado esta en otro origin que el preview server, asi que el
// browser hace un preflight OPTIONS y exige headers CORS en la respuesta
// real. Sin esto, page.route() devuelve el body correcto pero el browser lo
// descarta como net::ERR_FAILED.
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

async function mockBackend(page, { customers = [] } = {}) {
  // Red de seguridad: cualquier llamada a /api no mockeada explicitamente mas
  // abajo se corta aca. VITE_API_URL de este build apunta al backend real de
  // produccion - esto asegura que ninguna venta de esta prueba llegue ahi.
  await page.route('**/api/**', async (route) => {
    await fulfillJson(route, 200, { ok: true });
  });

  await page.route('**/api/health', async (route) => {
    await fulfillJson(route, 200, { ok: true });
  });

  await page.route('**/api/auth/login', async (route) => {
    await fulfillJson(route, 200, {
      user: { id: 77, username: 'operario', display_name: 'Operario Test', role: 'operario' },
      session: { token: 'e2e-token-operario' }
    });
  });

  const openShift = buildOpenShift();
  await page.route('**/api/scanner/shifts/current*', async (route) => {
    await fulfillJson(route, 200, { shiftState: { date: openShift.businessDate, shifts: [openShift], activeShift: openShift } });
  });

  await page.route('**/api/scanner/customers', async (route) => {
    await fulfillJson(route, 200, { customers });
  });

  const saleRequests = [];
  await page.route('**/api/scanner/sales', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    saleRequests.push(body);
    await fulfillJson(route, 200, { ok: true, id: `sale-${saleRequests.length}` });
  });

  await page.route('**/api/scanner/live-state', async (route) => {
    await fulfillJson(route, 200, { ok: true });
  });

  return saleRequests;
}

// La UI no tiene un boton generico "Producto manual": son 5 botones de
// categoria rapida (Fruta/Verduras, Fiambre, Fideo, Producto x kg, Otros) que
// abren el mismo modal. Usamos "Otros" como equivalente generico.
// El selector de cliente ahora es un combobox buscable (input de texto + lista
// de opciones), no un <select>. Escribe el termino de busqueda y clickea la
// opcion que matchea por nombre.
async function selectCustomerByName(page, labelText, searchTerm, optionName) {
  const input = page.getByLabel(labelText);
  await input.fill(searchTerm);
  await page.locator('.scanner-customer-combobox-option', { hasText: optionName }).first().click();
}

async function addManualProduct(page, price) {
  await page
    .getByRole('group', { name: 'Productos manuales rapidos' })
    .getByRole('button', { name: 'Otros', exact: true })
    .click();
  await page.getByPlaceholder('Ej: 150').fill(String(price));
  await page.getByRole('button', { name: 'Agregar' }).click();
}

test.describe('Puntos de fidelidad en el checkout', () => {
  test('permite elegir un cliente en efectivo (opcional) y usar sus puntos como descuento parcial', async ({ page }) => {
    const saleRequests = await mockBackend(page, {
      customers: [{ id: 5, name: 'Juan Perez', debtTotal: 0, loyaltyPointsBalance: 100 }]
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await addManualProduct(page, 500);

    await page.getByRole('button', { name: 'Cobrar' }).click();
    await expect(page.getByRole('dialog', { name: 'Confirmar cobro' })).toBeVisible();

    // El selector de cliente esta disponible aunque el medio de pago sea
    // efectivo (antes solo aparecia para "Cuenta").
    await selectCustomerByName(page, 'Cliente (opcional)', 'Juan', 'Juan Perez');

    await page.getByLabel(/Usar puntos/).fill('100');
    await expect(page.getByText('Descuento de $100.00. Resta cobrar $400.00.')).toBeVisible();

    await page.locator('#scanner-cash-received').fill('400');
    await page.getByRole('button', { name: 'Confirmar' }).click();

    await expect(page.getByText('Compra confirmada')).toBeVisible();
    expect(saleRequests).toHaveLength(1);
    expect(saleRequests[0].customerId).toBe(5);
    expect(saleRequests[0].pointsToUse).toBe(100);
    expect(saleRequests[0].paymentMethod).toBe('efectivo');
  });

  test('no deja usar mas puntos de los que tiene el cliente ni mas que el total', async ({ page }) => {
    await mockBackend(page, {
      customers: [{ id: 9, name: 'Cliente Con Pocos Puntos', debtTotal: 0, loyaltyPointsBalance: 20 }]
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await addManualProduct(page, 500);
    await page.getByRole('button', { name: 'Cobrar' }).click();
    await expect(page.getByRole('dialog', { name: 'Confirmar cobro' })).toBeVisible();

    await selectCustomerByName(page, 'Cliente (opcional)', 'Pocos', 'Cliente Con Pocos Puntos');
    // Tiene 20 puntos, pide usar 20 -> no hay error, el tope es su propio saldo.
    await page.getByLabel(/Usar puntos/).fill('20');
    await expect(page.getByText(/Maximo 20 puntos/)).toHaveCount(0);

    // Intenta forzar mas de lo que tiene -> el input tiene max=20 asi que el
    // navegador no deja escribir un numero mayor sin que quede marcado invalido;
    // probamos escribiendo igual y chequeando el mensaje de error inline.
    await page.getByLabel(/Usar puntos/).fill('999');
    await expect(page.getByText(/Maximo 20 puntos/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirmar' })).toBeDisabled();
  });

  test('cuando los puntos cubren todo el total, no pide efectivo y no hace falta abrir el cajon', async ({ page }) => {
    const saleRequests = await mockBackend(page, {
      customers: [{ id: 3, name: 'Cliente Puntos Completos', debtTotal: 0, loyaltyPointsBalance: 500 }]
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await addManualProduct(page, 150);
    await page.getByRole('button', { name: 'Cobrar' }).click();
    await expect(page.getByRole('dialog', { name: 'Confirmar cobro' })).toBeVisible();

    await selectCustomerByName(page, 'Cliente (opcional)', 'Completos', 'Cliente Puntos Completos');
    await page.getByLabel(/Usar puntos/).fill('150');

    await expect(page.getByText('Descuento de $150.00. Cubre toda la compra.')).toBeVisible();
    await expect(page.locator('#scanner-cash-received')).toHaveCount(0);
    await expect(page.getByText('Cubierto completamente con puntos, no entra efectivo.')).toBeVisible();

    await page.getByRole('button', { name: 'Confirmar' }).click();
    await expect(page.getByText('Compra confirmada')).toBeVisible();

    expect(saleRequests).toHaveLength(1);
    expect(saleRequests[0].pointsToUse).toBe(150);
  });

  test('un cliente sin cuenta corriente habilitada no aparece en el selector de Cuenta, pero si suma/usa puntos en efectivo', async ({ page }) => {
    const saleRequests = await mockBackend(page, {
      customers: [
        { id: 1, name: 'Cliente Solo Puntos', debtTotal: 0, loyaltyPointsBalance: 50, allowsAccountSales: false },
        { id: 2, name: 'Cliente Cuenta Corriente', debtTotal: 0, loyaltyPointsBalance: 0, allowsAccountSales: true }
      ]
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Entrar como Operario/i }).click();

    await addManualProduct(page, 300);
    await page.getByRole('button', { name: 'Cobrar' }).click();
    await expect(page.getByRole('dialog', { name: 'Confirmar cobro' })).toBeVisible();

    // En efectivo (el default) aparecen los dos clientes.
    const customerInput = page.getByLabel('Cliente (opcional)');
    await customerInput.click();
    await expect(page.locator('.scanner-customer-combobox-option')).toHaveCount(2);
    await selectCustomerByName(page, 'Cliente (opcional)', 'Solo Puntos', 'Cliente Solo Puntos');
    await page.getByLabel(/Usar puntos/).fill('50');
    await page.locator('#scanner-cash-received').fill('250');
    // El cobro es optimista (el toast aparece antes de que la llamada de red
    // termine): esperamos la respuesta real antes de revisar saleRequests.
    const [firstSaleResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().includes('/api/scanner/sales')),
      page.getByRole('button', { name: 'Confirmar' }).click()
    ]);
    void firstSaleResponse;
    await expect(page.getByText('Compra confirmada')).toBeVisible();

    expect(saleRequests).toHaveLength(1);
    expect(saleRequests[0].customerId).toBe(1);
    expect(saleRequests[0].pointsToUse).toBe(50);

    // Nueva venta: cambio a "Cuenta" y el cliente solo-puntos ya no aparece.
    await addManualProduct(page, 100);
    await page.getByRole('button', { name: 'Cobrar' }).click();
    await expect(page.getByRole('dialog', { name: 'Confirmar cobro' })).toBeVisible();
    // El radio esta debajo de un span estilizado que intercepta el click normal.
    await page.getByRole('radio', { name: 'Cuenta' }).check({ force: true });

    const accountCustomerInput = page.getByLabel('Cliente');
    await accountCustomerInput.click();
    await expect(page.locator('.scanner-customer-combobox-option')).toHaveCount(1);
    await expect(page.locator('.scanner-customer-combobox-option', { hasText: 'Cliente Solo Puntos' })).toHaveCount(0);
    await selectCustomerByName(page, 'Cliente', 'Cuenta Corriente', 'Cliente Cuenta Corriente');
    const [secondSaleResponse] = await Promise.all([
      page.waitForResponse((response) => response.url().includes('/api/scanner/sales')),
      page.getByRole('button', { name: 'Confirmar' }).click()
    ]);
    void secondSaleResponse;
    await expect(page.getByText('Compra confirmada').last()).toBeVisible();

    expect(saleRequests).toHaveLength(2);
    expect(saleRequests[1].customerId).toBe(2);
  });
});
