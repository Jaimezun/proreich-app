// window.UI: navegación, modales, avisos y formatos (docs/diseno.md §4.2). Sin lógica de negocio.
// También arranca las dos páginas, porque la CSP no admite scripts en línea: <body data-pagina="app"> (app.html) y
// <body data-pagina="entrar"> (index.html).
// Lo que no toca el DOM (formatos, escape, opciones, el hash) se prueba con node: tests/ui-base.test.js.
(function (global) {
  'use strict';

  const doc = global.document || null;
  const INICIO = 'proyectos';
  // Pantallas que no van en la navegación y la entrada que se marca mientras están abiertas.
  const OCULTAS = { caso: 'proyectos' };
  const NBSP = String.fromCharCode(160);

  // ---------- Formatos ----------

  const formatos = new Map();
  function fmt(n, min, max) {
    const k = min + ':' + max;
    if (!formatos.has(k)) formatos.set(k, new Intl.NumberFormat('es-MX', { minimumFractionDigits: min, maximumFractionDigits: max }));
    return formatos.get(k).format(n);
  }
  // null, undefined, '' y lo que no es número dan null.
  function numero(v) {
    if (v == null || v === '' || typeof v === 'boolean') return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  // El signo va fuera del símbolo (-$1,234.50) y un valor que redondea a cero no lleva signo.
  function conSigno(n, min, max, prefijo) {
    const abs = fmt(Math.abs(n), min, max);
    const cero = Number(Math.abs(n).toFixed(max)) === 0;
    return (n < 0 && !cero ? '-' : '') + prefijo + abs;
  }

  const UI = {};

  UI.esc = function (v) {
    if (v == null) return '';
    return String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  };
  UI.mxn = function (v, dec = 2) { const n = numero(v); return n == null ? '—' : conSigno(n, dec, dec, '$'); };
  UI.usd = function (v, dec = 2) { const n = numero(v); return n == null ? '—' : conSigno(n, dec, dec, 'US$'); };
  UI.num = function (v, maxDec = 2) { const n = numero(v); return n == null ? '—' : conSigno(n, 0, maxDec, ''); };
  UI.pct = function (fraccion, dec = 1) {
    const n = numero(fraccion);
    return n == null ? '—' : conSigno(n * 100, dec, dec, '') + NBSP + '%';
  };

  // Número capturado: de un input (o cualquier objeto con `value`), de un texto (una celda pegada del Excel) o de un
  // número. Vacío da null y lo que no es número, NaN. Una sola regla para todas las pantallas: el punto es el decimal,
  // la coma solo separa miles en grupos de tres ('1,234.50'), y se aceptan el signo de pesos y los espacios
  // ('$ 11,500.00', '-$20'). Lo ambiguo no se adivina: '0,85', '12,50', '1.234,56' y '1,2345' dan NaN.
  const RE_LEER = /^[-+]?((\d{1,3}(,\d{3})+|\d+)(\.\d*)?|\.\d+)$/;
  UI.leer = function (el) {
    if (typeof el === 'number') return Number.isFinite(el) ? el : NaN;
    const v = el != null && typeof el === 'object' ? el.value : el;
    const s = String(v == null ? '' : v).replace(/[\s$]/g, '');
    if (s === '') return null;
    // El signo puede ir antes o después del símbolo: '-$20' y '$-20'.
    return RE_LEER.test(s) ? Number(s.replace(/,/g, '')) : NaN;
  };

  // ---------- Texto: buscar y comparar nombres ----------

  const DIACRITICOS = new RegExp('[' + String.fromCharCode(0x300) + '-' + String.fromCharCode(0x36f) + ']', 'g');
  // Clave para comparar y buscar: sin acentos ni mayúsculas, con los espacios colapsados y recortada.
  UI.clave = function (texto) {
    return String(texto == null ? '' : texto).normalize('NFD').replace(DIACRITICOS, '').toLowerCase().replace(/\s+/g, ' ').trim();
  };
  // ¿Cada palabra de lo buscado aparece en alguno de los campos, en cualquier orden? Sin búsqueda, todo coincide.
  // Los campos pueden ser textos, números, null o listas de ellos.
  UI.coincide = function (buscado, ...campos) {
    const palabras = UI.clave(buscado).split(' ').filter(Boolean);
    if (!palabras.length) return true;
    const pajar = UI.clave(campos.flat(Infinity).filter(x => x != null).join(' '));
    return palabras.every(w => pajar.includes(w));
  };
  // Otro registro de la lista con el mismo nombre por UI.clave, o null. `idPropio` es el del registro que se edita.
  UI.nombreRepetido = function (lista, nombre, idPropio) {
    const k = UI.clave(nombre);
    if (!k) return null;
    return (lista || []).find(f => f && f.id !== idPropio && UI.clave(f.nombre) === k) || null;
  };

  // ---------- Benchmarks ----------

  const UNIDADES = { usd_t: 'USD/t', usd_lb: 'USD/lb', usd_ozt: 'USD/oz troy', mxn_usd: 'MXN/USD', mxn_kg: 'MXN/kg' };
  // Texto de una unidad nativa ('usd_t' → 'USD/t'); una desconocida se deja como viene.
  UI.unidad = u => (Object.hasOwn(UNIDADES, u) ? UNIDADES[u] : String(u == null ? '' : u));
  // Un precio de benchmark con su unidad, igual en todas las pantallas: '11,637 USD/t', '19.9257 MXN/USD'.
  UI.cotizacion = function (precio, unidad) {
    const n = numero(precio);
    if (n == null) return '—';
    const u = UI.unidad(unidad);
    return UI.num(n, 4) + (u ? ' ' + u : '');
  };

  // <option> de los activos más el actual aunque esté de baja. `nombre`: la propiedad o una función de la fila.
  UI.opciones = function (lista, actual, { vacio, nombre } = {}) {
    const etiqueta = typeof nombre === 'function' ? nombre : f => f[nombre || 'nombre'];
    let html = vacio != null ? '<option value="">' + UI.esc(vacio) + '</option>' : '';
    for (const f of lista || []) {
      const esActual = actual != null && f.id === actual;
      if (f.activo === false && !esActual) continue;
      html += '<option value="' + UI.esc(f.id) + '"' + (esActual ? ' selected' : '') + '>' +
        UI.esc(etiqueta(f)) + (f.activo === false ? ' (de baja)' : '') + '</option>';
    }
    return html;
  };

  // ---------- Navegación ----------

  const pantallas = new Map();
  let actual = { id: null, parametro: null };
  let turno = 0;

  UI.leerHash = function (hash) {
    const s = String(hash || '').replace(/^#\/?/, '');
    const i = s.indexOf('/');
    const dec = x => { try { return decodeURIComponent(x); } catch (_) { return x; } };
    const id = dec(i < 0 ? s : s.slice(0, i));
    const p = i < 0 ? '' : dec(s.slice(i + 1));
    return { id, parametro: p === '' ? null : p };
  };
  UI.armarHash = function (id, parametro) {
    return '#' + encodeURIComponent(id) + (parametro != null && parametro !== '' ? '/' + encodeURIComponent(parametro) : '');
  };

  // { id, titulo, orden, render(cont, parametro) }. `oculta: true` la saca de la navegación, como «caso».
  UI.registrar = function (p) {
    if (!p || !p.id || typeof p.render !== 'function') throw new Error('UI.registrar: falta id o render');
    pantallas.set(p.id, Object.assign({ orden: 100 }, p));
    if (doc && navArmada) armarNav();
  };
  UI.pantallas = () => [...pantallas.values()].sort((a, b) => a.orden - b.orden);
  UI.actual = () => Object.assign({}, actual);

  // Navega. Si ya está en ese hash, vuelve a pintar la pantalla (pasando por la guarda de salida).
  UI.ir = function (id, parametro) {
    const h = UI.armarHash(id, parametro);
    if (global.location.hash !== h) { global.location.hash = h; return Promise.resolve(); }
    return permitirSalida().then(si => (si ? pintar(true) : undefined));
  };
  UI.refrescar = function () { return pintar(false); };

  // ---------- Salir con cambios sin guardar ----------

  // La pantalla actual registra quién decide si se puede salir de ella: `fn()` devuelve true si se puede salir (o una
  // promesa de boolean; lo normal es preguntar con UI.confirmar). `pendiente()`, opcional, dice sin preguntar si hay
  // algo sin guardar: con false se sale sin llamar a `fn`, y mientras dé true el navegador avisa al recargar o cerrar
  // la pestaña. Se consulta antes de pintar otra pantalla (también con Atrás), al volver a la misma con UI.ir y al
  // cerrar sesión. Se suelta sola al pintar otra pantalla; UI.antesDeSalir(null) la quita antes.
  let guarda = null;
  let preguntando = false;
  let hashPintado = null;
  let posicion = 0;   // la de la entrada del historial pintada (history.state.uiPos)
  UI.antesDeSalir = function (fn, { pendiente } = {}) {
    guarda = typeof fn === 'function' ? { fn, pendiente: typeof pendiente === 'function' ? pendiente : null } : null;
  };
  // ¿Hay algo pendiente según la guarda? Sin `pendiente()`, se supone que sí (decide `fn`).
  function hayPendiente() {
    if (!guarda) return false;
    if (!guarda.pendiente) return true;
    try { return !!guarda.pendiente(); } catch (e) { alConsola(e); return true; }
  }
  // true si se puede dejar la pantalla actual. Pregunta una sola vez a la vez; con true suelta la guarda.
  async function permitirSalida() {
    if (!hayPendiente()) { guarda = null; return true; }
    if (preguntando) return false;
    const g = guarda;
    preguntando = true;
    let si = false;
    try { si = (await g.fn()) === true; } catch (e) { avisarError(e); si = false; } finally { preguntando = false; }
    if (si && guarda === g) guarda = null;
    return si;
  }
  // Un cambio de hash (un enlace, UI.ir, Atrás o Adelante) pasa por la guarda. Si no se sale, el historial vuelve a la
  // entrada de la pantalla pintada: cada entrada lleva su posición en history.state (uiPos), así se sabe cuántos pasos
  // regresar; una entrada sin posición es la que se acaba de agregar (un paso atrás).
  async function alCambiarHash() {
    if (global.location.hash === hashPintado) return undefined;   // la vuelta a la pantalla pintada
    if (!hayPendiente()) { guarda = null; return pintar(true); }
    if (preguntando) return undefined;   // ya se pregunta: al contestar se resuelve con la dirección de ese momento
    if (await permitirSalida()) return global.location.hash !== hashPintado ? pintar(true) : undefined;
    volverALaPintada();
    return undefined;
  }
  function volverALaPintada() {
    if (global.location.hash === hashPintado) return;
    const st = global.history.state;
    const pos = st && typeof st.uiPos === 'number' ? st.uiPos : null;
    const pasos = pos == null ? -1 : posicion - pos;
    if (pasos) global.history.go(pasos);
    else global.history.replaceState({ uiPos: posicion }, '', hashPintado);
  }
  function alDescargar(ev) {
    if (!hayPendiente()) return;
    ev.preventDefault();
    ev.returnValue = '';
  }

  let navArmada = false;
  function armarNav() {
    const nav = doc.getElementById('nav');
    if (!nav) return;
    navArmada = true;
    nav.innerHTML = UI.pantallas()
      .filter(p => !p.oculta && !Object.hasOwn(OCULTAS, p.id))
      .map(p => '<a href="' + UI.esc(UI.armarHash(p.id)) + '" data-pantalla="' + UI.esc(p.id) + '">' + UI.esc(p.titulo || p.id) + '</a>')
      .join('');
    marcarNav();
  }
  function marcarNav() {
    const nav = doc && doc.getElementById('nav');
    if (!nav) return;
    const marcada = Object.hasOwn(OCULTAS, actual.id) ? OCULTAS[actual.id] : actual.id;
    for (const a of nav.querySelectorAll('a[data-pantalla]')) {
      if (a.dataset.pantalla === marcada) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    }
  }

  // Cada pintado va en un contenedor nuevo: si el usuario navega mientras un render asíncrono sigue corriendo, ese
  // render termina sobre un nodo que ya no está en la página.
  async function pintar(navego) {
    const raiz = doc.getElementById('contenido');
    if (!raiz) return;
    let { id, parametro } = UI.leerHash(global.location.hash);
    if (!pantallas.has(id)) {
      const inicio = pantallas.has(INICIO) ? INICIO : (UI.pantallas()[0] || {}).id;
      if (!inicio) { raiz.innerHTML = '<div class="vacio">No hay pantallas cargadas.</div>'; return; }
      id = inicio; parametro = null;
      global.history.replaceState(global.history.state, '', UI.armarHash(id));
    }
    // La posición de esta entrada en el historial: la que trae, o la siguiente si es nueva.
    const st = global.history.state;
    if (st && typeof st.uiPos === 'number') posicion = st.uiPos;
    else {
      if (hashPintado != null) posicion++;
      global.history.replaceState({ uiPos: posicion }, '', global.location.hash);
    }
    const mio = ++turno;
    const scroll = global.scrollY;
    // Navegar cierra los modales y suelta la guarda de salida (la nueva pantalla registra la suya); repintar la misma
    // pantalla los deja (un guardar puede refrescar con uno abierto).
    if (navego) { cerrarTodos(); guarda = null; }
    hashPintado = global.location.hash;
    actual = { id, parametro };
    marcarNav();
    const p = pantallas.get(id);
    doc.title = (p.titulo || id) + ' · ProReich';
    const cont = doc.createElement('div');
    cont.className = 'pantalla';
    cont.dataset.pantalla = id;
    raiz.replaceChildren(cont);
    try {
      await p.render(cont, parametro);
    } catch (e) {
      if (mio !== turno) return;
      alConsola(e);
      cont.innerHTML = '<div class="alert danger" role="alert">No se pudo mostrar «' + UI.esc(p.titulo || id) + '»: ' +
        UI.esc(mensaje(e)) + '</div>';
      if (e && e.sesionVencida) vencida();
    }
    if (mio !== turno) return;
    if (!navego) { global.scrollTo(0, scroll); return; }
    // Si la pantalla enfocó algo en su render (un campo, un modal), se respeta; si no, el foco va al contenido.
    const activo = doc.activeElement;
    const enfocoAlgo = activo && activo !== doc.body && (cont.contains(activo) || !!activo.closest('.modal'));
    if (!enfocoAlgo) { global.scrollTo(0, 0); raiz.focus({ preventScroll: true }); }
  }

  // ---------- Avisos ----------

  const mensaje = e => (e && e.message) || String(e || 'Error');

  // Un error de validación: lo que capturó el usuario no sirve. `campo` (opcional) es el control a enfocar y marcar:
  // un elemento o el `name` de uno dentro del modal. No es un fallo del programa: no va a la consola.
  UI.invalido = function (texto, campo) {
    const e = new Error(String(texto));
    e.validacion = true;
    if (campo != null) e.campo = campo;
    return e;
  };
  // Lo que se espera y se le explica al usuario (una validación o un error ya traducido por datos.js) no se registra
  // en la consola; lo inesperado, sí.
  const esperado = e => !!(e && (e.validacion || e.traducido));
  function alConsola(e) { if (!esperado(e)) console.error(e); }

  UI.aviso = function (texto, tipo = 'info') {
    if (!doc) return;
    let caja = doc.getElementById('avisos');
    if (!caja) {
      caja = doc.createElement('div');
      caja.id = 'avisos';
      caja.className = 'avisos no-imprimir';
      doc.body.appendChild(caja);
    }
    const t = doc.createElement('div');
    t.className = 'aviso ' + (tipo === 'ok' || tipo === 'error' ? tipo : 'info');
    t.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    t.textContent = texto;
    t.title = 'Clic para cerrar';
    t.addEventListener('click', () => t.remove());
    caja.appendChild(t);
    setTimeout(() => t.remove(), tipo === 'error' ? 8000 : 4000);
  };

  let saliendo = false;
  function vencida() {
    if (saliendo) return;
    saliendo = true;
    UI.aviso('Tu sesión venció. Vuelve a entrar.', 'error');
    setTimeout(() => global.location.replace('index.html'), 1500);
  }
  function avisarError(e) {
    alConsola(e);
    UI.aviso(mensaje(e), 'error');
    if (e && e.sesionVencida) vencida();
  }

  UI.conBoton = async function (boton, fn) {
    if (boton && boton.disabled) return undefined;
    if (boton) { boton.disabled = true; boton.setAttribute('aria-busy', 'true'); }
    try {
      return await fn();
    } catch (e) {
      avisarError(e);
      return undefined;
    } finally {
      if (boton) { boton.disabled = false; boton.removeAttribute('aria-busy'); }
    }
  };

  // Un solo oyente por contenedor: volver a llamar con el mismo contenedor (al repintar) cambia el mapa.
  const mapas = new WeakMap();
  UI.acciones = function (cont, mapa) {
    if (!mapas.has(cont)) {
      cont.addEventListener('click', ev => {
        const el = ev.target.closest('[data-accion]');
        if (!el || !cont.contains(el) || el.disabled) return;
        const m = mapas.get(cont);
        const nombre = el.dataset.accion;
        if (!m || !Object.hasOwn(m, nombre)) return;
        if (el.tagName === 'A') ev.preventDefault();
        try {
          const r = m[nombre](el, ev);
          if (r && typeof r.then === 'function') r.catch(avisarError);
        } catch (e) { avisarError(e); }
      });
    }
    mapas.set(cont, mapa);
  };

  // ---------- Modales ----------

  const pila = [];
  let serie = 0;
  const FOCO = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),' +
    'textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  // Los que de verdad aceptan el foco: visibles y no deshabilitados, tampoco por un <fieldset disabled> (el cuerpo del
  // modal de quien solo lee), que no les pone el atributo.
  const visibles = el => [...el.querySelectorAll(FOCO)]
    .filter(x => !x.matches(':disabled') && (x.offsetParent !== null || x === doc.activeElement));

  function abrir({ titulo, cuerpo, ancho, pie, clase }) {
    const n = ++serie;
    const overlay = doc.createElement('div');
    overlay.className = 'modal-overlay';
    const dlg = doc.createElement('div');
    dlg.className = 'modal' + (clase ? ' ' + clase : '');
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'modal-t-' + n);
    if (ancho) dlg.style.maxWidth = typeof ancho === 'number' ? ancho + 'px' : String(ancho);
    dlg.innerHTML = '<button type="button" class="modal-close-x" data-modal="x" aria-label="Cerrar">&times;</button>' +
      '<h3 id="modal-t-' + n + '">' + UI.esc(titulo || '') + '</h3>' +
      '<div class="alert danger modal-error" role="alert" hidden></div>' +
      '<fieldset class="modal-cuerpo">' + (cuerpo || '') + '</fieldset>' +
      '<div class="modal-footer">' + pie + '</div>';
    overlay.appendChild(dlg);
    const entrada = { overlay, dlg, previo: doc.activeElement, sucio: false, alCerrar: null, guardar: null };
    pila.push(entrada);
    doc.body.appendChild(overlay);
    doc.body.classList.add('con-modal');
    return entrada;
  }
  function enfocar(entrada, preferido) {
    const cuerpo = entrada.dlg.querySelector('.modal-cuerpo');
    const auto = cuerpo.querySelector('[autofocus]');
    const destino = preferido || (auto && !auto.matches(':disabled') ? auto : null) ||
      visibles(cuerpo).find(x => /^(INPUT|SELECT|TEXTAREA)$/.test(x.tagName)) ||
      entrada.dlg.querySelector('.modal-footer .btn.primary:not([disabled])') ||
      entrada.dlg.querySelector('.modal-footer .btn');
    if (destino) destino.focus();
    // El foco nunca se queda detrás del modal: Enter volvería a activar lo que lo abrió.
    if (!entrada.dlg.contains(doc.activeElement)) {
      entrada.dlg.tabIndex = -1;
      entrada.dlg.focus();
    }
  }
  function quitar(entrada, resultado) {
    const i = pila.indexOf(entrada);
    if (i < 0) return;
    pila.splice(i, 1);
    entrada.overlay.remove();
    if (!pila.length) doc.body.classList.remove('con-modal');
    if (entrada.previo && doc.contains(entrada.previo)) entrada.previo.focus();
    else if (pila.length) enfocar(pila[pila.length - 1]);
    if (entrada.alCerrar) entrada.alCerrar(resultado);
  }
  function cerrarTodos() { while (pila.length) quitar(pila[pila.length - 1], false); }

  // Cierra el de arriba. Si tiene cambios sin guardar, pregunta antes; `{ forzar: true }` no pregunta.
  UI.cerrarModal = async function ({ forzar } = {}) {
    const entrada = pila[pila.length - 1];
    if (!entrada) return true;
    if (!forzar && entrada.sucio && entrada.guardar && esEditor()) {
      const si = await UI.confirmar('Hay cambios sin guardar. ¿Cerrar sin guardarlos?', { boton: 'Cerrar sin guardar', peligro: true });
      if (!si) return false;
    }
    quitar(entrada, false);
    return true;
  };

  UI.modal = function ({ titulo, cuerpo, ancho, guardar, textoGuardar = 'Guardar' } = {}) {
    const edita = esEditor();
    const conGuardar = typeof guardar === 'function';
    const pie = conGuardar && edita
      ? '<button type="button" class="btn" data-modal="cancelar">Cancelar</button>' +
        '<button type="button" class="btn primary" data-modal="guardar">' + UI.esc(textoGuardar) + '</button>'
      : '<button type="button" class="btn" data-modal="cancelar">Cerrar</button>';
    const entrada = abrir({ titulo, cuerpo, ancho, pie });
    const { dlg } = entrada;
    entrada.guardar = conGuardar ? guardar : null;
    // Quien solo lee ve el formulario sin poder cambiarlo.
    if (conGuardar && !edita) dlg.querySelector('.modal-cuerpo').disabled = true;
    // Escribir en un buscador (type="search") filtra lo que se ve; no es un cambio por guardar.
    const marcar = ev => { if (!(ev && ev.target && ev.target.type === 'search')) entrada.sucio = true; };
    dlg.addEventListener('input', marcar);
    dlg.addEventListener('change', marcar);

    const error = dlg.querySelector('.modal-error');
    const btnGuardar = dlg.querySelector('[data-modal="guardar"]');
    // Los campos que marcó un UI.invalido: se desmarcan al volver a guardar o al corregirlos.
    const marcados = new Set();
    const desmarcar = el => { el.removeAttribute('aria-invalid'); marcados.delete(el); };
    dlg.addEventListener('input', ev => { if (marcados.has(ev.target)) desmarcar(ev.target); });
    function campoDe(campo) {
      if (campo && campo.nodeType === 1) return dlg.contains(campo) ? campo : null;
      if (campo == null || campo === '') return null;
      const n = String(campo).replace(/["\\]/g, '\\$&');
      return dlg.querySelector('[name="' + n + '"]') || dlg.querySelector('[id="' + n + '"]');
    }
    async function hacerGuardar() {
      if (!btnGuardar || btnGuardar.disabled) return;
      const texto = btnGuardar.textContent;
      btnGuardar.disabled = true;
      btnGuardar.textContent = 'Guardando…';
      error.hidden = true;
      for (const el of [...marcados]) desmarcar(el);
      let cerrar = false, enfocarCampo = null;
      try {
        cerrar = (await guardar(dlg)) !== false;
      } catch (e) {
        alConsola(e);
        if (e && e.guardado) {
          // La escritura entró y falló la recarga: no se deja el modal abierto para que no se guarde dos veces.
          cerrar = true;
          UI.aviso(mensaje(e), 'error');
        } else {
          error.textContent = mensaje(e);
          error.hidden = false;
          error.scrollIntoView({ block: 'nearest' });
          enfocarCampo = e && e.validacion ? campoDe(e.campo) : null;
          if (enfocarCampo) { enfocarCampo.setAttribute('aria-invalid', 'true'); marcados.add(enfocarCampo); }
        }
        if (e && e.sesionVencida) vencida();
      } finally {
        btnGuardar.disabled = false;
        btnGuardar.textContent = texto;
      }
      if (cerrar) quitar(entrada, true);
      else if (enfocarCampo) enfocarCampo.focus();
    }
    dlg.addEventListener('click', ev => {
      const b = ev.target.closest('[data-modal]');
      if (!b || b.closest('.modal') !== dlg) return;
      if (b.dataset.modal === 'guardar') hacerGuardar();
      else if (pila[pila.length - 1] === entrada) UI.cerrarModal();
    });
    // Enter en un campo de una línea guarda, como en un formulario. En una búsqueda no: ahí Enter es buscar.
    dlg.addEventListener('keydown', ev => {
      if (ev.key !== 'Enter' || ev.shiftKey || ev.isComposing || !btnGuardar) return;
      const t = ev.target;
      if (t.tagName !== 'INPUT') return;
      if (t.type === 'search') { ev.preventDefault(); return; }
      if (!/^(checkbox|radio|button|submit|file)$/.test(t.type)) { ev.preventDefault(); hacerGuardar(); }
    });
    // Un <form> dentro del cuerpo no recarga la página.
    dlg.addEventListener('submit', ev => { ev.preventDefault(); hacerGuardar(); });
    preparar(dlg);
    enfocar(entrada);
    return dlg;
  };

  UI.confirmar = function (texto, { boton = 'Aceptar', peligro = false } = {}) {
    return new Promise(resolve => {
      const pie = '<button type="button" class="btn" data-modal="cancelar">Cancelar</button>' +
        '<button type="button" class="btn ' + (peligro ? 'danger' : 'primary') + '" data-modal="si">' + UI.esc(boton) + '</button>';
      const entrada = abrir({ titulo: peligro ? 'Confirma' : 'Confirmar', cuerpo: '<p class="texto-confirmar">' + UI.esc(texto) + '</p>', pie, clase: 'chico' });
      entrada.alCerrar = resolve;
      entrada.dlg.addEventListener('click', ev => {
        const b = ev.target.closest('[data-modal]');
        if (!b) return;
        quitar(entrada, b.dataset.modal === 'si');
      });
      // En lo peligroso el foco empieza en «Cancelar»: Enter por reflejo no borra.
      enfocar(entrada, entrada.dlg.querySelector(peligro ? '[data-modal="cancelar"]' : '[data-modal="si"]'));
    });
  };

  if (doc) {
    doc.addEventListener('keydown', ev => {
      const entrada = pila[pila.length - 1];
      if (!entrada) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (entrada.alCerrar) quitar(entrada, false);
        else UI.cerrarModal();
      } else if (ev.key === 'Tab') {
        // El foco no sale del modal de arriba.
        const f = visibles(entrada.dlg);
        if (!f.length) return;
        const primero = f[0], ultimo = f[f.length - 1];
        if (ev.shiftKey && (doc.activeElement === primero || !entrada.dlg.contains(doc.activeElement))) { ev.preventDefault(); ultimo.focus(); }
        else if (!ev.shiftKey && (doc.activeElement === ultimo || !entrada.dlg.contains(doc.activeElement))) { ev.preventDefault(); primero.focus(); }
      }
    });
  }

  // Quita un registro o lo da de baja. `nombre`: cómo se le llama en los diálogos (por omisión, fila.nombre).
  // `enUso`: si la pantalla ya sabe que se usa, quién lo usa, como predicado que sigue al nombre («se usa en 2
  // proyectos», «está ligado a 3 commodities»): no se intenta borrar y se ofrece la baja; si ya está de baja, lo dice y
  // no ofrece nada. Sin `enUso`, confirma y elimina; si la base responde que está en uso (enUso de datos.js, 23503 o
  // 23001), ofrece la baja, salvo que ya esté de baja o sea un proyecto (que no tiene baja). Devuelve true si cambió algo.
  UI.quitarOBaja = async function (entidad, fila, { nombre, enUso } = {}) {
    const etiqueta = nombre || (fila && fila.nombre) || 'el registro';
    const deBaja = !!fila && fila.activo === false;
    const sinBaja = entidad === 'proyecto';
    if (enUso) {
      const por = '«' + etiqueta + '» ' + enUso + ' y no se puede eliminar.';
      if (deBaja || sinBaja) { UI.aviso(por + (deBaja ? ' Ya está de baja.' : ''), 'info'); return false; }
      return darDeBaja(entidad, fila, etiqueta, por);
    }
    if (!(await UI.confirmar('¿Eliminar «' + etiqueta + '»? No se puede deshacer.', { boton: 'Eliminar', peligro: true }))) return false;
    try {
      await global.DB.eliminar(entidad, fila.id);
      UI.aviso('«' + etiqueta + '» se eliminó.', 'ok');
    } catch (e) {
      if (e && e.guardado) { avisarError(e); return true; }
      if (!e || !e.enUso || sinBaja) { avisarError(e); return false; }
      const por = '«' + etiqueta + '» está en uso y no se puede eliminar.';
      if (deBaja) { UI.aviso(por + ' Ya está de baja.', 'info'); return false; }
      return darDeBaja(entidad, fila, etiqueta, por);
    }
    await UI.refrescar();
    return true;
  };
  async function darDeBaja(entidad, fila, etiqueta, por) {
    const si = await UI.confirmar(por + ' ¿Darlo de baja? Deja de ofrecerse en las listas y en los proyectos nuevos; ' +
      'lo ya capturado lo conserva.', { boton: 'Dar de baja' });
    if (!si) return false;
    try {
      await global.DB.activar(entidad, fila.id, false);
      UI.aviso('«' + etiqueta + '» quedó de baja.', 'ok');
    } catch (e) {
      avisarError(e);
      if (!(e && e.guardado)) return false;
    }
    await UI.refrescar();
    return true;
  }

  // ---------- Solo lectura y etiquetas ----------

  const esEditor = () => !!(global.DB && typeof global.DB.puedeEditar === 'function' && global.DB.puedeEditar());

  // data-edita: lo que solo usa quien edita. Para quien solo lee, la hoja lo oculta (.solo-lectura [data-edita]) y
  // data-edita="lectura" lo deja a la vista pero deshabilitado (un campo que se lee, no se cambia).
  function aplicarEdicion(raiz) {
    if (esEditor() || !raiz.querySelectorAll) return;
    const sel = '[data-edita="lectura"]';
    const lista = raiz.matches && raiz.matches(sel) ? [raiz, ...raiz.querySelectorAll(sel)] : raiz.querySelectorAll(sel);
    for (const el of lista) {
      if ('disabled' in el) el.disabled = true;
      for (const c of el.querySelectorAll('input,select,textarea,button')) c.disabled = true;
    }
  }
  // Una <label> sin `for` y sin control dentro se liga al control que la sigue o al primero de su .field.
  function asociarEtiquetas(raiz) {
    if (!raiz.querySelectorAll) return;
    for (const l of raiz.querySelectorAll('label:not([for])')) {
      if (l.querySelector('input,select,textarea')) continue;
      let c = l.nextElementSibling;
      if (!c || !/^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName)) {
        const caja = l.closest('.field');
        c = caja ? caja.querySelector('input,select,textarea') : null;
      }
      if (!c) continue;
      if (!c.id) c.id = 'ui-c-' + (++serie);
      l.htmlFor = c.id;
    }
  }
  function preparar(raiz) { asociarEtiquetas(raiz); aplicarEdicion(raiz); }
  UI.preparar = preparar;

  // ---------- Arranque de app.html ----------

  function falla(raiz, texto, e, reintentar) {
    raiz.innerHTML = '<div class="card estado-arranque"><div class="alert danger" role="alert">' + UI.esc(texto) +
      (e ? ': ' + UI.esc(mensaje(e)) : '') + '</div>' +
      (reintentar ? '<button type="button" class="btn primary" data-arranque="reintentar">Reintentar</button>' : '') + '</div>';
    const b = raiz.querySelector('[data-arranque="reintentar"]');
    if (b) b.addEventListener('click', reintentar);
  }

  async function salir(boton) {
    if (boton && boton.disabled) return;
    if (boton) boton.disabled = true;
    try {
      if (!(await permitirSalida())) return;
      await global.DB.salir();
      global.location.replace('index.html');
    } finally {
      if (boton) boton.disabled = false;
    }
  }

  async function arrancarApp() {
    const raiz = doc.getElementById('contenido');
    const quien = doc.getElementById('quien');
    const btnSalir = doc.getElementById('salir');
    btnSalir.addEventListener('click', () => salir(btnSalir));
    raiz.innerHTML = '<div class="vacio" role="status">Cargando…</div>';
    if (!global.DB) { falla(raiz, 'No cargó la capa de datos (datos.js o config.js)'); return; }

    let s;
    try {
      s = await global.DB.sesion();
    } catch (e) {
      falla(raiz, 'No se pudo comprobar la sesión', e, () => global.location.reload());
      return;
    }
    if (!s) {
      const volver = global.location.hash ? '?volver=' + encodeURIComponent(global.location.hash) : '';
      global.location.replace('index.html' + volver);
      return;
    }
    btnSalir.hidden = false;
    quien.textContent = (s.perfil && s.perfil.nombre) || s.user.email || '';
    if (!s.perfil) {
      raiz.innerHTML = '<div class="card estado-arranque"><h2>Sin acceso</h2><p>La cuenta <strong>' + UI.esc(s.user.email || '') +
        '</strong> no tiene un perfil activo en ProReich. Pide a un administrador que te dé de alta o te reactive.</p>' +
        '<p><button type="button" class="btn primary" data-arranque="salir">Cerrar sesión</button></p></div>';
      const b = raiz.querySelector('[data-arranque="salir"]');
      b.addEventListener('click', () => salir(b));
      b.focus();
      return;
    }
    const editor = global.DB.puedeEditar();
    doc.body.classList.toggle('solo-lectura', !editor);
    if (!editor) {
      const marca = doc.createElement('span');
      marca.className = 'badge neutral';
      marca.textContent = 'Solo lectura';
      quien.after(marca);
    }
    // Lo que se pinta después (pantallas, modales, filas nuevas) también se prepara.
    new global.MutationObserver(cambios => {
      for (const c of cambios) for (const n of c.addedNodes) if (n.nodeType === 1) preparar(n);
    }).observe(doc.body, { childList: true, subtree: true });
    armarNav();

    try {
      await global.DB.cargar();
    } catch (e) {
      if (e && e.sesionVencida) { global.location.replace('index.html'); return; }
      falla(raiz, 'No se pudieron cargar los datos', e, () => global.location.reload());
      return;
    }
    global.addEventListener('hashchange', alCambiarHash);
    global.addEventListener('beforeunload', alDescargar);
    if (global.DB.sb && global.DB.sb.auth) {
      global.DB.sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') global.location.replace('index.html'); });
    }
    await pintar(true);
    // Señal para las pruebas de navegador: los datos ya cargaron y la primera pantalla está pintada.
    doc.body.dataset.lista = '1';
  }

  // ---------- Arranque de index.html ----------

  // Destino después de entrar: el hash que se pedía en app.html, si tiene forma de pantalla.
  UI.destinoTrasEntrar = function (search) {
    let volver = null;
    try { volver = new URLSearchParams(search || '').get('volver'); } catch (_) { volver = null; }
    return 'app.html' + (volver && /^#[A-Za-z0-9_-]+(\/[A-Za-z0-9_.%-]*)?$/.test(volver) ? volver : '');
  };

  async function arrancarEntrada() {
    const form = doc.getElementById('form-entrar');
    const error = doc.getElementById('entrar-error');
    const btn = doc.getElementById('entrar-btn');
    const correo = doc.getElementById('correo');
    const clave = doc.getElementById('clave');
    const destino = UI.destinoTrasEntrar(global.location.search);
    const mostrar = t => { error.textContent = t; error.hidden = false; };

    if (!global.DB || !global.DB.sb) {
      mostrar('No se pudo cargar la conexión con el servidor. Revisa tu conexión y recarga la página.');
      btn.disabled = true;
      return;
    }
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      if (btn.disabled) return;
      error.hidden = true;
      if (!correo.value.trim() || !clave.value) { mostrar('Escribe tu correo y tu contraseña.'); (correo.value.trim() ? clave : correo).focus(); return; }
      btn.disabled = true;
      btn.textContent = 'Entrando…';
      try {
        await global.DB.entrar(correo.value.trim(), clave.value);
        global.location.replace(destino);
      } catch (e) {
        if (e && e.code === 'invalid_credentials') { mostrar('Correo o contraseña incorrectos.'); clave.select(); }
        else if (e && e.code === 'red') mostrar('No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.');
        else mostrar(mensaje(e));
      } finally {
        btn.disabled = false;
        btn.textContent = 'Iniciar sesión';
      }
    });
    // Con sesión vigente no se pide otra vez.
    try { if (await global.DB.sesion()) global.location.replace(destino); } catch (_) { /* sin red: se queda el formulario */ }
  }

  if (doc) {
    const iniciar = () => {
      const pagina = doc.body && doc.body.dataset.pagina;
      // «Saltar al contenido» mueve el foco sin tocar el hash (el hash es la pantalla).
      const salto = doc.querySelector('a.salto');
      if (salto) {
        salto.addEventListener('click', ev => {
          const destino = doc.getElementById('contenido');
          if (!destino) return;
          ev.preventDefault();
          destino.focus();
        });
      }
      if (pagina === 'app') arrancarApp();
      else if (pagina === 'entrar') arrancarEntrada();
    };
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
  }

  global.UI = UI;
  if (typeof module !== 'undefined' && module.exports) module.exports = UI;
})(typeof window !== 'undefined' ? window : globalThis);
