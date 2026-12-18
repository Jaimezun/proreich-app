// Fechas para leer: el formato latino dd/mm/aaaa de todo lo que se pinta (pantallas e impresiones).
// Solo PRESENTA: lo que se guarda, compara, filtra u ordena sigue en ISO
// ('AAAA-MM-DD' y timestamptz), igual que el value de los <input type="date">.
//   dia(v)       'AAAA-MM-DD…' → 'dd/mm/aaaa' por texto (sin Date: no se corre de día por el huso). Un Date, la fecha
//                local. Vacío → siVacio (''); un texto que no es fecha sale tal cual (no se pierde el dato).
//   diaLocal(v)  un momento (timestamptz, Date o ms) → el día local 'dd/mm/aaaa'; un 'AAAA-MM-DD' sin hora, por texto.
//   diaHora(v)   un momento → 'dd/mm/aaaa HH:MM' local en 24 h; 'AAAA-MM-DD HH:MM' sin zona, por texto.
//   textoLatino(s) cambia cada 'AAAA-MM-DD' de un texto armado por un engine ('vigente desde 2026-01-31') a dd/mm/aaaa.
// Las opciones { zona } fijan un huso IANA (p. ej. 'America/Mexico_City'); sin ella, el del navegador.
// Se quedan como están: los nombres de archivo (no admiten «/»), las etiquetas de periodo ('nov 2026', ejes de
// gráficas) y los mensajes de error que arma la base.
// Módulo puro (sin DOM ni red). Cargado con <script> por las páginas y con require() por los tests node.
(function (global) {
  'use strict';

  const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/;
  const vacio = v => v == null || (typeof v === 'string' && v.trim() === '');
  const dos = n => String(n).padStart(2, '0');

  // Un Date válido o null. Los textos con zona (o sin hora) los resuelve el motor de JS; un número son ms.
  function aDate(v) {
    const d = v instanceof Date ? new Date(v.getTime()) : typeof v === 'number' ? new Date(v) : new Date(String(v).trim());
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // Partes locales (o del huso pedido) de un Date: { a, m, d, h, min } con ceros.
  function partes(d, zona) {
    if (!zona) return { a: String(d.getFullYear()), m: dos(d.getMonth() + 1), d: dos(d.getDate()), h: dos(d.getHours()), min: dos(d.getMinutes()) };
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-US', { timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) p[x.type] = x.value;
    return { a: p.year, m: p.month, d: p.day, h: p.hour === '24' ? '00' : p.hour, min: p.minute };
  }

  function dia(v, opc) {
    const o = opc || {};
    const siVacio = 'siVacio' in o ? o.siVacio : '';
    if (vacio(v)) return siVacio;
    if (v instanceof Date || typeof v === 'number') { const d = aDate(v); if (!d) return siVacio; const p = partes(d, o.zona); return p.d + '/' + p.m + '/' + p.a; }
    const s = String(v).trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m ? m[3] + '/' + m[2] + '/' + m[1] : s;
  }

  function diaLocal(v, opc) {
    const o = opc || {};
    const siVacio = 'siVacio' in o ? o.siVacio : '';
    if (vacio(v)) return siVacio;
    if (typeof v === 'string') {
      const m = ISO.exec(v.trim());
      if (m && !m[6]) return m[3] + '/' + m[2] + '/' + m[1];   // sin zona: el día escrito
      if (!m) return v.trim();
    }
    const d = aDate(v);
    if (!d) return typeof v === 'string' ? v.trim() : siVacio;
    const p = partes(d, o.zona);
    return p.d + '/' + p.m + '/' + p.a;
  }

  function diaHora(v, opc) {
    const o = opc || {};
    const siVacio = 'siVacio' in o ? o.siVacio : '';
    if (vacio(v)) return siVacio;
    if (typeof v === 'string') {
      const m = ISO.exec(v.trim());
      if (m && !m[6]) return m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] + ':' + m[5] : '');   // sin zona: tal cual
      if (!m) return v.trim();
    }
    const d = aDate(v);
    if (!d) return typeof v === 'string' ? v.trim() : siVacio;
    const p = partes(d, o.zona);
    return p.d + '/' + p.m + '/' + p.a + ' ' + p.h + ':' + p.min;
  }

  // Solo fechas completas sueltas: no toca '2026-11-03T…' (un momento) ni números más largos ('12026-11-030').
  function textoLatino(s) {
    if (s == null) return '';
    return String(s).replace(/(^|[^\d-])(\d{4})-(\d{2})-(\d{2})(?![\dT])/g, (x, pre, a, m, d) => pre + d + '/' + m + '/' + a);
  }

  const FechasEngine = { dia, diaLocal, diaHora, textoLatino };
  global.FechasEngine = FechasEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = FechasEngine;
})(typeof window !== 'undefined' ? window : globalThis);
