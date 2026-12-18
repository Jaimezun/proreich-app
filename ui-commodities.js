// Pantalla «Commodities» (docs/diseno.md §5): la tabla con buscador y orden por nombre y el modal de alta y edición,
// con el valor por kg (capturado o calculado por el contrato de venta), el desglose bruto, flete del contrato y neto,
// el contenido metálico (lo que valúan los contratos por fórmula, de venta y de compra), las toneladas por viaje y el
// histórico del valor. Es la de «Commodities de producción» del ERP sin propuestas ni permisos.
// Lo puro (contenidos en % o g/t, validaciones, búsqueda, orden, usos y metales a capturar) se prueba con node:
// tests/ui-commodities.test.js. En el navegador queda además en window.UiCommodities (lo usa ui-contratos.js).
(function (global) {
  'use strict';

  const doc = global.document || null;
  const enNode = typeof module !== 'undefined' && module.exports;

  // ---------- Puro ----------

  const CE = () => global.ContratosEngine || (enNode ? require('./contratos-engine.js') : null);
  const UIB = () => global.UI || (enNode ? require('./ui-base.js') : null);
  const FEB = () => global.FechasEngine || (enNode ? require('./fechas-engine.js') : null);
  const PEB = () => global.PreciosEngine || (enNode ? require('./precios-engine.js') : null);
  const esBase = metal => { const m = CE().metal(metal); return !!m && m.tipoLey === 'fraccion'; };
  const nombreMetal = metal => { const m = CE().metal(metal); return m ? m.nombre : String(metal); };
  const unidadLey = metal => (esBase(metal) ? '%' : 'g/t');
  // Tope del contenido de un precioso: un millón de gramos por tonelada es el material puro.
  const MAX_GPT = 1e6;

  // La base guarda los metales base en fracción y los preciosos en g/t; la pantalla captura % y g/t.
  function leyAUi(metal, valor) {
    if (valor == null || valor === '') return '';
    const n = Number(valor);
    if (!Number.isFinite(n)) return '';
    return esBase(metal) ? Math.round(n * 100 * 1e6) / 1e6 : n;
  }
  function leyADb(metal, valor) {
    return esBase(metal) ? Math.round(valor / 100 * 1e10) / 1e10 : valor;
  }

  // Contenidos ya en la unidad de la base → texto del error o null.
  function errorMetales(metales) {
    for (const m of metales) {
      const n = m.contenido;
      if (!Number.isFinite(n)) return 'El contenido de ' + nombreMetal(m.metal) + ' no es un número.';
      if (n < 0) return 'El contenido de ' + nombreMetal(m.metal) + ' no puede ser negativo.';
      if (esBase(m.metal) && n > 1 + 1e-12) return 'El contenido de ' + nombreMetal(m.metal) + ' no puede pasar de 100 %.';
      if (!esBase(m.metal) && n > MAX_GPT) return 'El contenido de ' + nombreMetal(m.metal) + ' no puede pasar de 1,000,000 g/t (el metal puro).';
    }
    const suma = metales.filter(m => esBase(m.metal)).reduce((s, m) => s + m.contenido, 0);
    if (suma > 1 + 1e-9) {
      return 'Los metales base suman ' + (Math.round(suma * 100 * 100) / 100) + ' %: entre todos no pueden pasar de 100 %.';
    }
    return null;
  }

  // Busca por palabras, sin acentos, en el nombre, las notas y el nombre del contrato ligado; de baja al final; orden
  // por nombre.
  function filtrarYOrdenar(lista, texto, orden, contratoDe) {
    const pasa = c => UIB().coincide(texto, c.nombre, c.notas, (contratoDe(c) || {}).nombre);
    const dir = orden === 'nombre_desc' ? -1 : 1;
    return (lista || []).filter(pasa).slice().sort((a, b) =>
      (a.activo === false) - (b.activo === false) ||
      dir * String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es', { sensitivity: 'base' }));
  }

  // Proyectos que tienen el commodity en algún renglón.
  function proyectosQueUsan(id, proyectos) {
    return (proyectos || []).filter(p => (p.materiales || []).some(m => m && m.commodityId === id)).length;
  }

  // Lo que impide borrar un commodity (la base lo respalda con FK restrict): los proyectos que lo tienen en un
  // renglón, las listas de precios de los contratos y los puntos de venta que lo compran.
  function usos(id, estado) {
    const e = estado || {};
    return {
      proyectos: proyectosQueUsan(id, e.proyectos),
      listas: (e.contratos || []).filter(k => (k.precios || []).some(p => p.commodityId === id)).map(k => k.nombre),
      puntos: (e.puntosVenta || []).filter(p => (p.commodities || []).includes(id)).length
    };
  }
  // El predicado de UI.quitarOBaja («se usa en 2 proyectos y en la lista de precios de «X»»), o null si nada lo usa.
  function textoUso(u) {
    const partes = [];
    if (u.proyectos) partes.push('en ' + u.proyectos + (u.proyectos === 1 ? ' proyecto' : ' proyectos'));
    if (u.listas.length) partes.push((u.listas.length === 1 ? 'en la lista de precios de ' : 'en las listas de precios de ') + u.listas.map(n => '«' + n + '»').join(', '));
    if (u.puntos) partes.push('en ' + u.puntos + (u.puntos === 1 ? ' punto de venta' : ' puntos de venta'));
    if (!partes.length) return null;
    return 'se usa ' + (partes.length === 1 ? partes[0] : partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1]);
  }

  // Metales del «Contenido metálico» de un commodity de ingreso, en el orden de ContratosEngine.METALES: los que paga
  // su contrato de venta por fórmula, los que pagan los contratos de compra por fórmula activos (los que pueden
  // comprarlo en un proyecto), los que ya tienen contenido y los agregados a mano. Cada uno con quién lo paga.
  // → [{ metal, venta: boolean, compras: [nombre] }]
  function metalesDelContenido({ venta, compras, capturados, extras } = {}) {
    const de = new Map();
    const fila = metal => { if (!de.has(metal)) de.set(metal, { metal, venta: false, compras: [] }); return de.get(metal); };
    if (venta && venta.tipoPrecio === 'formula') for (const m of venta.metales || []) fila(m.metal).venta = true;
    for (const k of compras || []) {
      if (k.lado !== 'compra' || k.tipoPrecio !== 'formula' || k.activo === false) continue;
      for (const m of k.metales || []) { const f = fila(m.metal); if (!f.compras.includes(k.nombre)) f.compras.push(k.nombre); }
    }
    for (const m of capturados || []) fila(m);
    for (const m of extras || []) fila(m);
    return CE().METALES.map(m => de.get(m.key)).filter(Boolean);
  }

  // Quién paga un metal del contenido (una fila de metalesDelContenido), con el verbo en número:
  // «Lo paga su contrato de venta.», «Lo pagan 3 contratos de compra (…).», «Lo pagan su contrato de venta y …».
  function quienLoPaga(f) {
    const partes = [];
    if (f.venta) partes.push('su contrato de venta');
    if (f.compras.length) {
      partes.push(f.compras.length === 1 ? 'el contrato de compra «' + f.compras[0] + '»'
        : f.compras.length + ' contratos de compra (' + f.compras.map(n => '«' + n + '»').join(', ') + ')');
    }
    if (!partes.length) return 'Ningún contrato por fórmula lo paga.';
    return (partes.length > 1 || f.compras.length > 1 ? 'Lo pagan ' : 'Lo paga ') + partes.join(' y ') + '.';
  }

  // Un contrato que hoy todavía no empieza (PreciosEngine.estadoContrato 'futuro').
  const porIniciar = (k, hoy) => !!k && PEB().estadoContrato(k, hoy).estado === 'futuro';

  // Contratos de venta que se ofrecen para un commodity: los vigentes hoy y los por iniciar (desde ese día los usan
  // los proyectos que arrancan entonces), más el que ya tiene ligado aunque no lo esté.
  function contratosVentaOfrecidos(contratos, actual, hoy) {
    return (contratos || []).filter(k => k.lado === 'venta' &&
      (k.id === actual || PEB().contratoVigente(k, hoy).vigente || porIniciar(k, hoy)));
  }

  // Contratos de venta por lista que incluyen al commodity: [{ contrato, precio, unidad }].
  function listasQueLoIncluyen(id, contratos) {
    const out = [];
    for (const k of contratos || []) {
      if (k.lado !== 'venta' || k.tipoPrecio !== 'fijo' || k.activo === false) continue;
      const p = (k.precios || []).find(x => x.commodityId === id);
      if (p) out.push({ contrato: k, precio: p.precio, unidad: p.unidad });
    }
    return out;
  }

  // Lo que la edge dejó en «omitidos» para un commodity: «Nombre: motivo; conserva su valor» → el motivo, o null.
  function motivoOmitido(omitidos, nombre) {
    const pre = nombre + ': ';
    const o = (omitidos || []).find(x => typeof x === 'string' && x.startsWith(pre));
    return o ? FEB().textoLatino(o.slice(pre.length).replace(/; conserva su valor$/, '')) : null;
  }

  // Insignia del estado de vigencia de un contrato (PreciosEngine.estadoContrato).
  function insigniaEstado(e) {
    const d = e && e.dias;
    switch (e && e.estado) {
      case 'vigente': return { clase: 'success', texto: 'Vigente' };
      case 'por_vencer': return { clase: 'warning', texto: 'Vence en ' + d + (d === 1 ? ' día' : ' días') };
      case 'vencido': return { clase: 'danger', texto: 'Vencido' };
      case 'futuro': return { clase: 'info', texto: 'Por iniciar' + (d != null ? ' (en ' + d + (d === 1 ? ' día)' : ' días)') : '') };
      default: return { clase: 'neutral', texto: 'De baja' };
    }
  }

  const redondear4 = v => Math.round(v * 1e4) / 1e4;
  // Dos listas de contenidos iguales (en la unidad de la base), sin importar el orden.
  function mismosMetales(a, b) {
    const k = l => (l || []).map(m => m.metal + '=' + Number(m.contenido)).sort().join('|');
    return k(a) === k(b);
  }

  const puro = {
    leyAUi, leyADb, errorMetales, filtrarYOrdenar, proyectosQueUsan, usos, textoUso, metalesDelContenido, quienLoPaga,
    porIniciar, contratosVentaOfrecidos, listasQueLoIncluyen, motivoOmitido, insigniaEstado, redondear4, mismosMetales
  };
  if (enNode) module.exports = puro;
  global.UiCommodities = puro;
  if (!doc || !global.UI) return;

  // ---------- Pantalla ----------

  const UI = global.UI, DB = global.DB;
  const PY = global.ProyectoEngine, PE = global.PreciosEngine, FE = global.FechasEngine;
  const vista = { busqueda: '', orden: 'nombre_asc' };

  const dos = n => String(n).padStart(2, '0');
  const hoyLocal = () => { const d = new Date(); return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()); };
  const porKg = v => UI.mxn(v) + '/kg';
  const contratoPorId = id => (id ? DB.estado.contratos.find(k => k.id === id) || null : null);
  const contratoDe = c => contratoPorId(c.contratoVentaId);

  function badge(clase, texto, titulo) {
    return '<span class="badge ' + UI.esc(clase) + '"' + (titulo ? ' title="' + UI.esc(titulo) + '"' : '') + '>' + UI.esc(texto) + '</span>';
  }

  function render(cont) {
    cont.innerHTML =
      '<div class="barra"><h2>Commodities</h2><span class="crece"></span>' +
      '<button type="button" class="btn primary" data-accion="nuevo" data-edita>+ Nuevo commodity</button></div>' +
      '<p class="muted">El valor por kg es el bruto, sin flete. Con contrato de venta lo calcula el contrato con los precios ' +
      'vigentes; sin contrato se captura aquí. En un commodity de disposición es lo que cuesta disponerlo.</p>' +
      '<div class="row" style="margin-bottom:12px">' +
      '<div class="field" style="flex:3;margin:0;min-width:200px"><label class="sr-only" for="com-buscar">Buscar commodity</label>' +
      '<input type="search" id="com-buscar" placeholder="Buscar por nombre, contrato o notas…" autocomplete="off" value="' + UI.esc(vista.busqueda) + '"></div>' +
      '<div class="field" style="flex:1;margin:0;min-width:150px"><label class="sr-only" for="com-orden">Orden</label>' +
      '<select id="com-orden"><option value="nombre_asc">Nombre A→Z</option><option value="nombre_desc">Nombre Z→A</option></select></div></div>' +
      '<div class="card tabla"><table><thead><tr><th scope="col">Nombre</th><th scope="col">Tipo</th><th scope="col" class="num">Valor por kg</th>' +
      '<th scope="col" class="num">Flete del contrato</th><th scope="col">Contrato de venta</th><th scope="col">Proyectos</th>' +
      '<th scope="col" aria-label="Acciones"></th></tr></thead><tbody id="com-filas"></tbody></table></div>' +
      '<p class="hint" id="com-cuenta"></p>';
    const buscar = cont.querySelector('#com-buscar');
    const orden = cont.querySelector('#com-orden');
    orden.value = vista.orden;
    buscar.addEventListener('input', () => { vista.busqueda = buscar.value; pintarFilas(cont); });
    orden.addEventListener('change', () => { vista.orden = orden.value; pintarFilas(cont); });
    pintarFilas(cont);

    const fila = el => DB.estado.commodities.find(c => c.id === el.dataset.id);
    UI.acciones(cont, {
      nuevo: () => abrirModal(null),
      abrir: el => { const c = fila(el); if (c) abrirModal(c); },
      baja: el => UI.conBoton(el, async () => {
        const c = fila(el);
        if (!c) return;
        const ok = await UI.confirmar('¿Dar de baja «' + c.nombre + '»? Deja de ofrecerse en las listas y en los proyectos nuevos; ' +
          'lo ya capturado lo conserva.', { boton: 'Dar de baja' });
        if (!ok) return;
        await DB.activar('commodity', c.id, false);
        UI.aviso('«' + c.nombre + '» quedó de baja.', 'ok');
        await UI.refrescar();
      }),
      reactivar: el => UI.conBoton(el, async () => {
        const c = fila(el);
        if (!c) return;
        await DB.activar('commodity', c.id, true);
        UI.aviso('«' + c.nombre + '» está activo otra vez.', 'ok');
        await UI.refrescar();
      }),
      // Lo que se sabe en uso no se intenta borrar: UI.quitarOBaja ofrece la baja.
      eliminar: el => UI.conBoton(el, () => {
        const c = fila(el);
        if (c) return UI.quitarOBaja('commodity', c, { enUso: textoUso(usos(c.id, DB.estado)) });
      })
    });
  }

  function pintarFilas(cont) {
    const tbody = cont.querySelector('#com-filas');
    const cuenta = cont.querySelector('#com-cuenta');
    const todos = DB.estado.commodities;
    if (!todos.length) {
      tbody.innerHTML = '<tr><td colspan="7"><div class="vacio">Aún no hay commodities. ' +
        (DB.puedeEditar() ? 'Da de alta el primero con «+ Nuevo commodity».' : 'Quien edita los da de alta aquí.') + '</div></td></tr>';
      cuenta.textContent = '';
      return;
    }
    const lista = filtrarYOrdenar(todos, vista.busqueda, vista.orden, contratoDe);
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="7"><div class="vacio">Ningún commodity coincide con «' + UI.esc(vista.busqueda.trim()) +
        '». Revisa la búsqueda o bórrala para ver todos.</div></td></tr>';
      cuenta.textContent = '';
      return;
    }
    const hoy = hoyLocal();
    const precios = PY.preciosAl(DB.estado.benchmarks, hoy);
    tbody.innerHTML = lista.map(c => filaHtml(c, precios, hoy)).join('');
    const baja = todos.filter(c => c.activo === false).length;
    cuenta.textContent = (lista.length === todos.length ? todos.length + ' commodities' : lista.length + ' de ' + todos.length + ' commodities') +
      (baja ? ' · ' + baja + ' de baja' : '');
  }

  function filaHtml(c, precios, hoy) {
    const id = UI.esc(c.id);
    const deBaja = c.activo === false;
    const ct = contratoDe(c);
    const disp = c.tipo === 'disposicion';
    const r = ct ? PY.valuar(ct, c, precios, hoy) : null;
    // Un contrato por iniciar: el catálogo conserva su valor hasta que empiece; con los precios de hoy daría `rFut`.
    const rFut = ct && porIniciar(ct, hoy) ? PY.valuar(ct, c, precios, hoy, ct.desde) : null;

    let valor = UI.esc(porKg(c.valor));
    if (rFut) {
      valor += '<div>' + badge('info', 'Contrato por iniciar', 'Hasta el ' + FE.dia(ct.desde) + ' conserva este valor; los proyectos que arrancan desde esa fecha ya usan el contrato') + '</div>' +
        '<div class="hint">' + (rFut.bruto != null ? 'Desde el ' + UI.esc(FE.dia(ct.desde)) + ', con los precios de hoy: ' + UI.esc(porKg(rFut.bruto))
          : 'Desde el ' + UI.esc(FE.dia(ct.desde)) + '; no se puede calcular: ' + UI.esc(rFut.motivo)) + '</div>';
    } else if (ct && r.bruto == null) {
      valor += '<div>' + badge('warning', 'Conserva su último valor', 'No se puede calcular con el contrato: ' + r.motivo) + '</div>';
    } else if (ct && Math.abs(redondear4(r.bruto) - Number(c.valor)) >= 0.00005) {
      valor += '<div class="hint" title="El valor guardado se actualiza con «Actualizar ahora» en Precios o en la corrida diaria">' +
        'Con los precios de hoy: ' + UI.esc(porKg(r.bruto)) + '</div>';
    } else if (!ct && !disp && !(Number(c.valor) > 0)) {
      valor += '<div>' + badge('danger', 'Sin precio', 'En 0, los proyectos lo marcan como faltante') + '</div>';
    }

    let flete = '<span class="muted">—</span>';
    const rf = rFut || r;
    if (ct && rf.flete === 0) flete = '<span class="muted">Sin flete</span>';
    else if (ct && rf.flete != null) flete = UI.esc(porKg(rf.flete));
    else if (ct) flete = '<span class="muted" title="' + UI.esc(rf.motivo || '') + '">—</span>';

    let contrato;
    if (ct) {
      const e = insigniaEstado(PE.estadoContrato(ct, hoy));
      contrato = UI.esc(ct.nombre) + ' ' + badge(e.clase, e.texto) +
        '<div class="hint">' + (ct.tipoPrecio === 'fijo' ? 'Lista de precios' : 'Por fórmula') + '</div>';
    } else {
      contrato = '<span class="muted">' + (disp ? 'No aplica' : 'Precio manual') + '</span>';
      const listas = disp ? [] : listasQueLoIncluyen(c.id, DB.estado.contratos);
      if (listas.length) {
        contrato += '<div class="hint">En la lista de ' + UI.esc(listas.map(l => '«' + l.contrato.nombre + '»').join(', ')) +
          ', que no se le aplica: elige el contrato para usarla.</div>';
      }
    }

    const usosP = proyectosQueUsan(c.id, DB.estado.proyectos);
    const proyectos = usosP ? badge('info', usosP + (usosP === 1 ? ' proyecto' : ' proyectos')) : '<span class="muted">—</span>';

    return '<tr' + (deBaja ? ' class="de-baja"' : '') + '>' +
      '<td style="min-width:140px"><button type="button" class="btn-link" style="text-align:left" data-accion="abrir" data-id="' + id + '"><strong>' + UI.esc(c.nombre) + '</strong></button>' +
      (deBaja ? ' ' + badge('inactive', 'De baja') : '') + '</td>' +
      '<td>' + (disp ? badge('purple', 'Disposición') : badge('success', 'Ingreso')) + '</td>' +
      '<td class="num">' + valor + '</td>' +
      '<td class="num">' + flete + '</td>' +
      '<td>' + contrato + '</td>' +
      '<td>' + proyectos + '</td>' +
      '<td class="acciones">' +
      '<button type="button" class="btn small" data-accion="abrir" data-id="' + id + '">' + (DB.puedeEditar() ? 'Editar' : 'Ver') + '</button>' +
      (deBaja
        ? '<button type="button" class="btn small" data-accion="reactivar" data-id="' + id + '" data-edita>Reactivar</button>'
        : '<button type="button" class="btn small" data-accion="baja" data-id="' + id + '" data-edita>Dar de baja</button>') +
      '<button type="button" class="btn small danger" data-accion="eliminar" data-id="' + id + '" data-edita>Eliminar</button>' +
      '</td></tr>';
  }

  // ---------- Modal ----------

  // Contratos de venta que se ofrecen: los vigentes hoy y los por iniciar (marcados con su inicio), más el que ya tiene
  // ligado aunque no lo esté (con su motivo).
  function opcionesContrato(actual, hoy) {
    const lista = contratosVentaOfrecidos(DB.estado.contratos, actual, hoy);
    let html = '<option value="">— Precio manual (sin contrato) —</option>';
    for (const k of lista) {
      const v = PE.contratoVigente(k, hoy);
      const extra = k.activo === false ? ' (de baja)' : v.vigente ? '' : porIniciar(k, hoy) ? ' (por iniciar: desde ' + FE.dia(k.desde) + ')'
        : ' (' + FE.textoLatino(v.motivo) + ')';
      html += '<option value="' + UI.esc(k.id) + '"' + (k.id === actual ? ' selected' : '') + '>' +
        UI.esc(k.nombre + ' · ' + (k.tipoPrecio === 'fijo' ? 'lista de precios' : 'por fórmula') + extra) + '</option>';
    }
    return html;
  }

  function transportesHtml(c) {
    const tons = new Map((c ? c.transportes : []).map(t => [t.tipoTransporteId, t.toneladas]));
    const lista = DB.estado.tiposTransporte.filter(t => t.activo !== false || tons.has(t.id));
    if (!lista.length) {
      return '<div class="alert info">No hay tipos de transporte activos. Se dan de alta en ' +
        '<a href="#logistica/transportes" data-ir="logistica" data-param="transportes">Logística › Transportes</a>.</div>';
    }
    return '<p class="hint" style="margin:0 0 6px">Cuántas toneladas de este material caben en un viaje. Vacío: no se ha capturado, ' +
      'y los proyectos usan la capacidad del transporte con un aviso.</p>' +
      '<div class="card tabla" style="margin-bottom:12px"><table class="compacta"><thead><tr><th scope="col">Transporte</th>' +
      '<th scope="col" class="num">Capacidad</th><th scope="col" class="num">Toneladas por viaje</th></tr></thead><tbody>' +
      lista.map(t => {
        const cap = Number(t.capacidadTon);
        return '<tr' + (t.activo === false ? ' class="de-baja"' : '') + '><td>' + UI.esc(t.nombre) +
          (t.activo === false ? ' ' + badge('inactive', 'De baja') : '') + '</td>' +
          '<td class="num">' + UI.esc(UI.num(cap) + ' t') + '</td>' +
          '<td class="num"><input type="text" inputmode="decimal" class="num" style="max-width:110px" data-transporte="' + UI.esc(t.id) +
          '" data-capacidad="' + UI.esc(cap) + '" data-nombre="' + UI.esc(t.nombre) + '" placeholder="' + UI.esc(UI.num(cap)) +
          '" aria-label="' + UI.esc('Toneladas por viaje en ' + t.nombre) + '" value="' + UI.esc(tons.has(t.id) ? tons.get(t.id) : '') + '">' +
          '<div class="hint" data-sobrecupo hidden style="color:#a05a00;white-space:normal"></div></td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function abrirModal(c) {
    const hoy = hoyLocal();
    const precios = PY.preciosAl(DB.estado.benchmarks, hoy);
    const editor = DB.puedeEditar();
    // Lo capturado de cada metal (texto del input, en % o g/t): sobrevive a cambiar de contrato y de tipo.
    const contenidos = new Map((c ? c.metales : []).map(m => [m.metal, String(leyAUi(m.metal, m.contenido))]));
    // Metales que se agregaron con «+ Agregar metal»: se muestran aunque sigan vacíos.
    const extras = new Set();
    let manual = c ? String(c.valor) : '';
    const valorAnterior = c ? Number(c.valor) : 0;

    const titulo = !c ? 'Nuevo commodity' : editor ? 'Editar commodity' : 'Commodity «' + c.nombre + '»';
    const dlg = UI.modal({
      titulo,
      ancho: 680,
      cuerpo:
        (c && c.activo === false ? '<div class="alert warning">Está de baja: no se ofrece al capturar proyectos nuevos. Se reactiva desde la tabla.</div>' : '') +
        '<div class="row">' +
        '<div class="field" style="flex:2"><label>Nombre</label><input type="text" data-c="nombre" maxlength="200" value="' + UI.esc(c ? c.nombre : '') + '"></div>' +
        '<div class="field"><label>Tipo</label><select data-c="tipo"><option value="ingreso">Ingreso — se vende</option>' +
        '<option value="disposicion">Disposición — cuesta disponerlo</option></select></div></div>' +
        '<div class="field"><label>Contrato de venta</label><select data-c="contrato">' + opcionesContrato(c ? c.contratoVentaId : null, hoy) + '</select>' +
        '<div class="hint" data-c="contrato-hint"></div></div>' +
        '<div data-c="metales"></div>' +
        '<div class="field"><label data-c="valor-label">Valor por kg (MXN)</label>' +
        '<input type="text" inputmode="decimal" class="num" data-c="valor" style="max-width:220px">' +
        '<div class="hint" data-c="valor-hint"></div></div>' +
        '<div data-c="calculo"></div>' +
        '<h4 style="margin-top:8px">Toneladas por viaje</h4>' + transportesHtml(c) +
        '<div class="field"><label>Notas</label><textarea data-c="notas" maxlength="2000">' + UI.esc(c && c.notas ? c.notas : '') + '</textarea></div>',
      guardar: () => guardar(dlg, c)
    });
    const $ = k => dlg.querySelector('[data-c="' + k + '"]');
    $('tipo').value = c && c.tipo === 'disposicion' ? 'disposicion' : 'ingreso';

    // El commodity como quedaría con lo capturado: lo que valúa el contrato en vivo.
    function borrador() {
      const metales = [];
      for (const [metal, texto] of contenidos) {
        const n = UI.leer(texto);
        if (n != null && Number.isFinite(n)) metales.push({ metal, contenido: leyADb(metal, n) });
      }
      return { id: c ? c.id : null, nombre: $('nombre').value.trim(), metales };
    }

    // El contenido metálico se captura siempre en un commodity de ingreso: lo valúan su contrato de venta por fórmula
    // y los contratos de compra por fórmula con que un proyecto lo compre.
    function pintarMetales() {
      const caja = $('metales');
      if ($('tipo').value === 'disposicion') { caja.innerHTML = ''; return; }
      const venta = contratoPorId($('contrato').value);
      const capturados = [...contenidos.entries()].filter(([, t]) => String(t).trim() !== '').map(([m]) => m);
      const filas = metalesDelContenido({ venta, compras: DB.estado.contratos, capturados, extras: [...extras] });
      const libres = CE().METALES.filter(m => !filas.some(f => f.metal === m.key));
      const sinMetales = venta && venta.tipoPrecio === 'formula' && !(venta.metales || []).length;
      caja.innerHTML = '<h4>Contenido metálico</h4><p class="hint" style="margin:0 0 6px">Lo que valúan los contratos por fórmula: ' +
        'el de venta de este commodity y los de compra con que un proyecto lo compre. Los metales base van en % y los preciosos ' +
        'en gramos por tonelada; vacío es que no se ha capturado.</p>' +
        (sinMetales ? '<div class="alert warning">El contrato de venta no tiene metales capturados: agrégalos en ' +
          '<a href="#contratos/venta" data-ir="contratos" data-param="venta">Contratos</a>.</div>' : '') +
        (filas.length ? filas.map(f => {
          const metal = f.metal;
          return '<div class="renglon com-metal"><span class="com-metal-nombre">' + UI.esc(nombreMetal(metal)) +
            '<span class="hint com-metal-quien">' + UI.esc(quienLoPaga(f)) + '</span></span>' +
            '<input type="text" inputmode="decimal" class="num" data-metal="' + UI.esc(metal) + '" value="' + UI.esc(contenidos.get(metal) || '') +
            '" aria-label="' + UI.esc('Contenido de ' + nombreMetal(metal) + ' en ' + unidadLey(metal)) + '">' +
            '<span class="muted com-metal-unidad">' + UI.esc(unidadLey(metal)) + '</span></div>';
        }).join('') : '<p class="hint">Ningún contrato por fórmula paga metales hoy. Si lo vas a valuar por fórmula, agrega sus metales.</p>') +
        (libres.length ? '<div class="renglon" data-edita><select data-c="metal-nuevo" aria-label="Metal por agregar">' +
          '<option value="">— Agregar metal —</option>' +
          libres.map(m => '<option value="' + UI.esc(m.key) + '">' + UI.esc(m.nombre) + '</option>').join('') + '</select></div>' : '');
    }

    // Commodity sin contrato que está en una lista de precios de venta: la lista no se le aplica hasta ligarlo.
    function avisoListas(disp, ct) {
      if (disp || ct || !c) return '';
      const listas = listasQueLoIncluyen(c.id, DB.estado.contratos);
      if (!listas.length) return '';
      return 'Está en la lista de precios de ' + listas.map(l => '«' + l.contrato.nombre + '» (' + UI.cotizacion(l.precio, l.unidad) + ')').join(', ') +
        ', que no se le aplica: los proyectos usan el valor capturado abajo. Para usar la lista, elige ese contrato aquí.';
    }

    function actualizar() {
      const disp = $('tipo').value === 'disposicion';
      const sel = $('contrato');
      if (disp && sel.value) sel.value = '';
      sel.disabled = disp || !editor;
      const ct = contratoPorId(sel.value);
      $('contrato-hint').textContent = disp ? 'Un commodity de disposición no lleva contrato de venta: su valor es lo que cuesta disponerlo.'
        : avisoListas(disp, ct);
      const inp = $('valor');
      const calc = $('calculo');
      if (!ct) {
        inp.readOnly = false;
        inp.value = manual;
        $('valor-label').textContent = disp ? 'Costo de disposición por kg (MXN)' : 'Valor por kg (MXN)';
        $('valor-hint').textContent = disp ? 'Lo que cuesta disponer cada kg. Se usa si el proyecto no captura otro.'
          : 'Sin contrato, el precio se captura aquí. En 0, los proyectos lo marcan como faltante.';
        calc.innerHTML = '';
        return;
      }
      inp.readOnly = true;
      $('valor-label').textContent = 'Valor por kg (MXN, calculado por el contrato)';
      const com = borrador();
      // Un contrato por iniciar se valúa como si ya empezara: la vista previa dice cuánto daría con los precios de hoy.
      const futuro = porIniciar(ct, hoy);
      const r = PY.valuar(ct, com, precios, hoy, futuro ? ct.desde : null);
      let html = '';
      const alGuardar = ' Al guardar se recalcula con el contrato y los precios que hay en la base.';
      if (futuro) {
        inp.value = String(valorAnterior);
        $('valor-label').textContent = 'Valor por kg (MXN, lo conserva hasta que empiece el contrato)';
        $('valor-hint').textContent = '';
        html += '<div class="alert info">El contrato «' + UI.esc(ct.nombre) + '» empieza el ' + UI.esc(FE.dia(ct.desde)) + '. Hasta entonces ' +
          (c ? 'el catálogo conserva su valor, ' + UI.esc(porKg(valorAnterior)) + ' (la corrida diaria no lo recalcula)'
            : 'el commodity se guarda en ' + UI.esc(porKg(0))) +
          '. Los proyectos que arrancan desde esa fecha ya usan el contrato; para los que arrancan antes no está vigente ' +
          '(usan el valor de Commodities, o lo marcan como faltante si fijan «Precios al»). ' +
          (r.bruto != null ? 'Con los precios de hoy daría ' + UI.esc(porKg(r.bruto)) + '.'
            : 'Con los precios de hoy no se puede calcular: ' + UI.esc(r.motivo) + '.') + '</div>';
      } else if (r.bruto != null) {
        inp.value = String(redondear4(r.bruto));
        if (ct.tipoPrecio === 'fijo') {
          const f = (ct.precios || []).find(x => x.commodityId === com.id);
          const vig = PE.preciosVigentes(precios, hoy).vigentes['usdmxn:fx'];
          $('valor-hint').textContent = (f && f.unidad === 'usd_t' && vig
            ? 'Sale de la lista del contrato: ' + UI.cotizacion(f.precio, 'usd_t') + ' × ' + UI.cotizacion(vig.precio, 'mxn_usd') +
              ' (' + FE.dia(vig.fecha) + ') ÷ 1000.'
            : 'Sale de la lista de precios del contrato.') + alGuardar;
        } else {
          const fechas = fechasUsadas(ct, com.metales);
          $('valor-hint').textContent = 'Con los benchmarks y el tipo de cambio vigentes' + (fechas ? ' ' + fechas : '') + '.' + alGuardar;
        }
      } else {
        inp.value = String(valorAnterior);
        $('valor-hint').textContent = '';
        const fueraDeLista = ct.tipoPrecio === 'fijo' && !(ct.precios || []).some(x => x.commodityId === com.id);
        let texto;
        if (fueraDeLista) {
          texto = 'El precio sale de la lista del contrato «' + UI.esc(ct.nombre) + '», y ' +
            (c ? 'este commodity no está en ella. Agrégalo a la lista en <a href="#contratos/venta" data-ir="contratos" data-param="venta">Contratos</a>.'
              : 'un commodity nuevo todavía no está en ella. Guárdalo y después agrégalo a la lista en <a href="#contratos/venta" data-ir="contratos" data-param="venta">Contratos</a>.');
        } else {
          texto = 'No se puede calcular con el contrato: ' + UI.esc(r.motivo) + '.';
        }
        texto += c ? ' Mientras, conserva su valor anterior, ' + UI.esc(porKg(valorAnterior)) + '.'
          : ' Mientras, se guarda en ' + UI.esc(porKg(0)) + ' y los proyectos lo marcan como faltante.';
        html += '<div class="alert warning">' + texto + '</div>';
      }
      const neto = r.neto != null ? porKg(r.neto) : '—';
      html += '<div class="info-box"><div class="ib-title">Desglose con el contrato de venta' + (futuro ? ', con los precios de hoy' : '') + '</div>' +
        '<div class="ib-row"><span>' + (futuro ? 'Precio bruto (el que se guardará cuando empiece)' : 'Precio bruto (el que se guarda)') + '</span><span>' + UI.esc(r.bruto != null ? porKg(r.bruto) : '—') + '</span></div>' +
        '<div class="ib-row"><span>Flete del contrato</span><span>' + UI.esc(r.flete != null ? (r.flete ? '−' : '') + porKg(r.flete) : '—') + '</span></div>' +
        '<div class="ib-row"><span>Neto</span><span>' + UI.esc(neto) + '</span></div></div>' +
        '<p class="hint" style="margin-top:-6px;margin-bottom:12px">El flete del contrato solo se descuenta en los proyectos que consolidan o exportan; en venta directa se usa el bruto.' +
        (r.flete == null && r.bruto != null && r.motivo ? ' Flete del contrato: ' + UI.esc(r.motivo) + '.' : '') + '</p>';
      calc.innerHTML = html;
    }

    // Fecha de los precios con los que el contrato valuó: los metales con contenido y el tipo de cambio.
    function fechasUsadas(ct, metales) {
      const vig = PE.preciosVigentes(precios, hoy).vigentes;
      const con = new Set(metales.filter(m => m.contenido > 0).map(m => m.metal));
      const claves = (ct.metales || []).filter(m => con.has(m.metal)).map(m => m.metal + ':' + m.benchmark).concat(['usdmxn:fx']);
      const fs = claves.map(k => vig[k] && vig[k].fecha).filter(Boolean).sort();
      if (!fs.length) return '';
      return fs[0] === fs[fs.length - 1] ? 'del ' + FE.dia(fs[0]) : 'del ' + FE.dia(fs[0]) + ' al ' + FE.dia(fs[fs.length - 1]);
    }

    function avisarSobrecupo(inp) {
      const aviso = inp.parentElement.querySelector('[data-sobrecupo]');
      const v = UI.leer(inp), cap = Number(inp.dataset.capacidad);
      if (v != null && Number.isFinite(v) && cap > 0 && v > cap) {
        aviso.textContent = 'Pasa de la capacidad de ' + inp.dataset.nombre + ' (' + UI.num(cap) + ' t). Se puede guardar; revisa que sea correcto.';
        aviso.hidden = false;
      } else aviso.hidden = true;
    }

    pintarMetales();
    actualizar();
    for (const inp of dlg.querySelectorAll('[data-transporte]')) avisarSobrecupo(inp);

    dlg.addEventListener('change', ev => {
      const t = ev.target;
      if (t === $('tipo') || t === $('contrato')) { pintarMetales(); actualizar(); }
      else if (t === $('metal-nuevo') && t.value) {
        const metal = t.value;
        extras.add(metal);
        pintarMetales();
        const inp = dlg.querySelector('[data-metal="' + metal + '"]');
        if (inp) inp.focus();
      }
    });
    dlg.addEventListener('input', ev => {
      const t = ev.target;
      if (t.dataset.metal) { contenidos.set(t.dataset.metal, t.value); actualizar(); }
      else if (t.dataset.transporte) avisarSobrecupo(t);
      else if (t === $('valor') && !t.readOnly) manual = t.value;
    });
    // Un enlace a otra pantalla cierra el modal (preguntando si hay cambios) antes de navegar.
    dlg.addEventListener('click', async ev => {
      const a = ev.target.closest('a[data-ir]');
      if (!a || !dlg.contains(a)) return;
      ev.preventDefault();
      if (await UI.cerrarModal()) UI.ir(a.dataset.ir, a.dataset.param || null);
    });

    if (c) pintarHistorico(dlg, c);
  }

  // Fuera del fieldset: quien solo lee también usa «Ver tabla».
  function pintarHistorico(dlg, c) {
    const caja = doc.createElement('div');
    caja.innerHTML = '<div class="ph-box"><div class="ph-head"><span class="ph-title">Histórico del valor por kg</span></div>' +
      '<div class="ph-empty" role="status">Cargando el histórico…</div></div>';
    dlg.insertBefore(caja, dlg.querySelector('.modal-footer'));
    DB.historial(c.id).then(filas => {
      if (!doc.contains(caja)) return;
      caja.replaceChildren(global.GraficaPrecios.crear(filas, {
        titulo: 'Histórico del valor por kg', unidad: '/kg', ceroSinPrecio: c.tipo !== 'disposicion',
        vacio: 'Aún sin cambios registrados: cada cambio del valor se guarda con su fecha.'
      }));
    }).catch(e => {
      if (!doc.contains(caja)) return;
      const t = caja.querySelector('.ph-empty');
      if (t) t.textContent = 'No se pudo cargar el histórico: ' + ((e && e.message) || e) + ' Cierra y vuelve a abrir para reintentar.';
    });
  }

  // Guarda el commodity. El valor de uno ligado a contrato no sale de esta página: lo calcula la edge con el contrato y
  // los precios que hay en la base (la memoria de la página pudo quedar vieja). Sin contrato, el valor capturado viaja
  // solo si cambió: una columna ausente conserva lo guardado.
  async function guardar(dlg, c) {
    const $ = k => dlg.querySelector('[data-c="' + k + '"]');
    const nombre = $('nombre').value.trim();
    if (!nombre) throw UI.invalido('Escribe el nombre del commodity.', $('nombre'));
    const repetido = UI.nombreRepetido(DB.estado.commodities, nombre, c ? c.id : null);
    if (repetido) throw UI.invalido('Ya existe un commodity «' + repetido.nombre + '»' + (repetido.activo === false ? ' (de baja)' : '') + '. Usa otro nombre.', $('nombre'));

    const tipo = $('tipo').value === 'disposicion' ? 'disposicion' : 'ingreso';
    const ct = tipo === 'disposicion' ? null : contratoPorId($('contrato').value);
    const obj = { nombre, tipo, contratoVentaId: ct ? ct.id : null, notas: $('notas').value.trim() || null };
    if (c) obj.id = c.id;

    if (!ct) {
      const v = UI.leer($('valor'));
      const que = tipo === 'disposicion' ? 'el costo de disposición por kg' : 'el valor por kg';
      if (v == null) throw UI.invalido('Escribe ' + que + ' (0 si aún no lo sabes).', $('valor'));
      if (Number.isNaN(v)) throw UI.invalido('En ' + que + ' escribe solo cifras con punto decimal, por ejemplo 12.50.', $('valor'));
      if (v < 0) {
        throw UI.invalido(tipo === 'disposicion' ? 'El costo de disposición no puede ser negativo.'
          : 'El valor por kg no puede ser negativo. Si cuesta deshacerse del material, cámbialo a tipo Disposición con el costo en positivo.', $('valor'));
      }
      if (!c || redondear4(v) !== redondear4(Number(c.valor))) obj.valor = redondear4(v);
    }

    // El contenido metálico de un commodity de ingreso se guarda siempre, con o sin contrato de venta.
    if (tipo === 'ingreso') {
      const metales = [];
      for (const inp of dlg.querySelectorAll('[data-metal]')) {
        const v = UI.leer(inp);
        if (v == null) continue;
        if (Number.isNaN(v)) throw UI.invalido('El contenido de ' + nombreMetal(inp.dataset.metal) + ' no es un número: escribe solo cifras con punto decimal.', inp);
        metales.push({ metal: inp.dataset.metal, contenido: leyADb(inp.dataset.metal, v) });
      }
      const error = errorMetales(metales);
      if (error) {
        // El metal que nombra el error; si es la suma de los metales base, el primero de ellos.
        const malo = metales.find(m => error.includes(nombreMetal(m.metal))) || metales.find(m => esBase(m.metal));
        throw UI.invalido(error, malo ? dlg.querySelector('[data-metal="' + malo.metal + '"]') : null);
      }
      obj.metales = metales;
    }

    const transportes = [];
    for (const inp of dlg.querySelectorAll('[data-transporte]')) {
      const v = UI.leer(inp);
      if (v == null) continue;
      if (Number.isNaN(v)) throw UI.invalido('Las toneladas por viaje en ' + inp.dataset.nombre + ' no son un número: escribe solo cifras con punto decimal.', inp);
      if (v <= 0) throw UI.invalido('Las toneladas por viaje en ' + inp.dataset.nombre + ' deben ser mayores que 0. Déjalo vacío si no se ha capturado.', inp);
      transportes.push({ tipoTransporteId: inp.dataset.transporte, toneladas: v });
    }
    obj.transportes = transportes;

    // Si cambió lo que decide el valor de un ligado (el contrato o el contenido), la edge lo recalcula. Con un contrato
    // por iniciar no: la edge solo valúa con contratos vigentes hoy, y el catálogo conserva su valor hasta que empiece.
    const futuro = !!ct && porIniciar(ct, hoyLocal());
    const recalcular = !!ct && !futuro && (!c || c.contratoVentaId !== ct.id || c.tipo !== tipo || !mismosMetales(c.metales, obj.metales));
    let id;
    try {
      id = await DB.guardar('commodity', obj);
    } catch (e) {
      // Se guardó y falló la recarga: el recálculo vuelve a cargar; si no hay recálculo, el modal se cierra y avisa.
      if (!e.guardado || !recalcular) throw e;
      id = e.id;
    }
    if (futuro) {
      const ahora = DB.estado.commodities.find(x => x.id === id);
      UI.aviso('«' + nombre + '» se guardó. Su contrato de venta empieza el ' + FE.dia(ct.desde) + ': hasta entonces conserva ' +
        porKg(ahora ? ahora.valor : 0) + ', y los proyectos que arrancan desde esa fecha ya usan el contrato.', 'ok');
      await UI.refrescar();
      return true;
    }
    if (!recalcular) {
      UI.aviso('«' + nombre + '» se guardó.', 'ok');
      await UI.refrescar();
      return true;
    }
    await recalcularValor(id, nombre);
    await UI.refrescar();
    return true;
  }

  // Pide a la edge el valor de los commodities ligados y dice qué quedó en este.
  async function recalcularValor(id, nombre) {
    let r;
    try {
      r = await DB.actualizarPrecios('recalcular');
    } catch (e) {
      if (e.sesionVencida) throw e;
      if (e.guardado) {
        UI.aviso('«' + nombre + '» se guardó. ' + e.message, 'error');
        return;
      }
      UI.aviso('«' + nombre + '» se guardó, pero no se pudo confirmar el recálculo de su valor (' + e.message.replace(/\.$/, '') + '). ' +
        (e.recargado ? 'Se muestra lo que hay en la base; se recalcula en la corrida diaria o con «Actualizar ahora» en Precios.'
          : 'Recarga la pantalla para ver lo que hay en la base.'), 'error');
      return;
    }
    const ahora = DB.estado.commodities.find(x => x.id === id);
    const motivo = motivoOmitido(r && r.omitidos, nombre);
    if (motivo) {
      UI.aviso('«' + nombre + '» se guardó, pero su valor no se pudo calcular con el contrato: ' + motivo +
        '. Conserva ' + porKg(ahora ? ahora.valor : 0) + '.', 'info');
    } else {
      UI.aviso('«' + nombre + '» se guardó con un valor de ' + porKg(ahora ? ahora.valor : null) + ', calculado por el contrato.', 'ok');
    }
  }

  UI.registrar({ id: 'commodities', titulo: 'Commodities', orden: 20, render });
})(typeof window !== 'undefined' ? window : globalThis);
