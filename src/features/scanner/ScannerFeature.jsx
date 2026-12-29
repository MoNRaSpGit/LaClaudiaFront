import { useCallback, useEffect, useRef, useState } from 'react';
import { Apple, Beef, ChevronDown, CircleEllipsis, Cog, Scale, Wheat, X } from 'lucide-react';
import { ToastContainer, toast } from 'react-toastify';
import { useScannerController } from './model/useScannerController';
import ScannerInput from './components/ScannerInput';
import ScannerCart from './components/ScannerCart';
import ScannerCheckout from './components/ScannerCheckout';
import ScannerManualModal from './components/ScannerManualModal';
import ScannerQuickAddModal from './components/ScannerQuickAddModal';
import ScannerShiftCloseConfirmModal from './components/ScannerShiftCloseConfirmModal';
import ScannerShiftOpeningCashModal from './components/ScannerShiftOpeningCashModal';
import { fetchScannerCustomers, fetchScannerProductSuggestion, publishScannerLiveState } from './services/scanner.api';
import {
  approveScannerCartTransfer,
  rejectScannerCartTransfer,
  fetchPendingScannerCartTransfers
} from './services/scanner.cartTransfers.api';
import {
  classifyDiagnosticError,
  flushScannerDiagnosticQueue,
  reportScannerDiagnosticEvent
} from './services/scanner.diagnostics';
import { printSaleTicket } from './services/scanner.print';
import { openCashDrawerByQz, printSaleTicketByQz } from './services/scanner.qzPrint';
import { closeScannerShift, openScannerShift } from './services/scanner.shifts.api';
import { clearPersistedRecountCounts } from '../recount/recount.storage';
import {
  flushScannerSalesQueue,
  getScannerSalesQueueDebugSnapshot,
  getScannerSalesQueuePendingCount,
  subscribeScannerSalesQueue,
  subscribeScannerSalesQueueErrors
} from './services/scanner.salesQueue';
import { getMsUntilNextStoreMidnight, getStoreDateLabel } from '../panelControl/model/panelControl.formatters';

const SALE_SYNC_ERROR_TOAST_COOLDOWN_MS = 30000;
const POST_CHARGE_ENTER_GUARD_MS = 1200;
const LIVE_STATE_PUBLISH_DELAY_MS = 100;
const LIVE_STATE_SLOW_MS = 300;
const SCANNER_DIAG_KEY = 'scanner_diag_enabled_v1';
const DIAGNOSTIC_FLUSH_RETRY_MS = 10000;
const WORKER_DAY_BANNER_DATE = '2026-05-01';
const WORKER_DAY_BANNER_COPY = {
  quote: 'El placer en el trabajo pone perfeccion en la obra.',
  author: 'Aristoteles'
};
const WORKER_DAY_BANNER_TONES = [
  { key: 'sage', label: 'Verde suave' },
  { key: 'blush', label: 'Rosa suave' },
  { key: 'stone', label: 'Piedra' }
];
const WORKER_DAY_BANNER_GEARS = [
  { key: 'single', label: 'Simple' },
  { key: 'dual-inline', label: 'Doble' },
  { key: 'dual-diagonal', label: 'Diagonal' },
  { key: 'triple', label: 'Triple' },
  { key: 'micro-link', label: 'Fluido' }
];
const MANUAL_PRODUCT_OPTIONS = [
  { key: 'fruta-verduras', label: 'Fruta/Verduras', icon: Apple, category: 'fruta_verduras' },
  { key: 'fiambre', label: 'Fiambre', icon: Beef, category: 'fiambre' },
  { key: 'fideo', label: 'Fideo', icon: Wheat, category: 'fideo' },
  { key: 'producto-x-kg', label: 'Producto x kg', icon: Scale, category: 'producto_x_kg' },
  { key: 'otros', label: 'Otros', icon: CircleEllipsis, category: 'otros' }
];

function isRouteUnavailableError(error) {
  const status = Number(error?.status || 0);
  const message = String(error?.message || '').trim().toLowerCase();
  return status === 404 || message.includes('route not found') || message.includes('not found');
}

function ScannerFeature({ currentUser, onUnauthorized }) {
  const {
    scannerState,
    totals,
    actions,
    shiftState,
    isShiftOpen,
    isShiftLoading,
    refreshShiftState
  } = useScannerController({ currentUser });
  const updateLiveEditorDraft = actions.updateLiveEditorDraft;
  const clearScanError = actions.clearScanError;
  const stopLiveEditor = actions.stopLiveEditor;
  const startManualLiveEditor = actions.startManualLiveEditor;
  const startQuickBarcodeLiveEditor = actions.startQuickBarcodeLiveEditor;
  const currentUserRole = String(currentUser?.role || '').trim().toLowerCase();
  const isOperario = currentUserRole === 'operario';
  const isCaja2 = currentUserRole === 'caja2';
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [selectedManualProduct, setSelectedManualProduct] = useState(null);
  const [quickAddState, setQuickAddState] = useState({
    isOpen: false,
    barcode: '',
    suggestedName: ''
  });
  const [isOpeningShiftCashModalOpen, setIsOpeningShiftCashModalOpen] = useState(false);
  const [openingShiftTarget, setOpeningShiftTarget] = useState('');
  const [pendingSalesCount, setPendingSalesCount] = useState(getScannerSalesQueuePendingCount());
  const [customerOptions, setCustomerOptions] = useState([]);
  const [isCustomerAccountsAvailable, setIsCustomerAccountsAvailable] = useState(true);
  const [currentStoreDateLabel, setCurrentStoreDateLabel] = useState(() => getStoreDateLabel());
  const [isWorkerDayBannerDismissed, setIsWorkerDayBannerDismissed] = useState(false);
  const [workerDayBannerTone] = useState(WORKER_DAY_BANNER_TONES[1].key);
  const [workerDayBannerGearKey] = useState(WORKER_DAY_BANNER_GEARS[4].key);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    const fromStorage = String(window.localStorage.getItem(SCANNER_DIAG_KEY) || '').trim();
    const fromQuery = new URLSearchParams(window.location.search).get('diag');
    return fromStorage === '1' || fromQuery === 'scanner';
  });
  const [queueDebugSnapshot, setQueueDebugSnapshot] = useState(() => getScannerSalesQueueDebugSnapshot());
  const [isCheckoutConfirmOpen, setIsCheckoutConfirmOpen] = useState(false);
  const [openConfirmSignal, setOpenConfirmSignal] = useState(0);
  const [confirmByEnterSignal, setConfirmByEnterSignal] = useState(0);
  const [isShiftDetailsExpanded, setIsShiftDetailsExpanded] = useState(false);
  const [isShiftCloseConfirmOpen, setIsShiftCloseConfirmOpen] = useState(false);
  const [isShiftActionPending, setIsShiftActionPending] = useState(false);
  const [pendingCartTransfers, setPendingCartTransfers] = useState([]);
  const [isAcceptingCartTransfer, setIsAcceptingCartTransfer] = useState(false);
  const scannerInputRef = useRef(null);
  const lastSyncErrorToastAtRef = useRef(0);
  const syncErrorCountRef = useRef(0);
  const unauthorizedHandledRef = useRef(false);
  const lastChargeAtRef = useRef(0);
  const lastLiveStateSignatureRef = useRef('');
  const isWorkerDayBannerVisible = currentStoreDateLabel === WORKER_DAY_BANNER_DATE && !isWorkerDayBannerDismissed;
  const isScannerLocked = !isShiftOpen;
  const shiftLockMessage = isShiftLoading ? 'Verificando turno...' : 'Abrir turno';
  const activeShiftLabel = shiftState.activeShift?.shiftLabel || '';
  const activeShiftSales = Number(shiftState.activeShift?.salesTotal || 0);
  const activeShiftCount = Number(shiftState.activeShift?.salesCount || 0);
  const activeShiftOpeningCash = Number(shiftState.activeShift?.shiftOpeningCash ?? shiftState.activeShift?.openingCash ?? 0);
  const activeShiftCashSales = Number(shiftState.activeShift?.cashSalesTotal || 0);
  const activeShiftPaymentsTotal = Number(shiftState.activeShift?.cashPaymentsTotal || 0);
  const activeShiftCashCurrent = Number(shiftState.activeShift?.cashCurrentTotal ?? shiftState.activeShift?.cashTotal ?? 0);
  const activeShiftPaymentSummary = shiftState.activeShift?.paymentSummary || { efectivo: 0, tarjeta: 0, credito: 0 };
  const currentUserId = Number(currentUser?.id || 0);
  const canCloseActiveShift = Boolean(isShiftOpen) && currentUserId > 0;
  const shiftTypeLabels = {
    manana: 'Manana',
    tarde: 'Tarde',
    noche: 'Noche'
  };

  // Caja 1 (operario) revisa cada pocos segundos si llego algo nuevo desde
  // Caja 2. Admin y Caja 2 no participan de esto (admin no entra al scanner,
  // Caja 2 solo manda, nunca recibe).
  useEffect(() => {
    if (!isOperario || !currentUser?.sessionToken) {
      return undefined;
    }

    let isCancelled = false;

    async function pollPendingTransfers() {
      try {
        const result = await fetchPendingScannerCartTransfers({ token: currentUser.sessionToken });
        if (!isCancelled) {
          setPendingCartTransfers(Array.isArray(result?.transfers) ? result.transfers : []);
        }
      } catch (_error) {
        // Silencioso: si falla un poll, se reintenta solo en el proximo.
      }
    }

    pollPendingTransfers();
    const intervalId = window.setInterval(pollPendingTransfers, 4000);

    return () => {
      isCancelled = true;
      window.clearInterval(intervalId);
    };
  }, [currentUser?.sessionToken, isOperario]);

  async function handleApproveCartTransfer(transfer) {
    if (isAcceptingCartTransfer) {
      return;
    }
    setIsAcceptingCartTransfer(true);
    try {
      const result = await approveScannerCartTransfer(transfer.id, { token: currentUser?.sessionToken || '' });
      setPendingCartTransfers((current) => current.filter((entry) => entry.id !== transfer.id));
      toast.success('Aprobado: la venta ya quedo registrada.', {
        toastId: `cart-transfer-approved-${transfer.id}`,
        autoClose: 1800
      });

      // Misma impresion/apertura de cajon que si Caja 1 hubiera cobrado ella
      // misma: recien ahora la venta es real, no tiene sentido antes.
      const ticket = {
        externalId: `caja2-transfer-${result?.id ?? transfer.id}`,
        chargedAtIso: result?.createdAt || new Date().toISOString(),
        operatorName: currentUser?.display_name || currentUser?.username || 'Operario',
        paymentMethod: result?.paymentMethod ?? transfer.paymentMethod,
        customerId: result?.customerId ?? transfer.customerId,
        pointsUsed: result?.pointsUsed ?? transfer.pointsUsed,
        pointsEarned: result?.pointsEarned || 0,
        changeDue: result?.changeDue ?? transfer.changeDue ?? null,
        cashReceived: result?.cashReceived ?? transfer.cashReceived ?? null,
        items: (result?.items || transfer.items || []).map((item) => ({
          nombre: item.product_name,
          precio_venta: Number(item.unit_price || 0),
          quantity: Number(item.quantity || 1)
        })),
        total: result?.totalAmount ?? transfer.totalAmount
      };
      await printTicketAndOpenDrawer(ticket, result?.paymentMethod ?? transfer.paymentMethod);
    } catch (error) {
      // "Abrir turno antes de aprobar" u otro error recuperable: la dejamos
      // en la lista (no se perdio, se puede reintentar apenas se resuelva).
      toast.error(error?.message || 'No se pudo aprobar el pedido de Caja 2.', {
        toastId: `cart-transfer-error-${transfer.id}`,
        autoClose: 2600
      });
    } finally {
      setIsAcceptingCartTransfer(false);
    }
  }

  async function handleRejectCartTransfer(transfer) {
    if (isAcceptingCartTransfer) {
      return;
    }
    if (!window.confirm('¿No aprobar este pedido de Caja 2? Se puede reaprobar despues desde Panel de Control si fue un error.')) {
      return;
    }
    setIsAcceptingCartTransfer(true);
    try {
      await rejectScannerCartTransfer(transfer.id, { token: currentUser?.sessionToken || '' });
      setPendingCartTransfers((current) => current.filter((entry) => entry.id !== transfer.id));
      toast.info('No aprobado. Queda registrado en Panel de Control.', {
        toastId: `cart-transfer-rejected-${transfer.id}`,
        autoClose: 2200
      });
    } catch (error) {
      toast.error(error?.message || 'No se pudo rechazar el pedido de Caja 2.', {
        toastId: `cart-transfer-reject-error-${transfer.id}`,
        autoClose: 2600
      });
    } finally {
      setIsAcceptingCartTransfer(false);
    }
  }

  async function handleOpenShift(shiftType) {
    const normalizedShiftType = String(shiftType || '').trim().toLowerCase();
    if (!normalizedShiftType) {
      return;
    }
    setOpeningShiftTarget(normalizedShiftType);
    setIsOpeningShiftCashModalOpen(true);
  }

  async function confirmOpenShift(openingCash) {
    if (!openingShiftTarget || isShiftActionPending) {
      return false;
    }

    const normalizedShiftType = String(openingShiftTarget || '').trim().toLowerCase();
    const shiftLabel = shiftTypeLabels[normalizedShiftType] || normalizedShiftType;

    setIsShiftActionPending(true);
    try {
      await openScannerShift(normalizedShiftType, {
        token: currentUser?.sessionToken || '',
        date: currentStoreDateLabel,
        openingCash
      });
      refreshShiftState({ silent: true }).catch(() => {});
      toast.success(`Turno ${shiftLabel} abierto.`, {
        toastId: `scanner-open-shift-${normalizedShiftType}`,
        autoClose: 1800
      });
      setIsOpeningShiftCashModalOpen(false);
      setOpeningShiftTarget('');
      return true;
    } catch (error) {
      toast.error(error?.message || 'No se pudo abrir el turno.', {
        toastId: `scanner-open-shift-error-${normalizedShiftType}`,
        autoClose: 2200
      });
      return false;
    } finally {
      setIsShiftActionPending(false);
    }
  }

  async function handleCloseShift() {
    if (!shiftState.activeShift?.id || !canCloseActiveShift || isShiftActionPending) {
      return;
    }

    setIsShiftActionPending(true);
    try {
      await closeScannerShift(shiftState.activeShift.id, {
        token: currentUser?.sessionToken || ''
      });
      clearPersistedRecountCounts();
      await refreshShiftState({ silent: true });
      try {
        await openCashDrawerByQz();
      } catch (drawerError) {
        toast.warn(`No se pudo abrir el cajon: ${drawerError?.message || 'Error de QZ.'}`, {
          toastId: `scanner-close-shift-drawer-fail-${shiftState.activeShift.id}`,
          autoClose: 2600
        });
      }
      toast.success('Turno cerrado.', {
        toastId: `scanner-close-shift-${shiftState.activeShift.id}`,
        autoClose: 1800
      });
    } catch (error) {
      toast.error(error?.message || 'No se pudo cerrar el turno.', {
        toastId: `scanner-close-shift-error-${shiftState.activeShift.id}`,
        autoClose: 2200
      });
    } finally {
      setIsShiftActionPending(false);
    }
  }

  function openCloseShiftConfirm() {
    if (!shiftState.activeShift?.id || !canCloseActiveShift) {
      return;
    }
    setIsShiftCloseConfirmOpen(true);
  }

  useEffect(() => {
    if (!isShiftOpen) {
      setIsShiftDetailsExpanded(false);
    }
  }, [isShiftOpen]);

  useEffect(() => {
    if (isShiftOpen) {
      setIsOpeningShiftCashModalOpen(false);
      setOpeningShiftTarget('');
    }
  }, [isShiftOpen]);

  const focusScannerInput = useCallback(() => {
    setTimeout(() => {
      // Seleccionar (no solo enfocar) evita que un scanner fisico, que solo
      // tipea caracteres donde este el cursor, pegue un codigo nuevo detras
      // de uno viejo que haya quedado sin limpiar y arme un numero gigante
      // que no coincide con ningun codigo real.
      scannerInputRef.current?.focus();
      scannerInputRef.current?.select?.();
    }, 0);
  }, []);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setCurrentStoreDateLabel(getStoreDateLabel());
    }, getMsUntilNextStoreMidnight());

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [currentStoreDateLabel]);

  useEffect(() => {
    const unsubscribe = subscribeScannerSalesQueue((pending) => {
      setPendingSalesCount(pending);
      setQueueDebugSnapshot(getScannerSalesQueueDebugSnapshot());
    });

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    function handleKeydown(event) {
      if (!event.ctrlKey || !event.shiftKey || event.key.toLowerCase() !== 'd') {
        return;
      }
      event.preventDefault();
      setIsDiagnosticsOpen((current) => {
        const next = !current;
        if (typeof window !== 'undefined') {
          if (next) {
            window.localStorage.setItem(SCANNER_DIAG_KEY, '1');
          } else {
            window.localStorage.removeItem(SCANNER_DIAG_KEY);
          }
        }
        return next;
      });
    }

    window.addEventListener('keydown', handleKeydown);
    return () => {
      window.removeEventListener('keydown', handleKeydown);
    };
  }, []);

  useEffect(() => {
    focusScannerInput();
    flushScannerSalesQueue({
      token: currentUser?.sessionToken || ''
    }).catch(() => {});
    flushScannerDiagnosticQueue({
      token: currentUser?.sessionToken || ''
    }).catch(() => {});
  }, [currentUser?.sessionToken, focusScannerInput]);

  useEffect(() => {
    const token = String(currentUser?.sessionToken || '').trim();
    if (!token) {
      setCustomerOptions([]);
      setIsCustomerAccountsAvailable(true);
      return;
    }

    fetchScannerCustomers({ token })
      .then((data) => {
        setIsCustomerAccountsAvailable(true);
        setCustomerOptions(Array.isArray(data?.customers) ? data.customers : []);
      })
      .catch((error) => {
        if (isRouteUnavailableError(error)) {
          setIsCustomerAccountsAvailable(false);
        }
        setCustomerOptions([]);
      });
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    if (isManualModalOpen || quickAddState.isOpen) {
      return;
    }
    if (scannerState.scanStatus !== 'loading') {
      focusScannerInput();
    }
  }, [focusScannerInput, isManualModalOpen, quickAddState.isOpen, scannerState.scanStatus]);

  useEffect(() => {
    function handleOnline() {
      syncErrorCountRef.current = 0;
      flushScannerSalesQueue({
        token: currentUser?.sessionToken || ''
      }).catch(() => {});
      flushScannerDiagnosticQueue({
        token: currentUser?.sessionToken || ''
      }).catch(() => {});
    }

    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    if (pendingSalesCount === 0) {
      syncErrorCountRef.current = 0;
    }
  }, [pendingSalesCount]);

  useEffect(() => {
    const token = String(currentUser?.sessionToken || '').trim();
    if (!token) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      flushScannerDiagnosticQueue({ token }).catch(() => {});
    }, DIAGNOSTIC_FLUSH_RETRY_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    unauthorizedHandledRef.current = false;
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    const unsubscribeErrors = subscribeScannerSalesQueueErrors((error) => {
      setQueueDebugSnapshot(getScannerSalesQueueDebugSnapshot());
      const status = Number(error?.status || 0);
      const errorMessage = String(error?.message || '').toLowerCase();
      const isUnauthorized = status === 401 || errorMessage.includes('unauthorized') || errorMessage.includes('sesion expirada');
      reportScannerDiagnosticEvent({
        eventType: isUnauthorized ? 'scanner.session_unauthorized' : 'scanner.sale_sync_error',
        severity: isUnauthorized ? 'warning' : 'error',
        message: String(error?.message || '').trim() || 'Error de sincronizacion en scanner',
        error,
        context: {
          status,
          statusText: String(error?.statusText || '').trim(),
          endpoint: String(error?.endpoint || '').trim() || '/api/scanner/sales',
          method: String(error?.method || '').trim() || 'POST',
          flow: String(error?.flow || '').trim() || 'scanner_sale_sync',
          trigger: String(error?.trigger || '').trim() || 'queue_retry',
          errorFamily: String(error?.errorFamily || '').trim() || classifyDiagnosticError(error),
          pending: getScannerSalesQueuePendingCount(),
          online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true
        }
      }, {
        token: currentUser?.sessionToken || '',
        currentUser
      }).catch(() => {});
      if (isUnauthorized) {
        if (unauthorizedHandledRef.current) {
          return;
        }
        unauthorizedHandledRef.current = true;
        toast.warn('Sesion vencida. Inicia sesion nuevamente para sincronizar ventas pendientes.', {
          toastId: 'scanner-session-expired',
          autoClose: 2200
        });
        window.setTimeout(() => {
          onUnauthorized?.();
        }, 900);
        return;
      }

      const isShiftClosed = error?.code === 'SHIFT_CLOSED' || error?.errorFamily === 'SHIFT_CLOSED';
      if (isShiftClosed) {
        toast.warn('Hay una venta sin confirmar: no hay turno abierto. Abri el turno para sincronizarla.', {
          toastId: 'scanner-sale-shift-closed',
          autoClose: 4000
        });
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }

      syncErrorCountRef.current += 1;
      if (syncErrorCountRef.current < 2) {
        return;
      }

      const now = Date.now();
      if (now - lastSyncErrorToastAtRef.current < SALE_SYNC_ERROR_TOAST_COOLDOWN_MS) {
        return;
      }
      lastSyncErrorToastAtRef.current = now;
      toast.error('No se pudo sincronizar una compra en este momento. Se reintentara en segundo plano.', {
        toastId: 'scanner-sale-sync-error',
        autoClose: 3500
      });
    });

    return () => {
      unsubscribeErrors();
    };
  }, [currentUser, onUnauthorized]);

  useEffect(() => {
    if (!currentUser?.sessionToken || !isOperario) {
      return;
    }

    const liveStatePayload = {
      items: scannerState.cartItems.map((item) => ({
        id: item.id,
        nombre: item.nombre,
        quantity: Number(item.quantity || 1),
        precio_venta: Number(item.precio_venta || 0)
      })),
      lastScannedAt: scannerState.lastScannedAt || null,
      liveEditor: scannerState.liveEditor || null
    };
    const nextSignature = JSON.stringify(liveStatePayload);
    if (nextSignature === lastLiveStateSignatureRef.current) {
      return;
    }

    const timeoutId = setTimeout(() => {
      lastLiveStateSignatureRef.current = nextSignature;
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      publishScannerLiveState(liveStatePayload, {
        token: currentUser.sessionToken
      })
        .then(() => {
          const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
          const rounded = Number(elapsedMs.toFixed(1));
          if (rounded > LIVE_STATE_SLOW_MS) {
            console.warn(`[LIVE_STATE][LENTO] publish=${rounded} ms (> ${LIVE_STATE_SLOW_MS} ms)`);
          } else {
            console.info(`[LIVE_STATE][OK] publish=${rounded} ms`);
          }
        })
        .catch(() => {});
    }, LIVE_STATE_PUBLISH_DELAY_MS);

    return () => clearTimeout(timeoutId);
  }, [
    currentUser?.sessionToken,
    isOperario,
    scannerState.cartItems,
    scannerState.lastScannedAt,
    scannerState.liveEditor
  ]);

  useEffect(() => {
    if (!currentUser?.sessionToken || !isOperario) {
      return;
    }

    return () => {
      lastLiveStateSignatureRef.current = '';
      publishScannerLiveState({
        items: [],
        lastScannedAt: null,
        liveEditor: null
      }, {
        token: currentUser.sessionToken
      }).catch(() => {});
    };
  }, [currentUser?.sessionToken, isOperario]);

  useEffect(() => {
    if (scannerState.cartItems.length > 0) {
      return;
    }
    setIsCheckoutConfirmOpen(false);
    setOpenConfirmSignal(0);
    setConfirmByEnterSignal(0);
  }, [scannerState.cartItems.length]);

  const handleManualValueChange = useCallback(
    (rawValue) => {
      const manualName = selectedManualProduct?.label || 'Producto Manual';
      updateLiveEditorDraft({
        nombre: manualName,
        precio_venta_raw: String(rawValue || ''),
        precio_venta: Number(String(rawValue || '').replace(',', '.')) || 0
      });
    },
    [selectedManualProduct?.label, updateLiveEditorDraft]
  );

  function closeManualModal() {
    setIsManualModalOpen(false);
    setSelectedManualProduct(null);
    clearScanError();
    actions.setScanBarcode('');
    stopLiveEditor();
    focusScannerInput();
  }

  function closeQuickAddModal() {
    setQuickAddState({
      isOpen: false,
      barcode: '',
      suggestedName: ''
    });
    actions.setScanBarcode('');
    stopLiveEditor();
    focusScannerInput();
  }

  // Comun a "cobrar en Caja 1" y a "aprobar un pedido de Caja 2": imprime el
  // ticket y abre el cajon si corresponde (no con tarjeta/cuenta, ni si los
  // puntos ya cubrieron toda la compra).
  const printTicketAndOpenDrawer = useCallback(async (ticket, paymentMethod) => {
    // El ticket nuevo solo muestra el recuadro de cliente si es una venta a
    // cuenta corriente con cliente registrado - nunca en una venta normal.
    const customer = ticket?.customerId
      ? customerOptions.find((entry) => entry.id === ticket.customerId)
      : null;
    const customerName = customer?.name || (ticket?.customerId ? `Cliente #${ticket.customerId}` : '');
    // Saldo de puntos del cliente ya restando lo usado y sumando lo ganado en
    // esta venta - se parte del saldo cargado en memoria (customerOptions),
    // igual de optimista que pointsEarned mas arriba.
    const pointsBalanceAfter = customer
      ? Number(customer.loyaltyPointsBalance || 0) - Number(ticket?.pointsUsed || 0) + Number(ticket?.pointsEarned || 0)
      : null;
    const ticketPayload = {
      ...ticket,
      storeName: 'Super Nova',
      customerName,
      pointsBalanceAfter
    };

    try {
      await printSaleTicketByQz(ticketPayload);
      const remainingAfterPoints = Number(ticket?.total || 0) - Number(ticket?.pointsUsed || 0);
      if (paymentMethod !== 'tarjeta' && paymentMethod !== 'cuenta' && remainingAfterPoints > 0) {
        try {
          await openCashDrawerByQz();
        } catch (drawerError) {
          toast.warn(`No se pudo abrir el cajon: ${drawerError?.message || 'Error de QZ.'}`, {
            toastId: `scanner-drawer-open-fail-${Date.now()}`,
            autoClose: 2600
          });
        }
      }
    } catch (error) {
      try {
        await printSaleTicket(ticketPayload);
        toast.warn('QZ fallo, se abrio impresion del navegador como respaldo.', {
          toastId: `scanner-print-fallback-${Date.now()}`,
          autoClose: 2600
        });
      } catch {
        toast.error(`No se pudo imprimir: ${error?.message || 'Error de QZ.'}`, {
          toastId: `scanner-print-fail-${Date.now()}`,
          autoClose: 3200
        });
      }
    }
  }, [customerOptions]);

  // Caja 2 tiene el mismo checkout que Caja 1 (cliente, medio de pago,
  // puntos), pero en vez de cobrar manda la venta completa a aprobar: no
  // imprime ticket ni abre cajon aca, eso recien pasa cuando Caja 1 aprueba.
  const executeCharge = useCallback(async (chargeOptions) => {
    if (isCaja2) {
      const transferResult = await actions.sendCartForApproval(chargeOptions);
      if (transferResult?.ok) {
        lastChargeAtRef.current = Date.now();
        setIsCheckoutConfirmOpen(false);
        setOpenConfirmSignal(0);
        setConfirmByEnterSignal(0);
        toast.success('Enviado a aprobar.', {
          toastId: `scanner-transfer-sent-${Date.now()}`,
          autoClose: 1800
        });
      } else if (transferResult?.code !== 'EMPTY_CART') {
        toast.error('No se pudo enviar a aprobar.', {
          toastId: `scanner-transfer-send-error-${Date.now()}`,
          autoClose: 2600
        });
      }
      focusScannerInput();
      return Boolean(transferResult?.ok);
    }

    const result = await actions.chargeCart(chargeOptions);
    if (result?.ok) {
      lastChargeAtRef.current = Date.now();
      setIsCheckoutConfirmOpen(false);
      setOpenConfirmSignal(0);
      setConfirmByEnterSignal(0);
      toast.success('Compra confirmada', {
        toastId: `scanner-sale-ok-${Date.now()}`,
        autoClose: 1800
      });

      await printTicketAndOpenDrawer(result.ticket, chargeOptions?.paymentMethod);
    }
    focusScannerInput();
    return Boolean(result?.ok);
  }, [actions, focusScannerInput, isCaja2, printTicketAndOpenDrawer]);

  async function handleScanSubmit(rawBarcode = '') {
    const normalizedBarcode = String(rawBarcode || scannerState.scanBarcode || '').trim();
    if (!normalizedBarcode) {
      if (!scannerState.cartItems.length) {
        return;
      }
      if (Date.now() - lastChargeAtRef.current < POST_CHARGE_ENTER_GUARD_MS) {
        return;
      }
      if (!isCheckoutConfirmOpen) {
        setOpenConfirmSignal((value) => value + 1);
        return;
      }
      setConfirmByEnterSignal((value) => value + 1);
      return;
    }

    const scanResult = await actions.scanCurrentBarcode(normalizedBarcode);
    if (scanResult?.code !== 'NOT_FOUND') {
      return;
    }

    const barcode = String(scanResult.barcode || '').trim();
    clearScanError();
    startQuickBarcodeLiveEditor({
      barcode
    });
    setQuickAddState({
      isOpen: true,
      barcode,
      suggestedName: ''
    });

    fetchScannerProductSuggestion(barcode, { token: currentUser?.sessionToken || '' })
      .then((result) => {
        const suggestedName = String(result?.name || '').trim();
        if (!suggestedName) {
          return;
        }
        setQuickAddState((current) => (
          current.isOpen && current.barcode === barcode
            ? { ...current, suggestedName }
            : current
        ));
      })
      .catch(() => {});
  }

  const modalErrorMessage = isManualModalOpen ? scannerState.scanError : '';
  const quickAddErrorMessage = quickAddState.isOpen ? scannerState.scanError : '';
  const pendingQuickAddItems = scannerState.cartItems.filter((item) => item.isQuickAddPending);
  const failedQuickAddItems = scannerState.cartItems.filter((item) => !item.isQuickAddPending && item.quickAddSyncError);
  const isChargeBlocked = pendingQuickAddItems.length > 0 || failedQuickAddItems.length > 0;
  const chargeBlockMessage = pendingQuickAddItems.length > 0
    ? 'Esperando guardar producto nuevo en backend antes de cobrar.'
    : (failedQuickAddItems.length > 0 ? 'Hay un producto nuevo con error de alta. Revisalo antes de cobrar.' : '');

  return (
    <>
      <ToastContainer position="top-right" newestOnTop closeOnClick pauseOnFocusLoss={false} theme="light" />
      <div className="container py-4">
        <div className="row justify-content-center">
          <div className="col-xl-9">
            {isWorkerDayBannerVisible ? (
              <section className={`scanner-worker-day-banner scanner-worker-day-banner-${workerDayBannerTone} mb-3`} aria-label="Saludo dia del trabajador">
                <div className="scanner-worker-day-banner-copy">
                  <p className="scanner-worker-day-banner-kicker mb-1">
                    <span>Feliz Dia del Trabajador</span>
                    <span className={`scanner-worker-day-banner-kicker-gear scanner-worker-day-banner-kicker-gear-${workerDayBannerGearKey}`} aria-hidden="true">
                      <Cog className="scanner-worker-day-banner-gear scanner-worker-day-banner-gear-main" size={12} />
                      <Cog className="scanner-worker-day-banner-gear scanner-worker-day-banner-gear-secondary" size={9} />
                      <Cog className="scanner-worker-day-banner-gear scanner-worker-day-banner-gear-tertiary" size={8} />
                    </span>
                  </p>
                  <p className="scanner-worker-day-banner-quote mb-0">
                    "{WORKER_DAY_BANNER_COPY.quote}" <span className="scanner-worker-day-banner-author">By {WORKER_DAY_BANNER_COPY.author}</span>
                  </p>
                </div>
                <button
                  type="button"
                  className="scanner-worker-day-banner-close"
                  aria-label="Cerrar saludo"
                  onClick={() => setIsWorkerDayBannerDismissed(true)}
                >
                  <X size={16} />
                </button>
              </section>
            ) : null}

            <ScannerInput
              ref={scannerInputRef}
              barcode={scannerState.scanBarcode}
              scanStatus={scannerState.scanStatus}
              onBarcodeChange={actions.setScanBarcode}
              onSubmit={handleScanSubmit}
              isShiftOpen={isShiftOpen}
              isShiftLoading={isShiftLoading}
              shiftLockMessage={shiftLockMessage}
            />

            <div className={`scanner-shift-banner mt-3 ${isScannerLocked ? 'scanner-shift-banner-locked' : 'scanner-shift-banner-open'} ${isShiftOpen && !isShiftDetailsExpanded ? 'scanner-shift-banner-open-compact' : ''}`}>
              <div className="scanner-shift-banner-main">
                <div className="scanner-shift-banner-copy">
                  {isShiftLoading ? (
                    <p className="scanner-shift-banner-title mb-0">Cargando estado...</p>
                  ) : isShiftOpen ? (
                    <>
                      <div className="scanner-shift-banner-open-head">
                        <p className="scanner-shift-banner-title mb-0">Turno {activeShiftLabel}</p>
                        <div className="d-flex align-items-center gap-2">
                          {canCloseActiveShift ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-dark scanner-shift-close-btn"
                              onClick={openCloseShiftConfirm}
                            >
                              Cerrar turno
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className={`scanner-shift-banner-toggle ${isShiftDetailsExpanded ? 'scanner-shift-banner-toggle-open' : ''}`}
                            aria-label={isShiftDetailsExpanded ? 'Contraer turno' : 'Expandir turno'}
                            onClick={() => setIsShiftDetailsExpanded((current) => !current)}
                          >
                            <ChevronDown size={16} />
                          </button>
                        </div>
                      </div>
                      {isShiftDetailsExpanded ? (
                        <>
                          <p className="scanner-shift-banner-subtitle mb-0">
                            Caja apertura turno: ${activeShiftOpeningCash.toFixed(2)} | Efectivo: ${activeShiftCashSales.toFixed(2)} | Pagos: ${activeShiftPaymentsTotal.toFixed(2)}
                          </p>
                          <p className="scanner-shift-banner-subtitle mb-0">
                            Ventas: ${activeShiftSales.toFixed(2)} | Tickets: {activeShiftCount}
                          </p>
                          <p className="scanner-shift-banner-current-cash mb-0">
                            Caja actual: ${activeShiftCashCurrent.toFixed(2)}
                          </p>
                          <div className="scanner-shift-payment-summary mt-2">
                            <span>Efectivo {Number(activeShiftPaymentSummary.efectivo || 0).toFixed(2)}</span>
                            <span>Tarjeta {Number(activeShiftPaymentSummary.tarjeta || 0).toFixed(2)}</span>
                            <span>Credito {Number(activeShiftPaymentSummary.credito || 0).toFixed(2)}</span>
                            {Number(activeShiftPaymentSummary.puntos || 0) > 0 ? (
                              <span>Puntos {Number(activeShiftPaymentSummary.puntos || 0).toFixed(2)}</span>
                            ) : null}
                          </div>
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <p className="scanner-shift-banner-title scanner-shift-banner-title-danger mb-0">Abrir turno</p>
                      <p className="scanner-shift-banner-subtitle mb-0">No se puede vender hasta que se abra un turno.</p>
                      <div className="scanner-shift-banner-actions mt-3">
                      {['manana', 'tarde', 'noche'].map((shiftType) => {
                        const shift = shiftState.shifts.find((item) => item.shiftType === shiftType);
                        const isOpen = Boolean(shift?.isOpen);
                        return (
                          <button
                            key={shiftType}
                            type="button"
                            className="btn btn-sm btn-danger"
                            disabled={isShiftLoading || isOpen}
                            onClick={() => {
                              handleOpenShift(shiftType);
                            }}
                          >
                            {isOpen ? `${shiftTypeLabels[shiftType]} abierto` : `Abrir ${shiftTypeLabels[shiftType]}`}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
                </div>
                {isShiftOpen && isShiftDetailsExpanded ? (
                  <div className="scanner-shift-banner-badges">
                    {shiftState.shifts.map((shift) => (
                      <span
                        key={shift.shiftType}
                        className={`scanner-shift-pill ${shift.isOpen ? 'scanner-shift-pill-open' : ''}`}
                      >
                        {shift.shiftLabel}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            <ScannerShiftOpeningCashModal
              isOpen={isOpeningShiftCashModalOpen}
              shiftLabel={shiftTypeLabels[openingShiftTarget] || openingShiftTarget}
              onClose={() => {
                setIsOpeningShiftCashModalOpen(false);
                setOpeningShiftTarget('');
              }}
              onConfirm={confirmOpenShift}
              isSubmitting={isShiftActionPending}
            />
            <ScannerShiftCloseConfirmModal
              isOpen={isShiftCloseConfirmOpen}
              shiftLabel={activeShiftLabel}
              onClose={() => setIsShiftCloseConfirmOpen(false)}
              onConfirm={async () => {
                setIsShiftCloseConfirmOpen(false);
                await handleCloseShift();
              }}
            />

            <div className="text-center mt-4">
              <div className="scanner-manual-grid scanner-manual-grid--fuerte" role="group" aria-label="Productos manuales rapidos">
                {MANUAL_PRODUCT_OPTIONS.map((option) => {
                  const Icon = option.icon;
                  const isDisabled = isScannerLocked;
                  return (
                    <button
                      key={option.key}
                      type="button"
                      className={`btn scanner-manual-btn ${option.key === 'otros' ? 'scanner-manual-btn-centered' : ''}`}
                      disabled={isDisabled}
                      onClick={() => {
                        if (isDisabled) {
                          toast.error('Abrir turno', {
                            toastId: 'scanner-shift-closed-manual',
                            autoClose: 1800
                          });
                          return;
                        }
                        clearScanError();
                        setSelectedManualProduct(option);
                        startManualLiveEditor({
                          title: option.label,
                          manualName: option.label
                        });
                        setIsManualModalOpen(true);
                      }}
                    >
                      <Icon size={18} />
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <ScannerCart
              items={scannerState.cartItems}
              lastScannedItemId={scannerState.lastScannedItemId}
              latestRowTone="gray-b"
              onAddOne={actions.addOneToCart}
              onRemoveOne={actions.removeOneFromCart}
              onEditStart={actions.startProductEditLiveEditor}
              onEditDraftChange={actions.updateLiveEditorDraft}
              onEditApply={actions.applyCartItemEdit}
              onEditClose={actions.stopLiveEditor}
              onRequestScannerFocus={focusScannerInput}
            />

            {scannerState.cartItems.length > 0 ? (
              <ScannerCheckout
                total={totals.total}
                pendingSalesCount={pendingSalesCount}
                isChargeBlocked={isChargeBlocked || isScannerLocked}
                chargeBlockMessage={!isShiftOpen ? 'Abrir turno' : chargeBlockMessage}
                customerOptions={customerOptions}
                isCustomerAccountsAvailable={isCustomerAccountsAvailable}
                onCharge={executeCharge}
              openConfirmSignal={openConfirmSignal}
              confirmByEnterSignal={confirmByEnterSignal}
              onConfirmModalOpenChange={setIsCheckoutConfirmOpen}
              isCaja2={isCaja2}
              />
            ) : null}

            {isDiagnosticsOpen ? (
              <section className="scanner-diagnostics mt-4" aria-label="Diagnostico scanner">
                <div className="scanner-diagnostics-header">
                  <h2 className="scanner-diagnostics-title mb-0">Diagnostico scanner</h2>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => {
                      setIsDiagnosticsOpen(false);
                      if (typeof window !== 'undefined') {
                        window.localStorage.removeItem(SCANNER_DIAG_KEY);
                      }
                    }}
                  >
                    Ocultar
                  </button>
                </div>
                <div className="scanner-diagnostics-grid">
                  <div className="scanner-diagnostics-card">
                    <span className="scanner-diagnostics-label">Token</span>
                    <strong>{currentUser?.sessionToken ? 'Activo' : 'Ausente'}</strong>
                  </div>
                  <div className="scanner-diagnostics-card">
                    <span className="scanner-diagnostics-label">Cola pendientes</span>
                    <strong>{queueDebugSnapshot.pending}</strong>
                  </div>
                  <div className="scanner-diagnostics-card">
                    <span className="scanner-diagnostics-label">Quick add pendientes</span>
                    <strong>{pendingQuickAddItems.length}</strong>
                  </div>
                  <div className="scanner-diagnostics-card">
                    <span className="scanner-diagnostics-label">Quick add con error</span>
                    <strong>{failedQuickAddItems.length}</strong>
                  </div>
                </div>
                <div className="scanner-diagnostics-log">
                  <span className="scanner-diagnostics-label">Ultimo error sync</span>
                  <strong>{queueDebugSnapshot.lastError?.message || 'Sin errores registrados'}</strong>
                  {queueDebugSnapshot.lastError?.status ? (
                    <span className="scanner-diagnostics-meta">HTTP {queueDebugSnapshot.lastError.status}</span>
                  ) : null}
                  {queueDebugSnapshot.lastError?.at ? (
                    <span className="scanner-diagnostics-meta">{queueDebugSnapshot.lastError.at}</span>
                  ) : null}
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </div>

      <ScannerManualModal
        isOpen={isManualModalOpen}
        onClose={closeManualModal}
        onConfirm={(value) => actions.addManualProduct(value, {
          manualName: selectedManualProduct?.label || 'Producto Manual',
          manualCategory: selectedManualProduct?.category || 'manual'
        })}
        onValueChange={handleManualValueChange}
        errorMessage={modalErrorMessage}
        productName={selectedManualProduct?.label || 'Producto manual'}
      />

      <ScannerQuickAddModal
        isOpen={quickAddState.isOpen}
        barcode={quickAddState.barcode}
        onClose={closeQuickAddModal}
        onConfirm={(payload) => actions.addQuickBarcodeProduct(payload, {
          onBackgroundError: ({ error, nombre }) => {
            reportScannerDiagnosticEvent({
              eventType: 'scanner.quick_add_sync_error',
              severity: 'error',
              message: String(error?.message || '').trim() || 'Error en alta rapida de producto',
              error,
              context: {
                productName: nombre || 'Producto Manual',
                status: Number(error?.status || 0),
                statusText: String(error?.statusText || '').trim(),
                endpoint: '/api/scanner/products',
                method: 'POST',
                flow: 'scanner_quick_add',
                trigger: 'quick_add_confirm',
                errorFamily: classifyDiagnosticError(error)
              }
            }, {
              token: currentUser?.sessionToken || '',
              currentUser
            }).catch(() => {});
            toast.error(`${nombre || 'Producto Manual'} dio error al guardar en backend.`, {
              toastId: `scanner-quick-add-fail-${Date.now()}`,
              autoClose: 3200
            });
            console.error('[SCANNER][QUICK_ADD][ERROR]', error);
          }
        })}
        onDraftChange={actions.updateLiveEditorDraft}
        errorMessage={quickAddErrorMessage}
        suggestedName={quickAddState.suggestedName}
      />

      {pendingCartTransfers.length > 0 ? (() => {
        const transfer = pendingCartTransfers[0];
        const paymentMethodLabels = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', cuenta: 'Cuenta corriente' };
        const customerName = transfer.customerId
          ? customerOptions.find((customer) => customer.id === transfer.customerId)?.name || `Cliente #${transfer.customerId}`
          : null;

        return (
          <div className="scanner-modal-overlay" role="dialog" aria-modal="true" aria-label="Pedido de Caja 2">
            <div className="scanner-modal-card">
              <h2 className="h5 mb-3">Llego un pedido de Caja 2</h2>
              <p className="mb-1 text-muted">Items</p>
              <ul className="scanner-cart-transfer-items mb-3">
                {transfer.items.map((item, index) => (
                  <li key={`${transfer.id}-${index}`}>
                    {item.quantity} x {item.product_name} - ${Number(item.unit_price * item.quantity).toFixed(2)}
                  </li>
                ))}
              </ul>
              <p className="mb-1 text-muted">Medio de pago</p>
              <p className="mb-3">{paymentMethodLabels[transfer.paymentMethod] || transfer.paymentMethod}</p>
              {customerName ? (
                <>
                  <p className="mb-1 text-muted">Cliente</p>
                  <p className="mb-3">
                    {customerName}
                    {transfer.pointsUsed > 0 ? ` - usa ${transfer.pointsUsed} puntos` : ''}
                  </p>
                </>
              ) : null}
              <p className="mb-1 text-muted">Total</p>
              <p className="h3 mb-4">${Number(transfer.totalAmount || 0).toFixed(2)}</p>
              <div className="d-flex gap-2">
                <button
                  type="button"
                  className="btn btn-outline-secondary w-50"
                  disabled={isAcceptingCartTransfer}
                  onClick={() => handleRejectCartTransfer(transfer)}
                >
                  No aprobar
                </button>
                <button
                  type="button"
                  className="btn btn-dark w-50"
                  disabled={isAcceptingCartTransfer}
                  onClick={() => handleApproveCartTransfer(transfer)}
                >
                  {isAcceptingCartTransfer ? 'Aprobando...' : 'Aprobar'}
                </button>
              </div>
              {pendingCartTransfers.length > 1 ? (
                <p className="scanner-sync-hint mt-2 mb-0">Hay {pendingCartTransfers.length - 1} pedido(s) mas esperando.</p>
              ) : null}
            </div>
          </div>
        );
      })() : null}
    </>
  );
}

export default ScannerFeature;
