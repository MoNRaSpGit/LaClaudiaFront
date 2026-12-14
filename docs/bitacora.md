# Bitacora Frontend

## Objetivo

- Este archivo registra cambios funcionales y tecnicos del frontend.
- Aca vive el historial de entregas.
- No deberia mezclar reglas de arquitectura profundas del proyecto salvo notas operativas puntuales.

## Referencia operativa: version estable

- Si el usuario dice `volvemos a estable`, la referencia base actual es:
  - `frontend origin/main`
  - commit: `7478a2e`
  - mensaje: `scanner: enriquece reportes remotos etapa 1`
- Esta referencia representa la ultima version subida y tomada como estable antes de cambios locales no publicados.

## Estado actual

- Frontend conectado a backend real para:
  - auth.
  - ventas.
  - pagos.
  - panel.
  - stock.
  - productos.
  - meses.
- Foco actual:
  - UX operativa de caja.
  - stock entre operario y admin.
  - soporte interno.
  - mantenimiento incremental sin romper flujo diario.

## Changelog reciente

### 2026-06-25

- `Clientes` suma impresion de `Estado de cuenta` desde el detalle del cliente.
- El comprobante nuevo incluye:
  - nombre del cliente.
  - saldo actual.
  - ultimas ventas en cuenta.
  - ultimos pagos registrados.
  - operador y fecha/hora de impresion.
- Estrategia de impresion alineada con `Scanner`:
  - primer canal `QZ Tray`.
  - fallback a impresion del navegador si falla QZ.
- Punto de entrada UI:
  - boton `Imprimir estado de cuenta` dentro de `Clientes > Detalle`.
- Estado actual:
  - implementado localmente.
  - validado con `npm run test` y `npm run build`.
  - todavia no publicado por pedido explicito de la clienta/equipo.

### 2026-06-24

- Cobro del scanner actualizado para trabajar con tres medios operativos:
  - `Efectivo`
  - `Tarjeta`
  - `Cuenta`
- `Efectivo` queda seleccionado por defecto para mantener el flujo rapido de caja con `Enter`.
- `Tarjeta` unifica operativamente lo que antes podia pensarse como `debito/credito`.
- Si se elige `Cuenta`:
  - el modal obliga a seleccionar un cliente existente.
  - el `customerId` queda incluido en el payload de venta.
  - el `customerId` tambien viaja en la cola offline para no perder la asociacion si la venta sincroniza despues.
- Nueva pestaña `Clientes` visible para `admin` y `operario`:
  - alta rapida de cliente.
  - listado con deuda total.
  - detalle con ultimas ventas cargadas a cuenta.
- `Panel de control` sigue siendo solo `admin`, pero ahora refleja ventas discriminadas por:
  - `efectivo`
  - `tarjeta`
  - `cuenta`
- Validacion:
  - `npm run test` OK.
  - `npm run build` OK.

### 2026-05-08

- `Stock > Reparto` ahora permite editar pedidos ya guardados.
- Flujo nuevo disponible para `operario`:
  - agregar productos.
  - renombrar productos.
  - ajustar cantidades.
  - eliminar filas.
- La UI final en cada tarjeta de `Reparto` muestra:
  - `Confirmar llegada`
  - `Editar`
- Se reutiliza el mismo modal de `Editar pedido` del armado inicial.
- Validacion:
  - `npm run lint` OK.
  - `npm run test -- --run` OK.
  - `npm run build` OK.

### 2026-05-07

- Rediseño UX de `Stock > Pedido` con editor desacoplado.
- Nuevo layout principal:
  - columna izquierda para carga rapida.
  - columna derecha para resumen compacto.
- El resumen deja de exponer edicion inline por fila.
- Nuevo flujo de correccion:
  - boton unico `Editar pedido`.
  - modal dedicado para proveedor e items.
  - agregar filas nuevas.
  - renombrar productos.
  - ajustar cantidades.
  - eliminar filas.
- Objetivo:
  - separar `cargar` de `corregir`.
  - bajar ruido visual.
  - mantener la pantalla principal limpia.
- Validacion:
  - `npm run lint` OK.
  - `npm run test -- --run` OK.
  - `npm run build` OK.
  - `npm run test:smoke:web` OK.

### 2026-05-05

- `Stock` deja de depender de `localStorage` como puente demo.
- Ahora usa backend real para:
  - guardar pedidos.
  - listar pendientes.
  - confirmar llegada.
- Se agrega subtab `+Vendidos`.
- `admin` ve pedidos reales creados desde otra sesion o PC.
- Validacion:
  - `npm run build` OK.
  - `npm run test:smoke:web` OK.

### 2026-05-02

- Limpieza de navegacion admin:
  - removido tab experimental `Otros`.
  - `admin` ya no ve `Scanner` en navbar/menu.
- Nueva pagina `Productos` para admin:
  - buscador por nombre.
  - tabla simple.
  - modal de edicion por fila.
- Primera etapa del flujo `Stock` para operario/admin.
- Validacion:
  - `npm run lint` OK.
  - `npm run test -- --run` OK.
  - `npm run build` OK.

### 2026-05-01

- Diagnostico remoto mas legible para soporte:
  - vista `Diagnostico` dentro de `Panel de control`.
  - filtros.
  - resumen.
  - cards enriquecidas por incidente.
- Enriquecimiento de reportes remotos del scanner:
  - `errorFamily`
  - `endpoint`
  - `method`
  - `status`
  - `statusText`
  - `flow`
  - `trigger`
- Hardening de sesion operativa:
  - keepalive autenticado.
  - logout defensivo.
  - diagnostico oculto en scanner con `Ctrl+Shift+D`.
- Validacion:
  - `npm run lint` OK.
  - `npm run test -- --run` OK.
  - `npm run build` OK.
  - `npm run test:smoke:web` OK.

### 2026-04-30

- `Pagos` disponible para `operario`.
- `Ganancia diaria` editable desde panel.
- Alta rapida por barcode no encontrado.
- Scanner manual por categorias.
- Login operativo con credenciales rapidas.
- Ajustes para reducir falsos errores de sincronizacion.

### 2026-04-29

- Fix critico login/logout con timeouts.
- Hardening de sesion SSE.
- Impresion de tickets por QZ Tray con fallback navegador.
- Limpieza final de laboratorios de pago.
- Ajustes mobile de navbar y panel.

### 2026-04-28 a 2026-04-26

- Consolidacion inicial de auth real, scanner, panel y boundaries por feature.
- Separacion `components / model / services`.
- Fast path optimista para cobro.
- Stream SSE autenticado para dashboard.
- Limpieza de estado legacy y acoples viejos.

## Cambios vigentes por area

### Stock

- `Pedido`:
  - carga manual por proveedor.
  - ingreso rapido de productos.
  - resumen compacto paralelo.
  - modal de edicion dedicado.
- `Reparto`:
  - lista pedidos pendientes del operario.
  - permite editar antes de confirmar llegada.
  - permite cerrar pedido.
- `+Vendidos`:
  - ranking simple del dia para reposicion.

### Productos

- Visible solo para `admin`.
- Busqueda por nombre.
- Edicion de:
  - `nombre`
  - `precio`

### Panel de control

- SSE para metricas y movimientos.
- Vista de diagnostico reservada para soporte.
- Ganancia diaria editable.

### Scanner

- Foco continuo para operacion sin mouse.
- Cobro optimista.
- Cola local para reintentos.
- Impresion automatica por QZ Tray con fallback.
- Checkout con selector visible de medio de cobro.
- Si el medio es `Cuenta`, exige cliente antes de confirmar.

### Clientes

- Visible para `admin` y `operario`.
- Alta rapida desde frontend.
- Lista con deuda total por cliente.
- Detalle con historial reciente de ventas en cuenta.
- Soporta impresion de `Estado de cuenta` desde el detalle:
  - usa `QZ Tray` si esta disponible.
  - cae a impresion navegador si QZ falla.

## Reglas operativas del frontend

- Cambio validado => documentacion en el mismo ciclo.
- Si cambia estructura, criterio o wiring:
  - actualizar `docs/architecture.md`.
- Si cambia funcionalidad visible, UX o flujo operativo:
  - actualizar `docs/bitacora.md`.
- Antes de cerrar cambios sensibles conviene validar:
  - `npm run lint`
  - `npm run test -- --run`
  - `npm run build`
  - `npm run test:smoke:web` si impacta flujo real

## Ruta rapida para nuevo agente

1. `README.md`
2. `docs/architecture.md`
3. `docs/bitacora.md`
4. `docs/saas-rebuild-frontend.md`
5. `src/features/auth/*`
6. `src/features/scanner/*`
7. `src/features/panelControl/*`
8. `src/features/customers/*`
9. `src/features/stock/*`

## Nota operativa 2026-06-24

- Los cambios publicables actuales se estan haciendo en el arbol limpio:
  - `LaClaudia-frontend-public`
- No mezclar esto con el arbol local `frontend/` usado antes como laboratorio interno.
- Para seguir manana conviene revisar primero:
  - `src/features/scanner/components/ScannerCheckout.jsx`
  - `src/features/scanner/model/useScannerController.js`
  - `src/features/customers/CustomersFeature.jsx`
- Pendiente funcional proximo:
  - definir como se cancelara deuda de `Cuenta corriente`.
  - limpiar ventas de prueba hechas despues de las `22:00` cuando se cierre la ronda de test.

## Puntos de fidelidad + separacion cuenta corriente / cedula + buscador de cliente

- Fecha: `2026-11-05`
- Detalle completo: `docs/daily/2026-11-05-puntos-fidelidad-y-cuenta-corriente.md`.
- Checkout: cliente opcional en cualquier medio de pago, input "Usar
  puntos", total neto de puntos, recibos con lineas de puntos. Commit
  `c7bda9d`.
- Clientes: alta con `cedula` obligatoria, checkbox "Habilitar cuenta
  corriente", toggle admin-only en el detalle. Commit `e305c1e`.
- Checkout: selector de cliente pasa de `<select>` a combobox buscable por
  nombre/cedula. Clientes: listado separado en pestanas "Cuenta corriente"
  / "Clientes puntos". Commit `234245e`.
- Archivos clave para seguir: `src/features/scanner/components/ScannerCheckout.jsx`,
  `src/features/customers/CustomersFeature.jsx`,
  `src/features/customers/services/customers.api.js`.
- Rollback seguro: `4041588` (antes de puntos), `c7bda9d` (antes de
  separar cuenta/puntos+cedula), `e305c1e` (antes del buscador+pestanas).
- `npx playwright test tests/e2e/`: 9/9 OK.
- Preferencia de comunicacion del cliente/usuario: las explicaciones para
  mandarle al cliente final van en texto plano, en renglones numerados,
  dentro de bloques de codigo para que no se pierda la numeracion al
  pegar en WhatsApp. No usar artifacts prolijos salvo que se pida.

## 2026-12-14 - Ticket largo cortado + cliente y forma de pago en tickets de cuenta corriente

- Hecho desde la sesion "Codigo1" (SaasPro) a pedido del usuario.
- Bug: el ticket imagen tenia `canvas.height = 2200` fijo; las cuentas largas salian cortadas (sin TOTAL ni pie).
  Ahora el alto se calcula segun los renglones del detalle (`itemLayout` en `scanner.ticketImage.js`).
- Ticket de pago / estado de cuenta: ahora muestra el nombre del cliente; el de pago muestra la forma de pago
  y el estado de deuda ya no muestra el recuadro "Pago:" vacio.
- Rollback seguro: `d121b57`.
- No se tocaron los cambios sin commitear de la pestana "Domingo".

## 2026-12-14 - Pop-up de reimpresion por unica vez (Marianela Buslon)

- Hecho desde la sesion "Codigo1" (SaasPro) a pedido del usuario.
- `src/features/customers/ReprintTicketPopup.jsx`: cartel que aparece al abrir la pestana
  Clientes y lista los PAGOS de Marianela Buslon (con su detalle de productos) para reimprimir el ticket
  de un pago que salio cortado (el del dia, ~$17.387). Es SOLO LECTURA: reusa printSaleTicketByQz,
  no registra ningun pago. Requiere el cambio de backend 74da8e7 (customer detail devuelve
  coveredItems por pago).
- Se auto-descarta para siempre cuando reimprime con exito (localStorage `laclaudia-reprint-marianela-2026-12-14-done`).
- Montado con 1 linea en `CustomersFeature.jsx`. TEMPORAL: se puede borrar el componente y esa
  linea cuando el usuario confirme que ya se reimprimio.

## Nota de archivo

- Si una entrada vieja deja de aportar contexto operativo, conviene resumirla en vez de seguir acumulando ruido.
- La bitacora debe priorizar:
  - lo vigente.
  - lo reciente.
  - lo que ayuda a entender el estado actual del frontend.
