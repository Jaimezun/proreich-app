// Pantalla «Logística» (docs/diseno.md §5): fábricas, puntos de venta, tipos de transporte y el tarifario de flete
// por fábrica. La pestaña y la fábrica del tarifario viven en el hash (#logistica/puntos, #logistica/tarifario.<id>).
// Lo puro (la vista del hash, montos del tarifario, usos, la matriz y sus cambios) se exporta para probarlo con node
// (tests/ui-logistica.test.js); en el navegador, además, registra la pantalla.
(function (global) {
  'use strict';

  const enNode = typeof module !== 'undefined' && module.exports && !global.document;
  const UI = global.UI || (enNode ? require('./ui-base.js') : null);

  // ---------- Puro ----------

  // Texto de un campo opcional: recortado, y vacío da null.
  function texto(v) {
    const s = String(v == null ? '' : v).trim();
    return s === '' ? null : s;
  }
  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  // 'a', 'a y b', 'a, b y c'.
  const enLista = partes => (partes.length < 2 ? partes.join('') : partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1]);

  const TIPOS_PUNTO = [
    { id: 'fundidora', nombre: 'Fundidora o acería', insignia: 'warning' },
    { id: 'recicladora', nombre: 'Recicladora', insignia: 'success' },
    { id: 'patio', nombre: 'Patio de consolidación', insignia: 'info' },
    { id: 'puerto', nombre: 'Puerto', insignia: 'purple' },
    { id: 'disposicion', nombre: 'Sitio de disposición', insignia: 'neutral' }
  ];
  const tipoPunto = id => TIPOS_PUNTO.find(t => t.id === id) || { id, nombre: id || '—', insignia: 'neutral' };

  // La vista que pide el hash: la pestaña y, en el tarifario, la fábrica. Sin parámetro (o con uno desconocido),
  // Fábricas. «tarifario» sin fábrica abre la primera activa.
  const PESTANAS = [
    { id: 'fabricas', nombre: 'Fábricas' },
    { id: 'puntos', nombre: 'Puntos de venta' },
    { id: 'transportes', nombre: 'Transportes' },
    { id: 'tarifario', nombre: 'Tarifario' }
  ];
  const PREFIJO_TARIFARIO = 'tarifario.';
  function leerVista(parametro) {
    const s = parametro == null ? '' : String(parametro);
    if (s.startsWith(PREFIJO_TARIFARIO)) return { tab: 'tarifario', fabricaId: s.slice(PREFIJO_TARIFARIO.length) || null };
    return { tab: PESTANAS.some(p => p.id === s) ? s : 'fabricas', fabricaId: null };
  }
  const parametroVista = (tab, fabricaId) => (tab === 'tarifario' && fabricaId ? PREFIJO_TARIFARIO + fabricaId : tab);
  // La fábrica del tarifario: la pedida si existe; si no, la primera activa (o la primera). `perdida`: se pidió una
  // que ya no está.
  function fabricaDe(fabricas, pedida) {
    const lista = fabricas || [];
    const hay = pedida != null && lista.some(f => f.id === pedida);
    const f = hay ? lista.find(x => x.id === pedida) : (lista.find(x => x.activo !== false) || lista[0] || null);
    return { id: f ? f.id : null, perdida: pedida != null && !hay };
  }

  // Celda del tarifario. Se pega del Excel del transportista: el monto se lee con UI.leer ('$11,500.00'), y además
  // '-', '—', 'N/D', 'N/A', 'no aplica' o 'no disponible' es «sin tarifa» (null), como la celda vacía.
  const SIN_TARIFA = /^(-+|—|–|n\/?[ad]|no aplica|no disponible)$/i;
  function leerMonto(v) {
    const s = String(v == null ? '' : v).trim();
    if (s === '' || SIN_TARIFA.test(s)) return null;
    return UI.leer(s);
  }

  // Cuántas veces se usa cada registro. usos(e)('fabrica' | 'punto' | 'transporte', id) →
  // { proyectos, tarifas, commodities } (proyectos distintos; commodities con toneladas por viaje en ese transporte).
  function usos(e) {
    const tabla = new Map();
    const de = (tipo, id) => {
      const k = tipo + ':' + id;
      let x = tabla.get(k);
      if (!x) tabla.set(k, x = { proyectos: new Set(), tarifas: 0, commodities: 0 });
      return x;
    };
    for (const p of (e && e.proyectos) || []) {
      if (p.fabricaId) de('fabrica', p.fabricaId).proyectos.add(p.id);
      for (const m of p.materiales || []) {
        if (m.puntoVentaId) de('punto', m.puntoVentaId).proyectos.add(p.id);
        if (m.tipoTransporteId) de('transporte', m.tipoTransporteId).proyectos.add(p.id);
      }
    }
    for (const t of (e && e.tarifas) || []) {
      de('fabrica', t.fabricaId).tarifas++;
      de('punto', t.puntoVentaId).tarifas++;
      de('transporte', t.tipoTransporteId).tarifas++;
    }
    for (const c of (e && e.commodities) || []) for (const t of c.transportes || []) de('transporte', t.tipoTransporteId).commodities++;
    return (tipo, id) => {
      const x = tabla.get(tipo + ':' + id);
      return { proyectos: x ? x.proyectos.size : 0, tarifas: x ? x.tarifas : 0, commodities: x ? x.commodities : 0 };
    };
  }

  // Lo que impide borrar un registro, como predicado de UI.quitarOBaja («se usa en 2 proyectos y 3 tarifas de flete»),
  // o null si nada. Las tarifas de una fábrica no lo impiden: se borran con ella.
  function textoUsos(entidad, x) {
    const partes = [];
    if (x.proyectos) partes.push(plural(x.proyectos, 'proyecto', 'proyectos'));
    if (x.tarifas && entidad !== 'fabrica') partes.push(plural(x.tarifas, 'tarifa de flete', 'tarifas de flete'));
    if (x.commodities) partes.push('las toneladas por viaje de ' + plural(x.commodities, 'commodity', 'commodities'));
    return partes.length ? 'se usa en ' + enLista(partes) : null;
  }

  const llaveCelda = (puntoId, transporteId) => puntoId + '|' + transporteId;

  // La matriz de una fábrica: puntos (filas) y transportes (columnas) activos y, de los que están de baja, solo los que
  // ya tienen tarifa con ella (se conservan). Los transportes van por capacidad. `costo`: llave de celda → MXN.
  function matriz(e, fabricaId) {
    const propias = ((e && e.tarifas) || []).filter(t => t.fabricaId === fabricaId);
    const pts = new Set(propias.map(t => t.puntoVentaId));
    const trs = new Set(propias.map(t => t.tipoTransporteId));
    const puntos = ((e && e.puntosVenta) || []).filter(p => p.activo !== false || pts.has(p.id));
    const transportes = ((e && e.tiposTransporte) || []).filter(t => t.activo !== false || trs.has(t.id))
      .sort((a, b) => (Number(a.capacidadTon) - Number(b.capacidadTon)) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
    const costo = new Map(propias.map(t => [llaveCelda(t.puntoVentaId, t.tipoTransporteId), Number(t.costo)]));
    return { puntos, transportes, costo };
  }

  // Las celdas que difieren de lo pintado. celdas: [{ puntoVentaId, tipoTransporteId, texto, etiqueta }]; pintado:
  // Map llave → costo (el de matriz().costo al pintar). Cada captura trae su «antes» (null sin tarifa), el costo leído
  // (null la quita, NaN si no se entiende), el texto tal cual y su índice en `celdas`.
  function capturas(celdas, pintado) {
    const out = [];
    (celdas || []).forEach((c, indice) => {
      const k = llaveCelda(c.puntoVentaId, c.tipoTransporteId);
      const antes = pintado && pintado.has(k) ? pintado.get(k) : null;
      const costo = leerMonto(c.texto);
      if (costo === antes) return;
      out.push({ puntoVentaId: c.puntoVentaId, tipoTransporteId: c.tipoTransporteId, antes, costo,
        texto: String(c.texto == null ? '' : c.texto).trim(), etiqueta: c.etiqueta, indice });
    });
    return out;
  }

  // Lo que se manda a DB.guardarTarifas: solo las celdas cambiadas, cada una con su «antes». Las que no se pueden guardar
  // van en `errores`, con el texto que dice qué corregir.
  function cambiosTarifario(celdas, pintado) {
    const cambios = [], errores = [];
    for (const c of capturas(celdas, pintado)) {
      if (Number.isNaN(c.costo)) {
        errores.push({ indice: c.indice, texto: c.etiqueta + ': «' + c.texto + '» no es un monto. Escribe, por ejemplo, ' +
          '9500 o $9,500.00, o deja la celda vacía si no hay tarifa.' });
      } else if (c.costo !== null && !(c.costo > 0 && Number.isFinite(c.costo))) {
        errores.push({ indice: c.indice, texto: c.etiqueta + ': el costo por viaje debe ser mayor que cero. Deja la celda vacía si no hay tarifa.' });
      } else {
        cambios.push({ puntoVentaId: c.puntoVentaId, tipoTransporteId: c.tipoTransporteId, antes: c.antes, costo: c.costo });
      }
    }
    return { cambios, errores };
  }

  // Tras un conflicto y la recarga: qué hacer con cada captura frente al costo que ahora tiene la base (Map llave →
  // costo). `reponer`: la celda sigue como la vio la pantalla, la captura vuelve a la celda (queda sin guardar).
  // `choques`: otra persona la cambió; la celda muestra lo guardado y la captura se lista con `ahora`. Si la otra
  // persona guardó lo mismo, no hay nada que hacer.
  function conciliar(lista, costoNuevo) {
    const reponer = [], choques = [];
    for (const c of lista || []) {
      const k = llaveCelda(c.puntoVentaId, c.tipoTransporteId);
      const ahora = costoNuevo && costoNuevo.has(k) ? costoNuevo.get(k) : null;
      if (ahora === c.antes) reponer.push(c);
      else if (ahora !== c.costo) choques.push(Object.assign({}, c, { ahora }));
    }
    return { reponer, choques };
  }

  const Puro = {
    texto, plural, enLista, TIPOS_PUNTO, tipoPunto, PESTANAS, leerVista, parametroVista, fabricaDe, leerMonto, usos,
    textoUsos, matriz, llaveCelda, capturas, cambiosTarifario, conciliar
  };
  if (enNode) module.exports = Puro;

  const DB = global.DB, doc = global.document;
  if (!UI || !doc) return;

  // ---------- Pantalla ----------

  const esc = UI.esc;
  // Lo que sobrevive a un repintado: las búsquedas, lo pintado del tarifario y lo que se recupera tras un conflicto.
  // La pestaña y la fábrica se leen del hash en cada render.
  const est = {
    tab: 'fabricas', fabricaId: null, fabricaPerdida: false, ultimaFabrica: null,
    q: { fabricas: '', puntos: '', transportes: '' }, qTarif: '',
    pintado: new Map(), sucio: 0, recuperar: null, cont: null
  };

  const edita = () => !!(DB && DB.puedeEditar && DB.puedeEditar());
  const e = () => DB.estado;
  const deBaja = f => f && f.activo === false;
  const marcaBaja = f => (deBaja(f) ? ' <span class="badge inactive">De baja</span>' : '');
  const ubicacion = f => [f.ciudad, f.estado].filter(Boolean).join(', ');
  const notas = f => (f.notas ? '<div class="hint log-notas">' + esc(f.notas) + '</div>' : '');
  const btnVer = (accion, id) => '<button type="button" class="btn small" data-accion="' + accion + '" data-id="' + esc(id) + '">' +
    (edita() ? 'Editar' : 'Ver') + '</button>';
  const btnBaja = (entidad, f) => '<button type="button" class="btn small" data-edita data-accion="baja" data-entidad="' + entidad +
    '" data-id="' + esc(f.id) + '">' + (deBaja(f) ? 'Reactivar' : 'Dar de baja') + '</button>';
  const btnQuitar = (entidad, f) => '<button type="button" class="btn small danger" data-edita data-accion="quitar" data-entidad="' +
    entidad + '" data-id="' + esc(f.id) + '">Eliminar</button>';
  // El nombre abre la ficha: en celular las acciones quedan a la derecha de la tabla, fuera de la vista.
  const btnNombre = (accion, f) => '<button type="button" class="btn-link log-nombre" data-accion="' + accion + '" data-id="' + esc(f.id) + '">' +
    esc(f.nombre) + '</button>';
  const cuenta = (n, uno, varios) => (n ? esc(plural(n, uno, varios)) : '<span class="muted">—</span>');
  const porId = lista => new Map((lista || []).map(x => [x.id, x]));
  const nombreFabrica = () => { const f = e().fabricas.find(x => x.id === est.fabricaId); return f ? f.nombre : 'la fábrica'; };
  const montoTexto = v => (v == null ? 'sin tarifa' : UI.mxn(v));

  // ---------- Modales ----------

  const campo = (dlg, n) => dlg.querySelector('[name="' + n + '"]');
  const valor = (dlg, n) => texto(campo(dlg, n).value);
  const input = (nombre, etiqueta, v, extra) => '<div class="field"><label>' + esc(etiqueta) + '</label><input name="' + nombre +
    '" value="' + esc(v) + '"' + (extra || '') + '></div>';
  const areaNotas = v => '<div class="field"><label>Notas</label><textarea name="notas" rows="3" maxlength="2000">' + esc(v) + '</textarea></div>';
  // El nombre: obligatorio y sin repetir otro de la misma lista (sin distinguir acentos ni mayúsculas).
  function exigirNombre(dlg, lista, idPropio, falta, cual) {
    const nombre = valor(dlg, 'nombre');
    if (!nombre) throw UI.invalido(falta, 'nombre');
    const otro = UI.nombreRepetido(lista, nombre, idPropio);
    if (otro) throw UI.invalido('Ya hay ' + cual + ' que se llama «' + otro.nombre + '»' + (deBaja(otro) ? ' (de baja)' : '') + '. Usa otro nombre.', 'nombre');
    return nombre;
  }

  async function guardarYAvisar(entidad, obj) {
    await DB.guardar(entidad, obj);
    UI.aviso('Se guardó «' + obj.nombre + '».', 'ok');
    await UI.refrescar();
  }

  // ---------- Fábricas ----------

  function filaFabrica(f, u) {
    const x = u('fabrica', f.id);
    const tarifas = x.tarifas ? plural(x.tarifas, 'tarifa', 'tarifas') : edita() ? 'Capturar' : 'Sin tarifas';
    return '<tr' + (deBaja(f) ? ' class="de-baja"' : '') + '>' +
      '<td>' + btnNombre('editarFabrica', f) + marcaBaja(f) + notas(f) + '</td>' +
      '<td>' + (f.cliente ? esc(f.cliente) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (ubicacion(f) ? esc(ubicacion(f)) : '<span class="muted">—</span>') +
        (f.direccion ? '<div class="hint">' + esc(f.direccion) + '</div>' : '') + '</td>' +
      '<td class="num">' + cuenta(x.proyectos, 'proyecto', 'proyectos') + '</td>' +
      '<td class="num"><button type="button" class="btn-link" data-accion="tarifarioDe" data-id="' + esc(f.id) + '" title="Abrir su tarifario">' +
        esc(tarifas) + '</button></td>' +
      '<td class="acciones">' + btnVer('editarFabrica', f.id) + btnBaja('fabrica', f) + btnQuitar('fabrica', f) + '</td></tr>';
  }

  function modalFabrica(f) {
    const u = f ? usos(e())('fabrica', f.id) : null;
    UI.modal({
      titulo: f ? (edita() ? 'Editar fábrica' : 'Fábrica') : 'Nueva fábrica',
      ancho: 560,
      cuerpo: '<div class="log-form">' +
        (f && deBaja(f) ? '<div class="alert warning">Está de baja: no se ofrece en proyectos nuevos; los que ya la usan la conservan.</div>' : '') +
        input('nombre', 'Nombre', f && f.nombre, ' maxlength="120" placeholder="Ej. Planta de estampado Norte" autocomplete="off"') +
        input('cliente', 'Cliente', f && f.cliente, ' maxlength="160" placeholder="Razón social o grupo"') +
        '<div class="row">' + input('ciudad', 'Ciudad', f && f.ciudad, ' maxlength="80"') + input('estado', 'Estado', f && f.estado, ' maxlength="80"') + '</div>' +
        input('direccion', 'Dirección', f && f.direccion, ' maxlength="240"') +
        areaNotas(f && f.notas) +
        (u ? '<p class="hint">Se usa en ' + esc(plural(u.proyectos, 'proyecto', 'proyectos')) + ' y tiene ' +
          esc(plural(u.tarifas, 'tarifa', 'tarifas')) + ' de flete.</p>' : '') +
        '</div>',
      guardar: async dlg => {
        const obj = { nombre: exigirNombre(dlg, e().fabricas, f && f.id, 'Escribe el nombre de la fábrica.', 'una fábrica') };
        for (const k of ['cliente', 'ciudad', 'estado', 'direccion', 'notas']) obj[k] = valor(dlg, k);
        if (f) obj.id = f.id;
        await guardarYAvisar('fabrica', obj);
      }
    });
  }

  // ---------- Puntos de venta ----------

  function nombresCommodities(p) {
    const m = porId(e().commodities);
    return (p.commodities || []).map(id => m.get(id)).filter(Boolean)
      .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
  }
  const MAX_INSIGNIAS = 8;
  function insigniasCommodities(p) {
    const cs = nombresCommodities(p);
    if (!cs.length) return '<span class="muted">Ninguno</span>';
    const vis = cs.slice(0, MAX_INSIGNIAS).map(c => '<span class="badge ' + (deBaja(c) ? 'inactive' : 'teal') + '"' +
      (deBaja(c) ? ' title="De baja"' : '') + '>' + esc(c.nombre) + '</span>').join(' ');
    const resto = cs.length - MAX_INSIGNIAS;
    return '<div class="log-insignias">' + vis + (resto > 0 ? ' <span class="badge neutral" title="' +
      esc(cs.slice(MAX_INSIGNIAS).map(c => c.nombre).join(', ')) + '">+' + resto + ' más</span>' : '') + '</div>';
  }
  function filaPunto(p, u) {
    const x = u('punto', p.id), t = tipoPunto(p.tipo);
    return '<tr' + (deBaja(p) ? ' class="de-baja"' : '') + '>' +
      '<td>' + btnNombre('editarPunto', p) + marcaBaja(p) + notas(p) + '</td>' +
      '<td><span class="badge ' + t.insignia + '">' + esc(t.nombre) + '</span></td>' +
      '<td class="log-ocultable">' + (p.comprador ? esc(p.comprador) : '<span class="muted">—</span>') + '</td>' +
      '<td>' + (ubicacion(p) ? esc(ubicacion(p)) : '<span class="muted">—</span>') +
        (p.direccion ? '<div class="hint">' + esc(p.direccion) + '</div>' : '') + '</td>' +
      '<td class="log-col-insignias">' + insigniasCommodities(p) + '</td>' +
      '<td class="num">' + cuenta(x.tarifas, 'tarifa', 'tarifas') + '</td>' +
      '<td class="num">' + cuenta(x.proyectos, 'proyecto', 'proyectos') + '</td>' +
      '<td class="acciones">' + btnVer('editarPunto', p.id) + btnBaja('puntoVenta', p) + btnQuitar('puntoVenta', p) + '</td></tr>';
  }

  // Selección múltiple con buscador: casillas en una lista que se desplaza, las elegidas arriba como insignias.
  // Ofrece los commodities activos y, de baja, solo los que ya estaban elegidos.
  function multiHtml(elegidos) {
    const sel = new Set(elegidos || []);
    const lista = e().commodities.filter(c => !deBaja(c) || sel.has(c.id));
    const items = lista.map(c => '<label class="check log-multi-item" data-texto="' + esc(c.nombre) + '">' +
      '<input type="checkbox" value="' + esc(c.id) + '"' + (sel.has(c.id) ? ' checked' : '') + '> <span>' + esc(c.nombre) + '</span>' +
      (c.tipo === 'disposicion' ? ' <span class="badge purple">Disposición</span>' : '') +
      (deBaja(c) ? ' <span class="badge inactive">De baja</span>' : '') + '</label>').join('');
    return '<div class="field log-multi">' +
      '<label for="log-multi-buscar">Commodities que compra o recibe</label>' +
      '<div class="log-chips" data-chips aria-live="polite"></div>' +
      '<div class="log-multi-barra">' +
        '<input type="search" id="log-multi-buscar" data-multi-buscar placeholder="Buscar commodity…" autocomplete="off">' +
        '<button type="button" class="btn small" data-edita data-multi="visibles">Marcar los visibles</button>' +
        '<button type="button" class="btn small" data-edita data-multi="ninguno">Quitar todos</button>' +
      '</div>' +
      '<div class="log-multi-lista" data-multi-lista role="group" aria-label="Commodities">' +
        (items || '<div class="hint">No hay commodities activos. Dalos de alta en la pantalla Commodities.</div>') +
        '<div class="hint" data-multi-vacio hidden>Ningún commodity coincide con la búsqueda.</div>' +
      '</div>' +
      '<div class="hint"><span data-multi-cuenta></span><span data-edita>. Enter en el buscador marca el primero que coincide.</span></div>' +
    '</div>';
  }
  function multiPreparar(dlg) {
    const buscar = dlg.querySelector('[data-multi-buscar]');
    const lista = dlg.querySelector('[data-multi-lista]');
    const chips = dlg.querySelector('[data-chips]');
    const items = () => [...lista.querySelectorAll('.log-multi-item')];
    const cajas = () => [...lista.querySelectorAll('input[type="checkbox"]')];
    function pintarChips() {
      const marcadas = cajas().filter(c => c.checked);
      chips.innerHTML = marcadas.length
        ? marcadas.map(c => {
          const nombre = c.closest('.log-multi-item').querySelector('span').textContent;
          return '<span class="badge teal log-chip">' + esc(nombre) + '<button type="button" data-edita data-quitar="' + esc(c.value) +
            '" aria-label="Quitar ' + esc(nombre) + '" title="Quitar">×</button></span>';
        }).join('')
        : '<span class="hint">Ninguno elegido.</span>';
      dlg.querySelector('[data-multi-cuenta]').textContent = marcadas.length + ' de ' + cajas().length + ' elegidos';
    }
    function filtrarLista() {
      let visibles = 0;
      for (const it of items()) {
        const ve = UI.coincide(buscar.value, it.dataset.texto);
        it.hidden = !ve;
        if (ve) visibles++;
      }
      dlg.querySelector('[data-multi-vacio]').hidden = visibles > 0 || !items().length;
    }
    // Buscar no es un cambio del punto de venta: UI.modal no marca «con cambios sin guardar» por un type="search".
    buscar.addEventListener('input', filtrarLista);
    // Enter en el buscador marca el primero visible y limpia la búsqueda (UI.modal no guarda con Enter en una búsqueda).
    buscar.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      const primero = items().find(it => !it.hidden && !it.querySelector('input').checked);
      if (primero && buscar.value.trim()) {
        primero.querySelector('input').checked = true;
        buscar.value = '';
        filtrarLista();
        pintarChips();
        dlg.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    lista.addEventListener('change', pintarChips);
    dlg.addEventListener('click', ev => {
      const q = ev.target.closest('[data-quitar]');
      const m = ev.target.closest('[data-multi]');
      if (q) {
        const c = cajas().find(x => x.value === q.dataset.quitar);
        if (c) c.checked = false;
      } else if (m) {
        for (const it of items()) if (m.dataset.multi === 'ninguno' || !it.hidden) it.querySelector('input').checked = m.dataset.multi !== 'ninguno';
      } else return;
      pintarChips();
      dlg.dispatchEvent(new Event('change', { bubbles: true }));
      if (q) buscar.focus();
    });
    pintarChips();
  }

  function modalPunto(p) {
    const u = p ? usos(e())('punto', p.id) : null;
    const tipos = TIPOS_PUNTO.map(t => '<option value="' + t.id + '"' + (p && p.tipo === t.id ? ' selected' : '') + '>' + esc(t.nombre) + '</option>').join('');
    const dlg = UI.modal({
      titulo: p ? (edita() ? 'Editar punto de venta' : 'Punto de venta') : 'Nuevo punto de venta',
      ancho: 640,
      cuerpo: '<div class="log-form">' +
        (p && deBaja(p) ? '<div class="alert warning">Está de baja: no se ofrece en proyectos nuevos ni en el tarifario; lo ya capturado lo conserva.</div>' : '') +
        '<div class="row">' + input('nombre', 'Nombre', p && p.nombre, ' maxlength="120" placeholder="Ej. Fundidora del Bajío" autocomplete="off"') +
        '<div class="field"><label>Tipo</label><select name="tipo">' + (p ? '' : '<option value="">— Elige el tipo —</option>') + tipos + '</select></div></div>' +
        input('comprador', 'Comprador', p && p.comprador, ' maxlength="160" placeholder="Quién paga o cobra en ese punto"') +
        '<div class="row">' + input('ciudad', 'Ciudad', p && p.ciudad, ' maxlength="80"') + input('estado', 'Estado', p && p.estado, ' maxlength="80"') + '</div>' +
        input('direccion', 'Dirección', p && p.direccion, ' maxlength="240"') +
        multiHtml(p ? p.commodities : []) +
        areaNotas(p && p.notas) +
        (u ? '<p class="hint">Tiene ' + esc(plural(u.tarifas, 'tarifa', 'tarifas')) + ' de flete y se usa en ' +
          esc(plural(u.proyectos, 'proyecto', 'proyectos')) + '.</p>' : '') +
        '</div>',
      guardar: async d => {
        const obj = { nombre: exigirNombre(d, e().puntosVenta, p && p.id, 'Escribe el nombre del punto de venta.', 'un punto de venta') };
        obj.tipo = campo(d, 'tipo').value;
        if (!TIPOS_PUNTO.some(t => t.id === obj.tipo)) throw UI.invalido('Elige el tipo: fundidora, recicladora, patio, puerto o disposición.', 'tipo');
        for (const k of ['comprador', 'ciudad', 'estado', 'direccion', 'notas']) obj[k] = valor(d, k);
        obj.commodities = [...d.querySelectorAll('[data-multi-lista] input:checked')].map(c => c.value);
        if (p) obj.id = p.id;
        await guardarYAvisar('puntoVenta', obj);
      }
    });
    multiPreparar(dlg);
  }

  // ---------- Transportes ----------

  function filaTransporte(t, u) {
    const x = u('transporte', t.id);
    return '<tr' + (deBaja(t) ? ' class="de-baja"' : '') + '>' +
      '<td>' + btnNombre('editarTransporte', t) + marcaBaja(t) + notas(t) + '</td>' +
      '<td class="num">' + esc(UI.num(t.capacidadTon, 2)) + ' t</td>' +
      '<td class="num">' + cuenta(x.commodities, 'commodity', 'commodities') + '</td>' +
      '<td class="num">' + cuenta(x.tarifas, 'tarifa', 'tarifas') + '</td>' +
      '<td class="num">' + cuenta(x.proyectos, 'proyecto', 'proyectos') + '</td>' +
      '<td class="acciones">' + btnVer('editarTransporte', t.id) + btnBaja('tipoTransporte', t) + btnQuitar('tipoTransporte', t) + '</td></tr>';
  }
  const AVISO_TONELADAS = 'Las toneladas por viaje de cada material se capturan en el commodity ' +
    '(<a href="#commodities">Commodities</a>, Toneladas por viaje): la chatarra ligera llena la caja antes de llegar al tope. ' +
    'Si un commodity no las tiene, el proyecto usa la capacidad del transporte y lo avisa.';

  function modalTransporte(t) {
    const u = t ? usos(e())('transporte', t.id) : null;
    UI.modal({
      titulo: t ? (edita() ? 'Editar transporte' : 'Transporte') : 'Nuevo transporte',
      ancho: 520,
      cuerpo: '<div class="log-form">' +
        (t && deBaja(t) ? '<div class="alert warning">Está de baja: no se ofrece en proyectos nuevos ni en el tarifario; lo ya capturado lo conserva.</div>' : '') +
        '<div class="row">' + input('nombre', 'Nombre', t && t.nombre, ' maxlength="80" placeholder="Ej. Tortón" autocomplete="off"') +
        input('capacidadTon', 'Capacidad (toneladas)', t ? String(t.capacidadTon) : '', ' inputmode="decimal" class="num" placeholder="Ej. 14"') + '</div>' +
        '<p class="hint">' + AVISO_TONELADAS + '</p>' +
        areaNotas(t && t.notas) +
        (u ? '<p class="hint">Tiene ' + esc(plural(u.tarifas, 'tarifa', 'tarifas')) + ', ' + esc(plural(u.commodities, 'commodity', 'commodities')) +
          ' con sus toneladas por viaje y se usa en ' + esc(plural(u.proyectos, 'proyecto', 'proyectos')) + '.</p>' : '') +
        '</div>',
      guardar: async d => {
        const obj = { nombre: exigirNombre(d, e().tiposTransporte, t && t.id, 'Escribe el nombre del transporte.', 'un transporte') };
        const cap = UI.leer(campo(d, 'capacidadTon'));
        if (cap === null) throw UI.invalido('Escribe la capacidad en toneladas.', 'capacidadTon');
        if (!Number.isFinite(cap)) throw UI.invalido('La capacidad no es un número: escribe, por ejemplo, 14 o 3.5.', 'capacidadTon');
        if (cap <= 0) throw UI.invalido('La capacidad debe ser mayor que cero.', 'capacidadTon');
        obj.capacidadTon = cap;
        obj.notas = valor(d, 'notas');
        if (t) obj.id = t.id;
        await guardarYAvisar('tipoTransporte', obj);
      }
    });
  }

  // ---------- Catálogos: tabla con buscador ----------

  const CAT = {
    fabricas: {
      entidad: 'fabrica', lista: () => e().fabricas, fila: filaFabrica, nuevo: 'nuevaFabrica', textoNuevo: '+ Nueva fábrica',
      campos: f => [f.nombre, f.cliente, f.ciudad, f.estado, f.direccion, f.notas],
      buscar: 'Buscar por nombre, cliente o ciudad',
      ayuda: 'De dónde sale el material: la planta del cliente. Cada proyecto es de una fábrica, y el flete local se toma de su tarifario.',
      cabeza: '<th>Fábrica</th><th>Cliente</th><th>Ubicación</th><th class="num">Proyectos</th><th class="num">Tarifas</th><th></th>',
      vacio: ['Aún no hay fábricas.', 'Usa «+ Nueva fábrica» para dar de alta la planta de donde sale el material.'],
      sinCoincidencias: 'Ninguna fábrica coincide con la búsqueda.'
    },
    puntos: {
      entidad: 'puntoVenta', lista: () => e().puntosVenta, fila: filaPunto, nuevo: 'nuevoPunto', textoNuevo: '+ Nuevo punto de venta',
      campos: p => [p.nombre, tipoPunto(p.tipo).nombre, p.comprador, p.ciudad, p.estado, p.direccion, p.notas,
        nombresCommodities(p).map(c => c.nombre)],
      buscar: 'Buscar por nombre, ciudad o commodity',
      ayuda: 'A dónde se vende o se dispone el material: la fundidora que compra el cobre, la acería que compra el acero, ' +
        'un patio de consolidación, un puerto o un sitio de disposición. Marca qué commodities compra o recibe cada uno.',
      cabeza: '<th>Punto de venta</th><th>Tipo</th><th class="log-ocultable">Comprador</th><th>Ubicación</th><th>Compra o recibe</th>' +
        '<th class="num">Tarifas</th><th class="num">Proyectos</th><th></th>',
      vacio: ['Aún no hay puntos de venta.', 'Usa «+ Nuevo punto de venta» para dar de alta a dónde se vende o se dispone el material.'],
      sinCoincidencias: 'Ningún punto de venta coincide con la búsqueda.'
    },
    transportes: {
      entidad: 'tipoTransporte', lista: () => e().tiposTransporte, fila: filaTransporte, nuevo: 'nuevoTransporte',
      textoNuevo: '+ Nuevo transporte',
      campos: t => [t.nombre, t.notas],
      buscar: 'Buscar transporte',
      ayuda: null,
      cabeza: '<th>Transporte</th><th class="num">Capacidad</th><th class="num">Con toneladas por viaje</th><th class="num">Tarifas</th>' +
        '<th class="num">Proyectos</th><th></th>',
      vacio: ['Aún no hay tipos de transporte.', 'Usa «+ Nuevo transporte» para dar de alta la camioneta, el tortón o la góndola con su capacidad.'],
      sinCoincidencias: 'Ningún transporte coincide con la búsqueda.'
    }
  };

  function htmlCatalogo(tab) {
    const c = CAT[tab];
    return (c.ayuda ? '<p class="muted log-ayuda">' + esc(c.ayuda) + '</p>' : '') +
      (tab === 'transportes' ? '<div class="alert info">' + AVISO_TONELADAS + '</div>' : '') +
      '<div class="barra">' +
        '<input type="search" class="log-buscar" data-buscar="' + tab + '" value="' + esc(est.q[tab]) + '" placeholder="' + esc(c.buscar) +
          '" aria-label="' + esc(c.buscar) + '" autocomplete="off">' +
        '<span class="crece"></span>' +
        '<button type="button" class="btn primary" data-edita data-accion="' + c.nuevo + '">' + esc(c.textoNuevo) + '</button>' +
      '</div>' +
      '<div class="card tabla"><table class="log-tabla log-' + tab + '"><thead><tr>' + c.cabeza + '</tr></thead><tbody data-filas></tbody></table>' +
      '<div class="vacio" data-vacio hidden></div></div>';
  }
  function pintarFilas(cont, tab) {
    const c = CAT[tab];
    const todas = c.lista();
    const lista = todas.filter(f => UI.coincide(est.q[tab], c.campos(f)));
    const u = usos(e());
    cont.querySelector('[data-filas]').innerHTML = lista.map(f => c.fila(f, u)).join('');
    const vacio = cont.querySelector('[data-vacio]');
    vacio.hidden = lista.length > 0;
    cont.querySelector('table').hidden = !lista.length;
    if (!todas.length) vacio.innerHTML = esc(c.vacio[0]) + ' <span data-edita>' + esc(c.vacio[1]) + '</span>';
    else if (!lista.length) vacio.innerHTML = esc(c.sinCoincidencias) + ' <button type="button" class="btn-link" data-accion="limpiar">Borrar la búsqueda</button>';
  }

  async function cambiarActivo(entidad, fila) {
    const activo = deBaja(fila);
    if (!activo && !(await UI.confirmar('¿Dar de baja «' + fila.nombre + '»? Deja de ofrecerse en las listas y en el tarifario; ' +
      'lo ya capturado lo conserva.', { boton: 'Dar de baja' }))) return;
    await DB.activar(entidad, fila.id, activo);
    UI.aviso('«' + fila.nombre + '» ' + (activo ? 'está activo otra vez.' : 'quedó de baja.'), 'ok');
    await UI.refrescar();
  }

  const LISTA_DE = { fabrica: () => e().fabricas, puntoVenta: () => e().puntosVenta, tipoTransporte: () => e().tiposTransporte };
  const USO_DE = { fabrica: 'fabrica', puntoVenta: 'punto', tipoTransporte: 'transporte' };
  // En uso no se intenta borrar: UI.quitarOBaja ofrece la baja. Una fábrica sin proyectos se borra con su tarifario
  // (cascade): se dice en la confirmación.
  function quitar(entidad, fila) {
    const x = usos(e())(USO_DE[entidad], fila.id);
    const enUso = textoUsos(entidad, x);
    const conTarifas = entidad === 'fabrica' && !enUso && x.tarifas;
    return UI.quitarOBaja(entidad, fila, {
      nombre: conTarifas ? fila.nombre + ', con sus ' + plural(x.tarifas, 'tarifa', 'tarifas') + ' de flete' : fila.nombre,
      enUso
    });
  }

  // ---------- Tarifario ----------

  function htmlTarifario() {
    const fabs = e().fabricas;
    if (!fabs.length) {
      return '<div class="card vacio">Aún no hay fábricas. <span data-edita>Da de alta una en la pestaña ' +
        '<button type="button" class="btn-link" data-accion="tab" data-tab="fabricas">Fábricas</button> y captura aquí su flete local.</span></div>';
    }
    return (est.fabricaPerdida ? '<div class="alert warning">La fábrica del enlace ya no existe. Se muestra el tarifario de «' +
        esc(nombreFabrica()) + '».</div>' : '') +
      '<p class="muted log-ayuda">Costo por viaje en MXN de la fábrica a cada punto de venta, por tipo de transporte. ' +
        'Celda vacía: no hay tarifa. El proyecto toma de aquí el flete local.</p>' +
      '<div class="row log-tarif-barra">' +
        '<div class="field"><label for="log-tarif-fabrica">Fábrica</label><select id="log-tarif-fabrica" data-tarif-fabrica>' +
          UI.opciones(fabs, est.fabricaId) + '</select></div>' +
        '<div class="field"><label for="log-tarif-buscar">Filtrar puntos de venta</label><input type="search" id="log-tarif-buscar" ' +
          'data-tarif-buscar value="' + esc(est.qTarif) + '" placeholder="Nombre, tipo o ciudad" autocomplete="off"></div>' +
      '</div>' +
      '<div data-tarif-matriz></div>';
  }

  function pintarMatriz(cont) {
    est.sucio = 0;
    const caja = cont.querySelector('[data-tarif-matriz]');
    if (!caja) return;
    const fab = e().fabricas.find(f => f.id === est.fabricaId);
    const { puntos, transportes, costo } = matriz(e(), est.fabricaId);
    // Lo que la pantalla muestra: el «antes» de cada celda al guardar.
    est.pintado = costo;
    let html = fab && deBaja(fab) ? '<div class="alert warning">La fábrica está de baja: su tarifario se conserva para los proyectos que ya la usan.</div>' : '';
    if (!puntos.length || !transportes.length) {
      est.recuperar = null;
      const falta = !puntos.length && !transportes.length ? 'puntos de venta ni transportes activos' : !puntos.length ? 'puntos de venta activos' : 'transportes activos';
      const ir = !puntos.length ? 'puntos' : 'transportes';
      caja.innerHTML = html + '<div class="card vacio">No hay ' + esc(falta) + '. <span data-edita>Dalos de alta en la pestaña ' +
        '<button type="button" class="btn-link" data-accion="tab" data-tab="' + ir + '">' + (ir === 'puntos' ? 'Puntos de venta' : 'Transportes') +
        '</button> para capturar el tarifario.</span></div>';
      return;
    }
    const hayBaja = puntos.some(deBaja) || transportes.some(deBaja);
    const cab = transportes.map(t => '<th scope="col" class="num' + (deBaja(t) ? ' log-baja' : '') + '">' + esc(t.nombre) +
      '<span class="log-sub">' + esc(UI.num(t.capacidadTon, 2)) + ' t' + (deBaja(t) ? ' · de baja' : '') + '</span></th>').join('');
    const filas = puntos.map(p => {
      const tp = tipoPunto(p.tipo);
      const celdasHtml = transportes.map(t => {
        const k = llaveCelda(p.id, t.id);
        const v = costo.has(k) ? UI.num(costo.get(k), 6) : '';
        // Con el punto o el transporte de baja no nace una tarifa nueva; la que ya existe se puede cambiar o quitar.
        const cerrada = (deBaja(p) || deBaja(t)) && !costo.has(k);
        return '<td' + (deBaja(t) ? ' class="log-baja"' : '') + '><input type="text" inputmode="decimal" class="num" data-p="' + esc(p.id) +
          '" data-t="' + esc(t.id) + '" value="' + esc(v) + '" placeholder="—" aria-label="' + esc(p.nombre + ', ' + t.nombre + ': costo por viaje en MXN') +
          '"' + (cerrada ? ' disabled title="De baja: no admite tarifas nuevas"' : '') + '></td>';
      }).join('');
      return '<tr data-punto="' + esc(p.id) + '" data-texto="' + esc([p.nombre, tp.nombre, p.ciudad, p.estado].filter(Boolean).join(' ')) + '"' +
        (deBaja(p) ? ' class="log-baja"' : '') + '><th scope="row" class="log-fila">' + esc(p.nombre) +
        '<span class="log-sub">' + esc([tp.nombre, p.ciudad].filter(Boolean).join(' · ')) + (deBaja(p) ? ' · de baja' : '') + '</span></th>' + celdasHtml + '</tr>';
    }).join('');
    html += '<div class="alert danger" data-tarif-errores role="alert" hidden></div>' +
      '<div class="alert warning log-conflicto-caja" data-tarif-conflicto role="alert" hidden></div>' +
      '<div class="card tabla log-tarif-card"><table class="tarifario log-tarifario" data-edita="lectura">' +
      '<caption class="sr-only">Tarifario de ' + esc(fab ? fab.nombre : '') + ': costo por viaje en MXN por punto de venta y transporte</caption>' +
      '<thead><tr><th scope="col">Punto de venta</th>' + cab + '</tr></thead><tbody>' + filas + '</tbody></table>' +
      '<div class="vacio" data-tarif-vacio hidden>Ningún punto de venta coincide con el filtro.</div></div>' +
      '<p class="hint">' + (edita() ? 'Flechas ↑ ↓ y Enter recorren la columna; Tab pasa a la siguiente celda. Se aceptan montos pegados del Excel ($9,500.00). ' : '') +
        (hayBaja ? 'Lo atenuado está de baja: sus tarifas se conservan. ' : '') + '</p>' +
      '<div class="barra log-tarif-acciones" data-edita>' +
        '<span class="muted" data-tarif-estado role="status">Sin cambios.</span><span class="crece"></span>' +
        '<button type="button" class="btn" data-accion="tarifDescartar" disabled>Descartar cambios</button>' +
        '<button type="button" class="btn primary" data-accion="tarifGuardar">Guardar tarifario</button>' +
      '</div>';
    caja.innerHTML = html;
    filtrarMatriz(cont);
    reponerCapturas(cont);
    revisarMatriz(cont);
  }

  function filtrarMatriz(cont) {
    let n = 0;
    for (const tr of cont.querySelectorAll('.log-tarifario tbody tr')) {
      const ve = UI.coincide(est.qTarif, tr.dataset.texto);
      tr.hidden = !ve;
      if (ve) n++;
    }
    const v = cont.querySelector('[data-tarif-vacio]');
    if (v) v.hidden = n > 0;
  }
  function verCelda(cont, el) {
    const fila = el.closest('tr');
    if (fila && fila.hidden) {
      est.qTarif = '';
      const b = cont.querySelector('[data-tarif-buscar]');
      if (b) b.value = '';
      filtrarMatriz(cont);
    }
  }

  // Las celdas de la matriz, con su etiqueta para los errores.
  function celdas(cont) {
    const pts = porId(e().puntosVenta), trs = porId(e().tiposTransporte);
    return [...cont.querySelectorAll('.log-tarifario input[data-p]')].map(i => ({
      el: i, puntoVentaId: i.dataset.p, tipoTransporteId: i.dataset.t, texto: i.value,
      etiqueta: ((pts.get(i.dataset.p) || {}).nombre || '¿?') + ' / ' + ((trs.get(i.dataset.t) || {}).nombre || '¿?')
    }));
  }
  const celdaDe = (cont, puntoId, transporteId) =>
    [...cont.querySelectorAll('.log-tarifario input[data-p]')].find(i => i.dataset.p === puntoId && i.dataset.t === transporteId) || null;

  // Marca las celdas cambiadas y cuenta los cambios sin guardar (las celdas que no se pueden guardar también cuentan).
  function revisarMatriz(cont) {
    const lista = celdas(cont);
    const cambiadas = new Set(capturas(lista, est.pintado).map(c => c.indice));
    lista.forEach((c, i) => c.el.classList.toggle('log-cambiada', cambiadas.has(i)));
    est.sucio = cambiadas.size;
    const estado = cont.querySelector('[data-tarif-estado]');
    if (estado) estado.textContent = est.sucio ? plural(est.sucio, 'cambio', 'cambios') + ' sin guardar.' : 'Sin cambios.';
    const desc = cont.querySelector('[data-accion="tarifDescartar"]');
    if (desc) desc.disabled = !est.sucio;
  }

  // Otra persona cambió alguna de las celdas: la base no guardó ninguna. Se dice qué pasó y se ofrece recargar; lo
  // capturado sigue a la vista.
  function mostrarConflicto(cont, err) {
    const caja = cont.querySelector('[data-tarif-conflicto]');
    caja.innerHTML = '<p>' + esc(err.message) + '</p>' +
      '<p>Lo que capturaste sigue a la vista. Al recargar se muestra lo que hay guardado; las celdas que nadie más tocó ' +
        'conservan tu captura, y las que otra persona cambió se listan aquí con tu valor para que lo vuelvas a poner si hace falta.</p>' +
      '<p><button type="button" class="btn primary" data-accion="tarifRecargar">Recargar el tarifario</button></p>';
    caja.hidden = false;
    caja.scrollIntoView({ block: 'nearest' });
    caja.querySelector('[data-accion="tarifRecargar"]').focus();
  }

  // Después de recargar por un conflicto: la captura vuelve a las celdas que siguen como estaban y las que otra persona
  // cambió se marcan y se listan con el valor que se había capturado.
  function reponerCapturas(cont) {
    const r = est.recuperar;
    est.recuperar = null;
    if (!r || r.fabricaId !== est.fabricaId) return;
    const { reponer, choques } = conciliar(r.capturas, est.pintado);
    const sinCelda = [];
    for (const c of reponer) {
      const el = celdaDe(cont, c.puntoVentaId, c.tipoTransporteId);
      if (el && !el.disabled) el.value = c.texto;
      else sinCelda.push(Object.assign({}, c, { ahora: c.antes }));
    }
    const lista = choques.concat(sinCelda);
    for (const c of lista) {
      const el = celdaDe(cont, c.puntoVentaId, c.tipoTransporteId);
      if (el) { el.classList.add('log-conflicto'); el.title = 'Capturaste ' + (c.texto || 'la celda vacía') + '; otra persona guardó ' + montoTexto(c.ahora) + '.'; }
    }
    const caja = cont.querySelector('[data-tarif-conflicto]');
    if (!caja) return;
    if (!lista.length) {
      caja.innerHTML = '<p>Se recargó el tarifario. Otra persona no cambió las celdas que capturaste: siguen a la vista, sin guardar.</p>';
    } else {
      caja.innerHTML = '<p>Se recargó el tarifario. ' + (lista.length === 1 ? 'Esta celda la cambió' : 'Estas ' + lista.length + ' celdas las cambió') +
        ' otra persona: se muestra lo que guardó, marcado en la tabla. Tu captura no se guardó; vuelve a ponerla si hace falta.</p><ul>' +
        lista.map(c => '<li>' + esc(c.etiqueta) + ': capturaste ' + esc(c.texto ? '«' + c.texto + '»' : 'la celda vacía') +
          '; antes había ' + esc(montoTexto(c.antes)) + ' y ahora está guardado ' + esc(montoTexto(c.ahora)) + '.' +
          (celdaDe(cont, c.puntoVentaId, c.tipoTransporteId) ? '' : ' La celda ya no está en el tarifario.') + '</li>').join('') + '</ul>' +
        (reponer.length - sinCelda.length > 0 ? '<p>Lo demás que capturaste sigue en sus celdas, sin guardar.</p>' : '');
    }
    caja.hidden = false;
  }

  async function guardarMatriz(cont, boton) {
    const lista = celdas(cont);
    const { cambios, errores } = cambiosTarifario(lista, est.pintado);
    const caja = cont.querySelector('[data-tarif-errores]');
    for (const c of lista) c.el.removeAttribute('aria-invalid');
    if (errores.length) {
      for (const er of errores) lista[er.indice].el.setAttribute('aria-invalid', 'true');
      const max = 8;
      caja.innerHTML = 'No se guardó: corrige ' + (errores.length === 1 ? 'esta celda' : 'estas ' + errores.length + ' celdas') + '.<ul>' +
        errores.slice(0, max).map(er => '<li>' + esc(er.texto) + '</li>').join('') +
        (errores.length > max ? '<li>…y ' + (errores.length - max) + ' más (marcadas en rojo).</li>' : '') + '</ul>';
      caja.hidden = false;
      const primera = lista[errores[0].indice].el;
      verCelda(cont, primera);
      primera.focus();
      return;
    }
    caja.hidden = true;
    if (!cambios.length) { UI.aviso('El tarifario no tiene cambios que guardar.', 'info'); return; }
    const nombre = nombreFabrica();
    const fabricaId = est.fabricaId;
    await UI.conBoton(boton, async () => {
      let n;
      try {
        n = await DB.guardarTarifas(fabricaId, cambios);
      } catch (err) {
        if (err && err.conflicto) { mostrarConflicto(cont, err); return; }
        // Se guardó y falló la recarga: lo capturado ya es lo guardado (no se repite la escritura).
        if (err && err.guardado) {
          for (const c of cambios) {
            const k = llaveCelda(c.puntoVentaId, c.tipoTransporteId);
            if (c.costo == null) est.pintado.delete(k); else est.pintado.set(k, c.costo);
          }
          revisarMatriz(cont);
        }
        throw err;
      }
      est.sucio = 0;
      UI.aviso('Se guardó el tarifario de «' + nombre + '»: ' + plural(n, 'celda cambiada', 'celdas cambiadas') + '.', 'ok');
      await UI.refrescar();
    });
  }

  async function recargarTarifario(boton) {
    const cont = est.cont;
    const recuperar = { fabricaId: est.fabricaId, capturas: capturas(celdas(cont), est.pintado) };
    await UI.conBoton(boton, async () => {
      await DB.cargar();
      est.recuperar = recuperar;
      await UI.refrescar();
    });
  }

  // ↑ ↓ y Enter recorren la columna, saltando filas ocultas o celdas cerradas.
  function moverEnColumna(celda, paso) {
    const td = celda.closest('td'), tr = td.closest('tr');
    const col = [...tr.children].indexOf(td);
    let otra = paso > 0 ? tr.nextElementSibling : tr.previousElementSibling;
    while (otra) {
      const inp = !otra.hidden && otra.children[col] ? otra.children[col].querySelector('input:not([disabled])') : null;
      if (inp) { inp.focus(); return true; }
      otra = paso > 0 ? otra.nextElementSibling : otra.previousElementSibling;
    }
    return false;
  }

  // ---------- Render ----------

  function render(cont, parametro) {
    const vista = leerVista(parametro);
    est.tab = vista.tab;
    est.cont = cont;
    est.sucio = 0;
    if (est.tab === 'tarifario') {
      const f = fabricaDe(e().fabricas, vista.fabricaId);
      est.fabricaId = f.id;
      est.fabricaPerdida = f.perdida;
      if (f.id) est.ultimaFabrica = f.id;
      // El tarifario con cambios pregunta antes de salir (otra pestaña, otra fábrica, otra pantalla, recargar).
      UI.antesDeSalir(() => UI.confirmar('El tarifario de «' + nombreFabrica() + '» tiene ' + plural(est.sucio, 'cambio', 'cambios') +
        ' sin guardar. ¿Salir sin guardarlos?', { boton: 'Salir sin guardar', peligro: true }),
      { pendiente: () => est.sucio > 0 && est.cont === cont && cont.isConnected });
    } else {
      UI.antesDeSalir(null);
    }
    const n = { fabricas: e().fabricas.length, puntos: e().puntosVenta.length, transportes: e().tiposTransporte.length };
    cont.innerHTML = '<div class="barra"><h2>Logística</h2></div>' +
      '<div class="tabs" role="tablist" aria-label="Logística">' + PESTANAS.map(p => '<button type="button" role="tab" class="tab' +
        (p.id === est.tab ? ' active' : '') + '" aria-selected="' + (p.id === est.tab) + '" data-accion="tab" data-tab="' + p.id + '">' +
        esc(p.nombre) + (Object.hasOwn(n, p.id) ? ' (' + n[p.id] + ')' : '') + '</button>').join('') + '</div>' +
      '<div class="log-cuerpo" role="tabpanel">' + (est.tab === 'tarifario' ? htmlTarifario() : htmlCatalogo(est.tab)) + '</div>';

    if (est.tab === 'tarifario') pintarMatriz(cont);
    else pintarFilas(cont, est.tab);

    const fila = (entidad, el) => LISTA_DE[entidad]().find(x => x.id === el.dataset.id);
    UI.acciones(cont, {
      // Cambiar de pestaña o de fábrica es navegar: queda en el historial y pasa por la guarda de salida.
      tab: el => {
        const t = el.dataset.tab;
        if (t === est.tab) return undefined;
        const ultima = t === 'tarifario' && e().fabricas.some(f => f.id === est.ultimaFabrica) ? est.ultimaFabrica : null;
        return UI.ir('logistica', parametroVista(t, ultima));
      },
      limpiar: () => {
        est.q[est.tab] = '';
        const b = cont.querySelector('[data-buscar]');
        b.value = '';
        pintarFilas(cont, est.tab);
        b.focus();
      },
      nuevaFabrica: () => modalFabrica(null),
      nuevoPunto: () => modalPunto(null),
      nuevoTransporte: () => modalTransporte(null),
      editarFabrica: el => { const f = fila('fabrica', el); if (f) modalFabrica(f); },
      editarPunto: el => { const f = fila('puntoVenta', el); if (f) modalPunto(f); },
      editarTransporte: el => { const f = fila('tipoTransporte', el); if (f) modalTransporte(f); },
      tarifarioDe: el => UI.ir('logistica', parametroVista('tarifario', el.dataset.id)),
      baja: el => UI.conBoton(el, async () => { const f = fila(el.dataset.entidad, el); if (f) await cambiarActivo(el.dataset.entidad, f); }),
      quitar: el => UI.conBoton(el, async () => { const f = fila(el.dataset.entidad, el); if (f) await quitar(el.dataset.entidad, f); }),
      tarifGuardar: el => guardarMatriz(cont, el),
      tarifRecargar: el => recargarTarifario(el),
      tarifDescartar: async () => {
        if (!est.sucio) return;
        if (!(await UI.confirmar('¿Descartar ' + plural(est.sucio, 'cambio', 'cambios') + ' del tarifario?', { boton: 'Descartar', peligro: true }))) return;
        pintarMatriz(cont);
      }
    });

    cont.addEventListener('input', ev => {
      const t = ev.target;
      if (t.matches('[data-buscar]')) { est.q[t.dataset.buscar] = t.value; pintarFilas(cont, t.dataset.buscar); }
      else if (t.matches('[data-tarif-buscar]')) { est.qTarif = t.value; filtrarMatriz(cont); }
      else if (t.matches('.log-tarifario input')) {
        const v = leerMonto(t.value);
        if (v === null || (Number.isFinite(v) && v > 0)) t.removeAttribute('aria-invalid');
        if (t.classList.contains('log-conflicto')) { t.classList.remove('log-conflicto'); t.removeAttribute('title'); }
        revisarMatriz(cont);
      }
    });
    cont.addEventListener('change', ev => {
      const sel = ev.target;
      if (!sel.matches('[data-tarif-fabrica]')) return;
      const id = sel.value;
      // El select vuelve a la fábrica pintada: si la guarda no deja salir, la pantalla sigue siendo la de esa fábrica.
      sel.value = est.fabricaId;
      UI.ir('logistica', parametroVista('tarifario', id));
    });
    cont.addEventListener('focusin', ev => {
      if (ev.target.matches('.log-tarifario input')) ev.target.select();
    });
    cont.addEventListener('keydown', ev => {
      const t = ev.target;
      if (!t.matches || !t.matches('.log-tarifario input')) return;
      if (ev.key === 'ArrowDown' || (ev.key === 'Enter' && !ev.shiftKey)) { if (moverEnColumna(t, 1) || ev.key === 'Enter') ev.preventDefault(); }
      else if (ev.key === 'ArrowUp' || (ev.key === 'Enter' && ev.shiftKey)) { if (moverEnColumna(t, -1) || ev.key === 'Enter') ev.preventDefault(); }
    });
  }

  UI.registrar({ id: 'logistica', titulo: 'Logística', orden: 50, render });
})(typeof window !== 'undefined' ? window : globalThis);
