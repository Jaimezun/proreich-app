// Pantalla «proyectos» (docs/diseno.md §5), la de inicio: sin parámetro, la lista con el caso de cada proyecto; con el
// id (o «nuevo»), el editor: datos, materiales, personal, otros y el resumen en vivo sobre lo capturado sin guardar.
// La parte pura (el borrador, su validación, la copia y los indicadores) se exporta para tests/ui-proyectos.test.js.
(function (global) {
  'use strict';
  const enNode = typeof module !== 'undefined' && module.exports;
  const PY = enNode ? require('./proyecto-engine.js') : global.ProyectoEngine;
  const PE = enNode ? require('./precios-engine.js') : global.PreciosEngine;
  const FE = enNode ? require('./fechas-engine.js') : global.FechasEngine;
  const UI = enNode ? require('./ui-base.js') : global.UI;

  // ── Parte pura ────────────────────────────────────────────────────────────

  const ESTADOS = [
    ['borrador', 'Borrador', 'neutral'], ['presentado', 'Presentado', 'info'],
    ['ganado', 'Ganado', 'success'], ['perdido', 'Perdido', 'danger']
  ];
  const MODALIDADES = [['directa', 'Venta directa'], ['consolidacion', 'Consolidación'], ['exportacion', 'Exportación']];
  const estadoDe = v => ESTADOS.find(x => x[0] === v) || [v, v || 'Sin estado', 'neutral'];

  const esNum = v => typeof v === 'number' && Number.isFinite(v);
  const vacio = v => v == null || v === '';
  const pad = n => String(n).padStart(2, '0');

  // Un número capturado, leído con UI.leer (vacío da null). Lo que no es número se queda como el texto escrito: el
  // engine lo marca como faltante mostrando lo que se escribió y validar() no deja guardarlo.
  function capturado(texto) {
    const n = UI.leer(texto == null ? '' : String(texto));
    return Number.isNaN(n) ? String(texto).trim() : n;
  }

  // La fecha local del navegador en AAAA-MM-DD.
  function hoyLocal(d) {
    const f = d || new Date();
    return f.getFullYear() + '-' + pad(f.getMonth() + 1) + '-' + pad(f.getDate());
  }

  let serie = 0;
  const nuevaClave = () => 'n' + (++serie);
  const val = v => (v === undefined ? null : v);
  const ordenados = lista => (lista || []).filter(Boolean).map((x, i) => ({ x, i }))
    .sort((a, b) => (a.x.orden ?? 0) - (b.x.orden ?? 0) || a.i - b.i).map(r => r.x);

  function materialVacio() {
    return {
      _k: nuevaClave(), id: null, commodityId: null, toneladasMes: null, compraModo: 'fijo', precioCompra: null,
      contratoCompraId: null, precioVenta: null, modalidad: 'directa', puntoVentaId: null, tipoTransporteId: null,
      toneladasViaje: null, costoViaje: null
    };
  }
  const personalVacio = () => ({ _k: nuevaClave(), tipoOperadorId: null, cantidad: null });
  const otroVacio = () => ({ _k: nuevaClave(), id: null, concepto: '', tipo: 'egreso', montoMensual: null });

  // El proyecto guardado (o null para uno nuevo) → el borrador que edita la pantalla. Cada renglón lleva `_k`, su
  // llave en la pantalla: el id guardado o una nueva.
  function borrador(p) {
    const b = p || {};
    return {
      id: b.id || null,
      // La versión que se leyó: al guardar, la base la exige igual a la guardada (docs/diseno.md §2.2).
      actualizadoEn: b.id ? b.actualizadoEn || null : null,
      nombre: b.nombre || '',
      fabricaId: b.fabricaId || null,
      estado: b.estado || 'borrador',
      fechaInicio: b.fechaInicio || null,
      meses: b.meses == null ? 12 : b.meses,
      redondearViajes: b.redondearViajes !== false,
      preciosAl: b.preciosAl || null,
      notas: b.notas || '',
      materiales: ordenados(b.materiales).map(m => {
        const contrato = m.compraModo === 'contrato';
        return Object.assign(materialVacio(), {
          _k: m.id || nuevaClave(), id: m.id || null, commodityId: m.commodityId || null,
          toneladasMes: val(m.toneladasMes), compraModo: contrato ? 'contrato' : 'fijo',
          // La base guarda 0 cuando no hay precio de compra; con contrato, ese 0 es «sin precio de respaldo».
          precioCompra: contrato && Number(m.precioCompra) === 0 ? null : val(m.precioCompra),
          contratoCompraId: contrato ? m.contratoCompraId || null : null,
          precioVenta: val(m.precioVenta), modalidad: m.modalidad || 'directa',
          puntoVentaId: m.puntoVentaId || null, tipoTransporteId: m.tipoTransporteId || null,
          toneladasViaje: val(m.toneladasViaje), costoViaje: val(m.costoViaje)
        });
      }),
      personal: (b.personal || []).filter(Boolean).map(x => Object.assign(personalVacio(), {
        tipoOperadorId: x.tipoOperadorId || null, cantidad: val(x.cantidad)
      })),
      otros: ordenados(b.otros).map(o => Object.assign(otroVacio(), {
        _k: o.id || nuevaClave(), id: o.id || null, concepto: o.concepto || '', tipo: o.tipo || 'egreso',
        montoMensual: val(o.montoMensual)
      }))
    };
  }

  // El borrador como lo lee ProyectoEngine.caso: el id de cada material es su `_k` (así los avisos se ligan al renglón
  // aunque aún no esté guardado) y el orden, su posición. Un renglón de personal sin tipo elegido no entra: validar()
  // lo pide, y el engine lo reportaría como «ya no existe».
  function paraEngine(b) {
    return {
      id: b.id, nombre: b.nombre, fabricaId: b.fabricaId, estado: b.estado, fechaInicio: b.fechaInicio, meses: b.meses,
      redondearViajes: b.redondearViajes, preciosAl: b.preciosAl, notas: b.notas,
      materiales: b.materiales.map((m, i) => Object.assign({}, m, { id: m._k, orden: i })),
      personal: b.personal.filter(x => !vacio(x.tipoOperadorId)),
      otros: b.otros.map((o, i) => Object.assign({}, o, { orden: i }))
    };
  }

  const tipoDe = (estado, commodityId) => {
    const c = ((estado && estado.commodities) || []).find(x => x.id === commodityId);
    return c ? c.tipo : null;
  };

  // El borrador → lo que recibe DB.guardar('proyecto', …), con las tres listas completas. Un material de disposición
  // no lleva contrato de compra ni modalidad, y uno de precio fijo no lleva contrato. Al actualizar lleva la versión
  // que se leyó (actualizadoEn, el texto de la base tal cual); un alta no la lleva.
  function carga(b, estado) {
    return {
      id: b.id || null,
      actualizadoEn: b.id ? b.actualizadoEn || null : undefined,
      nombre: String(b.nombre || '').trim(),
      fabricaId: b.fabricaId || null,
      estado: b.estado,
      fechaInicio: b.fechaInicio || null,
      meses: b.meses,
      redondearViajes: !!b.redondearViajes,
      preciosAl: b.preciosAl || null,
      notas: String(b.notas || '').trim() || null,
      materiales: b.materiales.map(m => {
        const disp = tipoDe(estado, m.commodityId) === 'disposicion';
        const contrato = !disp && m.compraModo === 'contrato';
        return {
          id: m.id || null, commodityId: m.commodityId || null, toneladasMes: m.toneladasMes,
          compraModo: contrato ? 'contrato' : 'fijo', precioCompra: m.precioCompra,
          contratoCompraId: contrato ? m.contratoCompraId || null : null, precioVenta: m.precioVenta,
          modalidad: disp ? 'directa' : m.modalidad || 'directa', puntoVentaId: m.puntoVentaId || null,
          tipoTransporteId: m.tipoTransporteId || null, toneladasViaje: m.toneladasViaje, costoViaje: m.costoViaje
        };
      }),
      personal: b.personal.map(x => ({ tipoOperadorId: x.tipoOperadorId || null, cantidad: x.cantidad })),
      otros: b.otros.map(o => ({
        id: o.id || null, concepto: String(o.concepto || '').trim(), tipo: o.tipo, montoMensual: o.montoMensual
      }))
    };
  }
  // Huella para saber si hay cambios sin guardar: deshacer a mano lo cambiado deja el editor limpio. La versión no
  // cuenta: no es algo que se capture.
  const firma = (b, estado) => JSON.stringify(Object.assign(carga(b, estado), { actualizadoEn: undefined }));

  // Lo que impide guardar, con qué corregir. ref dice dónde está el campo: { zona: 'p' | 'm' | 'per' | 'otro', k, campo }.
  // Un caso incompleto (sin tarifa, sin precio de un benchmark) sí se guarda: lo dice el resumen.
  function validar(b, estado, hoy) {
    const e = estado || {};
    const errs = [];
    const err = (texto, ref) => errs.push({ texto, ref });
    const desde0 = v => esNum(v) && v >= 0;

    const nombre = String(b.nombre || '').trim();
    if (!nombre) err('Escribe el nombre del proyecto.', { zona: 'p', campo: 'nombre' });
    else if (UI.nombreRepetido(e.proyectos, nombre, b.id)) {
      err('Ya hay un proyecto llamado «' + nombre + '»: usa otro nombre.', { zona: 'p', campo: 'nombre' });
    }
    if (vacio(b.fabricaId)) err('Elige la fábrica del proyecto.', { zona: 'p', campo: 'fabricaId' });
    else if (!(e.fabricas || []).some(f => f.id === b.fabricaId)) err('La fábrica elegida ya no existe: elige otra.', { zona: 'p', campo: 'fabricaId' });
    if (!ESTADOS.some(x => x[0] === b.estado)) err('Elige el estado del proyecto.', { zona: 'p', campo: 'estado' });
    if (b.meses == null) err('Escribe los meses de contrato (de 1 a 120).', { zona: 'p', campo: 'meses' });
    else if (!esNum(b.meses) || !Number.isInteger(b.meses) || b.meses < 1 || b.meses > 120) {
      err('Los meses de contrato deben ser un número entero de 1 a 120.', { zona: 'p', campo: 'meses' });
    }
    if (b.fechaInicio && !PE.fechaReal(b.fechaInicio)) err('La fecha de inicio no es una fecha válida.', { zona: 'p', campo: 'fechaInicio' });
    if (b.preciosAl) {
      if (!PE.fechaReal(b.preciosAl)) err('«Precios al» no es una fecha válida.', { zona: 'p', campo: 'preciosAl' });
      else if (hoy && b.preciosAl > hoy) {
        err('«Precios al» no puede ser posterior a hoy: no hay benchmarks del futuro. Déjala vacía para usar los de hoy.', { zona: 'p', campo: 'preciosAl' });
      }
    }

    const coms = new Map((e.commodities || []).map(c => [c.id, c]));
    b.materiales.forEach((m, i) => {
      const c = coms.get(m.commodityId) || null;
      const quien = 'Material ' + (i + 1) + (c ? ' (' + c.nombre + ')' : '') + ': ';
      const ref = campo => ({ zona: 'm', k: m._k, campo });
      if (vacio(m.commodityId)) err(quien + 'elige el commodity.', ref('commodityId'));
      else if (!c) err(quien + 'su commodity ya no existe; elige otro.', ref('commodityId'));
      if (m.toneladasMes == null) err(quien + 'escribe las toneladas al mes.', ref('toneladasMes'));
      else if (!esNum(m.toneladasMes) || m.toneladasMes <= 0) err(quien + 'las toneladas al mes deben ser un número mayor que 0.', ref('toneladasMes'));

      if (c && c.tipo === 'disposicion') {
        if (m.precioCompra == null) err(quien + 'escribe lo que se cobra a la fábrica en $/kg (puede ser 0).', ref('precioCompra'));
        else if (!desde0(m.precioCompra)) err(quien + 'lo que se cobra a la fábrica debe ser un número de 0 en adelante.', ref('precioCompra'));
        if (m.precioVenta != null && !desde0(m.precioVenta)) {
          err(quien + 'el costo de disponer debe ser un número de 0 en adelante, o vacío para usar el del commodity.', ref('precioVenta'));
        }
      } else {
        if (m.compraModo === 'contrato') {
          if (vacio(m.contratoCompraId)) err(quien + 'elige el contrato de compra, o cambia a precio fijo.', ref('contratoCompraId'));
          else if (!(e.contratos || []).some(k => k.id === m.contratoCompraId && k.lado === 'compra')) {
            err(quien + 'el contrato de compra ya no existe; elige otro.', ref('contratoCompraId'));
          }
          if (m.precioCompra != null && !desde0(m.precioCompra)) {
            err(quien + 'el precio de respaldo debe ser un número de 0 en adelante, o vacío.', ref('precioCompra'));
          }
        } else if (m.precioCompra == null) err(quien + 'escribe el precio de compra en $/kg (puede ser 0).', ref('precioCompra'));
        else if (!desde0(m.precioCompra)) err(quien + 'el precio de compra debe ser un número de 0 en adelante.', ref('precioCompra'));
        if (m.precioVenta != null && !desde0(m.precioVenta)) {
          err(quien + 'el precio de venta debe ser un número de 0 en adelante, o vacío para usar el del commodity.', ref('precioVenta'));
        }
      }
      if (m.toneladasViaje != null && !(esNum(m.toneladasViaje) && m.toneladasViaje > 0)) {
        err(quien + 'las toneladas por viaje deben ser un número mayor que 0, o vacías para usar las del commodity.', ref('toneladasViaje'));
      }
      if (m.costoViaje != null && !desde0(m.costoViaje)) {
        err(quien + 'el costo por viaje debe ser un número de 0 en adelante, o vacío para usar el tarifario.', ref('costoViaje'));
      }
    });

    const tipos = new Map((e.tiposOperador || []).map(t => [t.id, t]));
    const vistos = new Set();
    b.personal.forEach((x, i) => {
      const t = tipos.get(x.tipoOperadorId) || null;
      const quien = 'Personal' + (t ? ' (' + t.nombre + ')' : ', renglón ' + (i + 1)) + ': ';
      const ref = campo => ({ zona: 'per', k: x._k, campo });
      if (vacio(x.tipoOperadorId)) err(quien + 'elige el tipo de operador.', ref('tipoOperadorId'));
      else if (!t) err(quien + 'el tipo de operador ya no existe; elige otro.', ref('tipoOperadorId'));
      else if (vistos.has(x.tipoOperadorId)) err(quien + 'está dos veces; junta las cantidades en un solo renglón.', ref('tipoOperadorId'));
      vistos.add(x.tipoOperadorId);
      if (x.cantidad == null) err(quien + 'escribe la cantidad de operadores.', ref('cantidad'));
      else if (!esNum(x.cantidad) || !Number.isInteger(x.cantidad) || x.cantidad <= 0) {
        err(quien + 'la cantidad debe ser un número entero mayor que 0.', ref('cantidad'));
      }
    });

    b.otros.forEach((o, i) => {
      const concepto = String(o.concepto || '').trim();
      const quien = 'Otros (' + (concepto || 'renglón ' + (i + 1)) + '): ';
      const ref = campo => ({ zona: 'otro', k: o._k, campo });
      if (!concepto) err(quien + 'escribe el concepto.', ref('concepto'));
      if (o.tipo !== 'ingreso' && o.tipo !== 'egreso') err(quien + 'elige si es ingreso o egreso.', ref('tipo'));
      if (o.montoMensual == null) err(quien + 'escribe el monto al mes.', ref('montoMensual'));
      else if (!desde0(o.montoMensual)) err(quien + 'el monto al mes debe ser un número de 0 en adelante.', ref('montoMensual'));
    });
    return errs;
  }

  // «X (copia)», «X (copia 2)»… el primero que no usa otro proyecto (por UI.clave, como el nombre repetido).
  function nombreCopia(nombre, existentes) {
    const usados = new Set((existentes || []).map(UI.clave));
    const base = String(nombre || '').trim() || 'Proyecto';
    for (let n = 1; ; n++) {
      const cand = base + (n === 1 ? ' (copia)' : ' (copia ' + n + ')');
      if (!usados.has(UI.clave(cand))) return cand;
    }
  }

  // Copia completa de un proyecto con otro nombre y sin ids (ni del proyecto ni de sus renglones) ni versión, lista
  // para DB.guardar: es un alta. Nace en borrador: es otra propuesta.
  function copiaProyecto(p, nombre, estado) {
    const b = borrador(p);
    b.id = null;
    b.actualizadoEn = null;
    b.nombre = nombre;
    b.estado = 'borrador';
    for (const m of b.materiales) m.id = null;
    for (const o of b.otros) o.id = null;
    return carga(b, estado);
  }

  // Puntos de venta en dos grupos: los que reciben el commodity y los demás.
  function puntosPara(puntos, commodityId) {
    const reciben = [], otros = [];
    for (const p of puntos || []) {
      if (commodityId && Array.isArray(p.commodities) && p.commodities.includes(commodityId)) reciben.push(p);
      else otros.push(p);
    }
    return { reciben, otros };
  }

  // Contratos que se ofrecen para comprar: los de lado compra vigentes a la fecha de referencia del proyecto
  // (ProyectoEngine.fechaReferencia: la mayor entre «Precios al» u hoy y la fecha de inicio), más el ya elegido.
  function contratosCompra(contratos, actualId, fecha) {
    return (contratos || []).filter(c => c.lado === 'compra' &&
      (c.id === actualId || PE.contratoVigente(c, fecha).vigente));
  }

  // ¿El proyecto coincide con lo buscado? Por palabras, sin acentos ni mayúsculas, en su nombre y en el nombre y el
  // cliente de su fábrica.
  function coincideBusqueda(p, fabrica, buscado) {
    return UI.coincide(buscado, p.nombre, fabrica ? [fabrica.nombre, fabrica.cliente] : null);
  }

  // El caso de cada proyecto y los indicadores del conjunto. Los totales son de los proyectos vivos (sin los perdidos).
  function indicadores(proyectos, estado, hoy) {
    const filas = (proyectos || []).map(p => ({ p, caso: PY.caso(p, estado, hoy) }));
    const porEstado = { borrador: 0, presentado: 0, ganado: 0, perdido: 0 };
    const vivos = { proyectos: 0, toneladas: 0, ingresos: 0, egresos: 0, ebitda: 0, margen: null };
    let incompletos = 0;
    for (const { p, caso } of filas) {
      if (Object.hasOwn(porEstado, p.estado)) porEstado[p.estado]++;
      if (!caso.completo) incompletos++;
      if (p.estado === 'perdido') continue;
      vivos.proyectos++;
      vivos.toneladas += caso.toneladas;
      vivos.ingresos += caso.ingresos.total;
      vivos.egresos += caso.egresos.total;
      vivos.ebitda += caso.ebitda;
    }
    vivos.margen = vivos.ingresos !== 0 ? vivos.ebitda / vivos.ingresos : null;
    return { filas, porEstado, vivos, incompletos, total: filas.length };
  }

  const ProyectosUI = {
    capturado, hoyLocal, borrador, paraEngine, carga, firma, validar, nombreCopia, copiaProyecto, puntosPara,
    contratosCompra, coincideBusqueda, indicadores, materialVacio, ESTADOS, MODALIDADES
  };
  if (enNode) { module.exports = ProyectosUI; return; }
  global.ProyectosUI = ProyectosUI;
  if (!global.document || !UI) return;

  // ── Pantalla ──────────────────────────────────────────────────────────────

  const doc = global.document;
  const h = UI.esc;
  const DB = () => global.DB;
  const porId = (lista, id) => (lista || []).find(x => x.id === id) || null;
  const enInput = v => (v == null ? '' : String(v));
  const fmtDef = v => (v == null ? '' : UI.num(v, 4));
  const insignia = estado => { const e = estadoDe(estado); return '<span class="badge ' + h(e[2]) + '">' + h(e[1]) + '</span>'; };
  const selector = (atr, v) => '[' + atr + '="' + (global.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/"/g, '\\"')) + '"]';
  const nombreTransporte = t => t.nombre + ' (' + UI.num(t.capacidadTon) + ' t)';

  // Filtros de la lista: sobreviven al repintado.
  const filtro = { texto: '', estado: '' };
  // Detalles de materiales abiertos por proyecto: sobreviven al guardar.
  const abiertosPor = new Map();

  function render(cont, parametro) {
    // Un repintado (UI.refrescar) conserva la guarda de salida del pintado anterior: cada pintado registra la suya, o
    // ninguna (la lista, un proyecto que ya no existe).
    UI.antesDeSalir(null);
    if (parametro == null) return renderLista(cont);
    return renderEditor(cont, parametro);
  }

  // ── Lista ─────────────────────────────────────────────────────────────────

  function faltaCatalogo(E) {
    const activos = l => (l || []).filter(x => x.activo !== false).length;
    return [
      { n: activos(E.fabricas), texto: 'Fábricas', donde: 'logistica', lugar: 'Logística', obligatorio: true,
        para: 'cada proyecto es de una fábrica' },
      { n: activos(E.commodities), texto: 'Commodities', donde: 'commodities', lugar: 'Commodities', obligatorio: true,
        para: 'cada material es un commodity, con su tipo y su valor' },
      { n: activos(E.puntosVenta), texto: 'Puntos de venta, transportes y tarifario', donde: 'logistica', lugar: 'Logística',
        para: 'para calcular los fletes; sin ellos se vende LAB fábrica' },
      { n: activos(E.tiposOperador), texto: 'Tipos de operador', donde: 'personal', lugar: 'Personal',
        para: 'para el costo del personal en sitio' },
      { n: activos(E.contratos), texto: 'Contratos', donde: 'contratos', lugar: 'Contratos',
        para: 'para precios por fórmula o por lista; opcional' },
      { n: (E.benchmarks || []).length, texto: 'Precios de los benchmarks', donde: 'precios', lugar: 'Precios',
        para: 'para valuar los contratos por fórmula' }
    ];
  }

  function listaCatalogos(E, soloFaltantes) {
    const items = faltaCatalogo(E).filter(x => !soloFaltantes || (x.obligatorio && !x.n));
    if (!items.length) return '';
    return '<ul class="pry-catalogos">' + items.map(x =>
      '<li class="' + (x.n ? 'listo' : x.obligatorio ? 'falta' : 'opcional') + '">' +
      '<span class="pry-cat-marca" aria-hidden="true">' + (x.n ? '✓' : x.obligatorio ? '✕' : '·') + '</span>' +
      '<span><a href="' + h(UI.armarHash(x.donde)) + '">' + h(x.texto) + '</a> (' + h(x.lugar) + '): ' +
      (x.n ? h(UI.num(x.n)) + ' dados de alta' : x.obligatorio ? '<strong>falta dar de alta al menos uno</strong>' : 'ninguno todavía') +
      ' <span class="muted">— ' + h(x.para) + '.</span></span></li>').join('') + '</ul>';
  }

  function renderLista(cont) {
    const E = DB().estado;
    const hoy = hoyLocal();
    const edita = DB().puedeEditar();
    const ind = indicadores(E.proyectos, E, hoy);

    if (!ind.total) {
      cont.innerHTML = '<div class="barra"><h2>Proyectos</h2></div>' +
        '<div class="card pry-vacio"><div class="vacio"><p><strong>Todavía no hay proyectos.</strong></p>' +
        '<p>Un proyecto junta lo que se le compra a una fábrica cada mes, a dónde se vende, los fletes y el personal, y da su caso de negocio.</p>' +
        (edita ? '<p><button type="button" class="btn primary" data-accion="nuevo" data-edita>Crear el primer proyecto</button></p>'
          : '<p>Quien edita puede crearlos; tu cuenta es de solo lectura.</p>') + '</div>' +
        '<h4>Antes de capturar</h4>' + listaCatalogos(E, false) + '</div>';
      UI.acciones(cont, { nuevo: () => UI.ir('proyectos', 'nuevo') });
      return;
    }

    const v = ind.vivos;
    const pe = ind.porEstado;
    const desglose = ESTADOS.filter(x => pe[x[0]]).map(x => pe[x[0]] + ' ' + x[1].toLowerCase()).join(' · ');
    const metrica = (label, valor, sub, clase) => '<div class="metric"><div class="label">' + h(label) + '</div>' +
      '<div class="value' + (clase ? ' ' + clase : '') + '">' + h(valor) + '</div>' + (sub ? '<div class="sub">' + h(sub) + '</div>' : '') + '</div>';
    const faltan = listaCatalogos(E, true);

    cont.innerHTML =
      '<div class="barra"><h2>Proyectos</h2><span class="crece"></span>' +
      '<button type="button" class="btn primary" data-accion="nuevo" data-edita>Nuevo proyecto</button></div>' +
      (faltan ? '<div class="alert warning">Para capturar un proyecto falta:' + faltan + '</div>' : '') +
      '<div class="metric-grid">' +
      metrica('Proyectos', UI.num(ind.total), desglose) +
      metrica('Toneladas al mes', UI.num(v.toneladas, 2), 'sin los perdidos') +
      metrica('Ingresos al mes', UI.mxn(v.ingresos, 0), 'egresos ' + UI.mxn(v.egresos, 0)) +
      metrica('EBITDA al mes', UI.mxn(v.ebitda, 0), 'margen ' + UI.pct(v.margen), v.ebitda < 0 ? 'neg' : v.ebitda > 0 ? 'pos' : '') +
      metrica('Casos incompletos', UI.num(ind.incompletos), ind.incompletos ? 'con datos faltantes' : 'todos completos', ind.incompletos ? 'neg' : '') +
      '</div>' +
      '<div class="barra pry-filtros">' +
      '<label class="sr-only" for="pry-buscar">Buscar proyecto</label>' +
      '<input id="pry-buscar" type="search" placeholder="Buscar por proyecto o fábrica" value="' + h(filtro.texto) + '">' +
      '<label class="sr-only" for="pry-estado">Estado</label>' +
      '<select id="pry-estado"><option value="">Todos los estados</option>' +
      ESTADOS.map(x => '<option value="' + h(x[0]) + '"' + (filtro.estado === x[0] ? ' selected' : '') + '>' + h(x[1]) + '</option>').join('') +
      '</select></div>' +
      '<div class="card tabla"><table class="pry-tabla"><thead><tr>' +
      '<th scope="col">Proyecto</th><th scope="col">Fábrica</th><th scope="col">Estado</th><th scope="col" class="num">t/mes</th>' +
      '<th scope="col" class="num">Ingresos/mes</th><th scope="col" class="num">Egresos/mes</th><th scope="col" class="num">EBITDA/mes</th>' +
      '<th scope="col" class="num">Margen</th><th scope="col"><span class="sr-only">Acciones</span></th>' +
      '</tr></thead><tbody></tbody></table></div>';

    const tbody = cont.querySelector('tbody');
    function pintarFilas() {
      const filas = ind.filas.filter(({ p }) => (!filtro.estado || p.estado === filtro.estado) &&
        coincideBusqueda(p, porId(E.fabricas, p.fabricaId), filtro.texto));
      if (!filas.length) {
        tbody.innerHTML = '<tr><td colspan="9"><div class="vacio">Ningún proyecto coincide con la búsqueda. ' +
          '<button type="button" class="btn-link" data-accion="limpiar">Quitar los filtros</button></div></td></tr>';
        return;
      }
      tbody.innerHTML = filas.map(({ p, caso }) => {
        const f = porId(E.fabricas, p.fabricaId);
        const faltas = caso.avisos.filter(a => a.nivel === 'falta').length;
        const clase = caso.ebitda < 0 ? 'neg' : caso.ebitda > 0 ? 'pos' : '';
        return '<tr>' +
          '<td class="pry-nombre"><a href="' + h(UI.armarHash('proyectos', p.id)) + '">' + h(p.nombre) + '</a>' +
          (caso.completo ? '' : ' <span class="badge warning" title="' + h(faltas + (faltas === 1 ? ' dato faltante' : ' datos faltantes') + ': el caso cuenta lo que falta como 0') + '">Incompleto · ' + h(faltas) + '</span>') + '</td>' +
          '<td data-l="Fábrica">' + (f ? h(f.nombre) + (f.activo === false ? ' <span class="badge inactive">de baja</span>' : '') : '<span class="muted">sin fábrica</span>') + '</td>' +
          '<td data-l="Estado">' + insignia(p.estado) + '</td>' +
          '<td class="num" data-l="t/mes">' + h(UI.num(caso.toneladas, 2)) + '</td>' +
          '<td class="num" data-l="Ingresos/mes">' + h(UI.mxn(caso.ingresos.total, 0)) + '</td>' +
          '<td class="num" data-l="Egresos/mes">' + h(UI.mxn(caso.egresos.total, 0)) + '</td>' +
          '<td class="num ' + clase + '" data-l="EBITDA/mes">' + h(UI.mxn(caso.ebitda, 0)) + '</td>' +
          '<td class="num" data-l="Margen">' + h(UI.pct(caso.margenEbitda)) + '</td>' +
          '<td class="acciones">' +
          '<button type="button" class="btn small" data-accion="abrir" data-id="' + h(p.id) + '">' + (edita ? 'Abrir' : 'Ver') + '</button>' +
          '<button type="button" class="btn small" data-accion="caso" data-id="' + h(p.id) + '">Caso de negocio</button>' +
          '<button type="button" class="btn small" data-accion="duplicar" data-id="' + h(p.id) + '" data-edita>Duplicar</button>' +
          '<button type="button" class="btn small danger" data-accion="eliminar" data-id="' + h(p.id) + '" data-edita aria-label="Eliminar «' + h(p.nombre) + '»">Eliminar</button>' +
          '</td></tr>';
      }).join('');
    }
    pintarFilas();

    cont.querySelector('#pry-buscar').addEventListener('input', ev => { filtro.texto = ev.target.value; pintarFilas(); });
    cont.querySelector('#pry-estado').addEventListener('change', ev => { filtro.estado = ev.target.value; pintarFilas(); });

    const proyecto = el => porId(E.proyectos, el.dataset.id);
    UI.acciones(cont, {
      nuevo: () => UI.ir('proyectos', 'nuevo'),
      abrir: el => UI.ir('proyectos', el.dataset.id),
      caso: el => UI.ir('caso', el.dataset.id),
      duplicar: el => { const p = proyecto(el); if (p) duplicar(p); },
      eliminar: el => { const p = proyecto(el); if (p) return UI.quitarOBaja('proyecto', p); },
      limpiar: () => {
        filtro.texto = ''; filtro.estado = '';
        cont.querySelector('#pry-buscar').value = '';
        cont.querySelector('#pry-estado').value = '';
        pintarFilas();
      }
    });
  }

  function duplicar(p) {
    const E = DB().estado;
    const sugerido = nombreCopia(p.nombre, E.proyectos.map(x => x.nombre));
    UI.modal({
      titulo: 'Duplicar proyecto',
      textoGuardar: 'Duplicar',
      cuerpo: '<p>Se copia «' + h(p.nombre) + '» completo: datos, materiales, personal y otros. La copia nace en borrador.</p>' +
        '<div class="field"><label>Nombre de la copia</label><input name="nombre" value="' + h(sugerido) + '" maxlength="200" autofocus></div>',
      guardar: async dlg => {
        const nombre = dlg.querySelector('[name="nombre"]').value.trim();
        if (!nombre) throw UI.invalido('Escribe el nombre de la copia.', 'nombre');
        const otro = UI.nombreRepetido(DB().estado.proyectos, nombre, null);
        if (otro) throw UI.invalido('Ya hay un proyecto llamado «' + otro.nombre + '»: usa otro nombre.', 'nombre');
        // Una copia es un alta: sin id ni versión.
        const id = await DB().guardar('proyecto', copiaProyecto(p, nombre, DB().estado));
        UI.aviso('Se creó «' + nombre + '». Estás viendo la copia.', 'ok');
        UI.ir('proyectos', id);
      }
    });
  }

  // ── Editor ────────────────────────────────────────────────────────────────

  function renderEditor(cont, parametro) {
    const E = DB().estado;
    const edita = DB().puedeEditar();
    const hoy = hoyLocal();
    const original = parametro === 'nuevo' ? null : porId(E.proyectos, parametro);

    if (parametro !== 'nuevo' && !original) {
      cont.innerHTML = '<div class="barra"><h2>Proyecto no encontrado</h2></div><div class="card"><div class="vacio">' +
        '<p>No existe un proyecto con el id «' + h(parametro) + '». Quizá alguien lo eliminó o el enlace está incompleto.</p>' +
        '<p><a class="btn primary" href="' + h(UI.armarHash('proyectos')) + '">Volver a la lista de proyectos</a></p></div></div>';
      return;
    }
    if (parametro === 'nuevo' && !edita) {
      cont.innerHTML = '<div class="barra"><h2>Nuevo proyecto</h2></div><div class="card"><div class="vacio">' +
        '<p>Tu cuenta es de solo lectura: no puede crear proyectos.</p>' +
        '<p><a class="btn primary" href="' + h(UI.armarHash('proyectos')) + '">Volver a la lista de proyectos</a></p></div></div>';
      return;
    }

    const b = borrador(original);
    let base = firma(b, E);   // lo guardado: se mueve al guardar
    const sucio = () => edita && firma(b, E) !== base;
    const claveAbiertos = original ? original.id : 'nuevo';
    if (!abiertosPor.has(claveAbiertos) || !original) abiertosPor.set(claveAbiertos, new Set());
    const abiertos = abiertosPor.get(claveAbiertos);
    let errores = null;   // la última validación fallida: mientras haya, se vuelve a validar con cada cambio
    let caso = null, casoDef = null;
    let enCurso = null;        // el guardado en curso: Guardar y «Ver caso de negocio» comparten uno solo
    let alTerminar = 'editor'; // a dónde ir cuando termine: 'editor' o 'caso' (si alguien lo pidió mientras corría)
    let vistaVieja = false;    // se guardó pero la recarga falló: la versión en memoria ya no es la de la base

    const nombreVisible = () => String(b.nombre || '').trim() || 'el proyecto nuevo';
    // Salir (otra pantalla, Atrás, cerrar sesión, recargar) con cambios sin guardar pregunta antes.
    if (edita) {
      UI.antesDeSalir(() => UI.confirmar('Hay cambios sin guardar en «' + nombreVisible() + '». ¿Salir sin guardarlos?',
        { boton: 'Salir sin guardar', peligro: true }), { pendiente: sucio });
    }

    const ctl = ' data-edita="lectura"';
    const faltan = original ? '' : listaCatalogos(E, true);

    cont.innerHTML =
      '<div class="pry-editor">' +
      '<div class="barra pry-cabeza">' +
      '<a class="btn small" href="' + h(UI.armarHash('proyectos')) + '">← Proyectos</a>' +
      '<h2 class="pry-titulo" data-salida="titulo"></h2><span data-salida="estado"></span>' +
      '<span class="pry-sucio" data-salida="sucio" hidden>Cambios sin guardar</span>' +
      '<span class="crece"></span>' +
      '<button type="button" class="btn" data-accion="verCaso">Ver caso de negocio</button>' +
      (original ? '<button type="button" class="btn danger" data-accion="eliminar" data-edita>Eliminar</button>' : '') +
      '<button type="button" class="btn" data-accion="cancelar" data-edita>Cancelar</button>' +
      '<button type="button" class="btn primary" data-accion="guardar" data-edita>Guardar</button>' +
      '</div>' +
      (faltan ? '<div class="alert warning">Para capturar un proyecto falta:' + faltan + '</div>' : '') +
      '<div class="alert danger pry-errores" role="alert" hidden></div>' +

      '<section class="card" aria-labelledby="pry-h-datos"><h3 id="pry-h-datos">Datos del proyecto</h3>' +
      '<div class="row">' +
      '<div class="field pry-ancho"><label>Nombre</label><input data-p="nombre" maxlength="200" value="' + h(b.nombre) + '"' + ctl + '></div>' +
      '<div class="field"><label>Fábrica</label><select data-p="fabricaId"' + ctl + '>' +
      UI.opciones(E.fabricas, b.fabricaId, { vacio: '— Elige la fábrica —', nombre: f => f.nombre + (f.ciudad ? ' · ' + f.ciudad : '') }) + '</select></div>' +
      '<div class="field"><label>Estado</label><select data-p="estado"' + ctl + '>' +
      ESTADOS.map(x => '<option value="' + h(x[0]) + '"' + (b.estado === x[0] ? ' selected' : '') + '>' + h(x[1]) + '</option>').join('') + '</select></div>' +
      '</div><div class="row">' +
      '<div class="field"><label>Fecha de inicio</label><input type="date" data-p="fechaInicio" value="' + h(b.fechaInicio || '') + '"' + ctl + '></div>' +
      '<div class="field"><label>Meses de contrato</label><input class="num" inputmode="numeric" data-p="meses" value="' + h(enInput(b.meses)) + '"' + ctl + '>' +
      '<div class="hint">De 1 a 120. El caso proyecta el EBITDA a estos meses.</div></div>' +
      '<div class="field"><label>Precios al</label><input type="date" data-p="preciosAl" max="' + h(hoy) + '" value="' + h(b.preciosAl || '') + '"' + ctl + '>' +
      '<div class="hint" data-salida="precios"></div></div>' +
      '</div>' +
      '<div class="field"><label class="check"><input type="checkbox" data-p="redondearViajes"' + (b.redondearViajes ? ' checked' : '') + ctl + '> Redondear viajes hacia arriba</label>' +
      '<div class="hint">Por material: 41 t en viajes de 20 t son 3 viajes. Sin marcar, el flete usa viajes fraccionados (2.05).</div></div>' +
      '<div class="field"><label>Notas</label><textarea data-p="notas" rows="2"' + ctl + '>' + h(b.notas) + '</textarea></div>' +
      '</section>' +

      '<section class="card pry-materiales" aria-labelledby="pry-h-mat">' +
      '<div class="barra"><h3 id="pry-h-mat">Materiales</h3><span class="muted" data-salida="matTotal"></span><span class="crece"></span>' +
      '<button type="button" class="btn small" data-accion="agregarMaterial" data-edita>+ Agregar material</button></div>' +
      '<div class="pry-mat-cab" aria-hidden="true"><span>#</span><span>Commodity</span><span class="num">t/mes</span>' +
      '<span class="num">Compra $/kg</span><span class="num">Venta $/kg</span><span>Punto de venta</span><span class="num">Viajes</span>' +
      '<span class="num">Flete/mes</span><span class="num">Margen/mes</span><span></span></div>' +
      '<div class="pry-mat-lista"></div>' +
      '<div class="pry-pie"><button type="button" class="btn small" data-accion="agregarMaterial" data-edita>+ Agregar material</button>' +
      '<span class="hint">Un commodity puede ir dos veces (a dos puntos de venta). En «Detalle»: contrato de compra, modalidad, punto de venta, transporte y fletes.</span></div>' +
      '</section>' +

      '<div class="pry-dos">' +
      '<section class="card" aria-labelledby="pry-h-per">' +
      '<div class="barra"><h3 id="pry-h-per">Personal</h3><span class="muted" data-salida="perTotal"></span><span class="crece"></span>' +
      '<button type="button" class="btn small" data-accion="agregarPersonal" data-edita>+ Agregar operador</button></div>' +
      '<div class="pry-per-lista"></div></section>' +
      '<section class="card" aria-labelledby="pry-h-otros">' +
      '<div class="barra"><h3 id="pry-h-otros">Otros ingresos y egresos</h3><span class="crece"></span>' +
      '<button type="button" class="btn small" data-accion="agregarOtro" data-edita>+ Agregar concepto</button></div>' +
      '<div class="pry-otros-lista"></div></section>' +
      '</div>' +

      '<div class="pry-resumen no-imprimir" role="region" aria-label="Resumen del caso">' +
      '<div class="pry-res-panel" id="pry-res-panel" hidden></div>' +
      '<div class="pry-res-barra">' +
      '<div class="pry-res-cifra"><span class="k">Ingresos/mes</span><span class="v" data-r="ingresos"></span></div>' +
      '<div class="pry-res-cifra"><span class="k">Egresos/mes</span><span class="v" data-r="egresos"></span></div>' +
      '<div class="pry-res-cifra"><span class="k">EBITDA/mes</span><span class="v" data-r="ebitda"></span></div>' +
      '<div class="pry-res-cifra"><span class="k">Margen</span><span class="v" data-r="margen"></span></div>' +
      '<div class="pry-res-cifra pry-res-menor"><span class="k">t/mes</span><span class="v" data-r="toneladas"></span></div>' +
      '<div class="pry-res-cifra pry-res-menor"><span class="k">EBITDA del contrato</span><span class="v" data-r="contrato"></span></div>' +
      '<button type="button" class="pry-res-estado" data-accion="avisos" aria-expanded="false" aria-controls="pry-res-panel" data-r="estado"></button>' +
      '</div></div>' +
      '</div>';

    const $ = s => cont.querySelector(s);
    const matLista = $('.pry-mat-lista');
    const perLista = $('.pry-per-lista');
    const otrosLista = $('.pry-otros-lista');

    // ── Materiales ──

    const commodity = id => porId(E.commodities, id);
    const fechaPrecios = () => b.preciosAl || hoy;
    // La vigencia de los contratos se mide a la fecha de referencia; las cotizaciones, a la de los precios.
    const fechaRef = () => PY.fechaReferencia(b, hoy);
    // Un contrato que hoy todavía no empieza (puede estar vigente al arranque del proyecto).
    const porIniciar = k => !!(k && k.desde && String(k.desde).slice(0, 10) > hoy);

    function opcionesCommodity(actual) {
      const grupo = (tipo, titulo) => {
        const l = E.commodities.filter(c => c.tipo === tipo);
        const html = UI.opciones(l, actual);
        return html ? '<optgroup label="' + h(titulo) + '">' + html + '</optgroup>' : '';
      };
      return '<option value="">— Elige —</option>' + grupo('ingreso', 'Ingreso') + grupo('disposicion', 'Disposición');
    }
    function opcionesPunto(m) {
      const { reciben, otros } = puntosPara(E.puntosVenta, m.commodityId);
      const c = commodity(m.commodityId);
      const g = (l, t) => { const x = UI.opciones(l, m.puntoVentaId); return x ? '<optgroup label="' + h(t) + '">' + x + '</optgroup>' : ''; };
      return '<option value="">— LAB fábrica (sin flete) —</option>' +
        (c ? g(reciben, 'Reciben ' + c.nombre) + g(otros, 'Otros puntos') : g(otros, 'Puntos de venta'));
    }
    function opcionesContrato(m) {
      const c = commodity(m.commodityId);
      const precios = PY.preciosAl(E.benchmarks, fechaPrecios());
      const ref = fechaRef();
      const lista = contratosCompra(E.contratos, m.contratoCompraId, ref);
      return UI.opciones(lista, m.contratoCompraId, {
        vacio: lista.length ? '— Elige el contrato —' : '— No hay contratos de compra vigentes al ' + FE.dia(ref) + ' —',
        nombre: k => {
          const vig = PE.contratoVigente(k, ref);
          if (!vig.vigente) return k.nombre + ' (' + FE.textoLatino(vig.motivo) + ')';
          // Vigente al arranque pero todavía no hoy: se marca con su inicio.
          const desde = porIniciar(k) ? ' (desde ' + FE.dia(k.desde) + ')' : '';
          const r = c ? PY.valuar(k, c, precios, fechaPrecios(), ref) : null;
          return k.nombre + desde + (r && r.bruto != null ? ' — ' + UI.mxn(r.bruto, 2) + '/kg' : r ? ' — no se puede valuar' : '');
        }
      });
    }

    function filaMaterial(m, i) {
      const c = commodity(m.commodityId);
      const disp = c && c.tipo === 'disposicion';
      const contrato = !disp && m.compraModo === 'contrato';
      const abierto = abiertos.has(m._k);
      const n = i + 1;
      const idDet = 'pry-det-' + m._k;
      const campoNum = (campo, etiqueta, extra) => '<input class="num" inputmode="decimal" data-campo="' + campo + '" value="' +
        h(enInput(m[campo])) + '" aria-label="' + h(etiqueta + ' del material ' + n) + '"' + ctl + (extra || '') + '>';

      const compra = contrato
        ? '<div class="pry-valor" data-salida="compraValor"></div>'
        : campoNum('precioCompra', disp ? 'Cobro a la fábrica ($/kg)' : 'Precio de compra ($/kg)');
      const linea =
        '<div class="pry-mat-linea">' +
        '<div class="pry-n" aria-hidden="true">' + n + '</div>' +
        '<div class="pry-c-com" data-l="Material ' + n + '"><select data-campo="commodityId" aria-label="' + h('Commodity del material ' + n) + '"' + ctl + '>' +
        opcionesCommodity(m.commodityId) + '</select>' +
        (disp ? '<div class="pry-sub"><span class="badge purple">disposición</span></div>' : '') + '</div>' +
        '<div data-l="t/mes">' + campoNum('toneladasMes', 'Toneladas al mes') + '</div>' +
        '<div data-l="' + (disp ? 'Cobro $/kg' : 'Compra $/kg') + '">' + compra + '<div class="pry-sub" data-salida="compraOrigen"></div></div>' +
        '<div data-l="' + (disp ? 'Disponer $/kg' : 'Venta $/kg') + '">' +
        campoNum('precioVenta', disp ? 'Costo de disponer ($/kg)' : 'Precio de venta ($/kg)') +
        '<div class="pry-sub" data-salida="ventaOrigen"></div></div>' +
        '<div class="pry-c-dest" data-l="Punto de venta"><button type="button" class="btn-link pry-destino" data-accion="detalle" aria-controls="' + h(idDet) + '" data-salida="destino"></button></div>' +
        '<div class="pry-celda-num" data-l="Viajes" data-salida="viajes"></div>' +
        '<div class="pry-celda-num" data-l="Flete/mes" data-salida="flete"></div>' +
        '<div class="pry-celda-num" data-l="Margen/mes"><span data-salida="margen"></span><div class="pry-sub" data-salida="faltas"></div></div>' +
        '<div class="pry-acc">' +
        '<button type="button" class="btn small" data-accion="detalle" aria-expanded="' + abierto + '" aria-controls="' + h(idDet) + '">' + (abierto ? 'Ocultar' : 'Detalle') + '</button>' +
        '<button type="button" class="btn small" data-accion="subir" data-edita aria-label="Subir el material ' + n + '"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
        '<button type="button" class="btn small" data-accion="bajar" data-edita aria-label="Bajar el material ' + n + '"' + (i === b.materiales.length - 1 ? ' disabled' : '') + '>↓</button>' +
        '<button type="button" class="btn small danger" data-accion="quitarMaterial" data-edita aria-label="Quitar el material ' + n + '">✕</button>' +
        '</div></div>';

      const compraDet = disp
        ? '<section><h4>Disposición</h4><p class="hint">Un material de disposición no se vende: se le <strong>cobra</strong> a la fábrica por llevárselo ' +
          '(«Cobro $/kg», puede ser 0) y <strong>cuesta</strong> disponerlo («Disponer $/kg»; vacío usa el valor del commodity). No lleva contrato.</p>' +
          '<p class="hint" data-salida="ventaExplica"></p></section>'
        : '<section><h4>Compra a la fábrica</h4>' +
          '<div class="field"><label>Cómo se paga</label><select data-campo="compraModo"' + ctl + '>' +
          '<option value="fijo"' + (contrato ? '' : ' selected') + '>Precio fijo ($/kg)</option>' +
          '<option value="contrato"' + (contrato ? ' selected' : '') + '>Por contrato de compra</option></select></div>' +
          (contrato
            ? '<div class="field"><label>Contrato de compra</label><select data-campo="contratoCompraId"' + ctl + '>' + opcionesContrato(m) + '</select>' +
              '<div class="hint" data-salida="contratoHoy"></div></div>' +
              '<div class="field"><label>Precio de respaldo ($/kg, opcional)</label>' + campoNum('precioCompra', 'Precio de respaldo ($/kg)') +
              '<div class="hint">Solo se usa si el contrato no se puede valuar (sin precio vigente o fuera de vigencia).</div></div>'
            : '<p class="hint">El precio de compra se captura en el renglón.</p>') +
          '</section>' +
          '<section><h4>Venta</h4><p class="hint" data-salida="ventaExplica"></p>' +
          '<div class="field"><label>Modalidad</label><select data-campo="modalidad"' + ctl + '>' +
          MODALIDADES.map(x => '<option value="' + h(x[0]) + '"' + (m.modalidad === x[0] ? ' selected' : '') + '>' + h(x[1]) + '</option>').join('') +
          '</select><div class="hint">El flete del contrato de venta solo se cobra en consolidación y exportación: la fábrica lleva el material al patio o al puerto y de ahí sale el flete del contrato. En venta directa no se cobra.</div>' +
          '<div class="hint" data-salida="fleteContrato"></div></div></section>';

      const detalle =
        '<div class="pry-det" id="' + h(idDet) + '"' + (abierto ? '' : ' hidden') + '>' +
        '<div class="pry-det-grid">' + compraDet +
        '<section><h4>Logística</h4>' +
        '<div class="field"><label>Punto de venta</label><select data-campo="puntoVentaId"' + ctl + '>' + opcionesPunto(m) + '</select></div>' +
        '<div class="field"><label>Tipo de transporte</label><select data-campo="tipoTransporteId"' + ctl + '>' +
        UI.opciones(E.tiposTransporte, m.tipoTransporteId, { vacio: '— Sin transporte —', nombre: nombreTransporte }) + '</select></div>' +
        '<div class="row pry-row-chica">' +
        '<div class="field"><label>Toneladas por viaje</label>' + campoNum('toneladasViaje', 'Toneladas por viaje') + '<div class="hint" data-salida="tvOrigen"></div></div>' +
        '<div class="field"><label>Costo por viaje (MXN)</label>' + campoNum('costoViaje', 'Costo por viaje (MXN)') + '<div class="hint" data-salida="cvOrigen"></div></div>' +
        '</div><p class="hint">Sin punto ni transporte se vende LAB fábrica: sin flete. Vacíos, toneladas y costo por viaje salen del commodity y del tarifario.</p></section>' +
        '<section><h4>Resultado al mes</h4><div class="kv pry-kv" data-salida="resultado"></div></section>' +
        '</div><ul class="pry-avisos" data-salida="avisos"></ul></div>';

      return '<div class="pry-mat' + (abierto ? ' abierto' : '') + '" data-m="' + h(m._k) + '">' + linea + detalle + '</div>';
    }

    function pintarMateriales() {
      matLista.innerHTML = b.materiales.length
        ? b.materiales.map(filaMaterial).join('')
        : '<div class="vacio">Sin materiales. ' + (edita ? 'Agrega el primero con «+ Agregar material»: el commodity, las toneladas al mes y sus precios.' : 'Este proyecto aún no tiene materiales.') + '</div>';
      $('.pry-mat-cab').hidden = !b.materiales.length;
    }
    function repintarMaterial(k, enfocar) {
      const i = b.materiales.findIndex(m => m._k === k);
      const viejo = matLista.querySelector(selector('data-m', k));
      if (i < 0 || !viejo) return;
      const tmp = doc.createElement('div');
      tmp.innerHTML = filaMaterial(b.materiales[i], i);
      const nuevo = tmp.firstElementChild;
      viejo.replaceWith(nuevo);
      if (enfocar) { const el = nuevo.querySelector(enfocar); if (el) el.focus(); }
    }

    // ── Personal y otros ──

    function filaPersonal(x, i) {
      const usados = new Set(b.personal.filter(y => y !== x).map(y => y.tipoOperadorId));
      const lista = E.tiposOperador.filter(t => !usados.has(t.id) || t.id === x.tipoOperadorId);
      return '<div class="renglon pry-per" data-per="' + h(x._k) + '">' +
        '<select data-campo="tipoOperadorId" aria-label="Tipo de operador ' + (i + 1) + '"' + ctl + '>' +
        UI.opciones(lista, x.tipoOperadorId, { vacio: '— Tipo de operador —' }) + '</select>' +
        '<input class="num pry-cant" inputmode="numeric" data-campo="cantidad" value="' + h(enInput(x.cantidad)) + '" placeholder="Cantidad" aria-label="Cantidad de operadores ' + (i + 1) + '"' + ctl + '>' +
        '<span class="pry-per-costo" data-salida="costo"></span>' +
        '<button type="button" class="btn small danger quitar" data-accion="quitarPersonal" data-edita aria-label="Quitar el operador ' + (i + 1) + '">✕</button></div>';
    }
    function pintarPersonal() {
      perLista.innerHTML = b.personal.length ? b.personal.map(filaPersonal).join('')
        : '<div class="vacio pry-vacio-chico">Sin personal en sitio. ' + (edita ? 'Agrégalo con «+ Agregar operador»; el costo sale de Personal.' : '') + '</div>';
    }
    function filaOtro(o, i) {
      return '<div class="renglon pry-otro" data-otro="' + h(o._k) + '">' +
        '<input data-campo="concepto" value="' + h(o.concepto) + '" maxlength="200" placeholder="Concepto (p. ej. renta de montacargas)" aria-label="Concepto ' + (i + 1) + '"' + ctl + '>' +
        '<select data-campo="tipo" aria-label="Ingreso o egreso ' + (i + 1) + '"' + ctl + '>' +
        '<option value="egreso"' + (o.tipo === 'egreso' ? ' selected' : '') + '>Egreso</option>' +
        '<option value="ingreso"' + (o.tipo === 'ingreso' ? ' selected' : '') + '>Ingreso</option></select>' +
        '<input class="num pry-monto" inputmode="decimal" data-campo="montoMensual" value="' + h(enInput(o.montoMensual)) + '" placeholder="MXN al mes" aria-label="Monto al mes ' + (i + 1) + '"' + ctl + '>' +
        '<button type="button" class="btn small danger quitar" data-accion="quitarOtro" data-edita aria-label="Quitar el concepto ' + (i + 1) + '">✕</button></div>';
    }
    function pintarOtros() {
      otrosLista.innerHTML = b.otros.length ? b.otros.map(filaOtro).join('')
        : '<div class="vacio pry-vacio-chico">Sin otros conceptos. ' + (edita ? 'Agrega rentas de equipo, contenedores o servicios que se cobran.' : '') + '</div>';
    }

    // ── Salidas en vivo ──

    const texto = (raiz, nombre, t) => { const el = raiz.querySelector('[data-salida="' + nombre + '"]'); if (el) el.textContent = t; return el; };
    const html = (raiz, nombre, x) => { const el = raiz.querySelector('[data-salida="' + nombre + '"]'); if (el) el.innerHTML = x; return el; };
    const ORIGEN_VENTA = { manual: 'manual', contrato: 'del contrato', catalogo: 'del catálogo', conservado: 'último valor', falta: 'falta' };
    const mayuscula = t => t.charAt(0).toUpperCase() + t.slice(1);
    const ORIGEN_COMPRA = { fijo: '', contrato: 'del contrato', capturado: 'de respaldo', falta: 'falta' };

    function recalcular() {
      const p = paraEngine(b);
      caso = PY.caso(p, E, hoy);
      const sinCaptura = Object.assign({}, p, {
        materiales: p.materiales.map(m => Object.assign({}, m, { precioVenta: null, toneladasViaje: null, costoViaje: null }))
      });
      casoDef = PY.caso(sinCaptura, E, hoy);
      const lineas = new Map(caso.lineas.map(l => [l.id, l]));
      const defs = new Map(casoDef.lineas.map(l => [l.id, l]));
      const fab = porId(E.fabricas, b.fabricaId);

      // Cabecera y datos
      texto(cont, 'titulo', String(b.nombre || '').trim() || 'Nuevo proyecto');
      html(cont, 'estado', insignia(b.estado));
      const hay = sucio();
      cont.querySelector('[data-salida="sucio"]').hidden = !hay;
      texto(cont, 'precios', (b.preciosAl ? 'Se congelan los benchmarks del ' + FE.dia(b.preciosAl) : 'Vacío: los benchmarks de hoy, ' + FE.dia(hoy)) +
        (caso.fx != null ? '. Tipo de cambio ' + UI.cotizacion(caso.fx, 'mxn_usd') + '.' : '. Sin tipo de cambio vigente a esa fecha.') +
        (caso.fechaReferencia && caso.fechaReferencia !== caso.fechaPrecios
          ? ' Los contratos cuentan si están vigentes al arranque del proyecto, el ' + FE.dia(caso.fechaReferencia) + '.' : ''));
      const tonTot = b.materiales.reduce((s, m) => s + (esNum(m.toneladasMes) ? m.toneladasMes : 0), 0);
      texto(cont, 'matTotal', b.materiales.length ? b.materiales.length + (b.materiales.length === 1 ? ' material · ' : ' materiales · ') + UI.num(tonTot, 2) + ' t/mes' : '');

      for (const m of b.materiales) {
        const fila = matLista.querySelector(selector('data-m', m._k));
        if (!fila) continue;
        const l = lineas.get(m._k), d = defs.get(m._k);
        if (!l) continue;
        const c = commodity(m.commodityId);
        const disp = l.tipo === 'disposicion';
        const avisos = caso.avisos.filter(a => a.lineaId === m._k);
        const faltas = avisos.filter(a => a.nivel === 'falta').length;

        // Compra
        const pc = l.precioCompra;
        texto(fila, 'compraValor', pc.valor != null ? UI.mxn(pc.valor, 2) : '—');
        const oc = texto(fila, 'compraOrigen', disp ? 'cobro a la fábrica' : c ? ORIGEN_COMPRA[pc.origen] || '' : '');
        if (oc) oc.className = 'pry-sub' + (pc.origen === 'falta' && c ? ' es-falta' : pc.origen === 'capturado' ? ' es-aviso' : '');
        if (m.compraModo === 'contrato' && !disp) {
          const kc = m.contratoCompraId ? porId(E.contratos, m.contratoCompraId) : null;
          texto(fila, 'contratoHoy', !m.contratoCompraId ? 'Elige un contrato de lado compra.'
            : pc.origen === 'contrato' ? 'Da ' + UI.mxn(pc.valor, 2) + '/kg con los precios al ' + FE.dia(caso.fechaPrecios) + '.' +
              (porIniciar(kc) ? ' Empieza el ' + FE.dia(kc.desde) + ': hoy todavía no está vigente, pero sí al arranque del proyecto.' : '')
              : mayuscula(FE.textoLatino(pc.motivo || 'no se puede valuar')) + '.');
        }

        // Venta: el placeholder es el precio que se usa si no se captura uno.
        const pv = l.precioVenta, dv = d ? d.precioVenta : null;
        const inVenta = fila.querySelector('[data-campo="precioVenta"]');
        if (inVenta) inVenta.placeholder = dv && dv.valor != null ? fmtDef(dv.valor) : 'falta';
        const ov = texto(fila, 'ventaOrigen', c ? (disp && pv.origen !== 'manual' ? (pv.origen === 'falta' ? 'falta' : 'del catálogo') : ORIGEN_VENTA[pv.origen] || '') : '');
        if (ov) ov.className = 'pry-sub' + (c && pv.origen === 'falta' ? ' es-falta' : pv.origen === 'conservado' ? ' es-aviso' : '');
        if (c) {
          let ex = '';
          const k = c.contratoVentaId ? porId(E.contratos, c.contratoVentaId) : null;
          const dTxt = !dv || dv.valor == null ? 'falta: ' + (dv && dv.motivo ? FE.textoLatino(dv.motivo) : 'sin precio')
            : dv.origen === 'contrato' ? UI.mxn(dv.valor, 2) + '/kg del contrato de venta «' + (k ? k.nombre : '') + '» con los precios al ' + FE.dia(caso.fechaPrecios)
              : dv.origen === 'conservado' ? UI.mxn(dv.valor, 2) + '/kg, el último valor de Commodities: ' + FE.textoLatino(dv.motivo || 'el contrato de venta no se pudo valuar')
                : UI.mxn(dv.valor, 2) + '/kg, el valor de «' + c.nombre + '» en Commodities';
          if (disp) ex = (pv.origen === 'manual' ? 'Costo de disponer capturado: ' + UI.mxn(pv.valor, 2) + '/kg. Sin él sería ' : 'Costo de disponer: ') + dTxt + '.';
          else ex = (pv.origen === 'manual' ? 'Precio de venta capturado a mano: ' + UI.mxn(pv.valor, 2) + '/kg. Sin él sería ' : 'Precio de venta: ') + dTxt + '.';
          const exEl = html(fila, 'ventaExplica', h(ex) + (pv.origen === 'manual' && edita
            ? ' <button type="button" class="btn-link" data-accion="ventaDefecto" data-edita>Usar el del commodity</button>' : ''));
          if (exEl) exEl.className = 'hint' + (dv && dv.origen === 'conservado' ? ' pry-aviso-txt' : '');
        } else html(fila, 'ventaExplica', 'Elige el commodity para ver su precio.');

        // Destino y fletes
        const punto = porId(E.puntosVenta, m.puntoVentaId), tr = porId(E.tiposTransporte, m.tipoTransporteId);
        const mod = !disp && m.modalidad !== 'directa' ? ' · ' + (MODALIDADES.find(x => x[0] === m.modalidad) || ['', ''])[1].toLowerCase() : '';
        texto(fila, 'destino', (!m.puntoVentaId && !m.tipoTransporteId ? 'LAB fábrica'
          : (punto ? punto.nombre : 'Falta el punto de venta') + ' · ' + (tr ? tr.nombre : 'falta el transporte')) + mod);
        texto(fila, 'viajes', l.viajes == null ? '—' : l.viajes === 0 && !m.puntoVentaId && !m.tipoTransporteId ? '—' : UI.num(l.viajes, 2));
        texto(fila, 'flete', UI.mxn(l.fleteLocal + l.fleteContrato, 0));
        const mg = texto(fila, 'margen', UI.mxn(l.margen, 0));
        if (mg) mg.className = l.margen < 0 ? 'neg' : l.margen > 0 ? 'pos' : '';
        // Los faltantes (cuentan como 0) y los avisos (un contrato que vence antes del fin, un precio en 0…) por separado.
        const menores = avisos.length - faltas;
        html(fila, 'faltas', (faltas ? '<span class="es-falta">' + (faltas === 1 ? '1 faltante' : faltas + ' faltantes') + '</span>' : '') +
          (faltas && menores ? ' · ' : '') +
          (menores ? '<span class="es-aviso">' + (menores === 1 ? '1 aviso' : menores + ' avisos') + '</span>' : ''));

        const inTv = fila.querySelector('[data-campo="toneladasViaje"]');
        const inCv = fila.querySelector('[data-campo="costoViaje"]');
        if (inTv) inTv.placeholder = d && d.toneladasViaje != null ? fmtDef(d.toneladasViaje) : '';
        if (inCv) inCv.placeholder = d && d.costoViaje != null ? fmtDef(d.costoViaje) : '';
        const delCom = c && tr && (c.transportes || []).some(x => x.tipoTransporteId === tr.id);
        texto(fila, 'tvOrigen', !tr ? 'Elige el transporte.' : d && d.toneladasViaje != null
          ? 'Por omisión ' + UI.num(d.toneladasViaje, 2) + ' t: ' + (delCom ? 'lo que cabe de «' + c.nombre + '» en «' + tr.nombre + '» (Commodities › Toneladas por viaje).' : 'la capacidad de «' + tr.nombre + '» (Logística › Transportes).')
          : 'Sin toneladas por viaje en Commodities ni capacidad del transporte en Logística › Transportes.');
        texto(fila, 'cvOrigen', !punto || !tr ? 'Elige el punto de venta y el transporte.' : !fab ? 'Elige la fábrica para buscar la tarifa.'
          : d && d.costoViaje != null ? 'Por omisión ' + UI.mxn(d.costoViaje, 0) + ': la tarifa de «' + fab.nombre + '» a «' + punto.nombre + '» en «' + tr.nombre + '».'
            : 'No hay tarifa de «' + fab.nombre + '» a «' + punto.nombre + '» en «' + tr.nombre + '»: captúrala en Logística › Tarifario o aquí.');
        if (!disp) {
          texto(fila, 'fleteContrato', m.modalidad === 'directa' ? '' : 'Flete del contrato: ' + UI.mxn(l.fleteContrato, 0) + ' al mes' +
            (l.kg > 0 && l.fleteContrato > 0 ? ' (' + UI.mxn(l.fleteContrato / l.kg, 4) + '/kg).' : '.'));
        }

        const kv = (k, v, clase) => '<div><div class="k">' + h(k) + '</div><div class="v tabular' + (clase ? ' ' + clase : '') + '">' + h(v) + '</div></div>';
        html(fila, 'resultado',
          kv(disp ? 'Cobro a la fábrica' : 'Ingreso por venta', UI.mxn(l.ingreso, 0)) +
          kv(disp ? 'Costo de disponer' : 'Costo del material', UI.mxn(l.costoMaterial, 0)) +
          kv('Viajes', l.viajes == null ? '—' : UI.num(l.viajes, 2)) +
          kv('Flete local', UI.mxn(l.fleteLocal, 0)) +
          kv('Flete del contrato', UI.mxn(l.fleteContrato, 0)) +
          kv('Margen', UI.mxn(l.margen, 0), l.margen < 0 ? 'neg' : l.margen > 0 ? 'pos' : '') +
          kv('Margen por tonelada', l.margenPorTon == null ? '—' : UI.mxn(l.margenPorTon, 0)));
        html(fila, 'avisos', avisos.map(a => '<li class="' + (a.nivel === 'falta' ? 'es-falta' : 'es-aviso') + '">' +
          '<strong>' + (a.nivel === 'falta' ? 'Falta.' : 'Aviso.') + '</strong> ' + h(a.texto) + '</li>').join(''));
      }

      // Personal
      let operadores = 0, costoPer = 0;
      for (const x of b.personal) {
        const fila = perLista.querySelector(selector('data-per', x._k));
        const t = porId(E.tiposOperador, x.tipoOperadorId);
        const unit = t ? PY.costoOperador(t) : null;
        const cant = esNum(x.cantidad) && Number.isInteger(x.cantidad) && x.cantidad > 0 ? x.cantidad : null;
        if (cant) operadores += cant;
        if (cant && unit != null) costoPer += cant * unit;
        if (fila) texto(fila, 'costo', !t ? '' : unit == null ? 'sin sueldo en Personal'
          : (cant ? UI.num(cant) + ' × ' : '') + UI.mxn(unit, 0) + (cant ? ' = ' + UI.mxn(cant * unit, 0) : ' c/u') + ' al mes');
      }
      texto(cont, 'perTotal', b.personal.length ? UI.num(operadores) + (operadores === 1 ? ' operador · ' : ' operadores · ') + UI.mxn(costoPer, 0) + '/mes' : '');

      pintarResumen();
      if (errores) revalidar();
    }

    function pintarResumen() {
      const r = (n, t, clase) => { const el = cont.querySelector('[data-r="' + n + '"]'); el.textContent = t; if (clase != null) el.className = 'v ' + clase; };
      const signo = v => (v < 0 ? 'neg' : v > 0 ? 'pos' : '');
      r('ingresos', UI.mxn(caso.ingresos.total, 0));
      r('egresos', UI.mxn(caso.egresos.total, 0));
      r('ebitda', UI.mxn(caso.ebitda, 0), signo(caso.ebitda));
      r('margen', UI.pct(caso.margenEbitda), signo(caso.margenEbitda || 0));
      r('toneladas', UI.num(caso.toneladas, 2));
      r('contrato', caso.proyeccion.ebitda == null ? '—' : UI.mxn(caso.proyeccion.ebitda, 0), signo(caso.proyeccion.ebitda || 0));
      const faltas = caso.avisos.filter(a => a.nivel === 'falta');
      const otros = caso.avisos.filter(a => a.nivel !== 'falta');
      const boton = cont.querySelector('[data-r="estado"]');
      boton.innerHTML = (faltas.length
        ? '<span class="badge danger">Incompleto: ' + h(faltas.length) + (faltas.length === 1 ? ' faltante' : ' faltantes') + '</span>'
        : '<span class="badge success">Caso completo</span>') +
        (otros.length ? ' <span class="badge warning">' + h(otros.length) + (otros.length === 1 ? ' aviso' : ' avisos') + '</span>' : '') +
        (caso.avisos.length ? ' <span class="pry-res-ver">' + (boton.getAttribute('aria-expanded') === 'true' ? 'Ocultar' : 'Ver') + '</span>' : '');
      boton.disabled = !caso.avisos.length;
      const panel = cont.querySelector('#pry-res-panel');
      if (!caso.avisos.length) { panel.hidden = true; boton.setAttribute('aria-expanded', 'false'); }
      const item = a => {
        const i = a.lineaId ? b.materiales.findIndex(m => m._k === a.lineaId) : -1;
        return '<li class="' + (a.nivel === 'falta' ? 'es-falta' : 'es-aviso') + '">' + h(a.texto) +
          (i >= 0 ? ' <button type="button" class="btn-link" data-accion="irMaterial" data-k="' + h(a.lineaId) + '">Ir al material ' + (i + 1) + '</button>' : '') + '</li>';
      };
      panel.innerHTML = '<div class="pry-res-tit"><strong>' + (faltas.length ? 'Lo que falta cuenta como 0: el caso no está terminado.' : 'El caso está completo.') + '</strong> ' +
        '<span class="muted">Precios al ' + h(FE.dia(caso.fechaPrecios)) + (caso.fx != null ? ' · tipo de cambio ' + h(UI.cotizacion(caso.fx, 'mxn_usd')) : ' · sin tipo de cambio') + '</span></div>' +
        (faltas.length ? '<h4>Faltantes</h4><ul class="pry-avisos">' + faltas.map(item).join('') + '</ul>' : '') +
        (otros.length ? '<h4>Avisos</h4><ul class="pry-avisos">' + otros.map(item).join('') + '</ul>' : '');
    }

    // ── Validación a la vista ──

    function campoDe(ref) {
      if (ref.zona === 'p') return cont.querySelector('[data-p="' + ref.campo + '"]');
      const atr = ref.zona === 'm' ? 'data-m' : ref.zona === 'per' ? 'data-per' : 'data-otro';
      const fila = cont.querySelector(selector(atr, ref.k));
      return fila ? fila.querySelector('[data-campo="' + ref.campo + '"]') : null;
    }
    function pintarErrores(lista) {
      const caja = cont.querySelector('.pry-errores');
      for (const el of cont.querySelectorAll('[aria-invalid="true"]')) el.removeAttribute('aria-invalid');
      caja.className = 'alert danger pry-errores';
      if (!lista || !lista.length) { caja.hidden = true; caja.innerHTML = ''; return; }
      caja.innerHTML = '<strong>Corrige ' + (lista.length === 1 ? 'esto' : 'estos ' + lista.length + ' datos') + ' antes de guardar:</strong><ul>' +
        lista.map(e => '<li>' + h(e.texto) + '</li>').join('') + '</ul>';
      caja.hidden = false;
      for (const e of lista) { const el = campoDe(e.ref); if (el) el.setAttribute('aria-invalid', 'true'); }
    }
    function revalidar() {
      errores = validar(b, E, hoy);
      pintarErrores(errores);
      if (!errores.length) errores = null;
    }
    // Abre el detalle de los materiales cuyo campo con error vive ahí y lleva el foco al primero.
    function mostrarErrores(lista) {
      for (const e of lista) {
        if (e.ref.zona !== 'm' || abiertos.has(e.ref.k)) continue;
        const fila = matLista.querySelector(selector('data-m', e.ref.k));
        if (fila && !fila.querySelector('.pry-mat-linea [data-campo="' + e.ref.campo + '"]')) {
          abiertos.add(e.ref.k);
          repintarMaterial(e.ref.k);
        }
      }
      recalcular();
      pintarErrores(lista);
      const primero = lista.map(e => campoDe(e.ref)).find(Boolean);
      if (primero) { primero.focus({ preventScroll: true }); primero.scrollIntoView({ block: 'center' }); }
      else cont.querySelector('.pry-errores').scrollIntoView({ block: 'center' });
    }

    // ── Captura ──

    const ESTRUCTURA = new Set(['commodityId', 'compraModo']);
    function alCambiar(el, esChange) {
      if (!edita) return;
      let campo;
      if (el.dataset.p) {
        campo = el.dataset.p;
        if (campo === 'redondearViajes') b.redondearViajes = el.checked;
        else if (campo === 'meses') b.meses = capturado(el.value);
        else if (campo === 'fechaInicio' || campo === 'preciosAl') b[campo] = el.value || null;
        else if (campo === 'fabricaId') b.fabricaId = el.value || null;
        else b[campo] = el.value;
        // Los contratos de compra que se ofrecen dependen de la fecha de referencia: «Precios al» y la fecha de inicio.
        if ((campo === 'preciosAl' || campo === 'fechaInicio') && esChange) pintarMateriales();
      } else {
        campo = el.dataset.campo;
        if (!campo) return;
        const fM = el.closest('[data-m]'), fP = el.closest('[data-per]'), fO = el.closest('[data-otro]');
        const NUM = /^(toneladasMes|precioCompra|precioVenta|toneladasViaje|costoViaje|cantidad|montoMensual)$/;
        const v = NUM.test(campo) ? capturado(el.value) : el.tagName === 'SELECT' && campo !== 'tipo' && campo !== 'modalidad' && campo !== 'compraModo' ? el.value || null : el.value;
        if (fM) {
          const m = b.materiales.find(x => x._k === fM.dataset.m);
          if (!m) return;
          m[campo] = v;
          if (campo === 'commodityId' && tipoDe(E, v) === 'disposicion') {
            m.compraModo = 'fijo'; m.contratoCompraId = null; m.modalidad = 'directa';
          }
          if (campo === 'compraModo' && v === 'fijo') m.contratoCompraId = null;
          if (esChange && ESTRUCTURA.has(campo)) repintarMaterial(m._k, '[data-campo="' + campo + '"]');
        } else if (fP) {
          const x = b.personal.find(y => y._k === fP.dataset.per);
          if (!x) return;
          x[campo] = v;
          if (esChange && campo === 'tipoOperadorId') {
            pintarPersonal();
            const el2 = perLista.querySelector(selector('data-per', x._k) + ' [data-campo="tipoOperadorId"]');
            if (el2) el2.focus();
          }
        } else if (fO) {
          const o = b.otros.find(y => y._k === fO.dataset.otro);
          if (!o) return;
          o[campo] = v;
        } else return;
      }
      el.removeAttribute('aria-invalid');
      recalcular();
    }
    cont.addEventListener('input', ev => alCambiar(ev.target, false));
    cont.addEventListener('change', ev => alCambiar(ev.target, true));

    const filaK = (el, atr) => { const f = el.closest('[' + atr + ']'); return f ? f.getAttribute(atr) : null; };
    function moverMaterial(el, d) {
      const k = filaK(el, 'data-m');
      const i = b.materiales.findIndex(m => m._k === k);
      const j = i + d;
      if (i < 0 || j < 0 || j >= b.materiales.length) return;
      const [m] = b.materiales.splice(i, 1);
      b.materiales.splice(j, 0, m);
      pintarMateriales();
      recalcular();
      const boton = matLista.querySelector(selector('data-m', k) + ' [data-accion="' + (d < 0 ? 'subir' : 'bajar') + '"]');
      const destino = boton && !boton.disabled ? boton : matLista.querySelector(selector('data-m', k) + ' [data-accion="' + (d < 0 ? 'bajar' : 'subir') + '"]');
      if (destino) destino.focus();
    }

    // La caja de arriba con lo que pasó al guardar: `tipo` es la clase de la alerta (danger o warning).
    function avisoGuardado(contenido, tipo) {
      const caja = cont.querySelector('.pry-errores');
      caja.className = 'alert ' + tipo + ' pry-errores';
      caja.innerHTML = contenido;
      caja.hidden = false;
      caja.scrollIntoView({ block: 'center' });
    }
    const botonRecargar = texto => '<button type="button" class="btn small" data-accion="recargar">' + h(texto) + '</button>';

    // Guarda y devuelve el id, o null si no se guardó (y ya dijo por qué en la caja de arriba). Nunca pisa lo que
    // guardó otra persona: manda la versión que se leyó y la base rechaza (PRV01) si ya no es la guardada.
    async function guardar() {
      if (vistaVieja) {
        avisoGuardado('<strong>Recarga antes de volver a guardar.</strong> El último guardado sí entró, pero la vista no se ' +
          'actualizó y esta pantalla ya no tiene la versión guardada. ' + botonRecargar('Recargar ahora'), 'warning');
        return null;
      }
      const lista = validar(b, E, hoy);
      if (lista.length) {
        errores = lista;
        mostrarErrores(lista);
        UI.aviso(lista.length === 1 ? 'Corrige un dato antes de guardar.' : 'Corrige ' + lista.length + ' datos antes de guardar.', 'error');
        return null;
      }
      errores = null;
      pintarErrores(null);
      const nombre = String(b.nombre).trim();
      let id;
      try {
        id = await DB().guardar('proyecto', carga(b, E));
      } catch (e) {
        if (e && e.guardado) {
          // La escritura entró y falló la recarga: el proyecto existe. Se adopta su id y se pide recargar.
          b.id = b.id || e.id || null;
          base = firma(b, E);
          vistaVieja = true;
          recalcular();
          avisoGuardado('<strong>' + h(e.message) + '</strong> ' + botonRecargar('Recargar ahora'), 'warning');
          return null;
        }
        if (e && e.conflicto) {
          avisoGuardado('<strong>No se guardó.</strong> ' + h(e.message) +
            '<p class="pry-conflicto">Para conservar lo tuyo, abre <a href="' + h(UI.armarHash('proyectos', b.id)) + '" target="_blank" rel="noopener">' +
            'la versión guardada en otra pestaña</a>, copia ahí tus cambios y guárdalos.</p>' +
            '<div class="pry-conflicto-acc">' + botonRecargar('Recargar la versión guardada') +
            '<button type="button" class="btn small" data-accion="seguirEditando">Seguir editando</button></div>', 'danger');
          return null;
        }
        avisoGuardado('<strong>No se guardó.</strong> ' + h(e && e.message ? e.message : String(e)), 'danger');
        if (e && e.sesionVencida) throw e;   // ui-base avisa y manda a entrar
        if (!(e && (e.traducido || e.validacion))) console.error(e);
        return null;
      }
      // La versión nueva es la que se acaba de leer: el siguiente guardado la manda.
      const guardado = porId(E.proyectos, id);
      b.id = id;
      b.actualizadoEn = guardado ? guardado.actualizadoEn : null;
      base = firma(b, E);
      UI.aviso('Se guardó «' + nombre + '».', 'ok');
      return id;
    }

    // Guardar y «Ver caso de negocio» comparten un solo guardado en curso: el segundo clic no manda otro, se suma al
    // que corre. Al terminar se va al caso si alguno lo pidió; si no, al proyecto guardado.
    function pedirGuardado(destino) {
      if (destino === 'caso') alTerminar = 'caso';
      if (enCurso) return enCurso;
      alTerminar = destino;
      const btn = cont.querySelector('.pry-cabeza [data-accion="guardar"]');
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = 'Guardando…';
      const eraNuevo = !original;
      enCurso = (async () => {
        try {
          const id = await guardar();
          if (!id) return;
          if (alTerminar === 'caso') { await UI.ir('caso', id); return; }
          if (eraNuevo) {
            abiertosPor.set(id, new Set([...abiertos].filter(k => b.materiales.some(m => m.id === k))));
            await UI.ir('proyectos', id);
          } else await UI.refrescar();
        } finally {
          enCurso = null;
          btn.disabled = false;
          btn.removeAttribute('aria-busy');
          btn.textContent = 'Guardar';
        }
      })();
      return enCurso;
    }

    UI.acciones(cont, {
      agregarMaterial: () => {
        const m = materialVacio();
        b.materiales.push(m);
        pintarMateriales();
        recalcular();
        const el = matLista.querySelector(selector('data-m', m._k) + ' [data-campo="commodityId"]');
        if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' }); }
      },
      quitarMaterial: el => {
        const k = filaK(el, 'data-m');
        const i = b.materiales.findIndex(m => m._k === k);
        if (i < 0) return;
        b.materiales.splice(i, 1);
        abiertos.delete(k);
        pintarMateriales();
        recalcular();
        const sig = matLista.querySelectorAll('.pry-mat')[Math.min(i, b.materiales.length - 1)];
        const foco = sig ? sig.querySelector('[data-campo="commodityId"]') : cont.querySelector('[data-accion="agregarMaterial"]');
        if (foco) foco.focus();
      },
      subir: el => moverMaterial(el, -1),
      bajar: el => moverMaterial(el, 1),
      detalle: el => {
        const fila = el.closest('[data-m]');
        if (!fila) return;
        const k = fila.dataset.m;
        const abrir = !abiertos.has(k);
        if (abrir) abiertos.add(k); else abiertos.delete(k);
        fila.classList.toggle('abierto', abrir);
        fila.querySelector('.pry-det').hidden = !abrir;
        const b2 = fila.querySelector('.pry-acc [data-accion="detalle"]');
        b2.setAttribute('aria-expanded', String(abrir));
        b2.textContent = abrir ? 'Ocultar' : 'Detalle';
        if (abrir && el.classList.contains('pry-destino')) {
          const s = fila.querySelector('[data-campo="puntoVentaId"]');
          if (s && !s.disabled) s.focus();
        }
      },
      ventaDefecto: el => {
        const k = filaK(el, 'data-m');
        const m = b.materiales.find(x => x._k === k);
        if (!m) return;
        m.precioVenta = null;
        const inp = matLista.querySelector(selector('data-m', k) + ' [data-campo="precioVenta"]');
        if (inp) { inp.value = ''; inp.removeAttribute('aria-invalid'); inp.focus(); }
        recalcular();
      },
      agregarPersonal: () => {
        const usados = new Set(b.personal.map(x => x.tipoOperadorId));
        if (E.tiposOperador.filter(t => t.activo !== false).every(t => usados.has(t.id))) {
          UI.aviso(E.tiposOperador.length ? 'Ya están todos los tipos de operador: cambia la cantidad del que necesites.'
            : 'No hay tipos de operador: dalos de alta en Personal.', 'info');
          return;
        }
        const x = personalVacio();
        b.personal.push(x);
        pintarPersonal();
        recalcular();
        const el = perLista.querySelector(selector('data-per', x._k) + ' [data-campo="tipoOperadorId"]');
        if (el) el.focus();
      },
      quitarPersonal: el => {
        const k = filaK(el, 'data-per');
        b.personal = b.personal.filter(x => x._k !== k);
        pintarPersonal();
        recalcular();
        const foco = perLista.querySelector('[data-campo="tipoOperadorId"]') || cont.querySelector('[data-accion="agregarPersonal"]');
        if (foco) foco.focus();
      },
      agregarOtro: () => {
        const o = otroVacio();
        b.otros.push(o);
        pintarOtros();
        recalcular();
        const el = otrosLista.querySelector(selector('data-otro', o._k) + ' [data-campo="concepto"]');
        if (el) el.focus();
      },
      quitarOtro: el => {
        const k = filaK(el, 'data-otro');
        b.otros = b.otros.filter(o => o._k !== k);
        pintarOtros();
        recalcular();
        const foco = otrosLista.querySelector('[data-campo="concepto"]') || cont.querySelector('[data-accion="agregarOtro"]');
        if (foco) foco.focus();
      },
      avisos: el => {
        const panel = cont.querySelector('#pry-res-panel');
        panel.hidden = !panel.hidden;
        el.setAttribute('aria-expanded', String(!panel.hidden));
        const ver = el.querySelector('.pry-res-ver');
        if (ver) ver.textContent = panel.hidden ? 'Ver' : 'Ocultar';
      },
      irMaterial: el => {
        const k = el.dataset.k;
        if (!abiertos.has(k)) { abiertos.add(k); repintarMaterial(k); recalcular(); }
        const fila = matLista.querySelector(selector('data-m', k));
        if (!fila) return;
        fila.scrollIntoView({ block: 'start' });
        const foco = fila.querySelector('[data-campo="commodityId"]');
        if (foco) foco.focus({ preventScroll: true });
      },
      guardar: () => pedirGuardado('editor'),
      verCaso: () => {
        // Con cambios, sin guardar aún o con la vista sin recargar, pasa por el guardado (que dice qué falta).
        if (enCurso || vistaVieja || (edita && (sucio() || !b.id))) return pedirGuardado('caso');
        return UI.ir('caso', b.id);
      },
      // Sale a la lista; con cambios sin guardar, la guarda de salida pregunta.
      cancelar: () => UI.ir('proyectos'),
      // Tras un conflicto o un guardado sin recarga: lee la base y muestra la versión guardada. Lo capturado se pierde,
      // así que con cambios sin guardar pregunta antes.
      recargar: el => UI.conBoton(el, async () => {
        if (sucio() && !(await UI.confirmar('Se descartan tus cambios sin guardar en «' + nombreVisible() + '» y se muestra la versión ' +
          'que está guardada. ¿Recargar?', { boton: 'Recargar y descartar mis cambios', peligro: true }))) return;
        await DB().cargar();
        UI.antesDeSalir(null);
        if (!original && b.id) await UI.ir('proyectos', b.id);
        else await UI.refrescar();
      }),
      seguirEditando: () => {
        const caja = cont.querySelector('.pry-errores');
        caja.hidden = true;
        caja.innerHTML = '';
        const n = cont.querySelector('[data-p="nombre"]');
        if (n) n.focus({ preventScroll: true });
      },
      eliminar: el => UI.conBoton(el, async () => {
        const nombre = original.nombre;
        if (!(await UI.confirmar('¿Eliminar el proyecto «' + nombre + '» con sus materiales, personal y otros? No se puede deshacer.', { boton: 'Eliminar', peligro: true }))) return;
        try {
          await DB().eliminar('proyecto', original.id);
          UI.aviso('«' + nombre + '» se eliminó.', 'ok');
        } catch (e) {
          if (!(e && e.guardado)) throw e;
          UI.aviso(e.message, 'error');   // se eliminó; la vista no se actualizó
        }
        UI.antesDeSalir(null);
        abiertosPor.delete(original.id);
        await UI.ir('proyectos');
      })
    });

    pintarMateriales();
    pintarPersonal();
    pintarOtros();
    recalcular();
    // Un proyecto nuevo empieza por el nombre (ui-base.js respeta el foco que pone el render).
    if (!original) cont.querySelector('[data-p="nombre"]').focus();
  }

  UI.registrar({ id: 'proyectos', titulo: 'Proyectos', orden: 10, render });
})(typeof window !== 'undefined' ? window : globalThis);
