# 2026-11-05 - Puntos de fidelidad + separacion cuenta corriente + buscador de cliente

## Objetivo del dia

Reflejar en la UI el sistema de puntos de fidelidad del backend (ver daily
equivalente en `LaClaudiaBackend`), separar visualmente clientes de cuenta
corriente de clientes solo-puntos, exigir cedula al alta, y mejorar la
busqueda de cliente en el checkout.

## Entregado (checkout con puntos) - commit `c7bda9d`

- `useScannerController.js` (`chargeCart`): ya no exige `customerId` solo
  para `cuenta`; agrega `pointsToUse` con clamp al saldo/total, y un espejo
  del redondeo del backend para mostrar el ticket optimista antes de la
  respuesta real.
- `ScannerCheckout.jsx`: selector de cliente visible siempre (opcional salvo
  en `cuenta`), input "Usar puntos", "Paga con" calculado sobre
  `remainingAfterPoints`, mensaje cuando la compra queda cubierta
  completamente con puntos.
- Recibos (`scanner.print.js` / `scanner.qzPrint.js`): lineas de puntos
  usados/ganados, total neto de puntos usados.
- Apertura de cajon: tambien exige `remainingAfterPoints > 0` (si se cubre
  todo con puntos, no abre cajon).
- Turno (`ScannerFeature.jsx` / `PanelControlFeature.jsx`): linea "Puntos" en
  el resumen de pagos cuando es `> 0`.

## Entregado (separar cuenta corriente / puntos + cedula) - commit `e305c1e`

- `CustomersFeature.jsx`: alta de cliente con campo "Cedula" obligatorio y
  checkbox "Habilitar cuenta corriente"; detalle de cliente muestra cedula,
  saldo de puntos y estado de cuenta corriente, con boton (solo admin) para
  habilitar/deshabilitar.
- `customers.api.js`: `buildCreateCustomerPayload` exige cedula; nuevo
  `updateCustomerAccountFlag`.
- `ScannerCheckout.jsx`: el selector de cliente en pago `cuenta` solo
  muestra clientes con `allowsAccountSales`; si se cambia a `cuenta` con un
  cliente no habilitado seleccionado, se limpia la seleccion.

## Entregado (buscador de cliente + pestanas) - commit `234245e`

- `ScannerCheckout.jsx`: el selector de cliente en "Confirmar cobro" pasa de
  `<select>` a un combobox (`scanner-customer-combobox`) que filtra en vivo
  por nombre o cedula contra `customerOptions`, con lista clickeable y boton
  "Quitar".
- `CustomersFeature.jsx`: el listado de clientes se separa en dos pestanas
  -"Cuenta corriente" y "Clientes puntos"- filtrando por
  `allowsAccountSales`; cada pestana con su propio contador.

## Resultado

- `tests/e2e/scanner-loyalty-points.spec.js` actualizado (el combobox
  reemplaza los `selectOption` sobre el `<select>` viejo); 9/9 tests e2e
  pasando (`npx playwright test tests/e2e/`).
- Deploy en GitHub Pages confirmado para cada commit.
- Puntos seguros para volver: frontend `4041588` (antes de puntos de
  fidelidad), `c7bda9d` (antes de separar cuenta/puntos+cedula), `e305c1e`
  (antes del buscador+pestanas).

## Pendiente / preferencias a tener en cuenta

- El usuario pidio explicitamente que las explicaciones "para mandarle al
  cliente" sean texto plano, en renglones numerados, dentro de bloques de
  codigo (``` ```) para que WhatsApp no pierda la numeracion al pegar - no
  usar artifacts prolijos salvo que lo pida.
- Reglas del sistema de puntos ya quedaron confirmadas con el cliente (ver
  seccion de reglas en el daily del backend); si cambian, hay que avisar
  tambien al cliente real, no solo actualizar el codigo.
