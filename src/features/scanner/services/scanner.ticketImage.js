// Ticket de venta dibujado en canvas e impreso como imagen por QZ Tray (igual
// mecanismo que el ticket de la pizzeria: ver proyecto SaasPro/eme.ticketImage.ts).
// Ancho 576 px = papel termico de 80mm.
//
// OJO: el rubro de la franja negra es un placeholder - confirmar el texto
// real con Monra/Lucia antes de imprimir de verdad.
export const TICKET_BRAND = {
  logoFile: 'ticket-logo.jpeg',
  phone: '095 270 816',
  band: ['ALMACÉN • FIAMBRERÍA • BEBIDAS'],
  thanks: '¡GRACIAS POR SU COMPRA!',
  sub: 'Te esperamos la próxima.',
  whatsapp: '095 270 816',
  // Firma de Logic Lab (no del comercio): nombre+wpp en una linea (como en el
  // modelo de referencia) y la web destacada abajo con icono, en vez de Instagram.
  ours: ['Uso interno', 'Sistema Logic Lab · 092 945 696'],
  oursWeb: 'www.Logiclabuy.com'
};

const WIDTH = 576;
const PAD = 22;
const FONT = '"Segoe UI", Arial, sans-serif';
const PAYMENT_TEXT = { efectivo: 'Efectivo', tarjeta: 'Tarjeta', cuenta: 'Cuenta corriente' };

// ---------- iconos (dibujos en negro, viewBox 24x24) ----------
const strokeIcon = (draw) => (ctx) => {
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#000';
  draw(ctx);
};
const circle = (ctx, x, y, r, fill = false) => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (fill) ctx.fill();
  else ctx.stroke();
};

const ICONS = {
  ticket: strokeIcon((ctx) => {
    ctx.stroke(new Path2D('M3 10a2 2 0 0 0 0 4v4h18v-4a2 2 0 0 1 0-4V6H3z'));
    ctx.setLineDash([2, 2]);
    ctx.stroke(new Path2D('M9 8v8'));
    ctx.setLineDash([]);
  }),
  calendar: strokeIcon((ctx) => {
    ctx.strokeRect(3, 5, 18, 16);
    ctx.stroke(new Path2D('M3 10h18M8 3v4M16 3v4'));
  }),
  clock: strokeIcon((ctx) => {
    circle(ctx, 12, 12, 9);
    ctx.stroke(new Path2D('M12 7v5l3 2'));
  }),
  user: (ctx) => {
    circle(ctx, 12, 7, 4, true);
    ctx.fill(new Path2D('M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8z'));
  },
  phone: strokeIcon((ctx) => {
    ctx.stroke(new Path2D('M6 2h4l2 5-2.5 1.5a11 11 0 0 0 5 5L16 11l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 4 4a2 2 0 0 1 2-2z'));
  }),
  card: strokeIcon((ctx) => {
    ctx.strokeRect(2, 5, 20, 14);
    ctx.stroke(new Path2D('M2 10h20M6 15h4'));
  }),
  cash: strokeIcon((ctx) => {
    ctx.strokeRect(2, 6, 20, 12);
    circle(ctx, 12, 12, 3.2);
  }),
  globe: strokeIcon((ctx) => {
    circle(ctx, 12, 12, 9);
    ctx.stroke(new Path2D('M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18'));
  })
};

function drawIcon(ctx, name, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.fillStyle = '#000';
  ICONS[name](ctx);
  ctx.restore();
}

function loadImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function money(value) {
  return '$' + Number(value || 0).toFixed(2);
}

function wrapText(ctx, text, maxWidth) {
  const words = String(text || '').split(' ');
  const rows = [];
  let current = '';
  for (const word of words) {
    const next = current ? current + ' ' + word : word;
    if (ctx.measureText(next).width > maxWidth && current) {
      rows.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) rows.push(current);
  return rows;
}

// Renglones de un articulo del detalle (un nombre largo ocupa mas de uno). Se usa dos
// veces: para calcular el alto de la imagen y para dibujar.
function itemLayout(ctx, item) {
  ctx.font = `600 19px ${FONT}`;
  const quantity = Number(item.quantity || 1);
  const unitPrice = Number(item.precio_venta || 0);
  const lineTotal = money(quantity * unitPrice);
  const rows = wrapText(ctx, item.nombre || 'Producto', WIDTH - PAD * 2 - 50 - ctx.measureText(lineTotal).width - 16);
  return { quantity, lineTotal, rows };
}

// Dibuja el ticket y devuelve el PNG en base64 (sin el prefijo data:).
// ticket: { externalId, chargedAtIso, operatorName, paymentMethod, customerName,
//           cashReceived, changeDue, pointsUsed, pointsEarned, pointsBalanceAfter,
//           items: [{nombre, precio_venta, quantity}], total }
export async function renderSaleTicketPng(ticket = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  const items = Array.isArray(ticket.items) ? ticket.items : [];
  // El alto depende del largo del detalle. Antes era fijo (2200) y los tickets largos
  // salian cortados, sin TOTAL ni pie. Lo que sobra se recorta al final.
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) {
    throw new Error('No se pudo dibujar el ticket.');
  }
  const itemRows = items.reduce((sum, item) => sum + itemLayout(measure, item).rows.length, 0);
  canvas.height = 2200 + itemRows * 27;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo dibujar el ticket.');
  }
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, canvas.height);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.textBaseline = 'alphabetic';

  const center = WIDTH / 2;
  const left = PAD;
  const right = WIDTH - PAD;
  let y = 14;

  const text = (value, x, size, weight = 700, align = 'left', italic = false, color = '#000') => {
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
    ctx.fillStyle = '#000';
  };
  const rule = (thickness = 2) => {
    ctx.fillRect(left, y, right - left, thickness);
  };

  // Logo
  y += 10;
  const logo = await loadImage(import.meta.env.BASE_URL + TICKET_BRAND.logoFile);
  if (logo) {
    const logoWidth = 340;
    const logoHeight = (logo.height / logo.width) * logoWidth;
    ctx.drawImage(logo, center - logoWidth / 2, y, logoWidth, logoHeight);
    y += logoHeight + 10;
  } else {
    // Si el logo no carga, al menos el nombre no se pierde.
    ctx.font = `900 34px ${FONT}`;
    y += 34;
    text('SÚPER NOVA TAMBORES', center, 34, 900, 'center');
    y += 10;
  }

  // Telefono entre rayitas
  y += 20;
  ctx.font = `800 26px ${FONT}`;
  const phoneWidth = ctx.measureText(TICKET_BRAND.phone).width;
  text(TICKET_BRAND.phone, center, 26, 800, 'center');
  ctx.fillRect(center - phoneWidth / 2 - 58, y - 10, 44, 3);
  ctx.fillRect(center + phoneWidth / 2 + 14, y - 10, 44, 3);

  // Franja negra con rubros
  y += 20;
  const bandHeight = 26 * TICKET_BRAND.band.length + 20;
  ctx.fillRect(left + 8, y, right - left - 16, bandHeight);
  TICKET_BRAND.band.forEach((line) => {
    y += 27;
    text(line, center, 19, 800, 'center', true, '#fff');
  });
  y += 18;

  // Ticket, fecha y hora
  rule();
  const created = ticket.chargedAtIso ? new Date(ticket.chargedAtIso) : new Date();
  const date = created.toLocaleDateString('es-UY', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const time = created.toLocaleTimeString('es-UY', { hour: '2-digit', minute: '2-digit', hour12: false }) + ' hs';
  y += 30;
  drawIcon(ctx, 'ticket', left, y - 22, 28);
  text('Ticket: ' + String(ticket.externalId || '-'), left + 34, 20, 800);
  text(date, right, 18, 700, 'right');
  ctx.font = `700 18px ${FONT}`;
  drawIcon(ctx, 'calendar', right - ctx.measureText(date).width - 26, y - 16, 20);
  y += 26;
  text(time, right, 18, 700, 'right');
  ctx.font = `700 18px ${FONT}`;
  drawIcon(ctx, 'clock', right - ctx.measureText(time).width - 26, y - 16, 20);
  if (ticket.operatorName) {
    y += 24;
    text('Atendio: ' + ticket.operatorName, left, 16, 600);
  }
  y += 14;

  // Recuadro del cliente: en cuenta corriente con cliente registrado, y en los comprobantes
  // de la cuenta (pago o estado de deuda), que mandan showCustomer.
  if ((ticket.paymentMethod === 'cuenta' || ticket.showCustomer) && ticket.customerName) {
    const SIZE = 26;
    const ROW = 36;
    const textLeft = left + 46;
    ctx.font = `900 ${SIZE}px ${FONT}`;
    const label = 'Cliente: ';
    const labelWidth = ctx.measureText(label).width;
    ctx.font = `700 ${SIZE}px ${FONT}`;
    const rows = wrapText(ctx, ticket.customerName, right - 14 - textLeft - labelWidth);
    const boxTop = y;
    const boxHeight = 16 + rows.length * ROW;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(left, boxTop, right - left, boxHeight, 12);
    ctx.stroke();
    y += 8;
    rows.forEach((row, index) => {
      y += ROW;
      if (index === 0) {
        drawIcon(ctx, 'user', left + 12, y - 24, 28);
        text(label, textLeft, SIZE, 900);
        text(row, textLeft + labelWidth, SIZE, 700);
      } else {
        text(row, textLeft, SIZE, 700);
      }
    });
    y = boxTop + boxHeight + 12;
  }

  // Detalle
  rule();
  y += 28;
  text('DETALLE', center, 20, 900, 'center');
  y += 4;
  items.forEach((item) => {
    const { quantity, lineTotal, rows } = itemLayout(ctx, item);
    rows.forEach((row, index) => {
      y += 27;
      if (index === 0) text(String(quantity), left + 6, 19, 600);
      text(row, left + 38, 19, 600);
      if (index === 0) text(lineTotal, right - 4, 19, 700, 'right');
    });
  });

  y += 14;
  rule(3);
  y += 46;
  text('TOTAL', left + 4, 38, 900);
  text(money(ticket.total), right - 4, 38, 900, 'right');

  const pointsUsed = Number(ticket.pointsUsed || 0);
  if (pointsUsed > 0) {
    y += 30;
    text('Puntos usados', left + 4, 18, 700);
    text('-' + money(pointsUsed), right - 4, 18, 700, 'right');
  }

  y += 16;
  rule(3);

  // Pago, en recuadro negro bien a la vista. El estado de deuda no es un pago: no lo lleva.
  if (ticket.paymentMethod) {
    y += 42;
    const paymentIcon = ticket.paymentMethod === 'tarjeta' ? 'card' : (ticket.paymentMethod === 'cuenta' ? 'ticket' : 'cash');
    drawIcon(ctx, paymentIcon, left + 6, y - 24, 28);
    text('Pago:', left + 42, 26, 900);
    ctx.font = `900 26px ${FONT}`;
    const payX = left + 42 + ctx.measureText('Pago: ').width + 10;
    const payText = (PAYMENT_TEXT[ticket.paymentMethod] || ticket.paymentMethod || '').toUpperCase();
    const payWidth = ctx.measureText(payText).width;
    ctx.fillRect(payX - 6, y - 27, payWidth + 12, 36);
    text(payText, payX, 26, 900, 'left', false, '#fff');

    // Entrego / Cambio: solo tiene sentido en efectivo.
    const cashReceived = Number(ticket.cashReceived);
    const changeDue = Number(ticket.changeDue);
    if (ticket.paymentMethod === 'efectivo' && Number.isFinite(cashReceived) && cashReceived >= 0) {
      y += 40;
      text('Entregó:', left + 4, 24, 800);
      text(money(cashReceived), right - 4, 24, 800, 'right');
      if (Number.isFinite(changeDue) && changeDue >= 0) {
        y += 32;
        text('Cambio:', left + 4, 26, 900);
        text(money(changeDue), right - 4, 26, 900, 'right');
      }
    }
    y += 18;
    rule();
  }

  // Cierre
  y += 36;
  text(TICKET_BRAND.thanks, center, 24, 900, 'center', true);
  y += 24;
  text(TICKET_BRAND.sub, center, 16, 600, 'center');

  const pointsEarned = Number(ticket.pointsEarned || 0);
  if (pointsEarned > 0) {
    y += 30;
    text(`Ganaste ${Math.round(pointsEarned)} puntos`, center, 18, 800, 'center');
  }
  const pointsBalanceAfter = ticket.pointsBalanceAfter != null ? Number(ticket.pointsBalanceAfter) : null;
  if (Number.isFinite(pointsBalanceAfter)) {
    y += 26;
    text(`Total de puntos: ${Math.round(pointsBalanceAfter)}`, center, 16, 700, 'center');
  }

  // WhatsApp del negocio (reemplaza al Instagram del modelo: no tenemos uno).
  y += 36;
  ctx.font = `900 22px ${FONT}`;
  const waWidth = ctx.measureText(TICKET_BRAND.whatsapp).width;
  const waGroupWidth = waWidth + 32;
  drawIcon(ctx, 'phone', center - waGroupWidth / 2, y - 20, 24);
  text(TICKET_BRAND.whatsapp, center - waGroupWidth / 2 + 32, 22, 900, 'left');

  // Pie: firma de Logic Lab (no del comercio) - web en vez de Instagram.
  y += 22;
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(right, y);
  ctx.stroke();
  ctx.setLineDash([]);
  y += 24;
  text(TICKET_BRAND.ours[0], center, 14, 700, 'center');
  y += 18;
  text(TICKET_BRAND.ours[1], center, 14, 700, 'center');
  if (TICKET_BRAND.oursWeb) {
    y += 24;
    ctx.font = `700 16px ${FONT}`;
    const webWidth = ctx.measureText(TICKET_BRAND.oursWeb).width;
    const webGroupWidth = webWidth + 24;
    drawIcon(ctx, 'globe', center - webGroupWidth / 2, y - 14, 18);
    text(TICKET_BRAND.oursWeb, center - webGroupWidth / 2 + 24, 16, 700, 'left');
  }
  y += 20;

  // Recorta al alto usado
  const out = document.createElement('canvas');
  out.width = WIDTH;
  out.height = Math.ceil(y);
  const outCtx = out.getContext('2d');
  if (!outCtx) {
    throw new Error('No se pudo dibujar el ticket.');
  }
  outCtx.drawImage(canvas, 0, 0);
  // Blanco y negro puro: la termica imprime los bordes grises del suavizado
  // como puntitos sueltos si no se fuerza a blanco o negro.
  const pixels = outCtx.getImageData(0, 0, out.width, out.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const light = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const value = data[i + 3] < 128 || light > 170 ? 255 : 0;
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
  }
  outCtx.putImageData(pixels, 0, 0);
  return out.toDataURL('image/png').split(',')[1];
}
