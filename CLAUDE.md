# Contexto para Claude Code - LaClaudia Frontend

Este archivo se carga solo al trabajar en este repo. Es el punto de entrada
para que un chat nuevo recupere el contexto de como se trabaja aca, sin
tener que releer toda la conversacion anterior.

## Leer primero, en este orden

1. `docs/architecture.md` - estructura de features, convenciones de React/Redux.
2. `docs/bitacora.md` - historial de entregas, de mas vieja a mas nueva. Las
   entradas mas recientes (abajo del archivo) son las que mas importan. La
   nota al pie de ese archivo explica como se mantiene (resumir lo viejo,
   priorizar lo vigente).
3. `docs/daily/` - un archivo por entrega grande con el detalle tecnico
   completo. La bitacora linkea al daily correspondiente cuando hace falta
   mas detalle.
4. `docs/deuda-tecnica.md` - lo que se sabe roto o pendiente y todavia no se
   atendio.

## Que es este proyecto

Frontend de LaClaudia: un sistema de punto de venta / scanner / inventario
para un negocio real con cliente final (no es un proyecto de juguete). Hay
un repo hermano `LaClaudiaBackend` (en `../LaClaudiaBackend`) que es la API
que este frontend consume.

## Arquitectura y convenciones de codigo

- React + Redux Toolkit. Features en `src/features/<nombre>/`.
- El scanner envia ventas de forma optimista: `enqueueScannerSale` encola y
  la UI confirma al toque (toast + carrito limpio) sin esperar la respuesta
  de red real (`flushScannerSalesQueue` la procesa en background). Tenerlo
  en cuenta al escribir tests e2e: hay que esperar la response real con
  `page.waitForResponse(...)` antes de asumir que algo ya se persistio.
- Tests e2e con Playwright en `tests/e2e/`. Convenciones ya establecidas en
  ese directorio:
  - `page.route('**/api/**', ...)` como red de seguridad registrado primero
    (el build real apunta a `VITE_API_URL` de produccion).
  - Headers CORS explicitos en las respuestas mockeadas (el preview server
    y el "backend" mockeado quedan en origins distintos).
  - `serviceWorkers: 'block'` en `playwright.config.js` (si no, el service
    worker de la PWA intercepta el fetch antes que `page.route()`).
  - Correr todo con `npx playwright test tests/e2e/` antes de pushear un
    cambio de UI que toque el scanner o clientes.

## Infraestructura / deploy

- Este frontend se publica en GitHub Pages via
  `.github/workflows/deploy-gh-pages.yml`, que corre solo al pushear a
  `main`.
- El backend (`LaClaudiaBackend`) corre en Render y puede tener cold start
  tras inactividad.
- Base de datos: MySQL en Clever Cloud, consumida solo por el backend.

## Disciplina de trabajo esperada

- Antes de cualquier cambio de comportamiento sensible (checkout, cuenta
  corriente, puntos), anotar el commit actual como "punto seguro para
  volver" y comunicarselo al usuario.
- El usuario valida explicitamente antes de pushear, salvo que ya haya dado
  luz verde para ese cambio puntual en la conversacion actual.
- Despues de cada push, confirmarle al usuario: que se subio, que el deploy
  de GitHub Pages termino bien, y cual es el punto de rollback.
- Para una feature de UI, probarla corriendo el dev server o los tests e2e
  reales antes de reportarla como terminada - no alcanza con que compile.

## Sobre documentacion para el cliente final

El usuario tiene un cliente real que usa el sistema. Cuando pide texto para
mandarle a ese cliente (explicaciones de como usar una funcionalidad,
reglas de puntos, etc.), la preferencia confirmada es: texto plano, en
renglones cortos y numerados, directo en el chat - no un documento
elaborado. Si el texto se va a pegar en WhatsApp, pedirlo o darlo dentro de
un bloque de codigo (tres backticks) para que no se pierda la numeracion al
copiar.
