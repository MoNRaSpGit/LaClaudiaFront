import { createSelector, createSlice } from '@reduxjs/toolkit';

const STORAGE_KEY = 'scanner_state_v1';
let persistTimeoutId = null;
let persistIdleCallbackId = null;
let latestPersistPayload = null;

const initialState = {
  scanBarcode: '',
  scanStatus: 'idle',
  scanError: '',
  cartItems: [],
  lastScannedItemId: null,
  lastScannedAt: null,
  liveEditor: null
};

function readPersistedScannerState() {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    // Migracion desde el formato viejo con Caja 1 / Caja 2: lo que hubiera
    // quedado en Caja 1 se recupera tal cual, lo de Caja 2 se descarta (esa
    // funcionalidad dejo de existir como carrito local).
    if (parsed.cajas && typeof parsed.cajas === 'object') {
      const caja1 = parsed.cajas.caja1 || {};
      return {
        ...initialState,
        cartItems: Array.isArray(caja1.cartItems) ? caja1.cartItems : [],
        lastScannedItemId: caja1.lastScannedItemId || null,
        lastScannedAt: caja1.lastScannedAt || null,
        liveEditor: caja1.liveEditor || null
      };
    }

    if (Array.isArray(parsed.cartItems)) {
      return {
        ...initialState,
        cartItems: parsed.cartItems || [],
        lastScannedItemId: parsed.lastScannedItemId || null,
        lastScannedAt: parsed.lastScannedAt || null,
        liveEditor: parsed.liveEditor || null
      };
    }

    return null;
  } catch (_error) {
    return null;
  }
}

function persistScannerState(state) {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return;
  }

  latestPersistPayload = {
    cartItems: Array.isArray(state.cartItems) ? state.cartItems : [],
    lastScannedItemId: state.lastScannedItemId || null,
    lastScannedAt: state.lastScannedAt || null,
    liveEditor: state.liveEditor || null
  };

  if (persistTimeoutId) {
    clearTimeout(persistTimeoutId);
    persistTimeoutId = null;
  }
  if (persistIdleCallbackId && typeof window.cancelIdleCallback === 'function') {
    window.cancelIdleCallback(persistIdleCallbackId);
    persistIdleCallbackId = null;
  }

  const flushPersist = () => {
    persistTimeoutId = null;
    persistIdleCallbackId = null;

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(latestPersistPayload));
    } catch (_error) {
      // Ignore persistence errors to keep scanner flow uninterrupted.
    }
  };

  if (typeof window.requestIdleCallback === 'function') {
    persistIdleCallbackId = window.requestIdleCallback(flushPersist, { timeout: 250 });
    return;
  }

  persistTimeoutId = setTimeout(flushPersist, 80);
}

const hydratedInitialState = readPersistedScannerState() || initialState;

function calculateTotals(cartItems = []) {
  return cartItems.reduce(
    (acc, item) => {
      const quantity = Number(item.quantity || 1);
      const unitPrice = Number(item.precio_venta || 0);
      acc.items += quantity;
      acc.total += unitPrice * quantity;
      return acc;
    },
    { items: 0, total: 0 }
  );
}

const scannerSlice = createSlice({
  name: 'scanner',
  initialState: hydratedInitialState,
  reducers: {
    setScanBarcode(state, action) {
      state.scanBarcode = action.payload;
    },
    setScanLoading(state) {
      state.scanStatus = 'loading';
      state.scanError = '';
      persistScannerState(state);
    },
    addScannedProduct(state, action) {
      // El precio/nombre viene siempre del lookup fresco (backend/cache de
      // lookup, que ya se actualiza solo al editar un producto) - no se pisa
      // con ninguna "correccion" guardada localmente en este dispositivo. Asi
      // el catalogo real (la base) manda siempre, en cualquier caja.
      const product = action.payload || {};
      state.scanStatus = 'ok';
      state.scanError = '';
      state.scanBarcode = '';

      const existing = state.cartItems.find((item) => String(item.id) === String(product.id));
      if (existing) {
        existing.quantity += 1;
        existing.scannedAt = new Date().toISOString();
        state.cartItems = [
          existing,
          ...state.cartItems.filter((entry) => String(entry.id) !== String(existing.id))
        ];
        state.lastScannedItemId = existing.id;
        state.lastScannedAt = existing.scannedAt;
        persistScannerState(state);
        return;
      }

      const scannedAt = new Date().toISOString();
      state.cartItems.unshift({
        ...product,
        quantity: 1,
        scannedAt
      });
      state.lastScannedItemId = product.id;
      state.lastScannedAt = scannedAt;
      persistScannerState(state);
    },
    setScanError(state, action) {
      state.scanStatus = 'error';
      state.scanError = action.payload;
      persistScannerState(state);
    },
    decrementCartItem(state, action) {
      const itemId = String(action.payload);
      const item = state.cartItems.find((entry) => String(entry.id) === itemId);
      if (!item) {
        return;
      }
      item.quantity -= 1;
      if (item.quantity <= 0) {
        state.cartItems = state.cartItems.filter((entry) => String(entry.id) !== itemId);
      }
      persistScannerState(state);
    },
    updateCartItem(state, action) {
      const payload = action.payload || {};
      const itemId = String(payload.id || '');
      const item = state.cartItems.find((entry) => String(entry.id) === itemId);
      if (!item) {
        return;
      }

      if (payload.nombre !== undefined) {
        item.nombre = String(payload.nombre || '').trim() || item.nombre;
      }
      if (payload.precio_venta !== undefined) {
        item.precio_venta = Number(payload.precio_venta || item.precio_venta);
      }
      if (payload.thumbnail_url !== undefined) {
        item.thumbnail_url = payload.thumbnail_url || null;
      }

      persistScannerState(state);
    },
    setQuickAddSyncState(state, action) {
      const payload = action.payload || {};
      const itemId = String(payload.id || '');
      const item = state.cartItems.find((entry) => String(entry.id) === itemId);
      if (!item) {
        return;
      }

      item.isQuickAddPending = Boolean(payload.isQuickAddPending);
      item.quickAddSyncError = String(payload.quickAddSyncError || '').trim();
      persistScannerState(state);
    },
    reconcileQuickAddProduct(state, action) {
      const payload = action.payload || {};
      const tempId = String(payload.tempId || '');
      const serverItem = payload.item || null;
      if (!tempId || !serverItem?.id) {
        return;
      }

      const optimisticIndex = state.cartItems.findIndex((entry) => String(entry.id) === tempId);
      if (optimisticIndex === -1) {
        return;
      }

      const optimisticItem = state.cartItems[optimisticIndex];
      const existingServerIndex = state.cartItems.findIndex(
        (entry) => String(entry.id) === String(serverItem.id) && String(entry.id) !== tempId
      );

      if (existingServerIndex !== -1) {
        const existingServerItem = state.cartItems[existingServerIndex];
        existingServerItem.quantity += Number(optimisticItem.quantity || 1);
        existingServerItem.scannedAt = optimisticItem.scannedAt || existingServerItem.scannedAt;
        state.cartItems.splice(optimisticIndex, 1);
        state.lastScannedItemId = existingServerItem.id;
        state.lastScannedAt = existingServerItem.scannedAt || state.lastScannedAt;
        persistScannerState(state);
        return;
      }

      state.cartItems[optimisticIndex] = {
        ...serverItem,
        quantity: Number(optimisticItem.quantity || 1),
        scannedAt: optimisticItem.scannedAt,
        isQuickAddPending: false,
        quickAddSyncError: ''
      };
      state.lastScannedItemId = serverItem.id;
      state.lastScannedAt = optimisticItem.scannedAt || state.lastScannedAt;
      persistScannerState(state);
    },
    // Suma al carrito actual items que llegaron de otra caja (ver Caja 2 /
    // transferencias). A diferencia de addScannedProduct, acepta varios items
    // de una - si algo ya esta en el carrito por id, suma cantidades en vez de
    // duplicar la linea.
    mergeIncomingItems(state, action) {
      const items = Array.isArray(action.payload) ? action.payload : [];
      if (!items.length) {
        return;
      }

      items.forEach((incoming) => {
        const incomingId = String(incoming.id || '');
        const existing = incomingId
          ? state.cartItems.find((entry) => String(entry.id) === incomingId)
          : null;

        if (existing) {
          existing.quantity += Number(incoming.quantity || 1);
          existing.scannedAt = new Date().toISOString();
          return;
        }

        state.cartItems.unshift({
          ...incoming,
          quantity: Number(incoming.quantity || 1),
          scannedAt: new Date().toISOString()
        });
      });

      state.lastScannedItemId = state.cartItems[0]?.id || state.lastScannedItemId;
      state.lastScannedAt = new Date().toISOString();
      persistScannerState(state);
    },
    clearCart(state) {
      state.cartItems = [];
      state.scanStatus = 'idle';
      state.scanError = '';
      state.scanBarcode = '';
      state.lastScannedItemId = null;
      state.lastScannedAt = null;
      persistScannerState(state);
    },
    setLiveEditor(state, action) {
      const payload = action.payload || {};
      state.liveEditor = {
        type: payload.type || 'manual',
        title: payload.title || '',
        description: payload.description || '',
        draft: payload.draft || null
      };
      persistScannerState(state);
    },
    updateLiveEditorDraft(state, action) {
      if (!state.liveEditor) {
        return;
      }
      state.liveEditor.draft = {
        ...(state.liveEditor.draft || {}),
        ...(action.payload || {})
      };
      persistScannerState(state);
    },
    clearLiveEditor(state) {
      state.liveEditor = null;
      persistScannerState(state);
    },
    resetScannerState() {
      persistScannerState(initialState);
      return { ...initialState, cartItems: [] };
    }
  }
});

export const {
  setScanBarcode,
  setScanLoading,
  addScannedProduct,
  setScanError,
  decrementCartItem,
  updateCartItem,
  setQuickAddSyncState,
  reconcileQuickAddProduct,
  mergeIncomingItems,
  clearCart,
  resetScannerState,
  setLiveEditor,
  updateLiveEditorDraft,
  clearLiveEditor
} = scannerSlice.actions;

export const selectScannerCartItems = (state) => state.scanner.cartItems;
export const selectScannerTotals = createSelector(
  [selectScannerCartItems],
  (cartItems) => calculateTotals(cartItems)
);

export default scannerSlice.reducer;
