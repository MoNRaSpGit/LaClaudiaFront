import qz from 'qz-tray';
import { renderSaleTicketPng } from './scanner.ticketImage';

const TICKET_WIDTH = 42;
const FALLBACK_PREFERRED_PRINTER = 'ImpRamon';
let cachedPrinterName = FALLBACK_PREFERRED_PRINTER;
const PRODUCT_COL = 24;
const QTY_COL = 6;
const SUBTOTAL_COL = 12;

function money(value) {
  return Number(value || 0).toFixed(2);
}

function formatWhen(isoDate) {
  const date = isoDate ? new Date(isoDate) : new Date();
  return date.toLocaleString('es-UY', {
    timeZone: 'America/Montevideo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function padLine(left = '', rightValue = '', width = TICKET_WIDTH) {
  const leftText = String(left || '');
  const rightText = String(rightValue || '');
  const free = Math.max(1, width - rightText.length);
  return `${leftText.slice(0, free)}${' '.repeat(Math.max(1, width - leftText.slice(0, free).length - rightText.length))}${rightText}`;
}

function formatCols(product, qty, subtotal) {
  const productText = String(product || '').slice(0, PRODUCT_COL).padEnd(PRODUCT_COL, ' ');
  const qtyText = String(qty || '').slice(0, QTY_COL).padStart(QTY_COL, ' ');
  const subtotalText = String(subtotal || '').slice(0, SUBTOTAL_COL).padStart(SUBTOTAL_COL, ' ');
  return `${productText}${qtyText}${subtotalText}`;
}

function divider() {
  return '-'.repeat(TICKET_WIDTH);
}

function pickPrinterName(printers = []) {
  const list = Array.isArray(printers) ? printers : [];
  const physical = list.filter((name) => !/pdf|xps|onenote|fax|microsoft print to pdf/i.test(String(name || '')));
  if (!physical.length) {
    return '';
  }

  const preferred = physical.find((name) => /xprinter|xp-|pos|thermal|receipt/i.test(String(name || '')));
  return preferred || physical[0];
}

// Certificado/firma del servicio de Codigo1 (SaasPro): evita el cartel de
// "permitir impresion" de QZ Tray en la PC donde ya se importo ese
// certificado (QZ Tray > Advanced > Site Manager). Si el dia de manana
// generamos un certificado propio, alcanza con cambiar esta URL por
// nuestras rutas equivalentes (mismo contrato: GET .../qz-certificate
// devuelve el PEM, POST .../qz-sign recibe {toSign} y devuelve {signature}).
const QZ_SIGNING_BASE_URL = 'https://saasproback.onrender.com/api/v1/joker';
let isQzSecurityConfigured = false;

function configureQzSecurity() {
  if (isQzSecurityConfigured) {
    return;
  }
  isQzSecurityConfigured = true;

  qz.security.setCertificatePromise((resolve, reject) => {
    fetch(`${QZ_SIGNING_BASE_URL}/qz-certificate`)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error('No se pudo obtener el certificado de QZ.'))))
      .then(resolve)
      .catch(reject);
  });

  qz.security.setSignatureAlgorithm('SHA512');
  qz.security.setSignaturePromise((toSign) => (resolve, reject) => {
    fetch(`${QZ_SIGNING_BASE_URL}/qz-sign`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toSign })
    })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('No se pudo firmar la conexion a QZ.'))))
      .then((data) => resolve(data.signature))
      .catch(reject);
  });
}

async function ensureQzConnected() {
  configureQzSecurity();
  if (!qz.websocket.isActive()) {
    await qz.websocket.connect();
  }
}

function buildRawTicket(ticket = {}) {
  const items = Array.isArray(ticket.items) ? ticket.items : [];
  const lines = [];

  lines.push('\x1B\x40');
  lines.push('\x1B\x61\x01');
  lines.push(`${String(ticket.storeName || 'Super Nova')}\n`);
  lines.push(`Ticket: ${ticket.externalId || '-'}\n`);
  lines.push(`Fecha: ${formatWhen(ticket.chargedAtIso)}\n`);
  lines.push(`Operario: ${ticket.operatorName || 'Operario'}\n`);
  lines.push('\x1B\x61\x00');
  lines.push(`${divider()}\n`);
  lines.push(`${formatCols('Produc.', 'Cant.', 'Subtotal')}\n`);
  lines.push(`${divider()}\n`);

  items.forEach((item) => {
    const qty = Number(item.quantity || 1);
    const subtotal = qty * Number(item.precio_venta || 0);
    const name = String(item.nombre || 'Producto');
    lines.push(`${formatCols(name, qty, `$${money(subtotal)}`)}\n`);
  });

  lines.push(`${divider()}\n`);
  const pointsUsed = Number(ticket.pointsUsed || 0);
  const pointsEarned = Number(ticket.pointsEarned || 0);
  if (pointsUsed > 0) {
    lines.push(`${padLine('Puntos usados', `-$${money(pointsUsed)}`)}\n`);
  }
  lines.push(`${padLine('TOTAL', `$${money(Number(ticket.total || 0) - pointsUsed)}`)}\n`);
  const cashReceived = Number(ticket.cashReceived);
  const changeDue = Number(ticket.changeDue);
  if (Number.isFinite(cashReceived) && cashReceived >= 0) {
    lines.push(`${padLine('EFECTIVO', `$${money(cashReceived)}`)}\n`);
  }
  if (Number.isFinite(changeDue) && changeDue >= 0) {
    lines.push(`${padLine('CAMBIO', `$${money(changeDue)}`)}\n`);
  }
  lines.push(`${divider()}\n`);
  lines.push('\x1B\x61\x01');
  if (pointsEarned > 0) {
    lines.push(`Ganaste ${Math.round(pointsEarned)} puntos\n`);
  }
  lines.push('Gracias por su compra\n');
  lines.push('\n\n\n');
  lines.push('\x1D\x56\x41\x00');

  return lines;
}

// Comun a imprimir el ticket y a pulsar el cajon: manda `data` a la impresora
// cacheada y, si falla (o todavia no hay ninguna cacheada), redescubre una
// vez entre las impresoras fisicas antes de rendirse.
async function printDataOnThermalPrinter(data, notFoundMessage) {
  const attemptPrinter = async (printerName) => {
    const config = qz.configs.create(printerName, { encoding: 'CP437' });
    await qz.print(config, data);
    cachedPrinterName = printerName;
    return { printerName };
  };

  if (cachedPrinterName) {
    try {
      return await attemptPrinter(cachedPrinterName);
    } catch {
      // Si falla, intentar descubrimiento una sola vez.
    }
  }

  const printers = await qz.printers.find();
  const printerName = pickPrinterName(printers);
  if (!printerName) {
    const detected = Array.isArray(printers) && printers.length ? printers.join(', ') : 'ninguna';
    throw new Error(`${notFoundMessage} Detectadas: ${detected}`);
  }

  return attemptPrinter(printerName);
}

export async function printSaleTicketByQz(ticket) {
  await ensureQzConnected();

  try {
    // Ticket nuevo: se dibuja como imagen (logo, caja de pago, etc.) y se
    // manda a la termica como PNG en base64, igual que en el modelo de
    // referencia (SaasPro/eme).
    const png = await renderSaleTicketPng(ticket);
    return await printDataOnThermalPrinter(
      [
        '\x1B\x40',
        { type: 'raw', format: 'image', flavor: 'base64', data: png, options: { language: 'ESCPOS', dotDensity: 'double' } },
        '\n\n\n\x1D\x56\x41\x00'
      ],
      'QZ no encontro una impresora termica (Xprinter/POS).'
    );
  } catch (_imageError) {
    // Si fallo dibujar o imprimir la imagen (logo que no carga, impresora que
    // no soporta imagenes, etc.), se cae al ticket de texto ESC/POS de
    // siempre en vez de dejar la venta sin ticket.
    return printDataOnThermalPrinter(buildRawTicket(ticket), 'QZ no encontro una impresora termica (Xprinter/POS).');
  }
}

function buildDrawerPulseData() {
  return ['\x1B\x70\x00\x19\xFA'];
}

export async function openCashDrawerByQz() {
  await ensureQzConnected();
  return printDataOnThermalPrinter(buildDrawerPulseData(), 'QZ no encontro una impresora termica para abrir el cajon.');
}
