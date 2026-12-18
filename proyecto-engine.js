// Motor del caso de negocio de un proyecto: valuación de contratos fijos y por
// fórmula, renglones de material con su flete local y de contrato, personal,
// otros ingresos y egresos, y el EBITDA (docs/diseno.md §3).
// El número que sale de aquí se le presenta a un cliente, así que:
//   - se trabaja con toda la precisión; solo el formato redondea;
//   - un dato que falta cuenta como 0 pero deja un aviso de nivel 'falta' y el
//     caso en completo = false: nunca un 0 silencioso;
//   - los números pueden llegar como texto ('20', '1.5'): se leen con numero(),
//     que distingue «vacío» (null) de «no es un número» (NaN);
//   - los precios se toman a «Precios al» del proyecto (preciosAl) o, sin
//     ella, a la de hoy que entra como parámetro; la vigencia de los
//     contratos, a la fecha de referencia: la mayor entre esa y la fecha de
//     inicio del proyecto (fechaReferencia);
//   - los textos usan los términos del glosario (docs/diseno.md §3.5) y nombran
//     la pantalla donde se corrige, como se llama en la navegación.
// Módulo puro: sin DOM, sin base y sin reloj. Formas en memoria: las de
// DB.estado (docs/diseno.md §4, camelCase). Cargado con <script> después de
// contratos-engine.js y precios-engine.js, con require() en las pruebas y con
// import de efecto secundario en la edge function (globalThis.ProyectoEngine).
(function (global) {
  'use strict';
  const enNode = typeof module !== 'undefined' && module.exports;
  const CE = enNode ? require('./contratos-engine.js') : global.ContratosEngine;
  const PE = enNode ? require('./precios-engine.js') : global.PreciosEngine;
  if (!CE || !PE) throw new Error('proyecto-engine.js: faltan contratos-engine.js y precios-engine.js (cárgalos antes)');

  // ── Utilidades ────────────────────────────────────────────────────────────

  // Número de la base o de un input: null si viene vacío; NaN si trae algo que
  // no es un número ('12,5', '3 t', true); el número en otro caso.
  const RE_NUM = /^\s*[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?\s*$/;
  function numero(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    if (typeof v === 'string') {
      if (v.trim() === '') return null;
      return RE_NUM.test(v) ? Number(v) : NaN;
    }
    return NaN;
  }
  const esNum = n => typeof n === 'number' && isFinite(n);
  const dia = v => (v == null || v === '' ? null : String(v).slice(0, 10));

  // Las fechas de los avisos van en dd/mm/aaaa (las lee una persona). Solo
  // fechas completas sueltas, como FechasEngine.textoLatino.
  function latino(s) {
    if (s == null) return '';
    return String(s).replace(/(^|[^\d-])(\d{4})-(\d{2})-(\d{2})(?![\dT])/g, (x, pre, a, m, d) => pre + d + '/' + m + '/' + a);
  }

  // '$1,234.56' para los textos de los avisos.
  function pesos(v) {
    const n = Number(v);
    if (!isFinite(n)) return '—';
    const t = Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-$' : '$') + t;
  }
  const comillas = s => '«' + (s == null || s === '' ? 'sin nombre' : s) + '»';
  const porId = lista => {
    const m = new Map();
    (lista || []).forEach(x => { if (x && x.id != null) m.set(x.id, x); });
    return m;
  };
  const porOrden = lista => (lista || []).filter(Boolean)
    .map((x, i) => ({ x, i, o: numero(x.orden) }))
    .sort((a, b) => (esNum(a.o) ? a.o : Infinity) - (esNum(b.o) ? b.o : Infinity) || a.i - b.i)
    .map(r => r.x);

  // ── Precios a una fecha ───────────────────────────────────────────────────

  // Último precio por clave 'metal:benchmark' con fecha ≤ fechaISO (sin fecha,
  // el último de todos). No depende del orden de las filas. Ignora filas sin
  // fecha válida o sin precio positivo. → { 'cu:lme': { precio, unidad, fecha } }
  function preciosAl(filas, fechaISO) {
    const tope = dia(fechaISO);
    const out = {};
    (filas || []).forEach(f => {
      if (!f) return;
      const fecha = dia(f.fecha);
      if (!PE.fechaReal(fecha) || (tope && fecha > tope)) return;
      const precio = numero(f.precio);
      if (!esNum(precio) || precio <= 0) return;
      const k = f.metal + ':' + f.benchmark;
      if (!out[k] || fecha >= out[k].fecha) out[k] = { precio, unidad: f.unidad, fecha };
    });
    return out;
  }

  // Tipo de cambio vigente (≤ 7 días) a la fecha, o null.
  function fxVigente(precios, hoyISO) {
    const r = PE.preciosVigentes(precios, hoyISO).vigentes['usdmxn:fx'];
    const fx = r ? numero(r.precio) : null;
    return esNum(fx) && fx > 0 ? fx : null;
  }

  // ── 3.1 Valuar un contrato ────────────────────────────────────────────────

  // → { bruto, flete, neto, motivo } en MXN/kg. bruto: el precio del contrato
  // sin flete ni empaque (lo que se guarda en commodities.valor); flete: el
  // flete y el empaque del contrato por kg; neto = bruto − flete.
  // hoyISO es la fecha de las cotizaciones (7 días o menos a esa fecha).
  // vigenciaISO, opcional, la fecha a la que se mide la vigencia del contrato;
  // sin ella, hoyISO. En un proyecto es su fecha de referencia
  // (fechaReferencia): un contrato que empieza con el proyecto se valúa con
  // los precios de hoy o de «Precios al».
  function valuar(contrato, commodity, precios, hoyISO, vigenciaISO) {
    const nada = motivo => ({ bruto: null, flete: null, neto: null, motivo: latino(motivo) });
    if (!contrato) return nada('el contrato ya no existe');
    const vig = PE.contratoVigente(contrato, vigenciaISO == null || vigenciaISO === '' ? hoyISO : vigenciaISO);
    if (!vig.vigente) return nada(vig.motivo);

    const fx = fxVigente(precios, hoyISO);
    const sinFx = 'sin tipo de cambio vigente' + (hoyISO ? ' al ' + hoyISO : '') + ' (de ' + PE.MAX_DIAS_VIGENCIA + ' días o menos); se captura en Precios';
    const motivos = [];
    let bruto = null;

    if (contrato.tipoPrecio === 'fijo') {
      const fila = commodity ? (contrato.precios || []).find(x => x && x.commodityId === commodity.id) : null;
      const precio = fila ? numero(fila.precio) : null;
      if (!fila) motivos.push('el commodity no está en la lista de precios del contrato (se captura en Contratos)');
      else if (!esNum(precio) || precio <= 0) motivos.push('el precio del commodity en la lista del contrato no es un número mayor que 0');
      else if (fila.unidad === 'mxn_kg') bruto = precio;
      else if (fila.unidad === 'usd_t') {
        if (fx != null) bruto = precio * fx / 1000;
        else motivos.push(sinFx);
      } else motivos.push('la unidad del precio en la lista del contrato no es MXN/kg ni USD/t');
    } else if (contrato.tipoPrecio === 'formula') {
      // Sin flete ni empaque: el bruto es el precio del material; el flete del
      // contrato se resta aparte y solo en las modalidades donde aplica.
      const sinLogistica = Object.assign({}, contrato, { costoFlete: 0, costoEmpaque: 0 });
      const r = PE.valuarCommodity(sinLogistica, commodity ? commodity.metales : null, precios, hoyISO);
      if (r.valor == null) motivos.push(r.motivo);
      else bruto = r.valor;
    } else {
      motivos.push('el contrato no dice si es por fórmula o de precio fijo');
    }

    let flete = null;
    const cargo = CE.cargoLogisticoPorTon(contrato);   // USD por tonelada
    if (cargo === 0) flete = 0;
    else if (cargo == null) motivos.push('el contrato tiene flete o empaque sin capacidad del camión (se captura en Contratos)');
    else if (fx != null) flete = cargo * fx / 1000;
    else if (!motivos.some(t => /tipo de cambio/.test(t))) motivos.push(sinFx);

    return {
      bruto, flete,
      neto: bruto != null && flete != null ? bruto - flete : null,
      motivo: motivos.length ? latino(motivos.join('; ')) : null
    };
  }

  // ── Fecha de referencia de un proyecto ───────────────────────────────────

  // La fecha a la que se mide la vigencia de los contratos de un proyecto: la
  // mayor entre la de los precios («Precios al» o, sin ella, hoyISO) y la de
  // inicio del proyecto. Sin fecha de inicio real, la de los precios. Así un
  // contrato negociado para empezar con el proyecto se elige y se valúa
  // aunque hoy todavía no empiece. Las cotizaciones se siguen tomando a la
  // fecha de los precios. → 'YYYY-MM-DD' (o lo que haya de fecha de precios
  // si no es una fecha real: el caso ya lo marca como faltante).
  function fechaReferencia(proyecto, hoyISO) {
    const p = proyecto || {};
    const precios = dia(p.preciosAl) || dia(hoyISO);
    const inicio = dia(p.fechaInicio);
    if (!PE.fechaReal(inicio) || !PE.fechaReal(precios)) return precios;
    return inicio > precios ? inicio : precios;
  }

  // ── Piezas del flete local ────────────────────────────────────────────────

  // Viajes para mover ton con tonViaje por viaje. Con redondear, hacia arriba
  // con tolerancia al ruido del punto flotante (40 ÷ 20 son 2 y 1.1 ÷ 0.1 son
  // 11, no 12); sin él, fraccionados. null si tonViaje no es > 0.
  function viajes(ton, tonViaje, redondear) {
    const t = numero(ton), c = numero(tonViaje);
    if (!esNum(t) || !esNum(c) || c <= 0 || t < 0) return null;
    const crudo = t / c;
    if (!redondear) return crudo;
    const entero = Math.round(crudo);
    return Math.abs(crudo - entero) <= 1e-9 * Math.max(1, crudo) ? entero : Math.ceil(crudo);
  }

  // Costo por viaje (MXN) del tarifario fábrica × punto × transporte, o null.
  function tarifa(tarifas, fabricaId, puntoId, transporteId) {
    const f = (tarifas || []).find(x => x && x.fabricaId === fabricaId && x.puntoVentaId === puntoId && x.tipoTransporteId === transporteId);
    const costo = f ? numero(f.costo) : null;
    return esNum(costo) && costo > 0 ? costo : null;
  }

  // Toneladas de ese commodity que caben en un viaje de ese transporte: las
  // del commodity para el transporte; si no, la capacidad del transporte; si
  // tampoco, null.
  function toneladasPorViaje(commodity, transporte) {
    const fila = commodity && transporte ? (commodity.transportes || []).find(x => x && x.tipoTransporteId === transporte.id) : null;
    const t = fila ? numero(fila.toneladas) : null;
    if (esNum(t) && t > 0) return t;
    const cap = transporte ? numero(transporte.capacidadTon) : null;
    return esNum(cap) && cap > 0 ? cap : null;
  }

  // ── 3.3 Personal ──────────────────────────────────────────────────────────

  // Costo empresa mensual de un operador: sueldo × (1 + carga social). Carga
  // vacía = 0. null si el sueldo falta o algo no es un número válido.
  function costoOperador(tipo) {
    if (!tipo) return null;
    const sueldo = numero(tipo.sueldoMensual), carga = numero(tipo.cargaSocialPct);
    if (!esNum(sueldo) || sueldo < 0) return null;
    if (carga == null) return sueldo;
    if (!esNum(carga) || carga < 0) return null;
    return sueldo * (1 + carga);
  }

  // ── 3.2 Renglón de material ───────────────────────────────────────────────

  const MODALIDADES = { directa: 'venta directa', consolidacion: 'consolidación', exportacion: 'exportación' };

  function linea(m, n, ctx) {
    const id = m.id == null ? null : m.id;
    const c = m.commodityId != null ? ctx.commodities.get(m.commodityId) || null : null;
    const etiqueta = 'Renglón ' + n + (c ? ' (' + c.nombre + ')' : '');
    const falta = t => ctx.falta(etiqueta + ': ' + t, id);
    const aviso = t => ctx.aviso(etiqueta + ': ' + t, id);
    const sinValor = motivo => ({ valor: null, origen: 'falta', motivo: latino(motivo) });

    // Commodity
    let tipo = null;
    if (m.commodityId == null || m.commodityId === '') falta('no tiene commodity; elígelo en Proyectos › Materiales.');
    else if (!c) falta('su commodity ya no existe en el catálogo; elige otro en Proyectos › Materiales.');
    else {
      if (c.activo === false) aviso('el commodity está dado de baja en Commodities.');
      if (c.tipo === 'ingreso' || c.tipo === 'disposicion') tipo = c.tipo;
      else falta('el commodity no dice si es de ingreso o de disposición; corrígelo en Commodities.');
    }

    // Toneladas
    let ton = 0;
    const tonN = numero(m.toneladasMes);
    if (tonN == null) falta('falta el tonelaje mensual; se captura en Proyectos › Materiales.');
    else if (!esNum(tonN) || tonN <= 0) falta('el tonelaje mensual (' + m.toneladasMes + ') no es un número mayor que 0; corrígelo en Proyectos › Materiales.');
    else ton = tonN;
    const kg = ton * 1000;

    let modalidad = m.modalidad == null || m.modalidad === '' ? 'directa' : m.modalidad;
    if (!MODALIDADES[modalidad]) {
      aviso('la modalidad «' + modalidad + '» no existe; se calcula como venta directa.');
      modalidad = 'directa';
    }

    // Precios
    let precioVenta = sinValor('sin commodity'), precioCompra = sinValor('sin commodity');
    if (tipo === 'ingreso') {
      precioVenta = precioVentaIngreso(m, c, ctx, falta, aviso, sinValor);
      precioCompra = precioCompraIngreso(m, c, ctx, falta, aviso, sinValor);
    } else if (tipo === 'disposicion') {
      precioCompra = cobroDisposicion(m, falta, aviso, sinValor);
      precioVenta = costoDisposicion(m, c, falta, aviso, sinValor);
    }
    const pv = precioVenta.valor == null ? 0 : precioVenta.valor;
    const pc = precioCompra.valor == null ? 0 : precioCompra.valor;
    // En disposición, lo cobrado a la fábrica es el ingreso y disponerlo, el costo.
    const ingreso = tipo === 'disposicion' ? kg * pc : kg * pv;
    const costoMaterial = tipo === 'disposicion' ? kg * pv : kg * pc;

    const fl = fleteLocal(m, c, ton, ctx, falta, aviso);
    const fleteContrato = fleteDeContrato(c, tipo, modalidad, kg, ctx, falta, aviso);

    const margen = ingreso - costoMaterial - fl.fleteLocal - fleteContrato;
    return {
      id, commodityId: m.commodityId == null ? null : m.commodityId, nombre: c ? c.nombre : null, tipo, modalidad,
      toneladas: ton, kg, precioVenta, precioCompra, ingreso, costoMaterial,
      puntoVenta: fl.puntoVenta, transporte: fl.transporte, toneladasViaje: fl.toneladasViaje,
      costoViaje: fl.costoViaje, viajes: fl.viajes, fleteLocal: fl.fleteLocal, fleteContrato,
      margen, margenPorTon: ton > 0 ? margen / ton : null
    };
  }

  // Precio de venta de un commodity de ingreso: el del renglón; el bruto del
  // contrato de venta; el valor de catálogo conservado si el contrato no se
  // puede valuar; el valor de catálogo si no hay contrato. Catálogo en 0 = falta.
  // Con «Precios al» fijado, un contrato que no se puede valuar es faltante: el
  // valor de catálogo es el de hoy y el caso diría que es el de esa fecha.
  function precioVentaIngreso(m, c, ctx, falta, aviso, sinValor) {
    const manual = numero(m.precioVenta);
    if (manual != null) {
      if (!esNum(manual) || manual < 0) {
        falta('el precio de venta capturado (' + m.precioVenta + ') no es un número válido; corrígelo en Proyectos › Materiales.');
        return sinValor('el precio de venta capturado no es un número válido');
      }
      if (manual === 0) aviso('el precio de venta capturado en el renglón es $0.00/kg.');
      return { valor: manual, origen: 'manual', motivo: null };
    }
    const cat = numero(c.valor);
    const catOk = esNum(cat) && cat > 0;
    if (c.contratoVentaId != null && c.contratoVentaId !== '') {
      const ct = ctx.contratos.get(c.contratoVentaId) || null;
      const r = ctx.valuar(ct, c);
      if (r.bruto != null) {
        if (r.bruto === 0) aviso('el contrato de venta ' + comillas(ct.nombre) + ' valúa el material en $0.00/kg.');
        return { valor: r.bruto, origen: 'contrato', motivo: null };
      }
      const motivo = ct ? 'el contrato de venta ' + comillas(ct.nombre) + ' no se pudo valuar: ' + r.motivo
        : 'el contrato de venta del commodity ya no existe';
      if (ctx.preciosAlFijado) {
        falta(motivo + '. Con «Precios al» del ' + ctx.fechaPrecios + ' no se usa el último valor de Commodities, que es el de hoy. ' +
          (ct ? 'Corrige el contrato en Contratos' : 'Elige otro contrato de venta en Commodities') +
          ', vacía «Precios al» en Proyectos › Datos del proyecto para valuar con los precios de hoy o captura un precio de venta en el renglón.');
        return sinValor(motivo);
      }
      if (catOk) {
        aviso(motivo + '. Se usa el último valor de Commodities, ' + pesos(cat) + '/kg.');
        return { valor: cat, origen: 'conservado', motivo: latino(motivo) };
      }
      falta(motivo + ', y el valor de ' + comillas(c.nombre) + ' en Commodities está en 0. Corrige el contrato en Contratos o captura un precio de venta en el renglón.');
      return sinValor(motivo);
    }
    if (catOk) return { valor: cat, origen: 'catalogo', motivo: null };
    falta('no tiene precio de venta: el valor de ' + comillas(c.nombre) + ' en Commodities está en 0 y no tiene contrato de venta. Captúralo en Commodities o en el renglón.');
    return sinValor('sin precio de venta');
  }

  // Precio de compra de un commodity de ingreso: fijo (el del renglón) o por
  // contrato de compra; si el contrato no se puede valuar, el del renglón si
  // es mayor que 0 (con aviso); si no, falta.
  function precioCompraIngreso(m, c, ctx, falta, aviso, sinValor) {
    const capt = numero(m.precioCompra);
    if (m.compraModo === 'contrato') {
      let motivo, r = null, ct = null;
      if (m.contratoCompraId == null || m.contratoCompraId === '') motivo = 'la compra es por contrato pero no se eligió el contrato de compra';
      else {
        ct = ctx.contratos.get(m.contratoCompraId) || null;
        r = ctx.valuar(ct, c);
        motivo = ct ? 'el contrato de compra ' + comillas(ct.nombre) + ' no se pudo valuar: ' + r.motivo
          : 'el contrato de compra ya no existe';
      }
      if (r && r.bruto != null) return { valor: r.bruto, origen: 'contrato', motivo: null };
      if (esNum(capt) && capt > 0) {
        aviso(motivo + '. Se usa el precio de compra capturado en el renglón, ' + pesos(capt) + '/kg.');
        return { valor: capt, origen: 'capturado', motivo: latino(motivo) };
      }
      falta(motivo + ', y el renglón no tiene precio de compra capturado. Corrige el contrato en Contratos o captura el precio en Proyectos › Materiales.');
      return sinValor(motivo);
    }
    if (capt == null) {
      falta('falta el precio de compra; se captura en Proyectos › Materiales.');
      return sinValor('falta el precio de compra');
    }
    if (!esNum(capt) || capt < 0) {
      falta('el precio de compra capturado (' + m.precioCompra + ') no es un número válido; corrígelo en Proyectos › Materiales.');
      return sinValor('el precio de compra capturado no es un número válido');
    }
    if (capt === 0) aviso('el precio de compra es $0.00/kg: la fábrica lo entrega sin costo.');
    return { valor: capt, origen: 'fijo', motivo: null };
  }

  // Disposición: precioCompra es lo que se le cobra a la fábrica (puede ser 0).
  function cobroDisposicion(m, falta, aviso, sinValor) {
    if (m.compraModo === 'contrato') aviso('un material de disposición no usa contrato de compra: se toma el precio capturado como lo que se cobra a la fábrica.');
    const cobro = numero(m.precioCompra);
    if (cobro == null) {
      falta('falta lo que se le cobra a la fábrica por llevarse el material (puede ser 0); se captura como precio de compra en Proyectos › Materiales.');
      return sinValor('falta lo que se cobra a la fábrica');
    }
    if (!esNum(cobro) || cobro < 0) {
      falta('lo que se le cobra a la fábrica (' + m.precioCompra + ') no es un número válido; corrígelo en Proyectos › Materiales.');
      return sinValor('lo que se cobra a la fábrica no es un número válido');
    }
    return { valor: cobro, origen: 'fijo', motivo: null };
  }

  // Disposición: precioVenta es lo que cuesta disponerlo: el del renglón o el
  // valor del catálogo. Un costo 0 puede ser real (alguien se lo lleva gratis),
  // así que no es falta, pero se avisa.
  function costoDisposicion(m, c, falta, aviso, sinValor) {
    const manual = numero(m.precioVenta);
    if (manual != null) {
      if (!esNum(manual) || manual < 0) {
        falta('el costo de disponer capturado (' + m.precioVenta + ') no es un número válido; corrígelo en Proyectos › Materiales.');
        return sinValor('el costo de disponer capturado no es un número válido');
      }
      return { valor: manual, origen: 'manual', motivo: null };
    }
    const cat = numero(c.valor);
    if (!esNum(cat) || cat < 0) {
      falta('falta lo que cuesta disponer de ' + comillas(c.nombre) + '; se captura como su valor en Commodities o en el renglón.');
      return sinValor('falta el costo de disponer');
    }
    if (cat === 0) aviso('el costo de disponer de ' + comillas(c.nombre) + ' está en $0.00/kg en Commodities; si cuesta, captúralo ahí o en el renglón.');
    return { valor: cat, origen: 'catalogo', motivo: null };
  }

  // Flete local, de la fábrica al punto de venta. Sin punto ni transporte es
  // LAB fábrica: sin flete y sin aviso.
  function fleteLocal(m, c, ton, ctx, falta, aviso) {
    const r = { puntoVenta: null, transporte: null, toneladasViaje: null, costoViaje: null, viajes: 0, fleteLocal: 0 };
    const vacio = v => v == null || v === '';
    const pId = m.puntoVentaId, tId = m.tipoTransporteId;
    if (vacio(pId) && vacio(tId)) return r;
    if (vacio(pId) || vacio(tId)) {
      r.viajes = null;
      falta(vacio(pId)
        ? 'tiene transporte pero no punto de venta: elígelo en Proyectos › Materiales (o quita el transporte si se vende LAB fábrica).'
        : 'tiene punto de venta pero no transporte: elígelo en Proyectos › Materiales (o quita el punto si se vende LAB fábrica).');
      return r;
    }
    const punto = ctx.puntos.get(pId) || null, tr = ctx.transportes.get(tId) || null;
    if (!punto) falta('su punto de venta ya no existe en Logística › Puntos de venta; elige otro en Proyectos › Materiales.');
    else {
      r.puntoVenta = punto.nombre;
      if (punto.activo === false) aviso('el punto de venta ' + comillas(punto.nombre) + ' está dado de baja en Logística › Puntos de venta.');
      if (c && Array.isArray(punto.commodities) && !punto.commodities.includes(c.id)) {
        aviso(comillas(punto.nombre) + ' no tiene registrado que reciba ' + comillas(c.nombre) + '; revísalo en Logística › Puntos de venta.');
      }
    }
    if (!tr) falta('su tipo de transporte ya no existe en Logística › Transportes; elige otro en Proyectos › Materiales.');
    else {
      r.transporte = tr.nombre;
      if (tr.activo === false) aviso('el transporte ' + comillas(tr.nombre) + ' está dado de baja en Logística › Transportes.');
    }

    // Toneladas por viaje: renglón, commodity × transporte, capacidad del transporte.
    const tvR = numero(m.toneladasViaje);
    if (tvR != null) {
      if (esNum(tvR) && tvR > 0) r.toneladasViaje = tvR;
      else falta('las toneladas por viaje capturadas (' + m.toneladasViaje + ') no son un número mayor que 0; corrígelas en Proyectos › Materiales.');
    } else if (tr) {
      const delCommodity = c ? (c.transportes || []).some(x => x && x.tipoTransporteId === tr.id && numero(x.toneladas) > 0) : false;
      r.toneladasViaje = toneladasPorViaje(c, tr);
      if (r.toneladasViaje == null) {
        falta('no se sabe cuántas toneladas caben en un viaje de ' + comillas(tr.nombre) + ': captura las toneladas por viaje en el renglón o en Commodities (Toneladas por viaje), o la capacidad del transporte en Logística › Transportes.');
      } else if (!delCommodity && c) {
        aviso(comillas(c.nombre) + ' no tiene capturadas sus toneladas por viaje en ' + comillas(tr.nombre) + ': se usa la capacidad del transporte, ' + r.toneladasViaje + ' t. Captúralas en Commodities (Toneladas por viaje).');
      }
    }

    // Costo por viaje: renglón o tarifario.
    const cvR = numero(m.costoViaje);
    if (cvR != null) {
      if (esNum(cvR) && cvR >= 0) r.costoViaje = cvR;
      else falta('el costo por viaje capturado (' + m.costoViaje + ') no es un número válido; corrígelo en Proyectos › Materiales.');
    } else if (punto && tr) {
      r.costoViaje = ctx.fabrica ? tarifa(ctx.tarifas, ctx.fabrica.id, pId, tId) : null;
      if (r.costoViaje == null) {
        falta(ctx.fabrica
          ? 'no hay tarifa de flete de ' + comillas(ctx.fabrica.nombre) + ' a ' + comillas(punto.nombre) + ' en ' + comillas(tr.nombre) + ': captúrala en Logística › Tarifario o el costo por viaje en el renglón.'
          : 'sin fábrica no se puede buscar la tarifa de flete: elige la fábrica en Proyectos › Datos del proyecto o captura el costo por viaje en el renglón.');
      }
    }

    r.viajes = r.toneladasViaje != null ? viajes(ton, r.toneladasViaje, ctx.redondear) : null;
    if (r.viajes != null && r.costoViaje != null) r.fleteLocal = r.viajes * r.costoViaje;
    return r;
  }

  // Flete del contrato de venta: solo en consolidación y exportación de un
  // commodity de ingreso, y se suma al flete local.
  function fleteDeContrato(c, tipo, modalidad, kg, ctx, falta, aviso) {
    if (tipo !== 'ingreso' || (modalidad !== 'consolidacion' && modalidad !== 'exportacion')) return 0;
    const va = 'va en ' + MODALIDADES[modalidad];
    if (c.contratoVentaId == null || c.contratoVentaId === '') {
      aviso(va + ' pero ' + comillas(c.nombre) + ' no tiene contrato de venta: no se suma flete del contrato.');
      return 0;
    }
    const ct = ctx.contratos.get(c.contratoVentaId) || null;
    const r = ctx.valuar(ct, c);
    if (r.flete == null) {
      falta(va + ' y no se puede calcular el flete del contrato de venta' + (ct ? ' ' + comillas(ct.nombre) : '') + ': ' + r.motivo + '.');
      return 0;
    }
    if (r.flete === 0) {
      aviso(va + ' pero el contrato de venta ' + comillas(ct.nombre) + ' no tiene flete ni empaque: no se suma flete del contrato.');
      return 0;
    }
    return r.flete * kg;
  }

  // ── Vigencia de los contratos en el plazo del proyecto ───────────────────

  // Último día del proyecto: fechaInicio + meses, menos un día (un proyecto
  // de 24 meses desde el 01/01/2027 termina el 31/12/2028). Si el día no
  // existe en el mes de llegada, se toma el último de ese mes. null sin una
  // fecha de inicio real o sin meses enteros ≥ 1.
  function finProyecto(fechaInicio, meses) {
    const ini = dia(fechaInicio);
    if (!PE.fechaReal(ini) || !Number.isInteger(meses) || meses < 1) return null;
    const [a, m, d] = ini.split('-').map(Number);
    const total = (m - 1) + meses;
    const anio = a + Math.floor(total / 12), mes = total % 12;
    const ultimo = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
    const llegada = Date.UTC(anio, mes, Math.min(d, ultimo));
    return new Date(llegada - 864e5).toISOString().slice(0, 10);
  }

  // Los contratos que dan un número al renglón: el de venta del commodity si
  // da el precio de venta o el flete del contrato, y el de compra si da el
  // precio de compra. Un contrato que no se pudo valuar ya tiene su aviso.
  // → [{ contrato, lado }]
  function contratosDelRenglon(m, l, ctx) {
    const out = [];
    const c = l.commodityId != null ? ctx.commodities.get(l.commodityId) || null : null;
    if (c && l.tipo === 'ingreso' && (l.precioVenta.origen === 'contrato' || l.fleteContrato > 0)) {
      const ct = ctx.contratos.get(c.contratoVentaId);
      if (ct) out.push({ contrato: ct, lado: 'venta' });
    }
    if (l.tipo === 'ingreso' && l.precioCompra.origen === 'contrato') {
      const ct = ctx.contratos.get(m.contratoCompraId);
      if (ct) out.push({ contrato: ct, lado: 'compra' });
    }
    return out;
  }

  // ── 3.4 El caso ───────────────────────────────────────────────────────────

  function caso(proyecto, estado, hoyISO) {
    const p = proyecto || {};
    const e = estado || {};
    const avisos = [];
    const agrega = nivel => (texto, lineaId) => avisos.push({ nivel, texto: latino(texto), lineaId: lineaId == null ? null : lineaId });
    const falta = agrega('falta'), aviso = agrega('aviso');

    const fechaPrecios = dia(p.preciosAl) || dia(hoyISO);
    if (!PE.fechaReal(fechaPrecios)) falta('No hay una fecha válida para tomar los precios: captura «Precios al» en Proyectos › Datos del proyecto.');
    const precios = preciosAl(e.benchmarks, fechaPrecios);
    const fx = fxVigente(precios, fechaPrecios);
    // La vigencia de los contratos se mide a la fecha de referencia; las cotizaciones, a la de los precios.
    const fechaRef = fechaReferencia(p, hoyISO);
    const preciosAlFijado = !!dia(p.preciosAl);
    const dondeSeMide = fechaRef !== fechaPrecios ? 'el arranque del proyecto' : preciosAlFijado ? 'la fecha de «Precios al»' : 'hoy';

    const fabricas = porId(e.fabricas);
    const fabrica = p.fabricaId != null ? fabricas.get(p.fabricaId) || null : null;
    if (p.fabricaId == null || p.fabricaId === '') falta('El proyecto no tiene fábrica: elígela en Proyectos › Datos del proyecto.');
    else if (!fabrica) falta('La fábrica del proyecto ya no existe: elige otra en Proyectos › Datos del proyecto.');
    else if (fabrica.activo === false) aviso('La fábrica ' + comillas(fabrica.nombre) + ' está dada de baja en Logística › Fábricas.');

    // Un mismo contrato se valúa una vez por commodity.
    const memo = new Map();
    const ctx = {
      falta, aviso, fabrica, fechaPrecios, preciosAlFijado,
      redondear: p.redondearViajes !== false,
      commodities: porId(e.commodities), contratos: porId(e.contratos),
      puntos: porId(e.puntosVenta), transportes: porId(e.tiposTransporte),
      tarifas: e.tarifas || [],
      valuar(ct, c) {
        const k = (ct ? ct.id : '') + '|' + (c ? c.id : '');
        if (!memo.has(k)) {
          const r = valuar(ct, c, precios, fechaPrecios, fechaRef);
          // Vencido o por empezar: el motivo dice a qué fecha se midió la vigencia.
          const vig = ct && r.bruto == null ? PE.contratoVigente(ct, fechaRef) : null;
          if (vig && !vig.vigente && ct.activo !== false && dia(ct.desde)) {
            r.motivo = latino(vig.motivo + '; la vigencia se mide al ' + fechaRef + ', ' + dondeSeMide);
          }
          memo.set(k, r);
        }
        return memo.get(k);
      }
    };

    const materiales = porOrden(p.materiales);
    if (!materiales.length) falta('El proyecto no tiene materiales: agrégalos en Proyectos › Materiales.');
    const lineas = materiales.map((m, i) => linea(m, i + 1, ctx));

    // Personal
    const tipos = porId(e.tiposOperador);
    const personal = (p.personal || []).filter(Boolean).map(x => {
      const t = x.tipoOperadorId != null ? tipos.get(x.tipoOperadorId) || null : null;
      const nombre = t ? t.nombre : null;
      const quien = 'Personal' + (t ? ' (' + t.nombre + ')' : '');
      if (!t) falta('Personal: un tipo de operador del proyecto ya no existe; quítalo o elige otro en Proyectos › Personal.');
      else if (t.activo === false) aviso(quien + ': el tipo de operador está dado de baja en Personal.');
      const cant = numero(x.cantidad);
      let cantidad = 0;
      if (cant == null) falta(quien + ': falta la cantidad de operadores; se captura en Proyectos › Personal.');
      else if (!esNum(cant) || cant <= 0 || !Number.isInteger(cant)) falta(quien + ': la cantidad (' + x.cantidad + ') no es un entero mayor que 0; corrígela en Proyectos › Personal.');
      else cantidad = cant;
      let costoUnitario = null;
      if (t) {
        costoUnitario = costoOperador(t);
        if (costoUnitario == null) falta(quien + ': falta el sueldo mensual o la carga social no es válida; se captura en Personal.');
        else if (costoUnitario === 0) aviso(quien + ': el sueldo mensual está en $0.00 en Personal.');
      }
      return { tipoOperadorId: x.tipoOperadorId == null ? null : x.tipoOperadorId, nombre, cantidad, costoUnitario, costo: cantidad * (costoUnitario || 0) };
    });

    // Otros
    const otros = porOrden(p.otros).map(x => {
      const concepto = x.concepto == null ? '' : String(x.concepto).trim();
      const quien = 'Otros (' + (concepto || 'sin concepto') + ')';
      if (!concepto) aviso('Otros: un concepto no tiene nombre; captúralo en Proyectos › Otros ingresos y egresos.');
      let tipo = x.tipo;
      if (tipo !== 'ingreso' && tipo !== 'egreso') {
        falta(quien + ': no dice si es ingreso o egreso; corrígelo en Proyectos › Otros ingresos y egresos.');
        tipo = null;
      }
      const n = numero(x.montoMensual);
      let monto = 0;
      if (n == null) falta(quien + ': falta el monto mensual; se captura en Proyectos › Otros ingresos y egresos.');
      else if (!esNum(n) || n < 0) falta(quien + ': el monto mensual (' + x.montoMensual + ') no es un número válido; corrígelo en Proyectos › Otros ingresos y egresos.');
      else monto = n;
      return { id: x.id == null ? null : x.id, concepto, tipo, monto };
    });

    const suma = (lista, f) => lista.reduce((s, x) => s + f(x), 0);
    const deTipo = t => lineas.filter(l => l.tipo === t);
    const ingresos = {
      venta: suma(deTipo('ingreso'), l => l.ingreso),
      disposicion: suma(deTipo('disposicion'), l => l.ingreso),
      otros: suma(otros.filter(o => o.tipo === 'ingreso'), o => o.monto)
    };
    ingresos.total = ingresos.venta + ingresos.disposicion + ingresos.otros;
    const egresos = {
      compra: suma(deTipo('ingreso'), l => l.costoMaterial),
      disposicion: suma(deTipo('disposicion'), l => l.costoMaterial),
      fleteLocal: suma(lineas, l => l.fleteLocal),
      fleteContrato: suma(lineas, l => l.fleteContrato),
      personal: suma(personal, x => x.costo),
      otros: suma(otros.filter(o => o.tipo === 'egreso'), o => o.monto)
    };
    egresos.total = egresos.compra + egresos.disposicion + egresos.fleteLocal + egresos.fleteContrato + egresos.personal + egresos.otros;

    const ebitda = ingresos.total - egresos.total;
    const toneladas = suma(lineas, l => l.toneladas);

    const mesesN = numero(p.meses);
    let meses = null;
    if (mesesN == null) falta('Falta la duración del proyecto en meses; se captura en Proyectos › Datos del proyecto.');
    else if (!esNum(mesesN) || !Number.isInteger(mesesN) || mesesN < 1 || mesesN > 120) falta('La duración del proyecto (' + p.meses + ') no es un número entero de meses entre 1 y 120; corrígela en Proyectos › Datos del proyecto.');
    else meses = mesesN;
    // Un contrato que vence antes de que termine el proyecto: el caso proyecta
    // su precio a todos los meses, así que se avisa (no cambia ningún número).
    const fin = finProyecto(p.fechaInicio, meses);
    if (fin) {
      materiales.forEach((m, i) => {
        const l = lineas[i];
        for (const { contrato, lado } of contratosDelRenglon(m, l, ctx)) {
          const hasta = dia(contrato.hasta);
          if (!hasta || hasta >= fin) continue;
          aviso('Renglón ' + (i + 1) + (l.nombre ? ' (' + l.nombre + ')' : '') + ': el contrato de ' + lado + ' ' +
            comillas(contrato.nombre) + ' vence el ' + hasta + ', antes de que termine el proyecto (' + fin +
            '), y el caso usa sus términos en todos los meses. Renueva el contrato en Contratos o revisa la duración en Proyectos › Datos del proyecto.', l.id);
        }
      });
    }

    const veces = n => x => (n == null ? null : x * n);
    const enMeses = veces(meses), enAnio = veces(12);
    const proyeccion = { meses, ingresos: enMeses(ingresos.total), egresos: enMeses(egresos.total), ebitda: enMeses(ebitda) };
    const anual = { ingresos: enAnio(ingresos.total), egresos: enAnio(egresos.total), ebitda: enAnio(ebitda) };

    return {
      lineas, personal, otros, ingresos, egresos,
      ebitda,
      margenEbitda: ingresos.total !== 0 ? ebitda / ingresos.total : null,
      ebitdaPorTon: toneladas > 0 ? ebitda / toneladas : null,
      toneladas,
      viajes: suma(lineas, l => l.viajes || 0),
      operadores: suma(personal, x => x.cantidad),
      proyeccion,
      anual,
      avisos,
      completo: !avisos.some(a => a.nivel === 'falta'),
      fechaPrecios: fechaPrecios || null,
      fechaReferencia: fechaRef || null,
      fx
    };
  }

  const ProyectoEngine = {
    valuar, caso, preciosAl, fechaReferencia, viajes, tarifa, toneladasPorViaje, costoOperador, finProyecto, numero
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = ProyectoEngine;
  global.ProyectoEngine = ProyectoEngine;
})(typeof window !== 'undefined' ? window : globalThis);
