import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ToastContainer, toast } from 'react-toastify';
import { getStoreDateLabelForDate, moneyNoDecimals } from '../panelControl/model/panelControl.formatters';
import { fetchScannerShiftState } from '../scanner/services/scanner.shifts.api';
import { reportScannerDiagnosticEvent } from '../scanner/services/scanner.diagnostics';
import '../../styles/recount.css';

const DENOMINATIONS = [
  { key: 'coin_1', label: '$1', value: 1, kind: 'moneda' },
  { key: 'coin_2', label: '$2', value: 2, kind: 'moneda' },
  { key: 'coin_5', label: '$5', value: 5, kind: 'moneda' },
  { key: 'coin_10', label: '$10', value: 10, kind: 'moneda' },
  { key: 'bill_20', label: '$20', value: 20, kind: 'billete' },
  { key: 'bill_50', label: '$50', value: 50, kind: 'billete' },
  { key: 'bill_100', label: '$100', value: 100, kind: 'billete' },
  { key: 'bill_200', label: '$200', value: 200, kind: 'billete' },
  { key: 'bill_500', label: '$500', value: 500, kind: 'billete' },
  { key: 'bill_1000', label: '$1.000', value: 1000, kind: 'billete' },
  { key: 'bill_2000', label: '$2.000', value: 2000, kind: 'billete' }
];

const RECOUNT_COUNTS_STORAGE_KEY = 'recount_counts_v1';
const RECOUNT_SHIFT_ID_STORAGE_KEY = 'recount_shift_id_v1';

function createEmptyCounts() {
  return DENOMINATIONS.reduce((acc, denom) => {
    acc[denom.key] = '';
    return acc;
  }, {});
}

// El tab de Recuento se desmonta al cambiar de pantalla (App.jsx solo
// renderiza la pestaña activa), asi que el conteo en curso se persiste en
// localStorage para sobrevivir el ida-y-vuelta de atender a otro cliente.
function readPersistedCounts() {
  const empty = createEmptyCounts();
  try {
    const raw = window.localStorage.getItem(RECOUNT_COUNTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') {
      return empty;
    }
    return { ...empty, ...parsed };
  } catch (_error) {
    return empty;
  }
}

function persistCounts(counts) {
  try {
    window.localStorage.setItem(RECOUNT_COUNTS_STORAGE_KEY, JSON.stringify(counts));
  } catch (_error) {
    // Si localStorage falla, el conteo sigue andando en memoria para esta sesion.
  }
}

function clearPersistedCounts() {
  try {
    window.localStorage.removeItem(RECOUNT_COUNTS_STORAGE_KEY);
  } catch (_error) {
    // Nada para limpiar si localStorage no esta disponible.
  }
}

// El conteo guardado va atado al turno activo en el que se cargo: si cambia
// (se cerro ese turno, se abrio otro) el conteo anterior ya no tiene sentido
// y se descarta solo, sin que haga falta "Reiniciar" a mano.
function readPersistedShiftId() {
  try {
    const raw = window.localStorage.getItem(RECOUNT_SHIFT_ID_STORAGE_KEY);
    return raw ? Number(raw) : null;
  } catch (_error) {
    return null;
  }
}

function persistShiftId(shiftId) {
  try {
    if (shiftId) {
      window.localStorage.setItem(RECOUNT_SHIFT_ID_STORAGE_KEY, String(shiftId));
    } else {
      window.localStorage.removeItem(RECOUNT_SHIFT_ID_STORAGE_KEY);
    }
  } catch (_error) {
    // Nada para limpiar si localStorage no esta disponible.
  }
}

function parseCount(rawValue) {
  const parsed = Number.parseInt(String(rawValue || '').trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

// Log temporal de uso (se reutiliza la tabla de diagnostic_events que ya existe
// para soporte) solo para poder responder "se uso el recuento tal dia / turno".
// Pensado para sacarse una vez que ya no haga falta ver estos datos.
function RecountFeature({ currentUser, onUnauthorized }) {
  const [counts, setCounts] = useState(readPersistedCounts);
  const [isSaving, setIsSaving] = useState(false);
  const [activeShiftLabel, setActiveShiftLabel] = useState('');
  const unauthorizedHandledRef = useRef(false);

  const handleUnauthorized = useCallback(() => {
    if (unauthorizedHandledRef.current) {
      return;
    }
    unauthorizedHandledRef.current = true;
    toast.warn('Sesion vencida. Inicia sesion nuevamente.', {
      toastId: 'recount-session-expired',
      autoClose: 1700
    });
    window.setTimeout(() => {
      onUnauthorized?.();
    }, 900);
  }, [onUnauthorized]);

  useEffect(() => {
    unauthorizedHandledRef.current = false;
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    let isMounted = true;

    async function loadActiveShift() {
      try {
        const result = await fetchScannerShiftState({ token: currentUser?.sessionToken || '' });
        if (!isMounted) {
          return;
        }
        const activeShift = result?.shiftState?.activeShift || null;
        setActiveShiftLabel(activeShift?.shiftLabel || '');

        const activeShiftId = activeShift?.id || null;
        if (activeShiftId !== readPersistedShiftId()) {
          setCounts(createEmptyCounts());
          clearPersistedCounts();
          persistShiftId(activeShiftId);
        }
      } catch (_error) {
        if (isMounted) {
          setActiveShiftLabel('');
        }
      }
    }

    loadActiveShift();

    return () => {
      isMounted = false;
    };
  }, [currentUser?.sessionToken]);

  useEffect(() => {
    persistCounts(counts);
  }, [counts]);

  const rows = useMemo(() => {
    return DENOMINATIONS.map((denom) => {
      const quantity = parseCount(counts[denom.key]);
      return { ...denom, quantity, subtotal: quantity * denom.value };
    });
  }, [counts]);

  const total = useMemo(() => rows.reduce((sum, row) => sum + row.subtotal, 0), [rows]);
  const totalPieces = useMemo(() => rows.reduce((sum, row) => sum + row.quantity, 0), [rows]);

  function handleChange(key, rawValue) {
    if (rawValue !== '' && !/^\d*$/.test(rawValue)) {
      return;
    }
    setCounts((current) => ({ ...current, [key]: rawValue }));
  }

  function handleReset() {
    setCounts(createEmptyCounts());
    clearPersistedCounts();
  }

  async function handleSave() {
    if (isSaving || totalPieces === 0) {
      if (totalPieces === 0) {
        toast.info('Carga al menos una moneda o billete antes de guardar.', {
          toastId: 'recount-empty',
          autoClose: 2000
        });
      }
      return;
    }

    setIsSaving(true);
    try {
      const breakdown = rows
        .filter((row) => row.quantity > 0)
        .reduce((acc, row) => {
          acc[row.key] = row.quantity;
          return acc;
        }, {});

      await reportScannerDiagnosticEvent({
        eventType: 'recount.logged',
        severity: 'info',
        message: `Recuento registrado: ${moneyNoDecimals(total)} (${totalPieces} piezas)`,
        context: {
          total,
          totalPieces,
          breakdown,
          businessDate: getStoreDateLabelForDate(new Date()),
          shiftLabel: activeShiftLabel || null,
          role: currentUser?.role || null
        }
      }, {
        token: currentUser?.sessionToken || '',
        currentUser,
        skipCooldown: true
      });

      setCounts(createEmptyCounts());
      clearPersistedCounts();
      toast.success('Recuento registrado.', {
        toastId: 'recount-saved',
        autoClose: 1800
      });
    } catch (error) {
      if (Number(error?.status || 0) === 401) {
        handleUnauthorized();
        return;
      }
      toast.error('No se pudo registrar el recuento.', {
        toastId: 'recount-save-error',
        autoClose: 2200
      });
    } finally {
      setIsSaving(false);
    }
  }

  const coinRows = rows.filter((row) => row.kind === 'moneda');
  const billRows = rows.filter((row) => row.kind === 'billete');

  return (
    <>
      <ToastContainer position="top-right" newestOnTop closeOnClick pauseOnFocusLoss={false} theme="light" />
      <div className="container py-4">
        <div className="row justify-content-center">
          <div className="col-lg-9 col-xl-7">
            <section className="panel-hero mb-4">
              <div>
                <p className="panel-hero-kicker mb-1">Arqueo{activeShiftLabel ? ` - Turno ${activeShiftLabel}` : ''}</p>
                <h1 className="panel-hero-title mb-1">Recuento</h1>
                <p className="panel-hero-subtitle mb-0">
                  Carga cuantas monedas y billetes de cada denominacion tenes y calculamos el total automaticamente.
                </p>
              </div>
              <div className="panel-status-stack">
                <div className="panel-status-open">{moneyNoDecimals(total)}</div>
              </div>
            </section>

            <article className="panel-block-v2 panel-block-accent-green mb-4">
              <div className="panel-block-header panel-block-title-cell">
                <h3 className="h6 mb-2">Monedas</h3>
                <p className="panel-help mb-0">Cantidad de monedas por denominacion.</p>
              </div>
              <div className="panel-block-content panel-block-data-cell">
                <div className="recount-grid">
                  {coinRows.map((row) => (
                    <label key={row.key} className="recount-item">
                      <span className="recount-item-label">{row.label}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="form-control recount-item-input"
                        placeholder="0"
                        value={counts[row.key]}
                        onChange={(event) => handleChange(row.key, event.target.value)}
                      />
                      <span className="recount-item-subtotal">{moneyNoDecimals(row.subtotal)}</span>
                    </label>
                  ))}
                </div>
              </div>
            </article>

            <article className="panel-block-v2 panel-block-accent-blue mb-4">
              <div className="panel-block-header panel-block-title-cell">
                <h3 className="h6 mb-2">Billetes</h3>
                <p className="panel-help mb-0">Cantidad de billetes por denominacion.</p>
              </div>
              <div className="panel-block-content panel-block-data-cell">
                <div className="recount-grid">
                  {billRows.map((row) => (
                    <label key={row.key} className="recount-item">
                      <span className="recount-item-label">{row.label}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        className="form-control recount-item-input"
                        placeholder="0"
                        value={counts[row.key]}
                        onChange={(event) => handleChange(row.key, event.target.value)}
                      />
                      <span className="recount-item-subtotal">{moneyNoDecimals(row.subtotal)}</span>
                    </label>
                  ))}
                </div>
              </div>
            </article>

            <section className="panel-section mb-4">
              <div className="panel-cash-summary-grid">
                <article className="panel-metric-card-v2 panel-cash-summary-card">
                  <p className="panel-metric-title">Total contado</p>
                  <p className="panel-metric-value">{moneyNoDecimals(total)}</p>
                  <p className="panel-metric-hint">{totalPieces} {totalPieces === 1 ? 'pieza cargada' : 'piezas cargadas'} en total.</p>
                </article>
              </div>
            </section>

            <div className="d-flex gap-2">
              <button type="button" className="btn btn-outline-secondary w-50" onClick={handleReset} disabled={isSaving}>
                Reiniciar recuento
              </button>
              <button type="button" className="btn btn-dark w-50" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Guardando...' : 'Guardar recuento'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export default RecountFeature;
