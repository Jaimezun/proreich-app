// Pantalla «Contratos» (docs/diseno.md §5): contratos de venta y de compra, por fórmula de metales o por lista de
// precios, con su vigencia, y la calculadora de liquidación. Toma la forma de «Contratos Venta» del ERP.
// La parte pura (validar, usos, liquidar, la lista en MXN/kg) se exporta para tests/ui-contratos.test.js; la pantalla
// se registra solo en el navegador.
(function (global) {
  'use strict';
  const enNode = typeof module !== 'undefined' && module.exports;
  const CE = enNode ? require('./contratos-engine.js') : global.ContratosEngine;
  const PE = enNode ? require('./precios-engine.js') : global.PreciosEngine;
  const FE = enNode ? require('./fechas-engine.js') : global.FechasEngine;
  const PY = enNode ? require('./proyecto-engine.js') : global.ProyectoEngine;
  const UIB = enNode ? require('./ui-base.js') : global.UI;
  const COM = enNode ? require('./ui-commodities.js') : global.UiCommodities;

  // ═══════════ Parte pura ═══════════

  const LADOS = { venta: 'venta', compra: 'compra' };
  const UNIDADES_LISTA = ['mxn_kg', 'usd_t'].map(key => ({ key, nombre: UIB.unidad(key) }));

  const FILTROS = [
    { key: 'vigentes', nombre: 'Vigentes', pasa: e => e === 'vigente' || e === 'por_vencer' },
    { key: 'por_vencer', nombre: 'Por vencer', pasa: e => e === 'por_vencer' },
    { key: 'por_iniciar', nombre: 'Por iniciar', pasa: e => e === 'futuro' },
    { key: 'vencidos', nombre: 'Vencidos', pasa: e => e === 'vencido' },
    { key: 'baja', nombre: 'De baja', pasa: e => e === 'baja' },
    { key: 'todos', nombre: 'Todos', pasa: () => true }
  ];
  const filtro = key => FILTROS.find(f => f.key === key) || FILTROS[0];
  const vigente = estado => estado === 'vigente' || estado === 'por_vencer';
  const estadoDe = (c, hoy) => PE.estadoContrato(c, hoy);

  // Leyes y deducciones: en la base, fracción en metales base y g/t en preciosos; en pantalla, % y g/t.
  const esBase = metal => { const m = CE.metal(metal); return !!m && m.tipoLey === 'fraccion'; };
  const limpio = n => Math.round(n * 1e9) / 1e9;   // 0.03 × 100 da 3.0000000000000004
  const aPantalla = (metal, v) => (v == null || v === '' ? null : esBase(metal) ? limpio(Number(v) * 100) : Number(v));
  const aBase = (metal, v) => (esBase(metal) ? v / 100 : v);
  const unidadLey = metal => (esBase(metal) ? '%' : 'g/t');
  const unidadDeduccion = metal => (esBase(metal) ? 'puntos %' : 'g/t');
  const unidadRc = metal => { const m = CE.metal(metal); return m && m.unidadRc === 'usd_ozt' ? 'USD/ozt' : 'USD/lb'; };
  const nombreMetal = metal => { const m = CE.metal(metal); return m ? m.nombre : String(metal || ''); };
  const nombreBenchmark = b => { const x = CE.benchmark(b); return x ? x.nombre : String(b || ''); };

  // Quién usa un contrato: los commodities ligados (venta) y los renglones de proyecto que compran con él (compra).
  function usos(contrato, estado) {
    const e = estado || {};
    if (!contrato) return { commodities: [], renglones: [], proyectos: [], total: 0 };
    const commodities = (e.commodities || []).filter(c => c.contratoVentaId === contrato.id);
    const renglones = [];
    const proyectos = [];
    for (const p of e.proyectos || []) {
      const mios = (p.materiales || []).filter(m => m.contratoCompraId === contrato.id);
      if (!mios.length) continue;
      proyectos.push({ id: p.id, nombre: p.nombre, renglones: mios.length });
      for (const m of mios) renglones.push({ proyectoId: p.id, proyecto: p.nombre, material: m });
    }
    return { commodities, renglones, proyectos, total: commodities.length + renglones.length };
  }

  // De esos usos, los que hoy no toman el precio del contrato. En venta, los commodities ligados si el contrato no está
  // vigente hoy (el catálogo solo se recalcula con contratos vigentes hoy). En compra, los renglones de los proyectos
  // para los que el contrato no está vigente a su fecha de referencia (la mayor entre la de los precios y el arranque):
  // un contrato que empieza con el proyecto sí se usa.
  function usosAfectados(contrato, estado, hoyISO) {
    const u = usos(contrato, estado);
    if (!contrato) return u;
    if (contrato.lado === LADOS.venta) {
      const commodities = PE.contratoVigente(contrato, hoyISO).vigente ? [] : u.commodities;
      return { commodities, renglones: [], proyectos: [], total: commodities.length };
    }
    const porId = new Map(((estado || {}).proyectos || []).map(p => [p.id, p]));
    const fuera = id => !PE.contratoVigente(contrato, PY.fechaReferencia(porId.get(id) || {}, hoyISO)).vigente;
    const proyectos = u.proyectos.filter(p => fuera(p.id));
    const renglones = u.renglones.filter(r => fuera(r.proyectoId));
    return { commodities: [], renglones, proyectos, total: renglones.length };
  }

  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  const pesosKg = v => (v == null || !isFinite(Number(v)) ? 'sin valor' : UIB.mxn(v) + '/kg');

  // Qué queda con precio conservado si el contrato no está vigente (texto para avisos y confirmaciones). Con hoyISO
  // cuenta solo lo que hoy no toma el precio del contrato (usosAfectados); sin él, todo lo que lo usa (al darlo de baja).
  function textoConservado(contrato, estado, hoyISO) {
    const u = hoyISO ? usosAfectados(contrato, estado, hoyISO) : usos(contrato, estado);
    const porIniciar = !!hoyISO && PE.estadoContrato(contrato, hoyISO).estado === 'futuro';
    if (contrato.lado === LADOS.venta) {
      const n = u.commodities.length;
      if (!n) return '';
      return (n === 1 ? 'Su commodity ligado conserva su último valor en Commodities y no se recalcula'
        : 'Sus ' + n + ' commodities ligados conservan su último valor en Commodities y no se recalculan') + ' mientras no esté vigente: ' +
        u.commodities.map(c => c.nombre + ' (' + pesosKg(c.valor) + ')').join(', ') + '.' +
        (porIniciar ? ' Los proyectos que arrancan desde el ' + FE.dia(contrato.desde) + ' ya usan el contrato.' : '');
    }
    const n = u.renglones.length;
    if (!n) return '';
    const donde = ' (' + u.proyectos.map(p => p.nombre + (p.renglones > 1 ? ' ×' + p.renglones : '')).join(', ') + ')';
    return (n === 1 ? 'El renglón de proyecto que lo usa' + donde + ' se valúa'
      : 'Los ' + n + ' renglones de proyecto que lo usan' + donde + ' se valúan') +
      ' con el precio de compra capturado en el renglón; si no tiene, queda como faltante.' +
      (porIniciar ? ' Los proyectos que arrancan desde el ' + FE.dia(contrato.desde) + ' ya usan el contrato.' : '');
  }

  // Quién lo usa, como predicado de UI.quitarOBaja («está ligado a 2 commodities (A, B)»), o null si nadie.
  function textoUso(contrato, estado) {
    const u = usos(contrato, estado);
    if (!u.total) return null;
    return contrato.lado === LADOS.venta
      ? 'está ligado a ' + plural(u.commodities.length, 'commodity', 'commodities') + ' (' + u.commodities.map(x => x.nombre).join(', ') + ')'
      : 'se usa en ' + plural(u.renglones.length, 'renglón', 'renglones') + ' de proyecto (' + u.proyectos.map(p => p.nombre).join(', ') + ')';
  }

  const FECHA_MIN = '2000-01-01', FECHA_MAX = '2100-12-31';
  const fechaOk = f => PE.fechaReal(f) && f >= FECHA_MIN && f <= FECHA_MAX;
  const texto = v => (v == null ? '' : String(v).trim());
  const esNum = v => typeof v === 'number' && isFinite(v);
  const malo = v => v != null && !esNum(v);          // capturado y no es un número (UI.leer da NaN)

  // Valida lo capturado en el modal y arma el contrato que recibe DB.guardar('contrato', …).
  // f: { id, lado, nombre, contraparte, desde, hasta, tipoPrecio, tc, costoFlete, costoEmpaque, capacidadCamion, notas,
  //      activo, metales: [{ metal, benchmark, deduccion, payable, rc }], precios: [{ commodityId, precio, unidad }] }
  // Los números llegan como de UI.leer: null si vacío, NaN si no es número. deduccion en puntos % (metales base) o
  // g/t, payable en %. ctx.contratos: los contratos guardados (para el nombre repetido).
  // → { contrato } | { error, foco: [campo] | [lista, índice, campo] }
  function validar(f, ctx) {
    const err = (error, ...foco) => ({ error, foco });
    const lado = f.lado;
    if (!Object.hasOwn(LADOS, lado)) return err('El contrato no dice si es de venta o de compra.');
    const nombre = texto(f.nombre);
    if (!nombre) return err('Escribe el nombre del contrato.', 'nombre');
    const repetido = UIB.nombreRepetido(((ctx && ctx.contratos) || []).filter(c => c.lado === lado), nombre, f.id);
    if (repetido) return err('Ya hay un contrato de ' + lado + ' llamado «' + repetido.nombre + '». Usa otro nombre.', 'nombre');
    const desde = texto(f.desde), hasta = texto(f.hasta);
    if (!fechaOk(desde)) return err('Captura desde cuándo está vigente el contrato (una fecha entre 2000 y 2100).', 'desde');
    if (hasta && !fechaOk(hasta)) return err('La fecha «hasta» no es válida (entre 2000 y 2100); déjala vacía si el contrato no vence.', 'hasta');
    if (hasta && hasta < desde) return err('El contrato no puede terminar antes de empezar: «hasta» debe ser igual o posterior a «desde».', 'hasta');
    const tipoPrecio = f.tipoPrecio;
    if (tipoPrecio !== 'formula' && tipoPrecio !== 'fijo') return err('Elige el tipo de precio: fórmula de metales o lista de precios.', 'tipoPrecio');

    let tc = 0;
    const metales = [];
    const precios = [];
    if (tipoPrecio === 'formula') {
      if (malo(f.tc) || (esNum(f.tc) && f.tc < 0)) return err('El Treatment Charge debe ser un número mayor o igual que 0 (vacío es 0).', 'tc');
      tc = esNum(f.tc) ? f.tc : 0;
      const lista = f.metales || [];
      if (!lista.length) return err('Agrega al menos un metal pagable.', 'agregar-metal');
      const vistos = new Set();
      for (let i = 0; i < lista.length; i++) {
        const m = lista[i];
        const mm = CE.metal(m.metal);
        if (!mm) return err('Elige el metal del renglón ' + (i + 1) + '.', 'metales', i, 'metal');
        if (vistos.has(m.metal)) return err(mm.nombre + ' está dos veces: cada metal va una sola vez por contrato.', 'metales', i, 'metal');
        vistos.add(m.metal);
        if (!mm.benchmarks.includes(m.benchmark)) {
          return err('El benchmark de ' + mm.nombre + ' debe ser ' + mm.benchmarks.map(nombreBenchmark).join(' o ') + '.', 'metales', i, 'benchmark');
        }
        const base = mm.tipoLey === 'fraccion';
        if (malo(m.deduccion) || (esNum(m.deduccion) && (m.deduccion < 0 || (base && m.deduccion > 100)))) {
          return err('La deducción de ' + mm.nombre + ' debe ser un número ≥ 0' + (base ? ' y ≤ 100 (puntos %).' : ' (g/t).') + ' Vacío es 0.', 'metales', i, 'deduccion');
        }
        if (!esNum(m.payable) || m.payable < 0 || m.payable > 100) {
          return err('Captura el payable máximo de ' + mm.nombre + ': un porcentaje de 0 a 100.', 'metales', i, 'payable');
        }
        if (malo(m.rc) || (esNum(m.rc) && m.rc < 0)) {
          return err('El RC de ' + mm.nombre + ' debe ser un número ≥ 0 (' + unidadRc(m.metal) + '). Vacío es 0.', 'metales', i, 'rc');
        }
        metales.push({
          metal: m.metal, benchmark: m.benchmark,
          deduccion: aBase(m.metal, esNum(m.deduccion) ? m.deduccion : 0),
          payablePct: m.payable / 100,
          rc: esNum(m.rc) ? m.rc : 0
        });
      }
    } else {
      const lista = f.precios || [];
      if (!lista.length) return err('Agrega al menos un commodity a la lista de precios.', 'agregar-precio');
      const vistos = new Set();
      const nombres = new Map(((ctx && ctx.commodities) || []).map(c => [c.id, c.nombre]));
      for (let i = 0; i < lista.length; i++) {
        const p = lista[i];
        if (!p.commodityId) return err('Elige el commodity del renglón ' + (i + 1) + ' de la lista.', 'precios', i, 'commodityId');
        const nom = nombres.get(p.commodityId) || 'Un commodity';
        if (vistos.has(p.commodityId)) return err(nom + ' está dos veces en la lista: cada commodity va una sola vez.', 'precios', i, 'commodityId');
        vistos.add(p.commodityId);
        if (!esNum(p.precio) || p.precio <= 0) return err('Captura el precio de ' + nom + ': un número mayor que 0.', 'precios', i, 'precio');
        if (!UNIDADES_LISTA.some(u => u.key === p.unidad)) return err('Elige la unidad del precio de ' + nom + ' (MXN/kg o USD/t).', 'precios', i, 'unidad');
        precios.push({ commodityId: p.commodityId, precio: p.precio, unidad: p.unidad });
      }
    }

    let costoFlete = 0, costoEmpaque = 0, capacidadCamion = null;
    if (lado === LADOS.venta) {
      if (malo(f.costoFlete) || (esNum(f.costoFlete) && f.costoFlete < 0)) return err('El flete debe ser un número ≥ 0 en USD por camión (vacío es 0).', 'costoFlete');
      if (malo(f.costoEmpaque) || (esNum(f.costoEmpaque) && f.costoEmpaque < 0)) return err('El empaque debe ser un número ≥ 0 en USD por camión (vacío es 0).', 'costoEmpaque');
      if (malo(f.capacidadCamion) || (esNum(f.capacidadCamion) && f.capacidadCamion <= 0)) return err('La capacidad del camión debe ser un número mayor que 0 (toneladas).', 'capacidadCamion');
      costoFlete = esNum(f.costoFlete) ? f.costoFlete : 0;
      costoEmpaque = esNum(f.costoEmpaque) ? f.costoEmpaque : 0;
      capacidadCamion = esNum(f.capacidadCamion) ? f.capacidadCamion : null;
      if (costoFlete + costoEmpaque > 0 && capacidadCamion == null) {
        return err('Con flete o empaque captura la capacidad del camión (t): sin ella el cargo por tonelada no se puede repartir.', 'capacidadCamion');
      }
    }

    const contrato = {
      lado, nombre, contraparte: texto(f.contraparte) || null, tipoPrecio, desde, hasta: hasta || null,
      tc, costoFlete, costoEmpaque, capacidadCamion, notas: texto(f.notas) || null,
      activo: f.activo !== false, metales, precios
    };
    if (f.id) contrato.id = f.id;
    return { contrato };
  }

  // Liquidación de la calculadora con lo capturado: leyes en % o g/t, precios en la unidad del benchmark, fx en
  // MXN/USD y toneladas. Los números como de UI.leer (null vacío, NaN no numérico).
  // → { errores, detalle, tc, cargoLogistico, sinLogistica, totalUsdTon, fx, mxnKg, mxnKgSinLogistica, ton, loteUsd, loteMxn }
  function liquidar(contrato, { leyes, precios, fx, ton } = {}) {
    const errores = [];
    const ensayes = {};
    const tabla = {};
    for (const mc of (contrato && contrato.metales) || []) {
      const ley = leyes ? leyes[mc.metal] : null;
      if (malo(ley) || (esNum(ley) && ley < 0)) errores.push('El ensaye de ' + nombreMetal(mc.metal) + ' debe ser un número ≥ 0 (' + unidadLey(mc.metal) + ').');
      else if (esNum(ley) && esBase(mc.metal) && ley > 100) errores.push('El ensaye de ' + nombreMetal(mc.metal) + ' no puede pasar de 100 %.');
      ensayes[mc.metal] = esNum(ley) && ley >= 0 ? aBase(mc.metal, ley) : 0;
      const k = PE.campoKey(mc.metal, mc.benchmark);
      const p = precios ? precios[k] : null;
      if (malo(p) || (esNum(p) && p <= 0)) errores.push('El precio de ' + PE.nombreCampo(k) + ' debe ser un número mayor que 0.');
      else if (esNum(p)) tabla[k] = { precio: p, unidad: PE.unidadDe(k) };
    }
    if (malo(fx) || (esNum(fx) && fx <= 0)) errores.push('El tipo de cambio debe ser un número mayor que 0 (MXN por USD).');
    if (malo(ton) || (esNum(ton) && ton < 0)) errores.push('Las toneladas deben ser un número ≥ 0.');
    const liq = CE.liquidacion(contrato, ensayes, tabla);
    const detalle = liq.detalle.map((d, i) => Object.assign({}, d, { benchmark: contrato.metales[i].benchmark }));
    const sinLogistica = detalle.some(d => d.neto == null) ? null : detalle.reduce((s, d) => s + d.neto, 0) - liq.tc;
    const tipo = esNum(fx) && fx > 0 ? fx : null;
    const toneladas = esNum(ton) && ton >= 0 ? ton : null;
    const kg = v => (v == null || tipo == null ? null : v * tipo / 1000);
    return {
      errores, detalle, tc: liq.tc, cargoLogistico: liq.cargoLogistico, sinLogistica, totalUsdTon: liq.totalUsdTon,
      fx: tipo, mxnKg: kg(liq.totalUsdTon), mxnKgSinLogistica: kg(sinLogistica), ton: toneladas,
      loteUsd: liq.totalUsdTon != null && toneladas != null ? liq.totalUsdTon * toneladas : null,
      loteMxn: liq.totalUsdTon != null && toneladas != null && tipo != null ? liq.totalUsdTon * toneladas * tipo : null
    };
  }

  // Lista de un contrato por lista convertida a MXN/kg: USD/t × tipo de cambio ÷ 1000; sin tipo de cambio, null.
  function listaEnMxn(contrato, commodities, fx) {
    const nombres = new Map((commodities || []).map(c => [c.id, c]));
    const tipo = esNum(fx) && fx > 0 ? fx : null;
    return ((contrato && contrato.precios) || []).map(p => {
      const c = nombres.get(p.commodityId);
      const precio = Number(p.precio);
      const mxnKg = p.unidad === 'mxn_kg' ? precio : p.unidad === 'usd_t' && tipo != null ? precio * tipo / 1000 : null;
      return { commodityId: p.commodityId, nombre: c ? c.nombre : 'Commodity que ya no existe', activo: !c || c.activo !== false, precio, unidad: p.unidad, mxnKg };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  // Tipo de cambio vigente (de 7 días o menos) a la fecha, o null.
  function fxVigente(precios, hoy) {
    const r = PE.preciosVigentes(precios || {}, hoy).vigentes['usdmxn:fx'];
    return r && Number(r.precio) > 0 ? Number(r.precio) : null;
  }

  // Renglones de una lista de precios de venta que no se aplican: el commodity no está ligado a ese contrato (el precio
  // de venta de un proyecto sale del contrato que el commodity tiene en Commodities). contratoId null: un contrato
  // nuevo. → [{ commodityId, nombre, ligadoA: nombre del otro contrato | null }]
  function sinAplicar(contratoId, precios, estado) {
    const e = estado || {};
    const out = [];
    for (const p of precios || []) {
      const c = (e.commodities || []).find(x => x.id === p.commodityId);
      if (!c || (contratoId && c.contratoVentaId === contratoId)) continue;
      const otro = c.contratoVentaId ? (e.contratos || []).find(k => k.id === c.contratoVentaId) : null;
      out.push({ commodityId: c.id, nombre: c.nombre, ligadoA: c.contratoVentaId ? (otro ? otro.nombre : 'otro contrato') : null });
    }
    return out;
  }
  // «A usa Precio manual; B usa el contrato «Y»».
  const textoSinAplicar = l => l.map(x => x.nombre + ' usa ' + (x.ligadoA ? 'el contrato «' + x.ligadoA + '»' : 'Precio manual')).join('; ');
  // La pregunta de ofrecerLigar, en singular o plural según cuántos commodities (nombres) usan Precio manual.
  function textoOfrecerLigar(nombres, contrato) {
    const uno = nombres.length === 1;
    const quienes = uno ? '«' + nombres[0] + '», que usa' : nombres.length + ' commodities (' + nombres.join(', ') + '), que usan';
    return 'La lista incluye ' + quienes + ' Precio manual: mientras no se ' + (uno ? 'ligue' : 'liguen') + ' a «' + contrato + '», los proyectos no usan ' +
      'esta lista para ' + (uno ? 'él' : 'ellos') + '. ¿' + (uno ? 'Ligarlo' : 'Ligarlos') + ' a este contrato? Su valor pasa a salir de la lista.';
  }

  const Puro = {
    FILTROS, UNIDADES_LISTA, filtro, vigente, estadoDe, usos, textoConservado, validar, liquidar, listaEnMxn, fxVigente,
    sinAplicar, textoSinAplicar, textoOfrecerLigar, textoUso, usosAfectados, aPantalla, aBase, unidadLey, unidadDeduccion, unidadRc
  };
  if (enNode) module.exports = Puro;

  // ═══════════ Pantalla ═══════════

  const UI = global.UI;
  const DB = global.DB;
  if (!UI || !global.document) return;

  const esc = UI.esc;
  const hoy = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const fecha = v => esc(FE.dia(v));
  const edita = () => DB.puedeEditar();
  const contratos = () => DB.estado.contratos || [];
  const porId = id => contratos().find(c => c.id === id) || null;
  const ladoTitulo = l => (l === LADOS.compra ? 'compra' : 'venta');

  // Lo que sobrevive a un repintado: filtro, el resultado del último recálculo y la calculadora. La pestaña (venta o
  // compra) vive solo en el hash: #contratos/compra; sin parámetro, venta.
  const vista = { lado: LADOS.venta, filtro: 'vigentes', resultado: null, calc: { id: '', ton: '1', leyes: {}, precios: {}, fx: null } };
  let raiz = null;
  const ladoDelHash = parametro => (parametro === LADOS.compra ? LADOS.compra : LADOS.venta);

  function badgeEstado(e) {
    if (e.estado === 'vigente') return '<span class="badge success">Vigente</span>';
    if (e.estado === 'por_vencer') return '<span class="badge warning">' + (e.dias === 0 ? 'Vence hoy' : 'Vence en ' + esc(plural(e.dias, 'día', 'días'))) + '</span>';
    if (e.estado === 'vencido') return '<span class="badge danger">Vencido</span>';
    if (e.estado === 'futuro') return '<span class="badge info">Por iniciar' + (e.dias != null ? ' (en ' + esc(plural(e.dias, 'día', 'días')) + ')' : '') + '</span>';
    return '<span class="badge inactive">De baja</span>';
  }

  // Los contratos del lado dado con algún uso que hoy no toma su precio (usosAfectados).
  function conservados(lado) {
    const h = hoy();
    return contratos().filter(c => c.lado === lado && usosAfectados(c, DB.estado, h).total > 0);
  }

  function render(cont, parametro) {
    raiz = cont;
    vista.lado = ladoDelHash(parametro);
    const tab = lado => {
      const n = contratos().filter(c => c.lado === lado).length;
      const cons = conservados(lado).length;
      const activa = vista.lado === lado;
      return '<button type="button" class="tab' + (activa ? ' active' : '') + '" role="tab" aria-selected="' + activa + '" data-accion="lado" data-lado="' +
        esc(lado) + '">' + (lado === LADOS.venta ? 'Venta' : 'Compra') + ' <span class="muted">(' + n + ')</span>' +
        (cons ? ' <span class="badge warning" title="' + esc(plural(cons, 'contrato no vigente sigue', 'contratos no vigentes siguen') + ' en uso') + '">' + cons + '</span>' : '') +
        '</button>';
    };
    cont.innerHTML =
      '<div class="barra"><h2>Contratos</h2><span class="crece"></span>' +
      '<button type="button" class="btn primary" data-accion="nuevo" data-edita>+ Nuevo contrato de ' + esc(ladoTitulo(vista.lado)) + '</button></div>' +
      '<div class="tabs" role="tablist" aria-label="Lado del contrato">' + tab(LADOS.venta) + tab(LADOS.compra) + '</div>' +
      '<div data-zona="resultado"></div>' +
      '<div class="alert info">' + (vista.lado === LADOS.venta
        ? 'Los commodities ligados a un contrato de venta toman su valor en MXN/kg con los benchmarks y el tipo de cambio de cada día, o de su lista de precios. Una lista se aplica solo a los commodities ligados al contrato en Commodities. Los términos (TC, RC, flete y empaque) se capturan en USD.'
        : 'Un contrato de compra se usa en los renglones de proyecto que compran «por contrato»: el precio de compra sale de su fórmula o de su lista de precios.') + '</div>' +
      '<div data-zona="conservados"></div>' +
      '<div class="barra ctr-filtro"><label for="ctr-filtro">Mostrar</label><select id="ctr-filtro" data-filtro>' +
      FILTROS.map(f => '<option value="' + esc(f.key) + '"' + (f.key === vista.filtro ? ' selected' : '') + '>' + esc(f.nombre) + '</option>').join('') +
      '</select><span class="muted" data-zona="cuenta"></span></div>' +
      '<div class="card tabla"><table class="ctr-tabla"><thead><tr><th>Nombre</th><th>Contraparte</th><th>Precio</th><th>Vigencia</th><th>Estado</th>' +
      '<th class="num">TC (USD/t)</th>' + (vista.lado === LADOS.venta ? '<th class="num">Flete del contrato (USD/t)</th>' : '') +
      '<th>Metales o precios</th><th>' + (vista.lado === LADOS.venta ? 'Commodities' : 'Renglones') + '</th><th aria-label="Acciones"></th></tr></thead>' +
      '<tbody data-zona="filas"></tbody></table></div>' +
      '<div class="card" data-zona="calc"></div>';
    pintarResultado();
    pintarConservados();
    pintarFilas();
    pintarCalculadora();
    UI.acciones(cont, acciones);
    if (!cont.dataset.ctrOyentes) {
      cont.dataset.ctrOyentes = '1';
      cont.addEventListener('change', ev => {
        if (ev.target.matches('[data-filtro]')) { vista.filtro = ev.target.value; pintarFilas(); }
        else if (ev.target.matches('[data-calc="contrato"]')) { vista.calc.id = ev.target.value; pintarEntradas(); }
      });
      cont.addEventListener('input', ev => {
        const t = ev.target.closest('[data-calc]');
        if (!t || t.dataset.calc === 'contrato') return;
        guardarCalc(t);
        pintarLiquidacion();
      });
    }
  }

  const zona = n => raiz && raiz.querySelector('[data-zona="' + n + '"]');

  function pintarResultado() {
    const z = zona('resultado');
    if (!z) return;
    const r = vista.resultado;
    z.innerHTML = !r ? '' : '<div class="alert ' + esc(r.tipo) + '" role="status"><div class="barra" style="margin:0;align-items:flex-start">' +
      '<div class="crece">' + esc(r.texto) + (r.lineas && r.lineas.length ? '<ul>' + r.lineas.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' : '') + '</div>' +
      '<button type="button" class="btn-link" data-accion="cerrar-resultado">Cerrar</button></div></div>';
  }

  function pintarConservados() {
    const z = zona('conservados');
    if (!z) return;
    const lista = conservados(vista.lado);
    if (!lista.length) { z.innerHTML = ''; return; }
    const h = hoy();
    const venta = vista.lado === LADOS.venta;
    z.innerHTML = '<div class="alert warning"><strong>' + esc(plural(lista.length, 'contrato', 'contratos')) + ' de ' + esc(ladoTitulo(vista.lado)) +
      (venta ? (lista.length === 1 ? ' no vigente hoy sigue ligado' : ' no vigentes hoy siguen ligados') + ' a commodities'
        : (lista.length === 1 ? ' no está vigente' : ' no están vigentes') + ' al arranque de proyectos que ' + (lista.length === 1 ? 'lo' : 'los') + ' usan') +
      ':</strong> ' + (venta ? 'el valor de esos commodities en Commodities queda conservado (el último) hasta que el contrato esté vigente o el commodity se ligue a otro. Un proyecto usa el contrato si está vigente a su arranque.'
        : 'esos renglones se valúan con el precio de compra capturado en el renglón hasta que el contrato esté vigente a la fecha de arranque del proyecto o el renglón cambie de contrato.') +
      '<ul>' + lista.map(c => {
        const e = estadoDe(c, h);
        const motivo = e.estado === 'baja' ? 'de baja' : e.estado === 'futuro' ? 'empieza el ' + FE.dia(c.desde) : 'venció el ' + FE.dia(c.hasta);
        return '<li><button type="button" class="btn-link" data-accion="abrir" data-id="' + esc(c.id) + '">' + esc(c.nombre) + '</button> (' + esc(motivo) + '): ' +
          esc(textoConservado(c, DB.estado, h)) + '</li>';
      }).join('') + '</ul></div>';
  }

  function pintarFilas() {
    const tb = zona('filas');
    if (!tb) return;
    const h = hoy();
    const venta = vista.lado === LADOS.venta;
    const cols = venta ? 10 : 9;
    const delLado = contratos().filter(c => c.lado === vista.lado);
    const f = filtro(vista.filtro);
    const vis = delLado.filter(c => f.pasa(estadoDe(c, h).estado))
      .sort((a, b) => (a.activo === false) - (b.activo === false) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
    const cuenta = zona('cuenta');
    if (cuenta) cuenta.textContent = delLado.length ? vis.length + ' de ' + delLado.length : '';
    if (!delLado.length) {
      tb.innerHTML = '<tr><td colspan="' + cols + '"><div class="vacio">Aún no hay contratos de ' + esc(ladoTitulo(vista.lado)) + '.' +
        '<span data-edita> Crea el primero con «+ Nuevo contrato de ' + esc(ladoTitulo(vista.lado)) + '».</span></div></td></tr>';
      return;
    }
    if (!vis.length) {
      tb.innerHTML = '<tr><td colspan="' + cols + '"><div class="vacio">Ningún contrato con el estado «' + esc(f.nombre) + '» (' + delLado.length +
        ' en total). <button type="button" class="btn-link" data-accion="ver-todos">Ver todos</button></div></td></tr>';
      return;
    }
    tb.innerHTML = vis.map(c => {
      const e = estadoDe(c, h);
      const u = usos(c, DB.estado);
      const formula = c.tipoPrecio === 'formula';
      const baja = c.activo === false;
      const vig = fecha(c.desde) + '&nbsp;– ' + (c.hasta ? fecha(c.hasta) : 'sin fin');
      const precio = formula ? '<span class="badge purple">Por fórmula</span>' : '<span class="badge teal">Lista de precios</span>';
      let terminos = formula
        ? ((c.metales || []).map(m => '<span class="badge info">' + esc(nombreMetal(m.metal) + ' · ' + nombreBenchmark(m.benchmark)) + '</span>').join(' ') || '<span class="muted">sin metales</span>')
        : esc(plural((c.precios || []).length, 'precio', 'precios'));
      const fuera = venta && !formula ? sinAplicar(c.id, c.precios, DB.estado) : [];
      if (fuera.length) {
        terminos += ' <span class="badge warning">' + esc(fuera.length === 1 ? '1 no se aplica' : fuera.length + ' no se aplican') + '</span>' +
          '<div class="hint">' + esc(textoSinAplicar(fuera)) + (fuera.length === 1 ? ': lígalo' : ': lígalos') + ' en Commodities.</div>';
      }
      let flete = '';
      if (venta) {
        const cargo = CE.cargoLogisticoPorTon(c);
        flete = '<td class="num">' + (cargo == null ? '<span class="badge warning">sin capacidad</span>' : cargo === 0 ? '<span class="muted">—</span>' : esc(UI.usd(cargo))) + '</td>';
      }
      const n = venta ? u.commodities.length : u.renglones.length;
      const titulo = venta ? u.commodities.map(x => x.nombre).join(', ') : u.proyectos.map(p => p.nombre + ' (' + p.renglones + ')').join(', ');
      const sinContrato = usosAfectados(c, DB.estado, h).total;
      const uso = n ? '<span class="badge ' + (sinContrato ? 'warning' : 'success') + '" title="' + esc(titulo) + '">' + n + '</span>' +
        (!sinContrato ? '' : ' <span class="badge warning">' + (venta ? 'valor conservado en Commodities' : sinContrato === n ? 'usa el precio del renglón' : sinContrato + ' con el precio del renglón') + '</span>') : '<span class="muted">—</span>';
      const id = esc(c.id);
      return '<tr' + (baja ? ' class="de-baja"' : '') + '><td class="ctr-nombre"><strong>' + esc(c.nombre) + '</strong>' + (baja ? ' <span class="badge inactive">De baja</span>' : '') + '</td>' +
        '<td>' + (c.contraparte ? esc(c.contraparte) : '<span class="muted">—</span>') + '</td>' +
        '<td>' + precio + '</td><td class="tabular ctr-vigencia">' + vig + '</td><td>' + badgeEstado(e) + '</td>' +
        '<td class="num">' + (formula ? esc(UI.usd(c.tc)) : '<span class="muted">—</span>') + '</td>' + flete +
        '<td class="ctr-terminos">' + terminos + '</td><td>' + uso + '</td>' +
        '<td class="acciones"><button type="button" class="btn small" data-accion="abrir" data-id="' + id + '">' + (edita() ? 'Editar' : 'Ver') + '</button>' +
        (baja ? '<button type="button" class="btn small" data-accion="alta" data-id="' + id + '" data-edita>Reactivar</button>'
          : '<button type="button" class="btn small" data-accion="baja" data-id="' + id + '" data-edita>Dar de baja</button>') +
        '<button type="button" class="btn small danger" data-accion="eliminar" data-id="' + id + '" data-edita>Eliminar</button></td></tr>';
    }).join('');
  }

  // ---------- Acciones de la tabla ----------

  const acciones = {
    lado(el) {
      if (vista.lado !== el.dataset.lado) return UI.ir('contratos', el.dataset.lado);
      return undefined;
    },
    'ver-todos'() { vista.filtro = 'todos'; return UI.refrescar(); },
    'cerrar-resultado'() { vista.resultado = null; pintarResultado(); },
    nuevo() { abrirModal(null, vista.lado); },
    abrir(el) {
      const c = porId(el.dataset.id);
      if (!c) { UI.aviso('Ese contrato ya no existe: quizá alguien más lo borró.', 'error'); return UI.refrescar(); }
      abrirModal(c, c.lado);
    },
    baja(el) { return UI.conBoton(el, () => darDeBaja(el.dataset.id)); },
    alta(el) { return UI.conBoton(el, () => reactivar(el.dataset.id)); },
    eliminar(el) { return UI.conBoton(el, () => eliminar(el.dataset.id)); },
    'usar-ultimos'() { vista.calc.precios = {}; vista.calc.fx = null; pintarEntradas(); }
  };

  async function darDeBaja(id) {
    const c = porId(id);
    if (!c) return;
    const cons = textoConservado(c, DB.estado);
    const si = await UI.confirmar('¿Dar de baja «' + c.nombre + '»? Deja de ofrecerse en las listas y en los proyectos nuevos; lo ya capturado lo conserva.' +
      (cons ? '\n\n' + cons : ''), { boton: 'Dar de baja' });
    if (!si) return;
    await DB.activar('contrato', id, false);
    UI.aviso('«' + c.nombre + '» quedó de baja.' + (cons ? ' ' + cons : ''), 'ok');
    await UI.refrescar();
  }

  async function reactivar(id) {
    const c = porId(id);
    if (!c) return;
    await DB.activar('contrato', id, true);
    const ahora = porId(id) || c;
    UI.aviso('«' + c.nombre + '» está activo otra vez.', 'ok');
    if (ahora.lado === LADOS.venta && usos(ahora, DB.estado).commodities.length) await recalcularLigados(ahora, 'reactivó');
    else await UI.refrescar();
  }

  // Lo que se sabe en uso no se intenta borrar: UI.quitarOBaja ofrece la baja (y también si la base dice que alguien
  // lo ligó entretanto).
  async function eliminar(id) {
    const c = porId(id);
    if (!c) return;
    const cambio = await UI.quitarOBaja('contrato', c, { enUso: textoUso(c, DB.estado) });
    // Si quedó de baja, se dice qué queda conservado.
    const ahora = porId(id);
    if (cambio && ahora && ahora.activo === false) {
      const cons = textoConservado(ahora, DB.estado);
      if (cons) UI.aviso(cons, 'info');
    }
  }

  // Tras guardar o reactivar un contrato de venta con ligados, la edge recalcula sus commodities con lo que hay en la
  // base. El contrato ya quedó guardado: si el recálculo no se confirma, se dice y se muestra lo que hay en la base.
  async function recalcularLigados(contrato, verbo) {
    const antes = new Map(usos(contrato, DB.estado).commodities.map(c => [c.id, c.valor]));
    const hecho = 'Se ' + verbo + ' «' + contrato.nombre + '»';
    vista.resultado = { tipo: 'info', texto: hecho + '. Recalculando el valor de ' + plural(antes.size, 'commodity ligado', 'commodities ligados') + '…' };
    if (enPantalla()) await UI.refrescar();
    // Lo que muestra la base ahora, comparado con lo de antes del recálculo.
    const comparar = omitidos => {
      const lineas = [];
      let cambiaron = 0, conservan = 0;
      for (const c of DB.estado.commodities.filter(x => antes.has(x.id))) {
        const previo = antes.get(c.id);
        const motivo = COM.motivoOmitido(omitidos, c.nombre);
        if (Number(previo) !== Number(c.valor)) { cambiaron++; lineas.push(c.nombre + ': ' + pesosKg(previo) + ' → ' + pesosKg(c.valor)); }
        else if (motivo) { conservan++; lineas.push(c.nombre + ' conserva ' + pesosKg(c.valor) + ': ' + motivo); }
        else lineas.push(c.nombre + ': sin cambio (' + pesosKg(c.valor) + ')');
      }
      return { lineas, cambiaron, conservan };
    };
    let r;
    try {
      r = await DB.actualizarPrecios('recalcular');
    } catch (e) {
      if (e.guardado) {
        // La edge recalculó y falló la recarga: la vista no muestra el resultado.
        vista.resultado = { tipo: 'warning', texto: hecho + ' y se recalcularon sus commodities ligados. ' + e.message };
      } else if (e.recargado) {
        const v = comparar(e.omitidos);
        vista.resultado = {
          tipo: 'danger',
          texto: hecho + ', pero no se pudo confirmar el recálculo de sus commodities ligados (' + e.message.replace(/\.$/, '') + '); se muestra lo que hay en la base. ' +
            'Se recalculan en la corrida diaria o con «Actualizar ahora» en Precios.',
          lineas: v.lineas
        };
      } else {
        vista.resultado = {
          tipo: 'danger',
          texto: hecho + ', pero no se pudo confirmar el recálculo de sus commodities ligados (' + e.message.replace(/\.$/, '') + ') ni volver a leer la base. ' +
            'Recarga la pantalla para ver lo que hay en ella.'
        };
      }
      UI.aviso('El contrato se guardó, pero el recálculo de sus commodities no se pudo confirmar.', 'error');
      if (e.sesionVencida) throw e;
      if (enPantalla()) await UI.refrescar();
      return;
    }
    const v = comparar(r && r.omitidos);
    vista.resultado = {
      tipo: v.conservan ? 'warning' : 'success',
      texto: hecho + ' y se recalcularon sus commodities ligados: ' + (v.cambiaron ? plural(v.cambiaron, 'cambió', 'cambiaron') : 'ninguno cambió') +
        (v.conservan ? ', ' + plural(v.conservan, 'conserva', 'conservan') + ' su valor' : '') + '.',
      lineas: v.lineas
    };
    UI.aviso('Commodities ligados recalculados.', 'ok');
    if (enPantalla()) await UI.refrescar();
  }
  const enPantalla = () => UI.actual().id === 'contratos';

  // ---------- Modal del contrato ----------

  const num = v => (v == null ? '' : String(v));
  const campoNum = (nombre, etiqueta, valor, extra) => '<div class="field"><label>' + etiqueta + '</label><input type="text" inputmode="decimal" class="num" name="' +
    esc(nombre) + '" value="' + esc(num(valor)) + '"' + (extra || '') + '></div>';

  function opcionesBenchmark(metal, actual) {
    const mm = CE.metal(metal);
    return (mm ? mm.benchmarks : []).map(b => '<option value="' + esc(b) + '"' + (b === actual ? ' selected' : '') + '>' + esc(nombreBenchmark(b)) + '</option>').join('');
  }

  function filaMetal(m) {
    const metal = m.metal;
    const mm = CE.metal(metal) || CE.METALES[0];
    const bench = mm.benchmarks.includes(m.benchmark) ? m.benchmark : mm.benchmarks[0];
    return '<div class="renglon ctr-renglon" data-fila="metales">' +
      '<div class="field"><label>Metal</label><select data-campo="metal">' +
      CE.METALES.map(x => '<option value="' + esc(x.key) + '"' + (x.key === mm.key ? ' selected' : '') + '>' + esc(x.nombre) + '</option>').join('') + '</select></div>' +
      '<div class="field"><label>Benchmark</label><select data-campo="benchmark">' + opcionesBenchmark(mm.key, bench) + '</select></div>' +
      '<div class="field"><label data-etiqueta="deduccion">Deducción (' + esc(unidadDeduccion(mm.key)) + ')</label><input type="text" inputmode="decimal" class="num" data-campo="deduccion" value="' +
      esc(num(m.deduccion == null ? '' : aPantalla(mm.key, m.deduccion))) + '"></div>' +
      '<div class="field"><label>Payable máx. (%)</label><input type="text" inputmode="decimal" class="num" data-campo="payable" value="' +
      esc(num(m.payablePct == null ? 100 : limpio(Number(m.payablePct) * 100))) + '"></div>' +
      '<div class="field"><label data-etiqueta="rc">RC (' + esc(unidadRc(mm.key)) + ')</label><input type="text" inputmode="decimal" class="num" data-campo="rc" value="' +
      esc(num(m.rc)) + '"></div>' +
      '<button type="button" class="btn small danger quitar" data-accion="quitar-fila" data-edita aria-label="Quitar este metal">✕</button></div>';
  }

  function filaPrecio(p) {
    const lista = (DB.estado.commodities || []).filter(c => c.tipo === 'ingreso' || c.id === p.commodityId);
    return '<div class="renglon ctr-renglon" data-fila="precios">' +
      '<div class="field ctr-ancho"><label>Commodity</label><select data-campo="commodityId">' + UI.opciones(lista, p.commodityId || null, { vacio: '— Elige un commodity —' }) + '</select></div>' +
      '<div class="field"><label>Precio</label><input type="text" inputmode="decimal" class="num" data-campo="precio" value="' + esc(num(p.precio)) + '"></div>' +
      '<div class="field"><label>Unidad</label><select data-campo="unidad">' +
      UNIDADES_LISTA.map(u => '<option value="' + esc(u.key) + '"' + (u.key === (p.unidad || 'mxn_kg') ? ' selected' : '') + '>' + esc(u.nombre) + '</option>').join('') + '</select></div>' +
      '<button type="button" class="btn small danger quitar" data-accion="quitar-fila" data-edita aria-label="Quitar este commodity">✕</button>' +
      '<div class="hint ctr-nota" data-nota hidden></div></div>';
  }

  // En una lista de venta, cada renglón cuyo commodity no está ligado a este contrato dice que no se le aplica.
  function pintarNotasLista(dlg, c) {
    for (const fila of dlg.querySelectorAll('[data-zona="precios"] > [data-fila]')) {
      const nota = fila.querySelector('[data-nota]');
      const id = fila.querySelector('[data-campo="commodityId"]').value;
      const x = id ? sinAplicar(c ? c.id : null, [{ commodityId: id }], DB.estado)[0] : null;
      nota.hidden = !x;
      nota.textContent = !x ? '' : x.ligadoA
        ? 'No se aplica: «' + x.nombre + '» usa el contrato «' + x.ligadoA + '». Para que use esta lista, cámbialo en Commodities.'
        : 'No se aplica todavía: «' + x.nombre + '» usa Precio manual. Al guardar se ofrece ligarlo a este contrato.';
    }
  }

  function textoCargo(dlg) {
    const leer = n => UI.leer(dlg.querySelector('[name="' + n + '"]'));
    const flete = leer('costoFlete'), empaque = leer('costoEmpaque'), cap = leer('capacidadCamion');
    if ([flete, empaque, cap].some(v => v != null && !Number.isFinite(v))) return 'Revisa flete, empaque y capacidad: deben ser números.';
    const costo = (flete || 0) + (empaque || 0);
    if (!costo) return 'Sin flete ni empaque: el contrato no cobra flete del contrato.';
    if (!(cap > 0)) return 'Con flete o empaque falta la capacidad del camión para repartir el flete del contrato.';
    return 'Flete del contrato: ' + UI.usd(costo / cap) + ' por tonelada (' + UI.usd(costo) + ' por camión ÷ ' + UI.num(cap, 3) + ' t).';
  }

  function textoUsos(c) {
    const u = usos(c, DB.estado);
    if (c.lado === LADOS.venta) {
      if (!u.commodities.length) return 'Ningún commodity está ligado a este contrato.';
      let t = 'Ligado a ' + plural(u.commodities.length, 'commodity', 'commodities') + ': ' + u.commodities.map(x => x.nombre + ' (' + pesosKg(x.valor) + ')').join(', ') + '.';
      if (c.tipoPrecio === 'fijo') {
        const fuera = u.commodities.filter(x => !(c.precios || []).some(p => p.commodityId === x.id));
        if (fuera.length) t += ' No están en la lista: ' + fuera.map(x => x.nombre).join(', ') + ' (conservan su valor).';
      }
      return t;
    }
    if (!u.renglones.length) return 'Ningún renglón de proyecto compra con este contrato.';
    return 'Lo usan ' + plural(u.renglones.length, 'renglón', 'renglones') + ' de proyecto: ' + u.proyectos.map(p => p.nombre + (p.renglones > 1 ? ' (' + p.renglones + ')' : '')).join(', ') + '.';
  }

  function abrirModal(c, lado) {
    const nuevo = !c;
    const venta = lado === LADOS.venta;
    const x = c || { lado, tipoPrecio: 'formula', desde: hoy(), metales: [], precios: [] };
    const formula = x.tipoPrecio !== 'fijo';
    const titulo = (nuevo ? 'Nuevo contrato de ' : edita() ? 'Editar contrato de ' : 'Contrato de ') + ladoTitulo(lado);
    const metales = (x.metales || []).length ? x.metales : [{ metal: 'cu', benchmark: 'lme' }];
    const cuerpo =
      (c && c.activo === false ? '<div class="alert warning">Este contrato está de baja: no se ofrece al ligar commodities ni renglones. Reactívalo desde la tabla.</div>' : '') +
      '<div class="field"><label>Nombre</label><input type="text" name="nombre" maxlength="200" value="' + esc(x.nombre || '') + '" placeholder="Ej. Cobre — fundidora"></div>' +
      '<div class="field"><label>' + (venta ? 'Comprador' : 'Proveedor') + ' (contraparte)</label><input type="text" name="contraparte" maxlength="200" value="' + esc(x.contraparte || '') + '"></div>' +
      '<div class="row"><div class="field"><label>Vigente desde</label><input type="date" name="desde" min="' + FECHA_MIN + '" max="' + FECHA_MAX + '" value="' + esc(x.desde ? String(x.desde).slice(0, 10) : '') + '"></div>' +
      '<div class="field"><label>Hasta</label><input type="date" name="hasta" min="' + FECHA_MIN + '" max="' + FECHA_MAX + '" value="' + esc(x.hasta ? String(x.hasta).slice(0, 10) : '') + '"><div class="hint">Vacío: sin fin.</div></div></div>' +
      '<div class="field"><label>Tipo de precio</label><select name="tipoPrecio">' +
      '<option value="formula"' + (formula ? ' selected' : '') + '>Fórmula de metales (benchmarks)</option>' +
      '<option value="fijo"' + (formula ? '' : ' selected') + '>Lista de precios por commodity</option></select></div>' +
      '<div data-seccion="formula"' + (formula ? '' : ' hidden') + '>' +
      '<div class="row">' + campoNum('tc', 'Treatment Charge (USD/t seca)', x.tc ? x.tc : '') + '</div>' +
      '<h4>Metales pagables</h4><div data-zona="metales">' + metales.map(filaMetal).join('') + '</div>' +
      '<button type="button" class="btn small" data-accion="agregar-metal" data-edita>+ Agregar metal</button>' +
      '<p class="hint">Deducción en puntos % para metales base y en g/t para oro, plata y paladio. RC en USD/lb (base) o USD/ozt (preciosos). Vacío es 0.</p></div>' +
      '<div data-seccion="fijo"' + (formula ? ' hidden' : '') + '>' +
      '<h4>Lista de precios</h4><div data-zona="precios">' + (x.precios || []).map(filaPrecio).join('') + '</div>' +
      '<p class="hint" data-zona="lista-vacia"' + ((x.precios || []).length ? ' hidden' : '') + '>Agrega cada commodity con su precio.</p>' +
      (venta ? '<p class="hint">La lista se aplica a los commodities ligados a este contrato en Commodities: el precio de venta de un proyecto sale del contrato de su commodity.</p>' : '') +
      '<button type="button" class="btn small" data-accion="agregar-precio" data-edita>+ Agregar commodity</button>' +
      '<p class="hint">Un precio en USD/t se convierte a MXN/kg con el tipo de cambio vigente del día en que se valúa. En una lista no hay Treatment Charge.</p></div>' +
      (venta
        ? '<h4 style="margin-top:16px">Flete del contrato</h4><div class="row">' +
          campoNum('costoFlete', 'Flete (USD/camión)', x.costoFlete ? x.costoFlete : '') +
          campoNum('costoEmpaque', 'Empaque (USD/camión)', x.costoEmpaque ? x.costoEmpaque : '') +
          campoNum('capacidadCamion', 'Capacidad (t/camión)', x.capacidadCamion) + '</div>' +
          '<div class="info-box" data-zona="cargo" aria-live="polite"></div>' +
          '<p class="hint">El flete del contrato solo se cobra en los renglones de consolidación y exportación; en venta directa no aplica. Con flete o empaque, la capacidad es obligatoria.</p>'
        : '') +
      '<div class="field"><label>Notas</label><textarea name="notas" maxlength="2000">' + esc(x.notas || '') + '</textarea></div>' +
      (c ? '<div class="info-box"><div class="ib-title">En uso</div>' + esc(textoUsos(c)) + '</div>' : '');

    const dlg = UI.modal({
      titulo, cuerpo: '<div class="ctr-modal">' + cuerpo + '</div>', ancho: 820,
      textoGuardar: nuevo ? 'Crear contrato' : 'Guardar',
      guardar: d => guardar(d, c, lado)
    });
    if (venta) { pintarCargo(dlg); pintarNotasLista(dlg, c); }
    UI.acciones(dlg, {
      'agregar-metal'() {
        const usados = new Set([...dlg.querySelectorAll('[data-fila="metales"] [data-campo="metal"]')].map(s => s.value));
        const libre = CE.METALES.find(m => !usados.has(m.key)) || CE.METALES[0];
        agregar(dlg, 'metales', filaMetal({ metal: libre.key, benchmark: libre.benchmarks[0] }));
      },
      'agregar-precio'() {
        agregar(dlg, 'precios', filaPrecio({ unidad: 'mxn_kg' }));
        if (venta) pintarNotasLista(dlg, c);
        dlg.querySelector('[data-zona="lista-vacia"]').hidden = true;
      },
      'quitar-fila'(el) {
        const fila = el.closest('[data-fila]');
        const zonaLista = fila.parentElement;
        fila.remove();
        dlg.dispatchEvent(new Event('change'));   // cuenta como cambio sin guardar
        const foco = zonaLista.querySelector('[data-fila]:last-child select') || dlg.querySelector('[data-accion="agregar-' + (fila.dataset.fila === 'metales' ? 'metal' : 'precio') + '"]');
        if (foco) foco.focus();
        if (fila.dataset.fila === 'precios' && !zonaLista.children.length) dlg.querySelector('[data-zona="lista-vacia"]').hidden = false;
      }
    });
    dlg.addEventListener('change', ev => {
      const t = ev.target;
      if (t.name === 'tipoPrecio') {
        const f = t.value === 'formula';
        dlg.querySelector('[data-seccion="formula"]').hidden = !f;
        dlg.querySelector('[data-seccion="fijo"]').hidden = f;
      } else if (t.dataset && t.dataset.campo === 'metal') {
        const fila = t.closest('[data-fila]');
        fila.querySelector('[data-campo="benchmark"]').innerHTML = opcionesBenchmark(t.value, null);
        fila.querySelector('[data-etiqueta="deduccion"]').textContent = 'Deducción (' + unidadDeduccion(t.value) + ')';
        fila.querySelector('[data-etiqueta="rc"]').textContent = 'RC (' + unidadRc(t.value) + ')';
      } else if (venta && t.dataset && t.dataset.campo === 'commodityId') {
        pintarNotasLista(dlg, c);
      }
    });
    if (venta) dlg.addEventListener('input', ev => { if (/^(costoFlete|costoEmpaque|capacidadCamion)$/.test(ev.target.name || '')) pintarCargo(dlg); });
  }

  function agregar(dlg, lista, html) {
    const z = dlg.querySelector('[data-zona="' + lista + '"]');
    z.insertAdjacentHTML('beforeend', html);
    const fila = z.lastElementChild;
    dlg.dispatchEvent(new Event('change'));
    const foco = fila.querySelector('select');
    if (foco) foco.focus();
  }

  function pintarCargo(dlg) {
    const z = dlg.querySelector('[data-zona="cargo"]');
    if (z) z.textContent = textoCargo(dlg);
  }

  function leerForm(dlg, c, lado) {
    const v = n => dlg.querySelector('[name="' + n + '"]');
    const n = name => { const el = v(name); return el ? UI.leer(el) : null; };
    const filas = lista => [...dlg.querySelectorAll('[data-zona="' + lista + '"] > [data-fila]')];
    const campo = (fila, k) => fila.querySelector('[data-campo="' + k + '"]');
    return {
      id: c ? c.id : null, lado, activo: c ? c.activo !== false : true,
      nombre: v('nombre').value, contraparte: v('contraparte').value, desde: v('desde').value, hasta: v('hasta').value,
      tipoPrecio: v('tipoPrecio').value, tc: n('tc'), costoFlete: n('costoFlete'), costoEmpaque: n('costoEmpaque'),
      capacidadCamion: n('capacidadCamion'), notas: v('notas').value,
      metales: filas('metales').map(f => ({
        metal: campo(f, 'metal').value, benchmark: campo(f, 'benchmark').value,
        deduccion: UI.leer(campo(f, 'deduccion')), payable: UI.leer(campo(f, 'payable')), rc: UI.leer(campo(f, 'rc'))
      })),
      precios: filas('precios').map(f => ({ commodityId: campo(f, 'commodityId').value, precio: UI.leer(campo(f, 'precio')), unidad: campo(f, 'unidad').value }))
    };
  }

  // El control que señala `foco` de validar(): [name o acción] o [lista, índice, campo].
  function campoDeFoco(dlg, foco) {
    if (!foco || !foco.length) return null;
    if (foco.length === 1) return dlg.querySelector('[name="' + foco[0] + '"]') || dlg.querySelector('[data-accion="' + foco[0] + '"]');
    const fila = dlg.querySelectorAll('[data-zona="' + foco[0] + '"] > [data-fila]')[foco[1]];
    return fila ? fila.querySelector('[data-campo="' + foco[2] + '"]') : null;
  }

  // Ofrece ligar a un contrato de venta por lista los commodities de su lista que usan Precio manual: sin ligarlos, la
  // lista no se les aplica. Los ligados a otro contrato no se tocan (cambiarían precios en uso): su renglón lo dice.
  async function ofrecerLigar(contratoId, nombre, precios) {
    const sin = sinAplicar(contratoId, precios, DB.estado).filter(x => !x.ligadoA)
      .map(x => DB.estado.commodities.find(k => k.id === x.commodityId))
      .filter(k => k && k.tipo === 'ingreso' && k.activo !== false);
    if (!sin.length) return;
    const si = await UI.confirmar(textoOfrecerLigar(sin.map(k => k.nombre), nombre), { boton: 'Ligar' });
    if (!si) return;
    for (const k of sin) {
      try {
        await DB.guardar('commodity', { id: k.id, contratoVentaId: contratoId });
      } catch (e) {
        if (e.guardado) continue;   // quedó ligado; la recarga del recálculo trae la vista
        UI.aviso('No se pudo ligar «' + k.nombre + '»: ' + e.message, 'error');
        if (e.sesionVencida) throw e;
        return;
      }
    }
  }

  async function guardar(dlg, c, lado) {
    if (c && !porId(c.id)) throw new Error('Este contrato ya no existe: alguien más lo borró. Cierra y recarga la pantalla.');
    const r = validar(leerForm(dlg, c, lado), { contratos: contratos(), commodities: DB.estado.commodities });
    if (r.error) throw UI.invalido(r.error, campoDeFoco(dlg, r.foco));
    const venta = lado === LADOS.venta;
    let id;
    try {
      id = await DB.guardar('contrato', r.contrato);
    } catch (e) {
      // Se guardó y falló la recarga: el modal se cierra y avisa; los ligados se recalculan igual (eso vuelve a cargar).
      if (e.guardado && venta) Promise.resolve().then(() => recalcularLigados(Object.assign({ id: e.id }, r.contrato), c ? 'guardó' : 'creó')).catch(avisar);
      throw e;
    }
    if (venta && r.contrato.tipoPrecio === 'fijo') await ofrecerLigar(id, r.contrato.nombre, r.contrato.precios);
    const guardado = porId(id) || Object.assign({ id }, r.contrato);
    // Un contrato que el filtro esconde (por iniciar, vencido) no desaparece al guardarlo.
    if (!filtro(vista.filtro).pasa(estadoDe(guardado, hoy()).estado)) vista.filtro = 'todos';
    const ligados = venta ? usos(guardado, DB.estado).commodities.length : 0;
    // Después de que el modal se cierre: el repintado y el recálculo no lo detienen.
    Promise.resolve().then(() => {
      if (ligados) return recalcularLigados(guardado, c ? 'guardó' : 'creó');
      UI.aviso('Se ' + (c ? 'guardó' : 'creó') + ' «' + guardado.nombre + '».', 'ok');
      return enPantalla() ? UI.refrescar() : undefined;
    }).catch(avisar);
    return true;
  }
  // Un error fuera de un botón o de un modal: se avisa; lo inesperado, además, a la consola.
  function avisar(e) {
    if (!(e && (e.traducido || e.validacion))) console.error(e);
    UI.aviso(e && e.message ? e.message : String(e), 'error');
  }

  // ---------- Calculadora de liquidación ----------

  const preciosHoy = () => global.ProyectoEngine.preciosAl(DB.estado.benchmarks, hoy());

  function guardarCalc(el) {
    const k = el.dataset.calc;
    if (k === 'ton') vista.calc.ton = el.value;
    else if (k === 'fx') vista.calc.fx = el.value;
    else if (k === 'ley') vista.calc.leyes[el.dataset.metal] = el.value;
    else if (k === 'precio') vista.calc.precios[el.dataset.clave] = el.value;
  }

  function opcionesCalc(actual) {
    const grupo = (lado, etiqueta) => {
      const lista = contratos().filter(c => c.lado === lado);
      if (!lista.length) return '';
      return '<optgroup label="' + esc(etiqueta) + '">' + UI.opciones(lista, actual || null, { nombre: c => c.nombre + (c.tipoPrecio === 'fijo' ? ' (lista de precios)' : '') }) + '</optgroup>';
    };
    return '<option value="">— Elige un contrato —</option>' + grupo(LADOS.venta, 'Venta') + grupo(LADOS.compra, 'Compra');
  }

  function pintarCalculadora() {
    const z = zona('calc');
    if (!z) return;
    if (vista.calc.id && !porId(vista.calc.id)) vista.calc.id = '';
    z.innerHTML = '<h3>Calculadora de liquidación</h3>' +
      '<p class="muted">Simula lo que paga un contrato por tonelada de material. Los precios vienen de los últimos benchmarks y se pueden cambiar para simular; no se guarda nada.</p>' +
      '<div class="row"><div class="field" style="max-width:420px"><label for="ctr-calc">Contrato</label><select id="ctr-calc" data-calc="contrato">' + opcionesCalc(vista.calc.id) + '</select></div></div>' +
      '<div data-zona="calc-entradas"></div><div data-zona="calc-resultado" aria-live="polite"></div>';
    pintarEntradas();
  }

  // Las entradas del contrato elegido (ensayes, precios, tipo de cambio y toneladas) y su resultado.
  function pintarEntradas() {
    const z = zona('calc-entradas');
    if (!z) return;
    const c = porId(vista.calc.id);
    const precios = preciosHoy();
    const h = hoy();
    let entradas = '';
    if (c && c.tipoPrecio === 'formula' && (c.metales || []).length) {
      const fxUlt = precios['usdmxn:fx'];
      entradas = '<div class="row">' + (c.metales || []).map(mc => {
        const k = PE.campoKey(mc.metal, mc.benchmark);
        const ult = precios[k];
        const valor = Object.hasOwn(vista.calc.precios, k) ? vista.calc.precios[k] : ult ? String(ult.precio) : '';
        const ley = Object.hasOwn(vista.calc.leyes, mc.metal) ? vista.calc.leyes[mc.metal] : '';
        return '<div class="field"><label>' + esc(nombreMetal(mc.metal)) + ': ensaye (' + esc(unidadLey(mc.metal)) + ')</label>' +
          '<input type="text" inputmode="decimal" class="num" data-calc="ley" data-metal="' + esc(mc.metal) + '" value="' + esc(ley) + '"></div>' +
          '<div class="field"><label>Precio ' + esc(PE.nombreCampo(k)) + ' (' + esc(UI.unidad(PE.unidadDe(k))) + ')</label>' +
          '<input type="text" inputmode="decimal" class="num" data-calc="precio" data-clave="' + esc(k) + '" value="' + esc(valor) + '">' +
          '<div class="hint">' + esc(datoDe(ult, h)) + '</div></div>';
      }).join('') + '</div>' +
        '<div class="row"><div class="field"><label>Tipo de cambio (MXN/USD)</label><input type="text" inputmode="decimal" class="num" data-calc="fx" value="' +
        esc(vista.calc.fx != null ? vista.calc.fx : fxUlt ? String(fxUlt.precio) : '') + '"><div class="hint">' + esc(datoDe(fxUlt, h)) + '</div></div>' +
        '<div class="field"><label>Toneladas (secas)</label><input type="text" inputmode="decimal" class="num" data-calc="ton" value="' + esc(vista.calc.ton) + '"></div>' +
        '<div class="field ctr-boton-campo"><button type="button" class="btn small" data-accion="usar-ultimos">Usar los últimos precios</button></div></div>';
    }
    z.innerHTML = entradas;
    pintarLiquidacion();
  }

  function datoDe(ult, h) {
    if (!ult) return 'Sin dato: captúralo en Precios o escribe uno para simular.';
    return 'Dato del ' + FE.dia(ult.fecha) + (PE.datoVigente(ult.fecha, h) ? '' : ': tiene más de ' + PE.MAX_DIAS_VIGENCIA + ' días, la valuación diaria no lo usa');
  }

  function pintarLiquidacion() {
    const z = zona('calc-resultado');
    if (!z) return;
    const c = porId(vista.calc.id);
    if (!c) { z.innerHTML = '<div class="vacio">Elige un contrato para simular su liquidación o ver su lista de precios en MXN/kg.</div>'; return; }
    if (c.tipoPrecio === 'fijo') { z.innerHTML = htmlLista(c); return; }
    const leerEl = sel => { const el = raiz.querySelector(sel); return el ? UI.leer(el) : null; };
    const leyes = {}, precios = {};
    for (const el of raiz.querySelectorAll('[data-calc="ley"]')) leyes[el.dataset.metal] = UI.leer(el);
    for (const el of raiz.querySelectorAll('[data-calc="precio"]')) precios[el.dataset.clave] = UI.leer(el);
    const r = liquidar(c, { leyes, precios, fx: leerEl('[data-calc="fx"]'), ton: leerEl('[data-calc="ton"]') });
    if (!(c.metales || []).length) { z.innerHTML = '<div class="alert warning">Este contrato no tiene metales pagables: captúralos en el contrato.</div>'; return; }
    let html = r.errores.length ? '<div class="alert danger" role="alert"><ul>' + r.errores.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>' : '';
    html += '<div style="overflow-x:auto"><table class="compacta"><thead><tr><th>Metal</th><th class="num">Pagable</th><th class="num">Valor bruto</th><th class="num">RC</th><th class="num">Neto (USD/t)</th></tr></thead><tbody>' +
      r.detalle.map(d => '<tr><td>' + esc(nombreMetal(d.metal) + ' · ' + nombreBenchmark(d.benchmark)) + '</td>' +
        '<td class="num">' + esc(esBase(d.metal) ? UI.num(d.payable * 100, 4) + ' %' : UI.num(d.payable, 4) + ' g/t') + '</td>' +
        '<td class="num">' + (d.valorBruto == null ? '<span class="badge warning">sin precio</span>' : esc(UI.usd(d.valorBruto))) + '</td>' +
        '<td class="num">' + (d.cargoRc ? '−' + esc(UI.usd(d.cargoRc)) : '<span class="muted">—</span>') + '</td>' +
        '<td class="num">' + esc(UI.usd(d.neto)) + '</td></tr>').join('') +
      '<tr><td colspan="4">Treatment Charge</td><td class="num">' + (r.tc ? '−' + esc(UI.usd(r.tc)) : '<span class="muted">—</span>') + '</td></tr>' +
      (c.lado === LADOS.venta ? '<tr><td colspan="4">Flete del contrato (flete + empaque ÷ capacidad)</td><td class="num">' +
        (r.cargoLogistico == null ? '<span class="badge warning">sin capacidad del camión</span>' : r.cargoLogistico ? '−' + esc(UI.usd(r.cargoLogistico)) : '<span class="muted">—</span>') + '</td></tr>' : '') +
      '<tr class="total"><td colspan="4">Total por tonelada seca</td><td class="num">' + esc(UI.usd(r.totalUsdTon)) + '</td></tr></tbody></table></div>';
    if (r.totalUsdTon == null) {
      html += '<div class="alert warning" style="margin-top:12px">' + (r.cargoLogistico == null
        ? 'El contrato tiene flete o empaque sin capacidad del camión: captúrala en el contrato.'
        : 'Falta el precio de al menos un metal con contenido: escríbelo arriba o captúralo en Precios.') + '</div>';
    } else {
      const lote = r.ton != null && r.ton > 0;
      html += '<div class="metric-grid" style="margin-top:12px">' +
        '<div class="metric"><div class="label">Total</div><div class="value">' + esc(UI.usd(r.totalUsdTon)) + '</div><div class="sub">USD por tonelada seca</div></div>' +
        '<div class="metric"><div class="label">En pesos</div><div class="value">' + (r.mxnKg == null ? '—' : esc(UI.mxn(r.mxnKg))) + '</div><div class="sub">' +
        (r.mxnKg == null ? 'sin tipo de cambio' : 'MXN/kg a ' + esc(UI.num(r.fx, 4)) + ' MXN/USD') + '</div></div>' +
        (c.lado === LADOS.venta && r.cargoLogistico ? '<div class="metric"><div class="label">Sin flete del contrato</div><div class="value">' + esc(r.mxnKgSinLogistica == null ? UI.usd(r.sinLogistica) : UI.mxn(r.mxnKgSinLogistica)) +
          '</div><div class="sub">' + (r.mxnKgSinLogistica == null ? 'USD/t' : 'MXN/kg') + ': en venta directa no se cobra</div></div>' : '') +
        (lote ? '<div class="metric"><div class="label">Lote de ' + esc(UI.num(r.ton, 3)) + ' t</div><div class="value">' + esc(UI.usd(r.loteUsd)) + '</div><div class="sub">' +
          (r.loteMxn == null ? 'sin tipo de cambio' : esc(UI.mxn(r.loteMxn)) + ' MXN') + '</div></div>' : '') +
        '</div>';
      if (r.totalUsdTon < 0) html += '<div class="alert warning">La liquidación da negativa: el TC y el flete del contrato superan lo pagable. Un commodity ligado no tomaría este valor.</div>';
    }
    z.innerHTML = html;
  }

  function htmlLista(c) {
    const precios = preciosHoy();
    const h = hoy();
    const fx = fxVigente(precios, h);
    const ult = precios['usdmxn:fx'];
    const filas = listaEnMxn(c, DB.estado.commodities, fx);
    if (!filas.length) return '<div class="alert warning">Este contrato no tiene precios en su lista: captúralos en el contrato.</div>';
    const usd = filas.some(f => f.unidad === 'usd_t');
    return (usd ? '<p class="hint">' + (fx != null ? 'Tipo de cambio vigente: ' + esc(UI.num(fx, 4)) + ' MXN/USD (dato del ' + esc(FE.dia(ult.fecha)) + ').'
      : 'Sin tipo de cambio vigente (de ' + PE.MAX_DIAS_VIGENCIA + ' días o menos): los precios en USD/t no se pueden pasar a MXN/kg; captúralo en Precios.') + '</p>' : '') +
      '<div style="overflow-x:auto"><table class="compacta"><thead><tr><th>Commodity</th><th class="num">Precio de lista</th><th class="num">MXN/kg</th></tr></thead><tbody>' +
      filas.map(f => '<tr' + (f.activo ? '' : ' class="de-baja"') + '><td>' + esc(f.nombre) + (f.activo ? '' : ' <span class="badge inactive">De baja</span>') + '</td>' +
        '<td class="num">' + esc(UI.cotizacion(f.precio, f.unidad)) + '</td>' +
        '<td class="num">' + (f.mxnKg == null ? '<span class="badge warning">sin tipo de cambio</span>' : esc(UI.mxn(f.mxnKg, 4))) + '</td></tr>').join('') +
      '</tbody></table></div>';
  }

  UI.registrar({ id: 'contratos', titulo: 'Contratos', orden: 30, render });
})(typeof window !== 'undefined' ? window : globalThis);
