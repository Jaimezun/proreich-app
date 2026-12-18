// Pantalla «Personal» (docs/diseno.md §5): tipos de operador con su sueldo mensual, la carga social y el costo empresa
// (ProyectoEngine.costoOperador). Lo puro (el porcentaje, la validación, los usos y la lectura de la carga) se exporta
// para probarlo con node (tests/ui-personal.test.js); en el navegador, además, registra la pantalla.
(function (global) {
  'use strict';

  const enNode = typeof module !== 'undefined' && module.exports && !global.document;
  const UI = global.UI || (enNode ? require('./ui-base.js') : null);

  // ---------- Puro ----------

  function texto(v) {
    const s = String(v == null ? '' : v).trim();
    return s === '' ? null : s;
  }

  // La base guarda la carga social en fracción (0.3); la pantalla la captura en % (30). Se redondea para que 0.3
  // no se pinte como 30.000000000000004 ni 35.5 % se guarde como 0.35500000000000004.
  const aPct = f => (f == null || !Number.isFinite(Number(f)) ? null : Number((Number(f) * 100).toFixed(6)));
  const aFraccion = p => Number((p / 100).toFixed(8));
  const CARGA_MAX_PCT = 200;

  // Valida lo capturado: { sueldo, pct } (números de UI.leer: null vacío, NaN no numérico) →
  // { errores: [{ campo, texto }], fila: { sueldoMensual, cargaSocialPct } }. La carga vacía es 0 (S-08).
  function validar({ sueldo, pct }) {
    const errores = [];
    if (sueldo === null || sueldo === undefined) errores.push({ campo: 'sueldoMensual', texto: 'Escribe el sueldo mensual en MXN (puede ser 0).' });
    else if (!Number.isFinite(sueldo)) errores.push({ campo: 'sueldoMensual', texto: 'El sueldo no es un número: escribe, por ejemplo, 14500 o $14,500.' });
    else if (sueldo < 0) errores.push({ campo: 'sueldoMensual', texto: 'El sueldo no puede ser negativo.' });
    if (pct !== null && pct !== undefined) {
      if (!Number.isFinite(pct)) errores.push({ campo: 'cargaSocial', texto: 'La carga social no es un número: escribe el porcentaje, por ejemplo, 30.' });
      else if (pct < 0 || pct > CARGA_MAX_PCT) errores.push({ campo: 'cargaSocial', texto: 'La carga social va de 0 % a ' + CARGA_MAX_PCT + ' %.' });
    }
    const fila = errores.length ? null : { sueldoMensual: sueldo, cargaSocialPct: pct == null ? 0 : aFraccion(pct) };
    return { errores, fila };
  }

  // Por tipo de operador: en cuántos proyectos está y cuántas personas suma entre todos.
  function usos(proyectos) {
    const m = new Map();
    for (const p of proyectos || []) {
      for (const x of p.personal || []) {
        let u = m.get(x.tipoOperadorId);
        if (!u) m.set(x.tipoOperadorId, u = { proyectos: new Set(), personas: 0 });
        u.proyectos.add(p.id);
        const n = Number(x.cantidad);
        if (Number.isFinite(n)) u.personas += n;
      }
    }
    return id => {
      const u = m.get(id);
      return { proyectos: u ? u.proyectos.size : 0, personas: u ? u.personas : 0 };
    };
  }

  // Lo que impide borrar un tipo de operador, como predicado de UI.quitarOBaja, o null si nadie lo usa.
  const textoUsos = x => (x.proyectos ? 'se usa en ' + plural(x.proyectos, 'proyecto', 'proyectos') : null);

  // Un número capturado con UI.leer; la carga social admite además el signo de % ('30 %').
  const leerPct = v => UI.leer(String(v == null ? '' : v).replace(/%/g, ''));

  const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);

  const Puro = { texto, aPct, aFraccion, validar, usos, textoUsos, leerPct, plural, CARGA_MAX_PCT };
  if (enNode) module.exports = Puro;

  const DB = global.DB, doc = global.document;
  if (!UI || !doc) return;

  // ---------- Pantalla ----------

  const esc = UI.esc;
  const est = { q: '' };
  const edita = () => !!(DB && DB.puedeEditar && DB.puedeEditar());
  const deBaja = f => f && f.activo === false;
  const PE = () => global.ProyectoEngine;
  const costo = t => (PE() ? PE().costoOperador(t) : null);
  const leer = el => leerPct(el.value);

  function fila(t, u) {
    const x = u(t.id);
    return '<tr' + (deBaja(t) ? ' class="de-baja"' : '') + '>' +
      '<td><button type="button" class="btn-link log-nombre" data-accion="editar" data-id="' + esc(t.id) + '">' + esc(t.nombre) + '</button>' + (deBaja(t) ? ' <span class="badge inactive">De baja</span>' : '') +
        (t.notas ? '<div class="hint per-notas">' + esc(t.notas) + '</div>' : '') + '</td>' +
      '<td class="num">' + esc(UI.mxn(t.sueldoMensual, 0)) + '</td>' +
      '<td class="num">' + (Number(t.cargaSocialPct) ? esc(UI.pct(t.cargaSocialPct, 1)) : '<span class="muted">Sin carga</span>') + '</td>' +
      '<td class="num"><strong>' + esc(UI.mxn(costo(t), 0)) + '</strong></td>' +
      '<td class="num">' + (x.proyectos ? esc(plural(x.proyectos, 'proyecto', 'proyectos')) : '<span class="muted">—</span>') + '</td>' +
      '<td class="num">' + (x.personas ? esc(plural(x.personas, 'persona', 'personas')) : '<span class="muted">—</span>') + '</td>' +
      '<td class="acciones">' +
        '<button type="button" class="btn small" data-accion="editar" data-id="' + esc(t.id) + '">' + (edita() ? 'Editar' : 'Ver') + '</button>' +
        '<button type="button" class="btn small" data-edita data-accion="baja" data-id="' + esc(t.id) + '">' + (deBaja(t) ? 'Reactivar' : 'Dar de baja') + '</button>' +
        '<button type="button" class="btn small danger" data-edita data-accion="quitar" data-id="' + esc(t.id) + '">Eliminar</button>' +
      '</td></tr>';
  }

  function pintarFilas(cont) {
    const todas = DB.estado.tiposOperador;
    const lista = todas.filter(t => UI.coincide(est.q, t.nombre, t.notas));
    const u = usos(DB.estado.proyectos);
    cont.querySelector('[data-filas]').innerHTML = lista.map(t => fila(t, u)).join('');
    cont.querySelector('table').hidden = !lista.length;
    const vacio = cont.querySelector('[data-vacio]');
    vacio.hidden = lista.length > 0;
    if (!todas.length) vacio.innerHTML = 'Aún no hay tipos de operador. <span data-edita>Usa «+ Nuevo tipo de operador» para dar de alta al ' +
      'montacarguista, al separador o al supervisor con su sueldo.</span>';
    else if (!lista.length) vacio.innerHTML = 'Ningún tipo de operador coincide con la búsqueda. ' +
      '<button type="button" class="btn-link" data-accion="limpiar">Borrar la búsqueda</button>';
  }

  function modal(t) {
    const u = t ? usos(DB.estado.proyectos)(t.id) : null;
    const pct = t && Number(t.cargaSocialPct) ? String(aPct(t.cargaSocialPct)) : '';
    const dlg = UI.modal({
      titulo: t ? (edita() ? 'Editar tipo de operador' : 'Tipo de operador') : 'Nuevo tipo de operador',
      ancho: 520,
      cuerpo: '<div class="per-form">' +
        (t && deBaja(t) ? '<div class="alert warning">Está de baja: no se ofrece en proyectos nuevos; los que ya lo usan lo conservan.</div>' : '') +
        '<div class="field"><label>Nombre</label><input name="nombre" value="' + esc(t && t.nombre) + '" maxlength="80" ' +
          'placeholder="Ej. Montacarguista" autocomplete="off"></div>' +
        '<div class="row">' +
          '<div class="field"><label>Sueldo mensual (MXN)</label><input name="sueldoMensual" class="num" inputmode="decimal" value="' +
            esc(t ? String(t.sueldoMensual) : '') + '" placeholder="Ej. 14500"></div>' +
          '<div class="field"><label>Carga social (%)</label><input name="cargaSocial" class="num" inputmode="decimal" value="' + esc(pct) +
            '" placeholder="Opcional, ej. 30"><div class="hint">IMSS, Infonavit, prestaciones. Vacía es 0.</div></div>' +
        '</div>' +
        '<div class="info-box"><div class="ib-row"><span>Costo empresa al mes, por persona</span><span data-costo>—</span></div></div>' +
        '<div class="field"><label>Notas</label><textarea name="notas" rows="3" maxlength="2000">' + esc(t && t.notas) + '</textarea></div>' +
        (u ? '<p class="hint">Se usa en ' + esc(plural(u.proyectos, 'proyecto', 'proyectos')) + ' con ' +
          esc(plural(u.personas, 'persona', 'personas')) + ' en total.</p>' : '') +
        '</div>',
      guardar: async d => {
        const nombre = texto(d.querySelector('[name="nombre"]').value);
        if (!nombre) throw UI.invalido('Escribe el nombre del tipo de operador.', 'nombre');
        const otro = UI.nombreRepetido(DB.estado.tiposOperador, nombre, t && t.id);
        if (otro) throw UI.invalido('Ya hay un tipo de operador que se llama «' + otro.nombre + '»' + (deBaja(otro) ? ' (de baja)' : '') + '. Usa otro nombre.', 'nombre');
        const v = validar({ sueldo: leer(d.querySelector('[name="sueldoMensual"]')), pct: leer(d.querySelector('[name="cargaSocial"]')) });
        if (v.errores.length) throw UI.invalido(v.errores[0].texto, v.errores[0].campo);
        const obj = Object.assign({ nombre, notas: texto(d.querySelector('[name="notas"]').value) }, v.fila);
        if (t) obj.id = t.id;
        await DB.guardar('tipoOperador', obj);
        UI.aviso('Se guardó «' + nombre + '».', 'ok');
        await UI.refrescar();
      }
    });
    // El costo empresa se ve mientras se captura.
    const previa = () => {
      const s = leer(dlg.querySelector('[name="sueldoMensual"]'));
      const p = leer(dlg.querySelector('[name="cargaSocial"]'));
      const ok = Number.isFinite(s) && s >= 0 && (p === null || (Number.isFinite(p) && p >= 0 && p <= CARGA_MAX_PCT));
      dlg.querySelector('[data-costo]').textContent = ok ? UI.mxn(costo({ sueldoMensual: s, cargaSocialPct: p === null ? 0 : p / 100 }), 0) : '—';
    };
    dlg.addEventListener('input', previa);
    previa();
  }

  async function cambiarActivo(t) {
    const activo = deBaja(t);
    if (!activo && !(await UI.confirmar('¿Dar de baja «' + t.nombre + '»? Deja de ofrecerse en los proyectos nuevos; los que ya lo ' +
      'usan lo conservan.', { boton: 'Dar de baja' }))) return;
    await DB.activar('tipoOperador', t.id, activo);
    UI.aviso('«' + t.nombre + '» ' + (activo ? 'está activo otra vez.' : 'quedó de baja.'), 'ok');
    await UI.refrescar();
  }

  // En uso no se intenta borrar: UI.quitarOBaja ofrece la baja (o dice que ya está de baja).
  function quitar(t) {
    return UI.quitarOBaja('tipoOperador', t, { nombre: t.nombre, enUso: textoUsos(usos(DB.estado.proyectos)(t.id)) });
  }

  function render(cont) {
    cont.innerHTML = '<div class="barra"><h2>Personal</h2></div>' +
      '<p class="muted per-ayuda">Tipos de operador que un proyecto asigna a la fábrica. Costo empresa = sueldo mensual × (1 + carga social). ' +
        'La carga social es opcional: sin ella, el costo es el sueldo.</p>' +
      '<div class="barra">' +
        '<input type="search" class="per-buscar" data-buscar value="' + esc(est.q) + '" placeholder="Buscar tipo de operador" ' +
          'aria-label="Buscar tipo de operador" autocomplete="off">' +
        '<span class="crece"></span>' +
        '<button type="button" class="btn primary" data-edita data-accion="nuevo">+ Nuevo tipo de operador</button>' +
      '</div>' +
      '<div class="card tabla"><table class="per-tabla"><thead><tr><th>Tipo de operador</th><th class="num">Sueldo mensual</th>' +
        '<th class="num">Carga social</th><th class="num">Costo empresa al mes</th><th class="num">Proyectos</th><th class="num">Personas</th>' +
        '<th></th></tr></thead><tbody data-filas></tbody></table><div class="vacio" data-vacio hidden></div></div>';
    pintarFilas(cont);

    const tipo = el => DB.estado.tiposOperador.find(x => x.id === el.dataset.id);
    UI.acciones(cont, {
      nuevo: () => modal(null),
      editar: el => { const t = tipo(el); if (t) modal(t); },
      baja: el => UI.conBoton(el, async () => { const t = tipo(el); if (t) await cambiarActivo(t); }),
      quitar: el => UI.conBoton(el, async () => { const t = tipo(el); if (t) await quitar(t); }),
      limpiar: () => {
        est.q = '';
        const b = cont.querySelector('[data-buscar]');
        b.value = '';
        pintarFilas(cont);
        b.focus();
      }
    });
    cont.addEventListener('input', ev => {
      if (!ev.target.matches('[data-buscar]')) return;
      est.q = ev.target.value;
      pintarFilas(cont);
    });
  }

  UI.registrar({ id: 'personal', titulo: 'Personal', orden: 60, render });
})(typeof window !== 'undefined' ? window : globalThis);
