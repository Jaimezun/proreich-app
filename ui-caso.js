// Pantalla «caso»: el caso de negocio de un proyecto, como documento que se entrega (docs/diseno.md §5).
// Se abre con UI.ir('caso', idDelProyecto); no va en la navegación. Todo sale de ProyectoEngine.caso(): aquí solo se
// escala a la vista (mes, año o contrato completo), se agrupa y se pinta. Las cifras del engine son mensuales.
// La parte pura (vistas, filas de las tablas, la cascada y su SVG, supuestos) se exporta para tests/ui-caso.test.js.
(function (global) {
  'use strict';

  const enNode = typeof module !== 'undefined' && module.exports && !global.document;
  const UI = global.UI || (enNode ? require('./ui-base.js') : null);
  const PE = global.PreciosEngine || (enNode ? require('./precios-engine.js') : null);
  const PY = global.ProyectoEngine || (enNode ? require('./proyecto-engine.js') : null);
  const FE = global.FechasEngine || (enNode ? require('./fechas-engine.js') : null);

  // ---------- Vistas ----------

  const VISTAS = ['mes', 'anio', 'contrato'];
  const mesesDe = caso => (caso && caso.proyeccion ? caso.proyeccion.meses : null);
  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);

  // La de contrato solo con meses válidos.
  function vistasDisponibles(caso) {
    return mesesDe(caso) == null ? ['mes', 'anio'] : VISTAS.slice();
  }
  function vistaValida(caso, vista) {
    return vistasDisponibles(caso).includes(vista) ? vista : 'mes';
  }
  function factor(caso, vista) {
    if (vista === 'anio') return 12;
    if (vista === 'contrato') return mesesDe(caso);
    return 1;
  }
  // Textos de cada vista para botones, encabezados de columna y subtítulos.
  function textosVista(caso, vista) {
    const m = mesesDe(caso);
    if (vista === 'anio') return { boton: 'Anual', cifras: 'anuales (12 meses)', columna: 'Año', sub: 'en 12 meses' };
    if (vista === 'contrato') {
      return { boton: 'Contrato completo', cifras: 'del contrato completo (' + plural(m, 'mes', 'meses') + ')',
        columna: 'Contrato (' + plural(m, 'mes', 'meses') + ')', sub: 'en ' + plural(m, 'mes', 'meses') };
    }
    return { boton: 'Mensual', cifras: 'mensuales', columna: 'Mes', sub: 'por mes' };
  }
  // Los totales que da el engine para cada vista: el mes, `anual` y `proyeccion`.
  function totales(caso, vista) {
    if (vista === 'anio') return { ingresos: caso.anual.ingresos, egresos: caso.anual.egresos, ebitda: caso.anual.ebitda };
    if (vista === 'contrato') return { ingresos: caso.proyeccion.ingresos, egresos: caso.proyeccion.egresos, ebitda: caso.proyeccion.ebitda };
    return { ingresos: caso.ingresos.total, egresos: caso.egresos.total, ebitda: caso.ebitda };
  }

  // ---------- Estado de resultados ----------

  const EGRESOS = [
    ['compra', 'Compra de material'],
    ['disposicion', 'Disposición de material'],
    ['fleteLocal', 'Flete local'],
    ['fleteContrato', 'Flete del contrato'],
    ['personal', 'Personal'],
    ['otros', 'Otros egresos']
  ];

  // Filas con el monto del mes y sus escalas. Por tonelada y % de ingresos no dependen de la vista.
  function estadoResultados(caso) {
    const meses = mesesDe(caso);
    const ton = caso.toneladas;
    const ing = caso.ingresos.total;
    const fila = (clave, concepto, clase, mes) => ({
      clave, concepto, clase, mes, anio: mes * 12, contrato: meses == null ? null : mes * meses,
      porTon: ton > 0 ? mes / ton : null, pct: ing !== 0 ? mes / ing : null
    });
    return [
      { seccion: 'Ingresos' },
      fila('venta', 'Venta de material', '', caso.ingresos.venta),
      fila('cobroDisposicion', 'Cobro a la fábrica por disposición', '', caso.ingresos.disposicion),
      fila('otrosIngresos', 'Otros ingresos', '', caso.ingresos.otros),
      fila('ingresos', 'Total de ingresos', 'total', ing),
      { seccion: 'Egresos' },
      ...EGRESOS.map(([k, t]) => fila(k, t, '', caso.egresos[k])),
      fila('egresos', 'Total de egresos', 'total', caso.egresos.total),
      fila('ebitda', 'EBITDA', 'ebitda', caso.ebitda)
    ];
  }

  // ---------- Cascada ----------

  // De ingresos a EBITDA: los dos totales salen del engine y cada grupo de egresos resta desde donde quedó el anterior.
  function cascada(caso, vista) {
    const f = factor(caso, vista);
    const tot = totales(caso, vista);
    const pasos = [{ clave: 'ingresos', etiqueta: 'Ingresos', tipo: 'total', monto: tot.ingresos, desde: 0, hasta: tot.ingresos }];
    let corre = tot.ingresos;
    for (const [clave, etiqueta] of EGRESOS) {
      const monto = caso.egresos[clave] * f;
      pasos.push({ clave, etiqueta: clave === 'disposicion' ? 'Disposición' : etiqueta, tipo: 'resta', monto, desde: corre, hasta: corre - monto });
      corre -= monto;
    }
    pasos.push({ clave: 'ebitda', etiqueta: 'EBITDA', tipo: 'total', monto: tot.ebitda, desde: 0, hasta: tot.ebitda });
    return pasos;
  }

  const MENOS = '−';
  // Con el mismo signo menos en lo que resta y en un EBITDA negativo; un monto que redondea a $0 va sin signo.
  function montoPaso(p) {
    const t = UI.mxn(p.tipo === 'resta' ? -p.monto : p.monto, 0);
    return t.charAt(0) === '-' ? MENOS + t.slice(1) : t;
  }

  // El texto que lee un lector de pantalla en lugar de la gráfica.
  function textoCascada(pasos) {
    return pasos.map((p, i) => {
      if (p.tipo === 'total') return (i ? 'Queda un ' : '') + p.etiqueta + ' de ' + UI.mxn(p.monto, 0) + '.';
      return 'Menos ' + p.etiqueta.toLowerCase() + ', ' + UI.mxn(p.monto, 0) + '.';
    }).join(' ');
  }

  // SVG de la cascada horizontal (un renglón por paso) a `ancho` píxeles: el texto va a su tamaño real, así que se
  // vuelve a dibujar cuando cambia el ancho (pantalla, celular o la hoja impresa). Sin color, se distingue igual: los
  // totales van rellenos, lo que resta va rayado y su monto lleva signo menos.
  // `impresion`: letra y renglones al tamaño del texto impreso (10 px).
  function svgCascada(pasos, ancho, titulo, impresion) {
    const W = Math.max(280, Math.round(ancho || 0));
    const angosto = W < 520;
    const fs = impresion ? 10 : angosto ? 11 : 12;
    const filaH = impresion ? 24 : angosto ? 28 : 32, barH = impresion ? 14 : angosto ? 16 : 18, margenV = 6;
    const H = margenV * 2 + pasos.length * filaH;
    const textos = pasos.map(montoPaso);
    const largo = textos.reduce((m, t) => Math.max(m, t.length), 0);
    const montoW = Math.ceil(largo * fs * 0.62) + 8;
    const etiquetaW = angosto || impresion ? 112 : 150;
    const x0 = etiquetaW + 8, x1 = Math.max(x0 + 60, W - montoW - 10);
    let min = 0, max = 0;
    for (const p of pasos) { min = Math.min(min, p.desde, p.hasta); max = Math.max(max, p.desde, p.hasta); }
    if (max === min) max = min + 1;
    const x = v => x0 + (v - min) / (max - min) * (x1 - x0);
    const r = n => Math.round(n * 10) / 10;
    const cero = r(x(0));

    let cuerpo = '';
    pasos.forEach((p, i) => {
      const y = margenV + i * filaH;
      const yb = y + (filaH - barH) / 2;
      const izq = x(Math.min(p.desde, p.hasta)), der = x(Math.max(p.desde, p.hasta));
      const total = p.tipo === 'total';
      const relleno = !total ? 'url(#caso-rayas)' : p.clave === 'ingresos' ? '#1a7a3c' : p.monto < 0 ? '#c0392b' : '#1a1a1a';
      const ayuda = p.etiqueta + ': ' + textos[i] + (p.tipo === 'resta' ? ' (resta)' : '');
      cuerpo += '<g class="paso ' + (total ? 'total' : 'resta') + '"><title>' + UI.esc(ayuda) + '</title>' +
        '<rect class="fondo" x="0" y="' + r(y) + '" width="' + W + '" height="' + filaH + '" fill="transparent"/>' +
        '<text x="' + etiquetaW + '" y="' + r(y + filaH / 2 + fs * 0.36) + '" text-anchor="end" font-size="' + fs + '"' +
        (total ? ' font-weight="600" fill="#1a1a1a"' : ' fill="#444"') + '>' + UI.esc(p.etiqueta) + '</text>';
      if (p.monto === 0) {
        cuerpo += '<line x1="' + r(izq) + '" x2="' + r(izq) + '" y1="' + r(yb) + '" y2="' + r(yb + barH) + '" stroke="#888" stroke-width="1.5"/>';
      } else {
        cuerpo += '<rect x="' + r(izq) + '" y="' + r(yb) + '" width="' + r(Math.max(1.5, der - izq)) + '" height="' + barH + '" rx="2" fill="' + relleno + '"' +
          (total ? '' : ' stroke="#c0392b" stroke-width="1"') + '/>';
      }
      cuerpo += '<text x="' + (W - 2) + '" y="' + r(y + filaH / 2 + fs * 0.36) + '" text-anchor="end" font-size="' + fs + '"' +
        ' font-variant-numeric="tabular-nums" fill="#1a1a1a"' + (total ? ' font-weight="600"' : '') + '>' + UI.esc(textos[i]) + '</text></g>';
      // Conector: de donde termina este paso a donde empieza el siguiente.
      if (i < pasos.length - 1) {
        const xc = r(x(p.hasta));
        cuerpo += '<line x1="' + xc + '" x2="' + xc + '" y1="' + r(yb + barH) + '" y2="' + r(yb + filaH) + '" stroke="#888" stroke-width="1" stroke-dasharray="2 2"/>';
      }
    });

    return '<svg class="caso-cascada-svg" role="img" aria-labelledby="caso-cascada-t caso-cascada-d" width="100%" ' +
      'viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMinYMin meet" xmlns="http://www.w3.org/2000/svg">' +
      '<title id="caso-cascada-t">' + UI.esc(titulo || 'De ingresos a EBITDA') + '</title>' +
      '<desc id="caso-cascada-d">' + UI.esc(textoCascada(pasos)) + '</desc>' +
      '<defs><pattern id="caso-rayas" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
      '<rect width="6" height="6" fill="#fde8e8"/><line x1="0" y1="0" x2="0" y2="6" stroke="#c0392b" stroke-width="2.5"/></pattern></defs>' +
      '<line x1="' + cero + '" x2="' + cero + '" y1="' + margenV / 2 + '" y2="' + (H - margenV / 2) + '" stroke="#666" stroke-width="1"/>' +
      cuerpo + '</svg>';
  }

  // ---------- Materiales y logística ----------

  const SUMABLES = ['toneladas', 'ingreso', 'costoMaterial', 'fleteLocal', 'fleteContrato', 'margen'];
  function escalarLinea(l, f) {
    const out = Object.assign({}, l);
    for (const k of SUMABLES) out[k] = l[k] * f;
    out.kg = l.kg * f;
    out.viajes = l.viajes == null ? null : l.viajes * f;
    return out;
  }
  function sumar(lineas) {
    const s = { viajes: 0 };
    for (const k of SUMABLES) s[k] = 0;
    for (const l of lineas) {
      for (const k of SUMABLES) s[k] += l[k];
      s.viajes += l.viajes || 0;
    }
    s.margenPorTon = s.toneladas > 0 ? s.margen / s.toneladas : null;
    return s;
  }

  const GRUPOS = [
    { tipo: 'ingreso', titulo: 'Material de venta' },
    { tipo: 'disposicion', titulo: 'Disposición: se cobra a la fábrica por llevárselo y se paga por disponerlo' },
    { tipo: null, titulo: 'Sin commodity' }
  ];
  // Los renglones agrupados por tipo, escalados a la vista, con subtotal por grupo y total.
  function materiales(caso, vista) {
    const f = factor(caso, vista);
    const lineas = caso.lineas.map(l => escalarLinea(l, f));
    const grupos = GRUPOS.map(g => {
      const ls = lineas.filter(l => (g.tipo == null ? l.tipo !== 'ingreso' && l.tipo !== 'disposicion' : l.tipo === g.tipo));
      return { tipo: g.tipo, titulo: g.titulo, lineas: ls, subtotal: sumar(ls) };
    }).filter(g => g.lineas.length);
    return { grupos, total: sumar(lineas), lineas };
  }

  // Logística por renglón. `lab`: sin punto de venta ni transporte en el proyecto (LAB fábrica, sin flete).
  function logistica(caso, vista, proyecto) {
    const f = factor(caso, vista);
    const porId = new Map(((proyecto && proyecto.materiales) || []).filter(Boolean).map(m => [m.id, m]));
    const vacio = v => v == null || v === '';
    const filas = caso.lineas.map(l => {
      const m = porId.get(l.id) || {};
      return Object.assign(escalarLinea(l, f), { lab: vacio(m.puntoVentaId) && vacio(m.tipoTransporteId) });
    });
    return { filas, total: sumar(filas) };
  }

  function personal(caso, vista) {
    const f = factor(caso, vista);
    const filas = caso.personal.map(x => ({
      nombre: x.nombre, cantidad: x.cantidad,
      costoUnitario: x.costoUnitario == null ? null : x.costoUnitario * f, costo: x.costo * f
    }));
    return { filas, total: { cantidad: filas.reduce((s, x) => s + x.cantidad, 0), costo: filas.reduce((s, x) => s + x.costo, 0) } };
  }

  function otros(caso, vista) {
    const f = factor(caso, vista);
    const filas = caso.otros.map(o => ({ concepto: o.concepto, tipo: o.tipo, monto: o.monto * f }));
    const de = t => filas.filter(o => o.tipo === t).reduce((s, o) => s + o.monto, 0);
    return { filas, total: { ingresos: de('ingreso'), egresos: de('egreso') } };
  }

  // Origen del precio en palabras. En disposición, el «de compra» es lo que se cobra a la fábrica y el «de venta»,
  // lo que cuesta disponerlo.
  const ORIGENES = {
    contrato: 'contrato', catalogo: 'catálogo', manual: 'manual', conservado: 'conservado', fijo: 'precio fijo',
    capturado: 'capturado, de respaldo', falta: 'falta'
  };
  function origenTexto(precio, tipo, lado) {
    const o = precio && Object.hasOwn(ORIGENES, precio.origen) ? precio.origen : 'falta';
    if (tipo === 'disposicion') {
      const queEs = lado === 'compra' ? 'cobro a la fábrica' : 'costo de disponer';
      return queEs + ' · ' + (o === 'fijo' ? 'capturado' : ORIGENES[o]);
    }
    return ORIGENES[o];
  }

  const MODALIDADES = { directa: 'Venta directa', consolidacion: 'Consolidación', exportacion: 'Exportación' };
  const modalidadTexto = l => (l.tipo === 'disposicion' ? 'Disposición' : Object.hasOwn(MODALIDADES, l.modalidad) ? MODALIDADES[l.modalidad] : '—');

  // ---------- Contratos, precios de referencia y supuestos ----------

  // Los contratos que intervienen en el caso: el de venta de un commodity cuando da el precio o el flete del renglón
  // (o debía darlo y no se pudo valuar), y el de compra cuando el renglón compra por contrato. `vigencia`: a la fecha
  // de referencia del caso (la mayor entre la de los precios y la de inicio). `empiezaDespues`: empieza después de la
  // fecha de los precios (hoy no está vigente, pero sí al arranque). `venceAntes`: termina antes que el proyecto (el
  // caso usa sus términos en todos los meses; el engine lo avisa por renglón).
  function contratosDelCaso(caso, proyecto, estado) {
    const fin = proyecto ? PY.finProyecto(proyecto.fechaInicio, mesesDe(caso)) : null;
    const contratos = new Map(((estado && estado.contratos) || []).map(c => [c.id, c]));
    const commodities = new Map(((estado && estado.commodities) || []).map(c => [c.id, c]));
    const materiales = new Map(((proyecto && proyecto.materiales) || []).filter(Boolean).map(m => [m.id, m]));
    const usos = new Map();
    const usar = (id, texto) => {
      if (id == null || id === '' || !contratos.has(id)) return;
      if (!usos.has(id)) usos.set(id, []);
      if (!usos.get(id).includes(texto)) usos.get(id).push(texto);
    };
    for (const l of caso.lineas) {
      const c = commodities.get(l.commodityId);
      if (!c || l.tipo !== 'ingreso') continue;
      const nombre = c.nombre || 'sin nombre';
      const m = materiales.get(l.id);
      const pv = l.precioVenta.origen;
      const manual = m && m.precioVenta != null && String(m.precioVenta).trim() !== '';
      if (pv === 'contrato') usar(c.contratoVentaId, 'precio de venta de ' + nombre);
      else if (pv === 'conservado') usar(c.contratoVentaId, 'precio de venta de ' + nombre + ' (no se pudo valuar: se usa el último valor de Commodities)');
      else if (pv === 'falta' && !manual) usar(c.contratoVentaId, 'precio de venta de ' + nombre + ' (no se pudo valuar: falta)');
      if (l.fleteContrato > 0) usar(c.contratoVentaId, 'flete de ' + nombre);
      if (m && m.compraModo === 'contrato') usar(m.contratoCompraId, 'precio de compra de ' + nombre);
    }
    return [...usos.entries()].map(([id, u]) => {
      const c = contratos.get(id);
      const hasta = c.hasta ? String(c.hasta).slice(0, 10) : null;
      const desde = c.desde ? String(c.desde).slice(0, 10) : null;
      return Object.assign({}, c, {
        usos: u, vigencia: PE.contratoVigente(c, caso.fechaReferencia || caso.fechaPrecios),
        empiezaDespues: !!(desde && caso.fechaPrecios && desde > caso.fechaPrecios), venceAntes: !!(fin && hasta && hasta < fin)
      });
    }).sort((a, b) => (a.lado === b.lado ? String(a.nombre).localeCompare(String(b.nombre), 'es') : a.lado === 'venta' ? -1 : 1));
  }

  // Los benchmarks que usan los contratos por fórmula del caso y el tipo de cambio, al día de los precios.
  function preciosReferencia(caso, contratos, estado) {
    const claves = ['usdmxn:fx'];
    for (const c of contratos) {
      if (c.tipoPrecio !== 'formula') continue;
      for (const m of c.metales || []) {
        const k = m.metal + ':' + m.benchmark;
        if (!claves.includes(k)) claves.push(k);
      }
    }
    const ultimos = PY.preciosAl((estado && estado.benchmarks) || [], caso.fechaPrecios);
    const { vigentes } = PE.preciosVigentes(ultimos, caso.fechaPrecios);
    return claves.map(k => ({ clave: k, nombre: PE.nombreCampo(k), dato: ultimos[k] || null, vigente: Object.hasOwn(vigentes, k) }));
  }

  // Como en Precios: el precio con su unidad (UI.cotizacion).
  function precioReferenciaTexto(r) {
    return r.dato ? UI.cotizacion(r.dato.precio, r.dato.unidad) : 'sin dato';
  }

  // Los supuestos de docs/diseno.md §6 que aplican a este caso, para quien lo lee.
  function supuestos(caso, proyecto, contratos, hoyISO) {
    const lista = [];
    const dia = v => FE.dia(v);
    const meses = mesesDe(caso);
    lista.push('El EBITDA es antes de impuestos: no descuenta ISR, PTU, depreciación ni intereses. Todos los montos son en pesos mexicanos, sin IVA ni retenciones.');
    lista.push('Cada mes se repite igual: el año son 12 meses y el contrato completo ' + (meses == null ? 'no se calcula porque el proyecto no tiene una duración válida' : 'son ' + plural(meses, 'mes', 'meses')) +
      ', con los mismos volúmenes, precios y costos del mes.');
    const fp = caso.fechaPrecios;
    if (fp) {
      lista.push('Los precios de los metales y el tipo de cambio son los publicados al ' + dia(fp) +
        (proyecto && proyecto.preciosAl ? ' (la fecha de «Precios al» del proyecto)' : ' (la fecha de emisión de este documento)') +
        '; un precio cuenta si tiene ' + PE.MAX_DIAS_VIGENCIA + ' días o menos a esa fecha. Si los precios cambian, el caso cambia.');
    }
    const ref = caso.fechaReferencia;
    if (fp && ref && ref !== fp && contratos.length) {
      lista.push('Los contratos se toman vigentes al arranque del proyecto, el ' + dia(ref) + ': un contrato que empieza ese día ya cuenta, valuado con los precios del ' + dia(fp) + '.');
    }
    lista.push(proyecto && proyecto.redondearViajes === false
      ? 'Los viajes se cuentan fraccionados: el flete se paga por la parte del camión que se usa.'
      : 'Los viajes se cuentan completos: por cada material se redondean hacia arriba (21 t en camiones de 20 t son 2 viajes).');
    lista.push('El flete del contrato de venta se suma al flete local solo cuando el material va a consolidación o exportación; en venta directa no aplica.');
    if (caso.lineas.some(l => l.tipo === 'disposicion')) {
      lista.push('En los materiales de disposición se cobra a la fábrica por llevárselos (ingreso) y se paga lo que cuesta disponerlos (egreso).');
    }
    if (logistica(caso, 'mes', proyecto).filas.some(l => l.lab)) {
      lista.push('Los materiales sin punto de venta ni transporte se venden LAB fábrica: el comprador recoge y no hay flete.');
    }
    if (caso.personal.length) lista.push('El costo del personal es el sueldo mensual más la carga social capturada en Personal, si la hay.');
    if (caso.lineas.some(l => l.precioVenta.origen === 'manual' || l.precioCompra.origen === 'fijo')) {
      lista.push('Los precios capturados en el proyecto (manual o precio fijo) sustituyen al catálogo y al contrato; el acero y los materiales sin cotización pública van así o con un contrato de lista de precios.');
    }
    if (caso.lineas.some(l => l.precioVenta.origen === 'conservado')) {
      lista.push('Donde un contrato de venta no se pudo valuar con los precios de hoy se usa el último valor guardado en Commodities (marcado «conservado»).');
    }
    if (caso.lineas.some(l => l.precioCompra.origen === 'capturado')) {
      lista.push('Donde un contrato de compra no se pudo valuar se usa el precio de compra capturado de respaldo en el proyecto (marcado «capturado, de respaldo»).');
    }
    if (contratos.some(c => c.tipoPrecio === 'formula' && (c.metales || []).some(m => m.benchmark === 'comex'))) {
      lista.push('Los precios COMEX se capturan a mano en Precios: no tienen una fuente pública gratuita.');
    }
    if (hoyISO) lista.push('Documento emitido el ' + dia(hoyISO) + '.');
    return lista;
  }

  // Texto entre comillas para `content` de CSS: sin saltos ni forma de cerrar la cadena.
  function cadenaCss(s) {
    return '"' + String(s == null ? '' : s).replace(/[\r\n\f]+/g, ' ').replace(/["\\]/g, c => '\\' + c) + '"';
  }
  // El pie de cada hoja impresa (y la marca de incompleto arriba): márgenes de página de @page.
  function cssImpresion(nombre, hoyISO, completo) {
    const fuente = 'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:8pt;color:#555;';
    return '@media print{@page{' +
      '@bottom-left{content:' + cadenaCss('ProReich · Caso de negocio · ' + nombre + ' · ' + FE.dia(hoyISO)) + ';' + fuente + '}' +
      '@bottom-right{content:"Página " counter(page) " de " counter(pages);' + fuente + '}' +
      (completo ? '' : '@top-center{content:' + cadenaCss('CASO INCOMPLETO: faltan datos, no es un caso terminado') + ';' + fuente +
        'color:#c0392b;font-weight:700;}') +
      '}}';
  }

  const ESTADOS = { borrador: ['Borrador', 'neutral'], presentado: ['Presentado', 'info'], ganado: ['Ganado', 'success'], perdido: ['Perdido', 'danger'] };

  const Caso = {
    vistasDisponibles, vistaValida, factor, textosVista, totales, estadoResultados, cascada, textoCascada, svgCascada,
    materiales, logistica, personal, otros, origenTexto, contratosDelCaso, preciosReferencia, precioReferenciaTexto,
    supuestos, cadenaCss, cssImpresion
  };
  if (enNode) { module.exports = Caso; return; }

  // ---------- Pantalla ----------

  const doc = global.document;
  const esc = UI.esc;
  const dinero = v => UI.mxn(v, 0);
  const porKg = v => (v == null ? '—' : UI.mxn(v, 2) + '/kg');
  const ton = v => (v == null ? '—' : UI.num(v, 2));
  const falta = '<span class="badge danger">Falta</span>';
  const signo = v => (v < 0 ? ' neg' : '');
  const dos = n => String(n).padStart(2, '0');
  const hoyLocal = () => { const d = new Date(); return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()); };

  let vistaActual = 'mes';
  // La gráfica viva: se redibuja al cambiar el ancho y al imprimir.
  let grafica = null;

  // Ancho útil de la hoja carta vertical: 192 mm a 96 ppp, menos el marco de la tarjeta.
  const ANCHO_HOJA = 690;
  let imprimiendo = false;

  function dibujar(ancho) {
    if (!grafica || !grafica.el.isConnected) return;
    const w = Math.round(ancho != null ? ancho : imprimiendo ? ANCHO_HOJA : grafica.el.clientWidth);
    if (!w || Math.abs(w - grafica.ancho) < 2) return;
    grafica.ancho = w;
    grafica.el.innerHTML = svgCascada(grafica.pasos, w, grafica.titulo, imprimiendo);
  }
  function soltarGrafica() {
    if (grafica && grafica.ro) grafica.ro.disconnect();
    grafica = null;
  }

  function ponerEstiloImpresion(css) {
    let st = doc.getElementById('caso-impresion');
    if (!st) {
      st = doc.createElement('style');
      st.id = 'caso-impresion';
      doc.head.appendChild(st);
    }
    st.textContent = css;
  }
  function quitarEstiloImpresion() {
    const st = doc.getElementById('caso-impresion');
    if (st) st.remove();
  }
  const enCaso = () => !!doc.querySelector('.pantalla[data-pantalla="caso"]');

  // Al imprimir, la cascada se dibuja al ancho de la hoja y no sigue al de la ventana. Algunos navegadores avisan con
  // beforeprint y otros solo con la consulta de medios.
  function alImprimir(si) {
    imprimiendo = si;
    if (si && !enCaso()) { quitarEstiloImpresion(); return; }
    if (grafica) { grafica.ancho = 0; dibujar(); }
  }
  global.addEventListener('beforeprint', () => alImprimir(true));
  global.addEventListener('afterprint', () => alImprimir(false));
  const mediosImpresion = global.matchMedia ? global.matchMedia('print') : null;
  if (mediosImpresion && mediosImpresion.addEventListener) mediosImpresion.addEventListener('change', e => alImprimir(e.matches));
  global.addEventListener('hashchange', () => {
    if (UI.leerHash(global.location.hash).id !== 'caso') { quitarEstiloImpresion(); soltarGrafica(); }
  });

  function noExiste(cont, id) {
    soltarGrafica();
    quitarEstiloImpresion();
    cont.innerHTML = '<div class="card estado-arranque">' +
      '<h2>' + (id ? 'Este proyecto no existe' : 'Falta el proyecto') + '</h2>' +
      '<p>' + (id ? 'No hay un proyecto con ese identificador; quizá alguien lo borró.' : 'El caso de negocio se abre desde un proyecto.') +
      ' Abre el caso desde la lista de Proyectos.</p>' +
      '<p><button type="button" class="btn primary" data-accion="proyectos">Ir a Proyectos</button></p></div>';
    UI.acciones(cont, { proyectos: () => UI.ir('proyectos') });
  }

  function encabezado(p, caso, estado, vista, hoy) {
    const fab = (estado.fabricas || []).find(f => f.id === p.fabricaId) || null;
    const est = Object.hasOwn(ESTADOS, p.estado) ? ESTADOS[p.estado] : [p.estado || 'Sin estado', 'neutral'];
    const meses = mesesDe(caso);
    const fin = PY.finProyecto(p.fechaInicio, meses);
    const fx = PE.preciosVigentes(PY.preciosAl(estado.benchmarks || [], caso.fechaPrecios), caso.fechaPrecios).vigentes['usdmxn:fx'];
    const kv = (k, v) => '<div><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div></div>';
    return '<header class="card caso-encabezado">' +
      '<div class="caso-sobretitulo">Caso de negocio</div>' +
      '<h2>' + esc(p.nombre) + ' <span class="badge ' + est[1] + '">' + esc(est[0]) + '</span>' +
      (caso.completo ? '' : ' <span class="badge danger">Incompleto</span>') + '</h2>' +
      '<div class="kv">' +
      kv('Fábrica', fab ? esc(fab.nombre) + (fab.activo === false ? ' <span class="badge inactive">de baja</span>' : '') : '<span class="muted">Sin fábrica</span>') +
      kv('Cliente', fab && fab.cliente ? esc(fab.cliente) : '<span class="muted">—</span>') +
      kv('Inicio y duración', esc((p.fechaInicio ? FE.dia(p.fechaInicio) : 'Sin fecha de inicio') + ' · ' +
        (meses == null ? 'duración no válida' : plural(meses, 'mes', 'meses')) + (fin ? ', hasta el ' + FE.dia(fin) : ''))) +
      kv('Precios al', caso.fechaPrecios ? esc(FE.dia(caso.fechaPrecios)) + ' <span class="muted">' + (p.preciosAl ? '(fijada en el proyecto)' : '(hoy)') + '</span>' : falta) +
      kv('Tipo de cambio', caso.fx == null ? '<span class="neg">Sin tipo de cambio vigente</span>'
        : esc(UI.cotizacion(caso.fx, 'mxn_usd')) + (fx && fx.fecha ? ' <span class="muted">(del ' + esc(FE.dia(fx.fecha)) + ')</span>' : '')) +
      kv('Cifras', esc(textosVista(caso, vista).cifras)) +
      kv('Emitido', esc(FE.dia(hoy))) +
      '</div></header>';
  }

  function barra(caso, vista) {
    const botones = vistasDisponibles(caso).map(v => {
      const sel = v === vista;
      return '<button type="button" class="btn small' + (sel ? ' primary' : '') + '" data-accion="vista" data-vista="' + esc(v) + '" aria-pressed="' + sel + '">' +
        esc(textosVista(caso, v).boton) + '</button>';
    }).join('');
    return '<div class="barra no-imprimir caso-barra">' +
      '<button type="button" class="btn" data-accion="volver">&larr; Volver al proyecto</button>' +
      '<span class="crece"></span>' +
      '<div class="caso-vistas" role="group" aria-label="Periodo de las cifras">' + botones + '</div>' +
      '<button type="button" class="btn primary" data-accion="imprimir">Imprimir o guardar PDF</button>' +
      (mesesDe(caso) == null ? '<p class="hint caso-nota-vista">Sin una duración válida en meses no se ofrece la vista del contrato completo.</p>' : '') +
      '</div>';
  }

  function avisos(caso) {
    const faltas = caso.avisos.filter(a => a.nivel === 'falta');
    const menores = caso.avisos.filter(a => a.nivel !== 'falta');
    let html = '';
    if (faltas.length) {
      html += '<section class="alert danger caso-faltantes" role="alert" aria-labelledby="caso-faltantes-t">' +
        '<h3 id="caso-faltantes-t">Caso incompleto: no es un caso terminado</h3>' +
        '<p>' + (faltas.length === 1 ? 'Falta un dato' : 'Faltan ' + faltas.length + ' datos') +
        '. Mientras falten, las cifras cuentan cada uno como $0 y no deben presentarse como definitivas. Corrígelos en el proyecto o en los catálogos que se indican:</p>' +
        '<ul>' + faltas.map(a => '<li>' + esc(a.texto) + '</li>').join('') + '</ul></section>';
    } else {
      html += '<p class="alert success caso-completo">Caso completo: todos los datos necesarios están capturados.</p>';
    }
    // Los avisos no cuentan como faltantes ni cambian las cifras (un contrato que vence antes de que termine el
    // proyecto, un precio en 0…): van aparte y sin la alarma de lo incompleto.
    if (menores.length) {
      html += '<section class="caso-observaciones" aria-labelledby="caso-obs-t"><h4 id="caso-obs-t">Avisos (' + menores.length + ')</h4>' +
        '<p>No cambian las cifras ni dejan el caso incompleto, pero conviene revisarlos antes de presentarlo.</p>' +
        '<ul>' + menores.map(a => '<li>' + esc(a.texto) + '</li>').join('') + '</ul></section>';
    }
    return html;
  }

  function indicadores(caso, vista) {
    const f = factor(caso, vista);
    const t = totales(caso, vista);
    const tv = textosVista(caso, vista);
    const m = (label, valor, sub, clase) => '<div class="metric"><div class="label">' + esc(label) + '</div>' +
      '<div class="value' + (clase || '') + '">' + esc(valor) + '</div><div class="sub">' + esc(sub) + '</div></div>';
    return '<section class="card sin-cortar" aria-labelledby="caso-ind-t"><h3 id="caso-ind-t">Indicadores</h3><div class="metric-grid">' +
      m('Ingresos', dinero(t.ingresos), tv.sub) +
      m('Egresos', dinero(t.egresos), tv.sub) +
      m('EBITDA', dinero(t.ebitda), tv.sub, signo(t.ebitda) || (t.ebitda > 0 ? ' pos' : '')) +
      m('Margen EBITDA', UI.pct(caso.margenEbitda), 'sobre los ingresos', caso.margenEbitda != null ? signo(caso.margenEbitda) : '') +
      m('EBITDA por tonelada', caso.ebitdaPorTon == null ? '—' : dinero(caso.ebitdaPorTon), 'por tonelada', caso.ebitdaPorTon != null ? signo(caso.ebitdaPorTon) : '') +
      m('Toneladas', ton(caso.toneladas * f), tv.sub) +
      m('Viajes', UI.num(caso.viajes * f, 2), tv.sub) +
      m('Personas', UI.num(caso.operadores, 0), 'en la operación') +
      '</div></section>';
  }

  function seccionCascada(caso, vista) {
    const muestra = (cuerpo) => '<svg width="14" height="10" aria-hidden="true" focusable="false">' + cuerpo + '</svg>';
    return '<section class="card sin-cortar caso-cascada" aria-labelledby="caso-casc-t"><h3 id="caso-casc-t">De ingresos a EBITDA · ' +
      esc(textosVista(caso, vista).cifras) + '</h3>' +
      '<figure><div class="caso-svg"></div>' +
      '<figcaption class="caso-leyenda">' +
      '<span>' + muestra('<rect width="14" height="10" rx="2" fill="#1a7a3c"/>') + 'Ingresos</span>' +
      '<span>' + muestra('<defs><pattern id="caso-rayas-l" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#fde8e8"/><line x1="0" y1="0" x2="0" y2="4" stroke="#c0392b" stroke-width="2"/></pattern></defs>' +
        '<rect x="0.5" y="0.5" width="13" height="9" fill="url(#caso-rayas-l)" stroke="#c0392b"/>') + 'Egresos: restan (con signo ' + MENOS + ')</span>' +
      '<span>' + muestra('<rect width="14" height="10" rx="2" fill="#1a1a1a"/>') + 'EBITDA</span>' +
      '</figcaption></figure></section>';
  }

  function estadoDeResultados(caso, vista) {
    const filas = estadoResultados(caso);
    const meses = mesesDe(caso);
    const cols = [['mes', 'Mes'], ['anio', 'Año'], ['contrato', meses == null ? 'Contrato' : 'Contrato (' + plural(meses, 'mes', 'meses') + ')']];
    const th = cols.map(([k, t]) => '<th class="num' + (k === vista ? ' caso-sel' : '') + '" scope="col">' + esc(t) + '</th>').join('');
    const cuerpo = filas.map(f => {
      if (f.seccion) return '<tr class="caso-grupo"><th colspan="6" scope="rowgroup"><span class="caso-grupo-t">' + esc(f.seccion) + '</span></th></tr>';
      const clase = f.clase === 'total' ? ' class="total"' : f.clase === 'ebitda' ? ' class="total caso-ebitda"' : '';
      const celdas = cols.map(([k]) => '<td class="num' + (k === vista ? ' caso-sel' : '') + (f.clase === 'ebitda' ? signo(f[k]) : '') + '">' +
        (f[k] == null ? '—' : esc(dinero(f[k]))) + '</td>').join('');
      return '<tr' + clase + '><th scope="row">' + esc(f.concepto) + '</th>' + celdas +
        '<td class="num">' + esc(f.porTon == null ? '—' : dinero(f.porTon)) + '</td>' +
        '<td class="num">' + esc(UI.pct(f.pct)) + '</td></tr>';
    }).join('');
    return '<section class="card tabla caso-tabla sin-cortar" aria-labelledby="caso-er-t"><h3 id="caso-er-t">Estado de resultados</h3>' +
      '<div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Concepto</th>' + th +
      '<th class="num" scope="col">Por tonelada</th><th class="num" scope="col">% de ingresos</th></tr></thead><tbody>' + cuerpo +
      '</tbody></table></div>' + (meses == null ? '<p class="hint caso-pie-tabla">Sin una duración válida en meses no se calcula el contrato completo.</p>' : '') +
      '</section>';
  }

  function celdaPrecio(precio, tipo, lado) {
    const valor = precio && precio.valor != null ? esc(porKg(precio.valor)) : falta;
    const titulo = precio && precio.motivo ? ' title="' + esc(precio.motivo) + '"' : '';
    return '<td class="num"' + titulo + '>' + valor + '<div class="caso-origen">' + esc(origenTexto(precio, tipo, lado)) + '</div></td>';
  }

  function seccionMateriales(caso, vista) {
    const tv = textosVista(caso, vista);
    if (!caso.lineas.length) {
      return '<section class="card" aria-labelledby="caso-mat-t"><h3 id="caso-mat-t">Margen por commodity</h3>' +
        '<p class="vacio">El proyecto no tiene materiales. Agrégalos en el editor del proyecto para calcular el caso.</p></section>';
    }
    const { grupos, total } = materiales(caso, vista);
    const varios = grupos.length > 1;
    const totales = (s, etiqueta, clase) => '<tr class="' + clase + '"><th scope="row" colspan="2">' + esc(etiqueta) + '</th>' +
      '<td class="num">' + esc(ton(s.toneladas)) + '</td><td></td><td></td>' +
      '<td class="num">' + esc(dinero(s.ingreso)) + '</td><td class="num">' + esc(dinero(s.costoMaterial)) + '</td>' +
      '<td class="num">' + esc(dinero(s.fleteLocal)) + '</td><td class="num">' + esc(dinero(s.fleteContrato)) + '</td>' +
      '<td class="num' + signo(s.margen) + '">' + esc(dinero(s.margen)) + '</td>' +
      '<td class="num' + signo(s.margenPorTon) + '">' + esc(s.margenPorTon == null ? '—' : dinero(s.margenPorTon)) + '</td></tr>';
    let cuerpo = '';
    for (const g of grupos) {
      cuerpo += '<tr class="caso-grupo"><th colspan="11" scope="rowgroup"><span class="caso-grupo-t">' + esc(g.titulo) + '</span></th></tr>';
      for (const l of g.lineas) {
        const disp = l.tipo === 'disposicion';
        cuerpo += '<tr' + (disp ? ' class="caso-disp"' : '') + '><th scope="row">' + (l.nombre ? esc(l.nombre) : falta) +
          (disp ? ' <span class="badge purple">Disposición</span>' : '') + '</th>' +
          '<td>' + esc(modalidadTexto(l)) + '</td>' +
          '<td class="num">' + esc(ton(l.toneladas)) + '</td>' +
          celdaPrecio(l.precioCompra, l.tipo, 'compra') + celdaPrecio(l.precioVenta, l.tipo, 'venta') +
          '<td class="num">' + esc(dinero(l.ingreso)) + '</td><td class="num">' + esc(dinero(l.costoMaterial)) + '</td>' +
          '<td class="num">' + esc(dinero(l.fleteLocal)) + '</td><td class="num">' + esc(dinero(l.fleteContrato)) + '</td>' +
          '<td class="num' + signo(l.margen) + '">' + esc(dinero(l.margen)) + '</td>' +
          '<td class="num' + signo(l.margenPorTon) + '">' + esc(l.margenPorTon == null ? '—' : dinero(l.margenPorTon)) + '</td></tr>';
      }
      if (varios) cuerpo += totales(g.subtotal, 'Subtotal ' + (g.tipo === 'ingreso' ? 'de venta' : g.tipo === 'disposicion' ? 'de disposición' : 'sin commodity'), 'caso-subtotal');
    }
    cuerpo += totales(total, 'Total', 'total');
    return '<section class="card tabla caso-tabla sin-cortar" aria-labelledby="caso-mat-t"><h3 id="caso-mat-t">Margen por commodity · ' + esc(tv.cifras) + '</h3>' +
      '<div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Commodity</th><th scope="col">Modalidad</th><th class="num" scope="col">Toneladas</th>' +
      '<th class="num" scope="col">Compra</th><th class="num" scope="col">Venta</th><th class="num" scope="col">Ingreso</th>' +
      '<th class="num" scope="col">Costo</th><th class="num" scope="col">Flete local</th><th class="num" scope="col">Flete del contrato</th>' +
      '<th class="num" scope="col">Margen</th><th class="num" scope="col">Margen por t</th></tr></thead><tbody>' + cuerpo + '</tbody></table></div>' +
      '<p class="hint caso-pie-tabla">Precios en pesos por kilo, con su origen. En disposición, «compra» es lo que se cobra a la fábrica (ingreso) y «venta», lo que cuesta disponerlo (costo).</p>' +
      '</section>';
  }

  function seccionLogistica(caso, vista, p) {
    const tv = textosVista(caso, vista);
    if (!caso.lineas.length) return '';
    const { filas, total } = logistica(caso, vista, p);
    const cuerpo = filas.map(l => {
      const cab = '<th scope="row">' + (l.nombre ? esc(l.nombre) : falta) + '</th><td class="num">' + esc(ton(l.toneladas)) + '</td>';
      if (l.lab) {
        return '<tr>' + cab + '<td colspan="2" class="muted">LAB fábrica: el comprador recoge</td><td class="num">—</td><td class="num">—</td><td class="num">—</td>' +
          '<td class="num">' + esc(dinero(l.fleteLocal)) + '</td><td class="num">' + esc(dinero(l.fleteContrato)) + '</td></tr>';
      }
      return '<tr>' + cab + '<td>' + (l.puntoVenta ? esc(l.puntoVenta) : falta) + '</td><td>' + (l.transporte ? esc(l.transporte) : falta) + '</td>' +
        '<td class="num">' + (l.toneladasViaje == null ? falta : esc(ton(l.toneladasViaje))) + '</td>' +
        '<td class="num">' + (l.viajes == null ? falta : esc(UI.num(l.viajes, 2))) + '</td>' +
        '<td class="num">' + (l.costoViaje == null ? falta : esc(dinero(l.costoViaje))) + '</td>' +
        '<td class="num">' + esc(dinero(l.fleteLocal)) + '</td><td class="num">' + esc(dinero(l.fleteContrato)) + '</td></tr>';
    }).join('');
    return '<section class="card tabla caso-tabla sin-cortar" aria-labelledby="caso-log-t"><h3 id="caso-log-t">Logística · ' + esc(tv.cifras) + '</h3>' +
      '<div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Commodity</th><th class="num" scope="col">Toneladas</th><th scope="col">Punto de venta</th>' +
      '<th scope="col">Transporte</th><th class="num" scope="col">Toneladas por viaje</th><th class="num" scope="col">Viajes</th>' +
      '<th class="num" scope="col">Costo por viaje</th><th class="num" scope="col">Flete local</th><th class="num" scope="col">Flete del contrato</th></tr></thead>' +
      '<tbody>' + cuerpo + '<tr class="total"><th scope="row">Total</th><td class="num">' + esc(ton(total.toneladas)) + '</td><td></td><td></td><td></td>' +
      '<td class="num">' + esc(UI.num(total.viajes, 2)) + '</td><td></td><td class="num">' + esc(dinero(total.fleteLocal)) + '</td>' +
      '<td class="num">' + esc(dinero(total.fleteContrato)) + '</td></tr></tbody></table></div>' +
      '<p class="hint caso-pie-tabla">El flete local va de la fábrica al punto de venta; el flete del contrato se suma en consolidación y exportación.</p></section>';
  }

  function seccionPersonalYOtros(caso, vista) {
    const tv = textosVista(caso, vista);
    const per = personal(caso, vista);
    const otr = otros(caso, vista);
    let html = '<section class="card tabla caso-tabla sin-cortar" aria-labelledby="caso-per-t"><h3 id="caso-per-t">Personal · ' + esc(tv.cifras) + '</h3>';
    if (!per.filas.length) {
      html += '<p class="vacio">Sin personal en el proyecto. Si la operación lleva gente en planta, agrégala en el editor del proyecto.</p>';
    } else {
      html += '<div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Tipo</th><th class="num" scope="col">Cantidad</th>' +
        '<th class="num" scope="col">Costo por persona</th><th class="num" scope="col">Costo</th></tr></thead><tbody>' +
        per.filas.map(x => '<tr><th scope="row">' + (x.nombre ? esc(x.nombre) : falta) + '</th><td class="num">' + esc(UI.num(x.cantidad, 0)) + '</td>' +
          '<td class="num">' + (x.costoUnitario == null ? falta : esc(dinero(x.costoUnitario))) + '</td><td class="num">' + esc(dinero(x.costo)) + '</td></tr>').join('') +
        '<tr class="total"><th scope="row">Total</th><td class="num">' + esc(UI.num(per.total.cantidad, 0)) + '</td><td></td>' +
        '<td class="num">' + esc(dinero(per.total.costo)) + '</td></tr></tbody></table></div>';
    }
    html += '</section><section class="card tabla caso-tabla sin-cortar" aria-labelledby="caso-otr-t"><h3 id="caso-otr-t">Otros ingresos y egresos · ' + esc(tv.cifras) + '</h3>';
    if (!otr.filas.length) {
      html += '<p class="vacio">Sin otros conceptos. Las rentas de equipo, contenedores u otros cobros se agregan en el editor del proyecto.</p>';
    } else {
      const tipo = t => (t === 'ingreso' ? 'Ingreso' : t === 'egreso' ? 'Egreso' : null);
      html += '<div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Concepto</th><th scope="col">Tipo</th><th class="num" scope="col">Monto</th></tr></thead><tbody>' +
        otr.filas.map(o => '<tr><th scope="row">' + (o.concepto ? esc(o.concepto) : '<span class="muted">Sin concepto</span>') + '</th>' +
          '<td>' + (tipo(o.tipo) ? esc(tipo(o.tipo)) : falta) + '</td>' +
          '<td class="num">' + (o.tipo === 'egreso' ? esc(MENOS + dinero(o.monto)) : esc(dinero(o.monto))) + '</td></tr>').join('') +
        '<tr class="total"><th scope="row" colspan="2">Total de otros ingresos</th><td class="num">' + esc(dinero(otr.total.ingresos)) + '</td></tr>' +
        '<tr class="total"><th scope="row" colspan="2">Total de otros egresos</th><td class="num">' + esc(MENOS + dinero(otr.total.egresos)) + '</td></tr>' +
        '</tbody></table></div>';
    }
    return html + '</section>';
  }

  function seccionSupuestos(caso, p, estado, hoy) {
    const contratos = contratosDelCaso(caso, p, estado);
    const refs = preciosReferencia(caso, contratos, estado);
    let html = '<section class="card caso-supuestos" aria-labelledby="caso-sup-t"><h3 id="caso-sup-t">Supuestos</h3><ul class="caso-lista">' +
      supuestos(caso, p, contratos, hoy).map(s => '<li>' + esc(s) + '</li>').join('') + '</ul>';
    const ref = caso.fechaReferencia || caso.fechaPrecios;
    const arranque = ref !== caso.fechaPrecios;
    html += '<h4>Contratos que intervienen</h4>' + (arranque && contratos.length
      ? '<p class="hint">La vigencia se mide al arranque del proyecto, el ' + esc(FE.dia(ref)) + '; los precios son los del ' +
        esc(FE.dia(caso.fechaPrecios)) + '.</p>' : '');
    if (!contratos.length) {
      html += '<p class="muted">Ningún contrato: los precios salen del catálogo de Commodities o de lo capturado en el proyecto.</p>';
    } else {
      html += '<div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Contrato</th><th scope="col">Lado</th><th scope="col">Contraparte</th>' +
        '<th scope="col">Precio</th><th scope="col">Vigencia</th><th scope="col">Al ' + esc(FE.dia(ref)) + (arranque ? ' (arranque)' : '') +
        '</th><th scope="col">Se usa para</th></tr></thead><tbody>' +
        contratos.map(c => '<tr' + (c.activo === false ? ' class="de-baja"' : '') + '><th scope="row">' + esc(c.nombre) + '</th>' +
          '<td>' + (c.lado === 'compra' ? 'Compra' : 'Venta') + '</td><td>' + esc(c.contraparte || '—') + '</td>' +
          '<td>' + (c.tipoPrecio === 'fijo' ? 'Lista de precios' : 'Por fórmula') + '</td>' +
          '<td>' + esc((c.desde ? FE.dia(c.desde) : 'sin inicio') + ' a ' + (c.hasta ? FE.dia(c.hasta) : 'sin fecha de fin')) + '</td>' +
          '<td>' + (c.vigencia.vigente ? '<span class="badge success">Vigente</span>' +
              (c.empiezaDespues ? ' <span class="badge info">Empieza el ' + esc(FE.dia(c.desde)) + '</span>' : '')
            : '<span class="badge danger">No vigente</span> ' + esc(FE.textoLatino(c.vigencia.motivo))) +
            (c.venceAntes ? ' <span class="badge warning">Vence antes de que termine el proyecto</span>' : '') + '</td>' +
          '<td>' + esc(c.usos.join('; ')) + '</td></tr>').join('') + '</tbody></table></div>';
    }
    html += '<h4>Precios de referencia al ' + esc(FE.dia(caso.fechaPrecios)) + '</h4><div class="caso-desplaza"><table class="compacta"><thead><tr><th scope="col">Referencia</th>' +
      '<th class="num" scope="col">Precio</th><th scope="col">Publicado el</th></tr></thead><tbody>' +
      refs.map(r => '<tr><th scope="row">' + esc(r.nombre.charAt(0).toUpperCase() + r.nombre.slice(1)) + '</th>' +
        '<td class="num">' + (r.dato ? esc(precioReferenciaTexto(r)) : falta) + '</td>' +
        '<td>' + (r.dato ? esc(FE.dia(r.dato.fecha)) + (r.vigente ? '' : ' <span class="badge warning">Vencido</span>') : '—') + '</td></tr>').join('') +
      '</tbody></table></div></section>';
    return html;
  }

  function pintarCaso(cont, p) {
    const estado = global.DB.estado;
    const hoy = hoyLocal();
    const caso = PY.caso(p, estado, hoy);
    const vista = vistaActual = vistaValida(caso, vistaActual);
    soltarGrafica();
    cont.innerHTML = '<article class="caso">' +
      barra(caso, vista) +
      encabezado(p, caso, estado, vista, hoy) +
      avisos(caso) +
      indicadores(caso, vista) +
      seccionCascada(caso, vista) +
      estadoDeResultados(caso, vista) +
      seccionMateriales(caso, vista) +
      seccionLogistica(caso, vista, p) +
      seccionPersonalYOtros(caso, vista) +
      seccionSupuestos(caso, p, estado, hoy) +
      '<footer class="solo-imprimir caso-pie">Caso de negocio «' + esc(p.nombre) + '» · emitido el ' + esc(FE.dia(hoy)) +
      ' con precios al ' + esc(FE.dia(caso.fechaPrecios) || '—') + (caso.completo ? '' : ' · INCOMPLETO: faltan datos') + '</footer>' +
      '</article>';
    ponerEstiloImpresion(cssImpresion(p.nombre, hoy, caso.completo));
    // El título es el nombre que el navegador propone al guardar como PDF.
    doc.title = 'Caso de negocio · ' + p.nombre + ' · ProReich';

    const el = cont.querySelector('.caso-svg');
    grafica = { el, pasos: cascada(caso, vista), titulo: 'De ingresos a EBITDA, cifras ' + textosVista(caso, vista).cifras, ancho: 0, ro: null };
    dibujar();
    if (global.ResizeObserver) {
      const g = grafica;
      g.ro = new global.ResizeObserver(() => {
        if (!g.el.isConnected) { g.ro.disconnect(); return; }
        if (grafica === g && !imprimiendo) global.requestAnimationFrame(() => dibujar());
      });
      g.ro.observe(el);
    }

    UI.acciones(cont, {
      volver: () => UI.ir('proyectos', p.id),
      imprimir: () => global.print(),
      vista: b => {
        if (b.dataset.vista === vistaActual) return;
        vistaActual = b.dataset.vista;
        const actual = (global.DB.estado.proyectos || []).find(x => x.id === p.id);
        if (!actual) { noExiste(cont, p.id); return; }
        pintarCaso(cont, actual);
        const nuevo = cont.querySelector('[data-accion="vista"][data-vista="' + vistaActual + '"]');
        if (nuevo) nuevo.focus();
      }
    });
  }

  UI.registrar({
    id: 'caso',
    titulo: 'Caso de negocio',
    orden: 90,
    oculta: true,
    render(cont, id) {
      const p = id ? (global.DB.estado.proyectos || []).find(x => x.id === id) : null;
      if (!p) { noExiste(cont, id); return; }
      pintarCaso(cont, p);
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
