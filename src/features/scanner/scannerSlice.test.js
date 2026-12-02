import { beforeEach, describe, expect, it, vi } from 'vitest';
import scannerReducer, {
  addScannedProduct,
  clearCart,
  decrementCartItem,
  mergeIncomingItems,
  resetScannerState,
  selectScannerTotals,
  updateCartItem
} from './scannerSlice';

function createProduct(overrides = {}) {
  return {
    id: 10,
    nombre: 'Producto Test',
    precio_venta: 100,
    ...overrides
  };
}

describe('scannerSlice - carrito', () => {
  it('acumula cantidad cuando se escanea el mismo producto', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct()));
    state = scannerReducer(state, addScannedProduct(createProduct()));

    expect(state.cartItems).toHaveLength(1);
    expect(state.cartItems[0].quantity).toBe(2);
    expect(state.scanStatus).toBe('ok');
    expect(state.scanError).toBe('');
  });

  it('elimina la linea del carrito cuando la cantidad llega a cero', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct({ id: 20 })));
    state = scannerReducer(state, decrementCartItem(20));

    expect(state.cartItems).toHaveLength(0);
  });

  it('calcula totales de carrito para panel/cobro', () => {
    const state = {
      scanner: {
        cartItems: [{ id: 1, quantity: 2, precio_venta: 10.5 }, { id: 2, quantity: 1, precio_venta: 3 }]
      }
    };

    expect(selectScannerTotals(state)).toEqual({ items: 3, total: 24 });
  });

  it('actualiza producto del carrito al guardar edicion', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct({ id: 30, nombre: 'Leche', precio_venta: 40 })));
    state = scannerReducer(
      state,
      updateCartItem({
        id: 30,
        nombre: 'Leche Entera',
        precio_venta: 55.5,
        thumbnail_url: 'https://img.local/leche.jpg'
      })
    );

    expect(state.cartItems[0].nombre).toBe('Leche Entera');
    expect(state.cartItems[0].precio_venta).toBe(55.5);
    expect(state.cartItems[0].thumbnail_url).toBe('https://img.local/leche.jpg');
  });

  it('no vuelve a aplicar un precio editado en una venta vieja al re-escanear el mismo producto despues (caso real: Grasa vacuna Dori)', () => {
    let state = scannerReducer(undefined, { type: 'init' });

    state = scannerReducer(state, addScannedProduct(createProduct({ id: 40, nombre: 'Grasa vacuna Dori', precio_venta: 50 })));
    state = scannerReducer(state, updateCartItem({ id: 40, precio_venta: 30 }));
    expect(state.cartItems[0].precio_venta).toBe(30);

    state = scannerReducer(state, clearCart());

    state = scannerReducer(state, addScannedProduct(createProduct({ id: 40, nombre: 'Grasa vacuna Dori', precio_venta: 50 })));
    expect(state.cartItems[0].precio_venta).toBe(50);
  });

  it('resetea el carrito al cerrar sesion', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct({ id: 99 })));

    state = scannerReducer(state, resetScannerState());

    expect(state.cartItems).toHaveLength(0);
    expect(state.liveEditor).toBeNull();
  });
});

describe('scannerSlice - mergeIncomingItems (pedido recibido de Caja 2)', () => {
  it('agrega items nuevos al carrito actual', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct({ id: 1, nombre: 'Yerba', precio_venta: 100 })));

    state = scannerReducer(state, mergeIncomingItems([
      { id: 'transfer-item-0', productId: 55, isManual: false, nombre: 'Gaseosa', precio_venta: 80, quantity: 2 }
    ]));

    expect(state.cartItems).toHaveLength(2);
    expect(state.cartItems.find((item) => item.id === 'transfer-item-0').quantity).toBe(2);
    // Lo que ya estaba en el carrito (Yerba) sigue intacto.
    expect(state.cartItems.find((item) => item.id === 1).quantity).toBe(1);
  });

  it('si el mismo producto ya esta en el carrito, suma cantidades en vez de duplicar la linea', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct({ id: 55, nombre: 'Gaseosa', precio_venta: 80 })));

    state = scannerReducer(state, mergeIncomingItems([
      { id: 55, productId: 55, isManual: false, nombre: 'Gaseosa', precio_venta: 80, quantity: 3 }
    ]));

    expect(state.cartItems).toHaveLength(1);
    expect(state.cartItems[0].quantity).toBe(4);
  });

  it('no hace nada si la lista de items viene vacia', () => {
    let state = scannerReducer(undefined, { type: 'init' });
    state = scannerReducer(state, addScannedProduct(createProduct({ id: 1 })));
    const before = state;

    state = scannerReducer(state, mergeIncomingItems([]));

    expect(state).toEqual(before);
  });
});

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
    clear() {
      data.clear();
    }
  };
}

describe('scannerSlice - migracion desde formatos guardados viejos', () => {
  const STORAGE_KEY = 'scanner_state_v1';

  beforeEach(() => {
    globalThis.window = {
      localStorage: createMemoryStorage(),
      requestIdleCallback: undefined,
      cancelIdleCallback: undefined
    };
  });

  it('carga un carrito ya guardado en el formato actual (sin Caja 1/Caja 2) tal cual', async () => {
    const currentShapePayload = {
      cartItems: [
        { id: 1, nombre: 'Producto', precio_venta: 55, quantity: 3 }
      ],
      lastScannedItemId: 1,
      lastScannedAt: '2026-09-01T10:00:00.000Z',
      liveEditor: null
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(currentShapePayload));

    vi.resetModules();
    const fresh = await import('./scannerSlice');
    const state = fresh.default(undefined, { type: 'init' });

    expect(state.cartItems).toEqual(currentShapePayload.cartItems);
    expect(state.lastScannedItemId).toBe(1);
  });

  it('migra el formato viejo con Caja 1 / Caja 2: recupera Caja 1 y descarta Caja 2', async () => {
    const oldCajasShapePayload = {
      activeCajaId: 'caja2',
      cajas: {
        caja1: { cartItems: [{ id: 1, nombre: 'A', precio_venta: 10, quantity: 1 }], lastScannedItemId: 1 },
        caja2: { cartItems: [{ id: 2, nombre: 'B', precio_venta: 20, quantity: 1 }] }
      }
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(oldCajasShapePayload));

    vi.resetModules();
    const fresh = await import('./scannerSlice');
    const state = fresh.default(undefined, { type: 'init' });

    expect(state.cartItems).toEqual(oldCajasShapePayload.cajas.caja1.cartItems);
    expect(state.lastScannedItemId).toBe(1);
  });
});
