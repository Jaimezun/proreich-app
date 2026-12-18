// window.GraficaPrecios: la línea del histórico de precios (la del ERP), en SVG propio y sin bibliotecas.
//
//   GraficaPrecios.crear(filas, opciones) → HTMLDivElement (.ph-box)
//     filas     [{ precio, fecha }] en orden ascendente de fecha. fecha: 'AAAA-MM-DD' (de solo día) o un momento
//               (timestamptz, Date o ms). Las filas sin fecha válida o sin precio numérico se ignoran.
//     opciones  todas opcionales:
//       titulo         texto de la cabecera
//       meta           texto gris de la cabecera; por omisión «N registros · desde dd/mm/aaaa»
//       ancho          ancho inicial del dibujo en px; después sigue el ancho real de la caja
//       formato        v => texto de un valor; por omisión pesos ($1,234.56)
//       unidad         sufijo del valor en la punta y en la tabla ('/kg')
//       soloDia        las fechas son de solo día: la punta y la tabla no llevan hora
//       ceroSinPrecio  un precio 0 es «sin precio»: corta la línea en vez de bajar a $0
//       vacio          texto si no hay filas
//       ahora          ms del extremo derecho del eje («Hoy»); por omisión, el momento en que se pinta
//   La caja lleva la gráfica, con su punta flotante al pasar el ratón o con ← y → (Inicio, Fin) cuando tiene el
//   foco, y la tabla de valores, que el botón «Ver tabla» alterna con la gráfica. Se redibuja sola al cambiar de ancho.
//
// Lo que no toca el DOM (tiempos, escala, marcas del eje y la ruta) va en GraficaPrecios.puro y se prueba con node
// (tests/grafica-precios.test.js). Las clases .ph-* están en estilos.css.
(function (global) {
  'use strict';

  const doc = global.document || null;
  const NS = 'http://www.w3.org/2000/svg';
  const ALTO = 160, ML = 52, MR = 14, MT = 14, MB = 20, MIN_ANCHO = 240;
  const AZUL = '#2a78d6';

  const esc = v => (v == null ? '' : String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]));
  const r1 = v => Math.round(v * 10) / 10;
  // Mínimo y máximo con reduce: un spread de miles de argumentos lanza RangeError.
  const minDe = a => a.reduce((m, v) => Math.min(m, v), Infinity);
  const maxDe = a => a.reduce((m, v) => Math.max(m, v), -Infinity);

  // ---------- Puro ----------

  // Momento en ms. Un 'AAAA-MM-DD' sin hora va a mediodía local: a medianoche UTC caería en el día anterior en México.
  function tiempo(fecha) {
    if (fecha instanceof Date) return fecha.getTime();
    if (typeof fecha === 'number') return Number.isFinite(fecha) ? fecha : NaN;
    const s = String(fecha == null ? '' : fecha).trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime();
    const t = s ? Date.parse(s) : NaN;
    return Number.isFinite(t) ? t : NaN;
  }

  // Filas utilizables, en orden de tiempo: [{ t, v, fecha, sinPrecio }].
  function puntos(filas, ceroSinPrecio) {
    const out = [];
    for (const f of filas || []) {
      if (!f) continue;
      const t = tiempo(f.fecha);
      const v = typeof f.precio === 'number' ? f.precio : (f.precio == null || f.precio === '' ? NaN : Number(f.precio));
      if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
      out.push({ t, v, fecha: f.fecha, sinPrecio: !!ceroSinPrecio && v === 0 });
    }
    return out.map((p, i) => ({ p, i })).sort((a, b) => a.p.t - b.p.t || a.i - b.i).map(x => x.p);
  }

  // Rango vertical con un margen; si todo es ≥ 0, el eje no baja de 0.
  function dominioY(valores) {
    if (!valores.length) return { min: 0, max: 1 };
    const vmin = minDe(valores);
    let min = vmin, max = maxDe(valores);
    if (min === max) { const p = Math.abs(max) * 0.15 || 1; min -= p; max += p; } else { const p = (max - min) * 0.12; min -= p; max += p; }
    if (min < 0 && vmin >= 0) min = 0;
    return { min, max };
  }

  // Marcas «bonitas» del eje (paso 1, 2 o 5 × 10^k) y los decimales que distinguen dos marcas seguidas.
  function marcasY(min, max) {
    const span = max - min;
    if (!(span > 0) || !Number.isFinite(span)) return { marcas: [min], paso: 1, dec: 0 };
    const st0 = span / 4, mag = Math.pow(10, Math.floor(Math.log10(st0))), nm = st0 / mag;
    const paso = (nm <= 1 ? 1 : nm <= 2 ? 2 : nm <= 5 ? 5 : 10) * mag;
    const marcas = [];
    for (let k = Math.ceil(min / paso); k * paso <= max + paso / 1e6; k++) {
      const v = Number((k * paso).toPrecision(12));
      marcas.push(Math.abs(v) < paso / 1e6 ? 0 : v);
    }
    return { marcas, paso, dec: Math.max(0, -Math.floor(Math.log10(paso) + 1e-9)) };
  }

  // Rango horizontal: de la primera fecha a «ahora» (o a la última, si es posterior). Con menos de una hora, ±12 h.
  function dominioX(tiempos, ahora) {
    let t0 = minDe(tiempos), t1 = Math.max(Number.isFinite(ahora) ? ahora : -Infinity, maxDe(tiempos));
    if (!Number.isFinite(t0)) { t0 = Number.isFinite(ahora) ? ahora : 0; t1 = t0; }
    if (t1 - t0 < 36e5) { t0 -= 432e5; t1 += 432e5; }
    return { t0, t1 };
  }

  // Ruta en escalones: cada precio sigue vigente hasta el siguiente cambio y el último, hasta finX. Un punto «sin
  // precio» corta la línea hasta el siguiente precio.
  function rutaEscalones(pts, x, y, finX) {
    let d = '', abierto = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.sinPrecio) {
        if (abierto) { d += 'L' + r1(x(p.t)) + ' ' + r1(y(pts[i - 1].v)); abierto = false; }
        continue;
      }
      if (abierto) d += 'L' + r1(x(p.t)) + ' ' + r1(y(pts[i - 1].v)) + 'L' + r1(x(p.t)) + ' ' + r1(y(p.v));
      else { d += 'M' + r1(x(p.t)) + ' ' + r1(y(p.v)); abierto = true; }
    }
    if (abierto && pts.length) d += 'L' + r1(finX) + ' ' + r1(y(pts[pts.length - 1].v));
    return d;
  }

  // Índice del punto más cercano a t (los tiempos vienen ordenados).
  function masCercano(tiempos, t) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < tiempos.length; i++) {
      const d = Math.abs(tiempos[i] - t);
      if (d < bd) { bd = d; bi = i; }
    }
    return bi;
  }

  // ---------- Formatos ----------

  const FE = () => global.FechasEngine || null;
  function fechaDia(v) {
    const fe = FE();
    if (fe) return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? fe.dia(v) : fe.diaLocal(v);
    const d = new Date(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? tiempo(v) : v);
    return Number.isNaN(d.getTime()) ? '' : String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  }
  function fechaHora(v) {
    const fe = FE();
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) return fechaDia(v);
    return fe ? fe.diaHora(v) : fechaDia(v);
  }
  const pesos = v => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    const t = Math.abs(n).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (n < 0 && Number(Math.abs(n).toFixed(2)) !== 0 ? '-$' : '$') + t;
  };

  // ---------- Dibujo ----------

  let serie = 0;

  function crear(filas, opciones) {
    if (!doc) throw new Error('GraficaPrecios.crear necesita el DOM');
    const o = opciones || {};
    const formato = typeof o.formato === 'function' ? o.formato : pesos;
    const prefijoEje = typeof o.formato === 'function' ? '' : '$';
    const unidad = o.unidad || '';
    const fFecha = o.soloDia ? fechaDia : fechaHora;
    const pts = puntos(filas, o.ceroSinPrecio);
    const n = pts.length;
    const id = 'ph-' + (++serie);

    const caja = doc.createElement('div');
    caja.className = 'ph-box';
    const head = doc.createElement('div');
    head.className = 'ph-head';
    const tt = doc.createElement('span');
    tt.className = 'ph-title';
    tt.textContent = o.titulo || '';
    head.appendChild(tt);
    caja.appendChild(head);

    if (!n) {
      const e = doc.createElement('div');
      e.className = 'ph-empty';
      e.textContent = o.vacio || 'Aún no hay valores registrados.';
      caja.appendChild(e);
      return caja;
    }

    const texto = p => (p.sinPrecio ? 'Sin precio' : formato(p.v) + unidad);
    const meta = doc.createElement('span');
    meta.className = 'ph-meta';
    meta.textContent = o.meta != null ? o.meta : n + (n === 1 ? ' registro' : ' registros') + ' · desde ' + fechaDia(pts[0].fecha);
    const derecha = doc.createElement('span');
    derecha.appendChild(meta);
    const toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = 'ph-toggle';
    toggle.textContent = 'Ver tabla';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', id + '-tabla');
    toggle.style.marginLeft = '8px';
    derecha.appendChild(toggle);
    head.appendChild(derecha);

    // La tabla: la alternativa a la gráfica, del más reciente al más viejo.
    const tablaCaja = doc.createElement('div');
    tablaCaja.className = 'ph-table';
    tablaCaja.id = id + '-tabla';
    tablaCaja.hidden = true;
    tablaCaja.innerHTML = '<table><caption class="sr-only">' + esc(o.titulo || 'Valores') + '</caption>' +
      '<thead><tr><th scope="col">Fecha</th><th scope="col" class="num">Valor</th></tr></thead><tbody>' +
      pts.slice().reverse().map(p => '<tr><td>' + esc(fFecha(p.fecha)) + '</td><td>' + esc(texto(p)) + '</td></tr>').join('') +
      '</tbody></table>';

    const plot = doc.createElement('div');
    plot.className = 'ph-plot';
    plot.tabIndex = 0;
    plot.setAttribute('role', 'group');
    plot.setAttribute('aria-roledescription', 'gráfica');
    const ultimo = pts[n - 1];
    plot.setAttribute('aria-label', (o.titulo ? o.titulo + ': ' : '') + n + (n === 1 ? ' registro' : ' registros') +
      ' del ' + fechaDia(pts[0].fecha) + ' al ' + fechaDia(ultimo.fecha) + '; el último, ' + texto(ultimo) +
      '. Recorre los valores con las flechas izquierda y derecha.');
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.style.display = 'block';
    plot.appendChild(svg);
    const tip = doc.createElement('div');
    tip.className = 'ph-tip';
    const tipV = doc.createElement('b'), tipF = doc.createElement('span');
    tip.appendChild(tipV);
    tip.appendChild(tipF);
    plot.appendChild(tip);
    const voz = doc.createElement('div');
    voz.className = 'sr-only';
    voz.setAttribute('aria-live', 'polite');
    plot.appendChild(voz);
    caja.appendChild(plot);
    caja.appendChild(tablaCaja);

    const ts = pts.map(p => p.t);
    const conPrecio = pts.filter(p => !p.sinPrecio).map(p => p.v);
    const ahora = Number.isFinite(o.ahora) ? o.ahora : Date.now();
    const { t0, t1 } = dominioX(ts, ahora);
    const { min: ymin, max: ymax } = dominioY(conPrecio);
    const { marcas, paso, dec } = marcasY(ymin, ymax);
    const marcaTexto = v => (v < 0 ? '-' : '') + prefijoEje + Math.abs(v).toLocaleString('es-MX', { maximumFractionDigits: dec });

    let W = 0, x = null, y = null, cross = null, ki = n - 1;

    function dibujar(ancho) {
      W = Math.max(MIN_ANCHO, Math.round(ancho));
      x = t => ML + (t - t0) / (t1 - t0) * (W - ML - MR);
      y = v => MT + (1 - (v - ymin) / (ymax - ymin)) * (ALTO - MT - MB);
      let g = '';
      for (const v of marcas) {
        g += '<line x1="' + ML + '" y1="' + r1(y(v)) + '" x2="' + (W - MR) + '" y2="' + r1(y(v)) + '" stroke="#e1e0d9" stroke-width="1"/>' +
          '<text x="' + (ML - 6) + '" y="' + (r1(y(v)) + 3.5) + '" text-anchor="end" font-size="10" fill="#898781">' + esc(marcaTexto(v)) + '</text>';
      }
      g += '<line x1="' + ML + '" y1="' + (ALTO - MB) + '" x2="' + (W - MR) + '" y2="' + (ALTO - MB) + '" stroke="#c3c2b7" stroke-width="1"/>';
      const ejeX = [[t0, fechaDia(new Date(t0)), 'start'], [t1, t1 >= ahora - 864e5 ? 'Hoy' : fechaDia(new Date(t1)), 'end']];
      if (W > 420 && n > 2) ejeX.splice(1, 0, [(t0 + t1) / 2, fechaDia(new Date((t0 + t1) / 2)), 'middle']);
      for (const [t, lb, anc] of ejeX) {
        g += '<text x="' + r1(x(t)) + '" y="' + (ALTO - 6) + '" text-anchor="' + anc + '" font-size="10" fill="#898781">' + esc(lb) + '</text>';
      }
      const d = rutaEscalones(pts, x, y, W - MR);
      if (d) g += '<path d="' + d + '" fill="none" stroke="' + AZUL + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
      if (n <= 40) {
        for (const p of pts) if (!p.sinPrecio) g += '<circle cx="' + r1(x(p.t)) + '" cy="' + r1(y(p.v)) + '" r="4" fill="' + AZUL + '" stroke="#fcfcfb" stroke-width="2"/>';
      }
      // Solo el valor vigente va escrito sobre la gráfica; los demás, en la punta y en la tabla.
      g += ultimo.sinPrecio
        ? '<text x="' + (W - MR) + '" y="' + (MT + 10) + '" text-anchor="end" font-size="11" font-weight="600" fill="#898781">Sin precio</text>'
        : '<text x="' + (W - MR) + '" y="' + Math.max(10, r1(y(ultimo.v)) - 9) + '" text-anchor="end" font-size="11" font-weight="600" fill="#0b0b0b">' + esc(formato(ultimo.v)) + '</text>';
      g += '<line class="ph-cross" x1="0" y1="' + MT + '" x2="0" y2="' + (ALTO - MB) + '" stroke="#c3c2b7" stroke-width="1" display="none"/>';
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + ALTO);
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', String(ALTO));
      svg.innerHTML = g;
      cross = svg.querySelector('.ph-cross');
      ocultar();
    }

    function mostrar(k, anunciar) {
      if (!x) return;
      const p = pts[k], cx = x(p.t);
      cross.setAttribute('x1', r1(cx));
      cross.setAttribute('x2', r1(cx));
      cross.removeAttribute('display');
      tipV.textContent = texto(p);
      tipF.textContent = fFecha(p.fecha);
      tip.style.display = 'block';
      const bw = plot.clientWidth || W, px = cx / W * bw;
      tip.style.left = Math.min(Math.max(0, px + 10), Math.max(0, bw - tip.offsetWidth - 2)) + 'px';
      tip.style.top = (p.sinPrecio ? 0 : Math.max(0, y(p.v) - 40)) + 'px';
      if (anunciar) voz.textContent = fFecha(p.fecha) + ': ' + texto(p);
    }
    function ocultar() {
      if (cross) cross.setAttribute('display', 'none');
      tip.style.display = 'none';
    }

    svg.addEventListener('pointermove', ev => {
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const t = t0 + ((ev.clientX - rect.left) / rect.width * W - ML) / (W - ML - MR) * (t1 - t0);
      ki = masCercano(ts, t);
      mostrar(ki, false);
    });
    svg.addEventListener('pointerleave', ocultar);
    plot.addEventListener('keydown', ev => {
      let k = ki;
      if (ev.key === 'ArrowLeft') k = Math.max(0, ki - 1);
      else if (ev.key === 'ArrowRight') k = Math.min(n - 1, ki + 1);
      else if (ev.key === 'Home') k = 0;
      else if (ev.key === 'End') k = n - 1;
      else if (ev.key === 'Escape') { if (tip.style.display === 'block') { ocultar(); ev.stopPropagation(); } return; }
      else return;
      ev.preventDefault();
      ki = k;
      mostrar(ki, true);
    });
    plot.addEventListener('focus', () => mostrar(ki, true));
    plot.addEventListener('blur', ocultar);

    toggle.addEventListener('click', () => {
      const verTabla = tablaCaja.hidden;
      tablaCaja.hidden = !verTabla;
      plot.hidden = verTabla;
      toggle.textContent = verTabla ? 'Ver gráfica' : 'Ver tabla';
      toggle.setAttribute('aria-expanded', String(verTabla));
    });

    dibujar(o.ancho || 380);
    if (typeof global.ResizeObserver === 'function') {
      new global.ResizeObserver(entradas => {
        const w = entradas[0] && entradas[0].contentRect.width;
        if (w > 0 && Math.abs(Math.max(MIN_ANCHO, Math.round(w)) - W) >= 1) dibujar(w);
      }).observe(plot);
    }
    return caja;
  }

  const GraficaPrecios = { crear, puro: { tiempo, puntos, dominioY, marcasY, dominioX, rutaEscalones, masCercano } };
  global.GraficaPrecios = GraficaPrecios;
  if (typeof module !== 'undefined' && module.exports) module.exports = GraficaPrecios;
})(typeof window !== 'undefined' ? window : globalThis);
