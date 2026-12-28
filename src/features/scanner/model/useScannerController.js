import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  addScannedProduct,
  clearLiveEditor,
  clearCart,
  decrementCartItem,
  reconcileQuickAddProduct,
  selectScannerTotals,
  setScanBarcode,
  setScanError,
  setQuickAddSyncState,
  setLiveEditor,
  setScanLoading,
  updateCartItem,
  updateLiveEditorDraft
} from '../scannerSlice';
import { createScannerProduct, fetchProductByBarcode, preloadScannerProductLookupCache, updateScannerProduct, warmScannerProductLookupCache } from '../services/scanner.api';
import { fetchScannerShiftState } from '../services/scanner.shifts.api';
import { enqueueScannerSale } from '../services/scanner.salesQueue';
import { sendScannerCartTransfer } from '../services/scanner.cartTransfers.api';
import { parsePositiveAmount } from '../../../shared/lib/number';
import { toUserErrorMessage } from '../../../shared/lib/userErrorMessages';

const EMPTY_SHIFT_STATE = {
  date: null,
  shifts: [],
  activeShift: null,
  isLoading: true,
  error: ''
};

export function useScannerController({ currentUser } = {}) {
  const dispatch = useDispatch();
  const scannerState = useSelector((state) => state.scanner);
  const totals = useSelector(selectScannerTotals);
  const [shiftState, setShiftState] = useState(EMPTY_SHIFT_STATE);
  const shiftStateRequestRef = useRef(0);
  const shiftRefreshIntervalRef = useRef(null);

  function isBarcodeNotFoundError(error) {
    const message = String(error?.message || '').toLowerCase();
    return message.includes('no encontrado') || message.includes('404');
  }

  const refreshShiftState = useCallback(async ({ silent = false } = {}) => {
    if (!currentUser?.sessionToken) {
      setShiftState(EMPTY_SHIFT_STATE);
      return { ok: false, code: 'NO_TOKEN' };
    }

    const requestId = shiftStateRequestRef.current + 1;
    shiftStateRequestRef.current = requestId;
    if (!silent) {
      setShiftState((current) => ({
        ...current,
        isLoading: true,
        error: ''
      }));
    }

    try {
      const response = await fetchScannerShiftState({
        token: currentUser.sessionToken
      });
      if (shiftStateRequestRef.current !== requestId) {
        return { ok: false, code: 'STALE_RESPONSE' };
      }

      const nextShiftState = response?.shiftState || EMPTY_SHIFT_STATE;
      setShiftState({
        date: nextShiftState.date || null,
        shifts: Array.isArray(nextShiftState.shifts) ? nextShiftState.shifts : [],
        activeShift: nextShiftState.activeShift || null,
        isLoading: false,
        error: ''
      });

      return {
        ok: true,
        shiftState: nextShiftState
      };
    } catch (error) {
      if (shiftStateRequestRef.current !== requestId) {
        return { ok: false, code: 'STALE_RESPONSE' };
      }

      const message = toUserErrorMessage(error, { context: 'scanner_lookup' });
      setShiftState((current) => ({
        ...current,
        isLoading: false,
        error: message
      }));
      return {
        ok: false,
        error,
        message
      };
    }
  }, [currentUser?.sessionToken]);

  async function scanCurrentBarcode(rawBarcode = '') {
    const normalizedBarcode = String(rawBarcode || scannerState.scanBarcode || '').trim();
    if (!normalizedBarcode) {
      dispatch(setScanError('Ingresa un barcode valido para escanear.'));
      return { ok: false, code: 'EMPTY_BARCODE' };
    }

    if (!shiftState.activeShift) {
      dispatch(setScanError('Abrir turno'));
      return { ok: false, code: 'SHIFT_CLOSED' };
    }

    dispatch(setScanLoading());
    try {
      const data = await fetchProductByBarcode(normalizedBarcode);
      dispatch(addScannedProduct(data.item));
      return { ok: true };
    } catch (error) {
      if (isBarcodeNotFoundError(error)) {
        dispatch(setScanError(`Barcode ${normalizedBarcode} no encontrado. Carga rapida habilitada.`));
        return {
          ok: false,
          code: 'NOT_FOUND',
          barcode: normalizedBarcode
        };
      }
      dispatch(setScanError(toUserErrorMessage(error, { context: 'scanner_lookup' })));
      return { ok: false, code: 'UNKNOWN_ERROR' };
    }
  }

  function addManualProduct(rawValue, options = {}) {
    if (!shiftState.activeShift) {
      dispatch(setScanError('Abrir turno'));
      return false;
    }

    const manualPrice = parsePositiveAmount(rawValue);
    const manualName = String(options?.manualName || 'Producto Manual').trim() || 'Producto Manual';
    const manualCategory = String(options?.manualCategory || 'manual').trim() || 'manual';

    if (manualPrice === null) {
      dispatch(setScanError('Ingresa un valor numerico valido mayor a 0.'));
      return false;
    }

    dispatch(
      addScannedProduct({
        id: `manual-line-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        productId: null,
        isManual: true,
        nombre: manualName,
        precio_venta: manualPrice,
        stock_actual: 0,
        categoria: manualCategory,
        barcode: '',
        barcode_normalized: '',
        tiene_imagen: false,
        thumbnail_url: null
      })
    );

    return true;
  }

  function addQuickBarcodeProduct({ barcode, rawName, rawValue }, options = {}) {
    if (!shiftState.activeShift) {
      dispatch(setScanError('Abrir turno'));
      return false;
    }

    const manualPrice = parsePositiveAmount(rawValue);
    if (manualPrice === null) {
      dispatch(setScanError('Ingresa un valor numerico valido mayor a 0.'));
      return false;
    }

    const normalizedBarcode = String(barcode || '').trim();
    const normalizedName = String(rawName || '').trim() || 'Producto Manual';
    const tempId = `quick-add-${normalizedBarcode || Date.now()}`;
    const optimisticItem = {
      id: tempId,
      productId: null,
      isManual: true,
      nombre: normalizedName,
      precio_venta: manualPrice,
      stock_actual: 0,
      categoria: 'quick_add',
      barcode: normalizedBarcode,
      barcode_normalized: normalizedBarcode,
      tiene_imagen: false,
      thumbnail_url: null,
      isQuickAddPending: true,
      quickAddSyncError: ''
    };

    dispatch(addScannedProduct(optimisticItem));

    createScannerProduct(
      {
        barcode: normalizedBarcode,
        nombre: normalizedName,
        precio_venta: manualPrice
      },
      { token: currentUser?.sessionToken || '' }
    )
      .then((data) => {
        dispatch(reconcileQuickAddProduct({
          tempId,
          item: data?.item || null
        }));
        options?.onBackgroundSuccess?.(data);
      })
      .catch((error) => {
        dispatch(setQuickAddSyncState({
          id: tempId,
          isQuickAddPending: false,
          quickAddSyncError: toUserErrorMessage(error, { context: 'scanner_edit' })
        }));
        options?.onBackgroundError?.({
          error,
          barcode: normalizedBarcode,
          nombre: normalizedName
        });
      });

    return true;
  }

  function normalizePaymentMethod(rawValue) {
    const normalized = String(rawValue || '').trim().toLowerCase();
    if (normalized === 'efectivo' || normalized === 'tarjeta' || normalized === 'cuenta') {
      return normalized;
    }
    if (normalized === 'debito' || normalized === 'credito') {
      return 'tarjeta';
    }
    return 'efectivo';
  }

  async function chargeCart(rawChargeOptions = 'efectivo') {
    const snapshotItems = scannerState.cartItems.map((item) => ({
      id: item.id,
      productId: item.isManual ? null : (item.productId ?? item.id),
      isManual: Boolean(item.isManual),
      nombre: item.nombre,
      precio_venta: Number(item.precio_venta || 0),
      quantity: Number(item.quantity || 1),
      thumbnail_url: item.thumbnail_url || null
    }));

    if (!snapshotItems.length) {
      dispatch(clearCart());
      return { ok: false, code: 'EMPTY_CART' };
    }

    const shiftSnapshot = await refreshShiftState({ silent: true });
    if (!shiftSnapshot?.ok || !shiftSnapshot?.shiftState?.activeShift) {
      dispatch(setScanError('Abrir turno'));
      return { ok: false, code: 'SHIFT_CLOSED' };
    }

    const chargedAtIso = new Date().toISOString();
    const externalId = `sale-${Date.now()}`;
    const chargeOptions = typeof rawChargeOptions === 'string'
      ? { paymentMethod: rawChargeOptions }
      : (rawChargeOptions || {});
    const paymentMethod = normalizePaymentMethod(chargeOptions.paymentMethod);
    const normalizedCustomerId = Number(chargeOptions.customerId);
    const customerId = Number.isInteger(normalizedCustomerId) && normalizedCustomerId > 0
      ? normalizedCustomerId
      : null;
    const normalizedPointsToUse = Number(chargeOptions.pointsToUse);
    const pointsToUse = customerId && Number.isInteger(normalizedPointsToUse) && normalizedPointsToUse > 0
      ? normalizedPointsToUse
      : 0;
    const saleTotal = snapshotItems.reduce((sum, item) => sum + Number(item.precio_venta || 0) * Number(item.quantity || 1), 0);
    // Mismo redondeo que el backend (total/100, 0.5 para arriba) solo para
    // poder mostrar una estimacion en el ticket impreso de inmediato - el
    // saldo real de puntos lo termina de fijar el backend al sincronizar.
    const estimatedPointsEarned = customerId ? Math.round((saleTotal - pointsToUse) / 100) : 0;
    const normalizedChangeDue = Number(chargeOptions.changeDue);
    const changeDue = Number.isFinite(normalizedChangeDue) ? normalizedChangeDue : null;
    const normalizedCashReceived = Number(chargeOptions.cashReceived);
    const cashReceived = Number.isFinite(normalizedCashReceived) ? normalizedCashReceived : null;
    const payload = {
      externalId,
      userId: currentUser?.id || null,
      paymentMethod,
      customerId,
      pointsToUse,
      shiftId: shiftSnapshot.shiftState.activeShift.id,
      items: snapshotItems.map((item) => ({
        id: item.id,
        productId: item.productId,
        isManual: item.isManual,
        nombre: item.nombre,
        precio_venta: item.precio_venta,
        quantity: item.quantity
      }))
    };

    // Fast path: caja no espera red para cerrar el cobro.
    dispatch(clearCart());
    enqueueScannerSale({
      payload,
      token: currentUser?.sessionToken || ''
    });

    return {
      ok: true,
      ticket: {
        externalId,
        chargedAtIso,
        operatorName: currentUser?.display_name || currentUser?.username || 'Operario',
        paymentMethod,
        customerId,
        pointsUsed: pointsToUse,
        pointsEarned: estimatedPointsEarned,
        changeDue,
        cashReceived,
        shiftId: shiftSnapshot.shiftState.activeShift.id,
        items: snapshotItems,
        total: saleTotal
      }
    };
  }

  // Caja 2 tiene las mismas funcionalidades que Caja 1 (cliente, medio de
  // pago, puntos) pero no cobra directamente: en vez de confirmar la venta,
  // la manda a aprobar. Caja 1 (o admin) la aprueba o la rechaza; recien ahi
  // se crea la venta real, con el turno que este abierto en ese momento.
  async function sendCartForApproval(rawChargeOptions = 'efectivo') {
    const snapshotItems = scannerState.cartItems.map((item) => ({
      id: item.id,
      productId: item.isManual ? null : (item.productId ?? item.id),
      isManual: Boolean(item.isManual),
      nombre: item.nombre,
      precio_venta: Number(item.precio_venta || 0),
      quantity: Number(item.quantity || 1),
      thumbnail_url: item.thumbnail_url || null
    }));

    if (!snapshotItems.length) {
      dispatch(clearCart());
      return { ok: false, code: 'EMPTY_CART' };
    }

    const chargeOptions = typeof rawChargeOptions === 'string'
      ? { paymentMethod: rawChargeOptions }
      : (rawChargeOptions || {});
    const paymentMethod = normalizePaymentMethod(chargeOptions.paymentMethod);
    const normalizedCustomerId = Number(chargeOptions.customerId);
    const customerId = Number.isInteger(normalizedCustomerId) && normalizedCustomerId > 0
      ? normalizedCustomerId
      : null;
    const normalizedPointsToUse = Number(chargeOptions.pointsToUse);
    const pointsToUse = customerId && Number.isInteger(normalizedPointsToUse) && normalizedPointsToUse > 0
      ? normalizedPointsToUse
      : 0;
    const normalizedChangeDue = Number(chargeOptions.changeDue);
    const changeDue = Number.isFinite(normalizedChangeDue) ? normalizedChangeDue : null;
    const normalizedCashReceived = Number(chargeOptions.cashReceived);
    const cashReceived = Number.isFinite(normalizedCashReceived) ? normalizedCashReceived : null;

    try {
      await sendScannerCartTransfer(
        { paymentMethod, customerId, pointsToUse, changeDue, cashReceived, items: snapshotItems },
        { token: currentUser?.sessionToken || '' }
      );
      dispatch(clearCart());
      return { ok: true };
    } catch (error) {
      dispatch(setScanError(toUserErrorMessage(error, { context: 'scanner_lookup' })));
      return { ok: false, code: 'UNKNOWN_ERROR', error };
    }
  }

  async function applyCartItemEdit(payload) {
    const normalizedPayload = payload || {};
    dispatch(updateCartItem(normalizedPayload));

    const isManual = Boolean(normalizedPayload.isManual);
    const candidateProductId = Number(normalizedPayload.productId ?? normalizedPayload.id);
    const hasValidProductId = Number.isInteger(candidateProductId) && candidateProductId > 0;

    if (isManual || !hasValidProductId) {
      return true;
    }

    try {
      await updateScannerProduct(
        candidateProductId,
        {
          nombre: normalizedPayload.nombre,
          precio_venta: Number(normalizedPayload.precio_venta || 0)
        },
        { token: currentUser?.sessionToken || '' }
      );
      return true;
    } catch (error) {
      dispatch(setScanError(toUserErrorMessage(error, { context: 'scanner_edit' })));
      // El cambio local ya se aplico en carrito; no bloquear el cierre del modal.
      return true;
    }
  }

  useEffect(() => {
    warmScannerProductLookupCache(scannerState.cartItems);
  }, [scannerState.cartItems]);

  useEffect(() => {
    if (!currentUser?.sessionToken) {
      return undefined;
    }

    preloadScannerProductLookupCache({
      token: currentUser.sessionToken
    }).catch(() => {});

    return undefined;
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    if (!currentUser?.sessionToken) {
      setShiftState(EMPTY_SHIFT_STATE);
      return undefined;
    }

    refreshShiftState().catch(() => {});

    if (shiftRefreshIntervalRef.current) {
      window.clearInterval(shiftRefreshIntervalRef.current);
    }

    // 60s en vez de 15s: no hace falta ver el estado del turno tan seguido,
    // y achica bastante el consumo de datos del backend (Render) con varias
    // cajas abiertas todo el dia.
    shiftRefreshIntervalRef.current = window.setInterval(() => {
      refreshShiftState({ silent: true }).catch(() => {});
    }, 60000);

    return () => {
      if (shiftRefreshIntervalRef.current) {
        window.clearInterval(shiftRefreshIntervalRef.current);
        shiftRefreshIntervalRef.current = null;
      }
    };
  }, [currentUser?.sessionToken, refreshShiftState]);

  const addOneToCart = useCallback((item) => dispatch(addScannedProduct(item)), [dispatch]);
  const removeOneFromCart = useCallback((id) => dispatch(decrementCartItem(id)), [dispatch]);
  const setScanBarcodeValue = useCallback((value) => dispatch(setScanBarcode(value)), [dispatch]);
  const clearScanErrorNow = useCallback(() => dispatch(setScanError('')), [dispatch]);
  const clearCartNow = useCallback(() => dispatch(clearCart()), [dispatch]);
  const startManualLiveEditor = useCallback((options = {}) => dispatch(
    setLiveEditor({
      type: 'manual',
      title: String(options?.title || options?.manualName || 'Producto manual').trim() || 'Producto manual',
      description: 'El operario esta cargando un producto manualmente. La caja lo ve en vivo mientras el modal sigue abierto.',
      draft: {
        nombre: String(options?.manualName || 'Producto Manual').trim() || 'Producto Manual',
        precio_venta_raw: '',
        precio_venta: 0
      }
    })
  ), [dispatch]);
  const startProductEditLiveEditor = useCallback((item) => dispatch(
    setLiveEditor({
      type: 'edit',
      title: 'Editando producto',
      description: 'La caja ve en vivo los cambios del producto mientras el modal sigue abierto.',
      draft: {
        id: item?.id,
        nombre: item?.nombre || '',
        precio_venta_raw: item?.precio_venta != null ? String(item.precio_venta) : '',
        precio_venta: Number(item?.precio_venta || 0)
      }
    })
  ), [dispatch]);
  const startQuickBarcodeLiveEditor = useCallback(({ barcode }) => dispatch(
    setLiveEditor({
      type: 'quick_add',
      title: 'Barcode no encontrado',
      description: 'Alta rapida en caja sin cortar flujo.',
      draft: {
        barcode: String(barcode || ''),
        nombre: 'Producto Manual',
        precio_venta_raw: '',
        precio_venta: 0
      }
    })
  ), [dispatch]);
  const updateLiveEditorDraftValue = useCallback((draft) => dispatch(updateLiveEditorDraft(draft)), [dispatch]);
  const stopLiveEditor = useCallback(() => dispatch(clearLiveEditor()), [dispatch]);

  return {
    scannerState,
    totals,
    shiftState,
    isShiftOpen: Boolean(shiftState.activeShift),
    isShiftLoading: Boolean(shiftState.isLoading),
    refreshShiftState,
    actions: {
      scanCurrentBarcode,
      addManualProduct,
      addQuickBarcodeProduct,
      chargeCart,
      sendCartForApproval,
      addOneToCart,
      removeOneFromCart,
      applyCartItemEdit,
      setScanBarcode: setScanBarcodeValue,
      clearScanError: clearScanErrorNow,
      clearCartNow,
      startManualLiveEditor,
      startProductEditLiveEditor,
      startQuickBarcodeLiveEditor,
      updateLiveEditorDraft: updateLiveEditorDraftValue,
      stopLiveEditor
    }
  };
}
