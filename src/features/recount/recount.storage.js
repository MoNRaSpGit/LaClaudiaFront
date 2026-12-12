const RECOUNT_COUNTS_STORAGE_KEY = 'recount_counts_v1';

// Se llama al cerrar un turno (desde Caja o desde Panel de Control), no por
// polling: asi el conteo en curso solo se pierde en ese momento exacto, nunca
// por simplemente cambiar de pestana dentro del mismo turno.
export function clearPersistedRecountCounts() {
  try {
    window.localStorage.removeItem(RECOUNT_COUNTS_STORAGE_KEY);
  } catch (_error) {
    // Nada para limpiar si localStorage no esta disponible.
  }
}
