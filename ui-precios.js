// Pantalla «Precios» (docs/diseno.md §5): el panel de benchmarks del ERP. Una tarjeta por campo con el último valor,
// su unidad, la fecha del dato, la fuente y la gráfica (el tipo de cambio primero); «Actualizar ahora» (la edge
// precios-metales) y «Capturar precio» para la captura manual.
// Lo puro (orden de los campos, vigencia y textos del resultado) se prueba con node: tests/ui-precios.test.js.
(function (global) {
  'use strict';

  const doc = global.document || null;
  const enNode = typeof module !== 'undefined' && module.exports;
  const PE = global.PreciosEngine || (enNode ? require('./precios-engine.js') : null);
  const CE = global.ContratosEngine || (enNode ? require('./contratos-engine.js') : null);
  const FE = global.FechasEngine || (enNode ? require('./fechas-engine.js') : null);
  const UIB = global.UI || (enNode ? require('./ui-base.js') : null);

  // ---------- Puro ----------

  const nombre = campo => { const t = PE.nombreCampo(campo); return t.charAt(0).toUpperCase() + t.slice(1); };

  // Se bajan solos el tipo de cambio y LME; COMEX y LBMA no tienen fuente y se capturan (docs/diseno.md S-06).
  const esManual = campo => PE.camposManuales().includes(campo);

  // El tipo de cambio primero, después LME, COMEX y LBMA, cada grupo en el orden de PreciosEngine.CAMPOS.
  function camposEnOrden() {
    const grupo = c => (c === 'usdmxn:fx' ? 0 : /:lme$/.test(c) ? 1 : /:comex$/.test(c) ? 2 : 3);
    return PE.CAMPOS.map((c, i) => ({ c, i })).sort((a, b) => grupo(a.c) - grupo(b.c) || a.i - b.i).map(x => x.c);
  }

  // Filas de benchmarks agrupadas por campo, en orden de fecha.
  function porCampo(benchmarks) {
    const m = new Map();
    for (const b of benchmarks || []) {
      if (!b) continue;
      const k = b.metal + ':' + b.benchmark;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(b);
    }
    for (const l of m.values()) l.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
    return m;
  }

  // Estado del último dato: 'vigente' (de 7 días o menos), 'vencido' o 'futuro' (fecha posterior a hoy), y los días.
  function estadoDato(fecha, hoyISO) {
    const f = String(fecha || '').slice(0, 10);
    if (!PE.fechaReal(f) || !PE.fechaReal(hoyISO)) return { estado: 'vencido', dias: null };
    const dias = Math.round((Date.parse(hoyISO + 'T00:00:00Z') - Date.parse(f + 'T00:00:00Z')) / 864e5);
    if (dias < 0) return { estado: 'futuro', dias };
    return { estado: dias <= PE.MAX_DIAS_VIGENCIA ? 'vigente' : 'vencido', dias };
  }

  // Un texto de la edge legible: el campo ('cu:lme') con su nombre y las fechas ISO en dd/mm/aaaa.
  const legible = s => FE.textoLatino(String(s == null ? '' : s).replace(/\b(usdmxn:fx|[a-z]{2}:(?:lme|comex|lbma))\b/g, k => nombre(k)));

  // Respuesta de la edge ({ precios, commoditiesActualizados, omitidos, avisos }) → { titulo, avisos, omitidos }.
  function resumen(r, modo) {
    const n = Number(r && r.precios) || 0, m = Number(r && r.commoditiesActualizados) || 0;
    const coms = m + (m === 1 ? ' commodity' : ' commodities');
    const titulo = modo === 'recalcular'
      ? 'Se recalcularon ' + coms + ' con contrato.'
      : 'Se guardaron ' + n + (n === 1 ? ' cotización' : ' cotizaciones') + ' y se recalcularon ' + coms + ' con contrato.';
    return {
      titulo,
      avisos: ((r && r.avisos) || []).map(legible),
      omitidos: ((r && r.omitidos) || []).map(legible)
    };
  }

  // Captura manual → { donde: 'precio' | 'fecha', texto } o null. Va antes de PreciosEngine.validarPrecio, con
  // mensajes que dicen qué corregir.
  function errorCaptura({ campo, precio, fecha }, hoyISO) {
    const unidad = UIB.unidad(PE.unidadDe(campo));
    const en = (donde, texto) => ({ donde, texto });
    if (precio == null) return en('precio', 'Escribe el precio.');
    if (Number.isNaN(precio)) return en('precio', 'En el precio escribe solo cifras con punto decimal, por ejemplo 9450.50.');
    if (!(precio > 0)) return en('precio', 'El precio debe ser mayor que 0.');
    if (!fecha) return en('fecha', 'Elige la fecha del dato.');
    if (!PE.fechaReal(fecha)) return en('fecha', 'La fecha del dato no es válida.');
    if (fecha > hoyISO) return en('fecha', 'La fecha del dato no puede ser posterior a hoy.');
    if (!PE.datoVigente(fecha, hoyISO)) {
      return en('fecha', 'El dato del ' + FE.dia(fecha) + ' tiene más de ' + PE.MAX_DIAS_VIGENCIA +
        ' días: ya no serviría para valuar. Captura uno de la última semana.');
    }
    const [metal, benchmark] = campo.split(':');
    const rango = CE.RANGOS_PRECIO[campo];
    if (rango && !CE.precioEnRango(metal, benchmark, precio)) {
      return en('precio', precio.toLocaleString('es-MX', { maximumFractionDigits: 6 }) + ' ' + unidad + ' está fuera del rango aceptado para ' +
        nombre(campo) + ' (' + rango[0].toLocaleString('es-MX') + ' a ' + rango[1].toLocaleString('es-MX') + ' ' + unidad +
        '). Revisa que no sobre ni falte un dígito.');
    }
    return null;
  }

  // El campo con que abre «Capturar precio» sin uno elegido: el primero manual en el orden de la pantalla.
  const campoInicial = () => camposEnOrden().find(esManual) || 'usdmxn:fx';

  const puro = { camposEnOrden, porCampo, estadoDato, resumen, errorCaptura, esManual, nombre, legible, campoInicial };
  if (enNode) module.exports = puro;
  if (!doc || !global.UI) return;

  // ---------- Pantalla ----------

  const UI = global.UI, DB = global.DB;
  // El resultado de la última actualización se pinta una vez: se queda a la vista hasta que se cierra o hasta que la
  // pantalla se vuelve a pintar por otra causa (salir y volver).
  let resultado = null;

  const dos = n => String(n).padStart(2, '0');
  const hoyLocal = () => { const d = new Date(); return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()); };
  const restarDias = (iso, dias) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - dias); return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate()); };
  const lista = items => '<ul>' + items.map(t => '<li>' + UI.esc(t) + '</li>').join('') + '</ul>';
  const REJILLA = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:12px;margin-bottom:20px';

  function render(cont) {
    const hoy = hoyLocal();
    const grupos = porCampo(DB.estado.benchmarks);
    const campos = camposEnOrden();
    const auto = campos.filter(c => !esManual(c)), manuales = campos.filter(esManual);
    cont.innerHTML =
      '<div class="barra"><h2>Precios</h2><span class="crece"></span>' +
      '<button type="button" class="btn" data-accion="capturar" data-edita>Capturar precio</button>' +
      '<button type="button" class="btn primary" data-accion="actualizar" data-edita>Actualizar ahora</button></div>' +
      '<div class="alert info">El tipo de cambio FIX de Banxico y los precios de LME se bajan solos cada día' +
      '<span data-edita>; «Actualizar ahora» los vuelve a bajar y recalcula el valor de los commodities con contrato</span>. ' +
      '<strong>COMEX y los metales preciosos (LBMA) se capturan a mano</strong>: aquí no tienen bajada automática. ' +
      'Un dato con más de ' + PE.MAX_DIAS_VIGENCIA + ' días queda vencido y ya no se usa para valuar.</div>' +
      '<div data-p="resultado"></div>' +
      '<h3>Tipo de cambio y LME</h3><div style="' + REJILLA + '" data-p="auto"></div>' +
      '<h3>Captura manual: COMEX y LBMA</h3><div style="' + REJILLA + '" data-p="manual"></div>';
    if (resultado && resultado.visto) resultado = null;
    pintarResultado(cont);
    if (resultado) resultado.visto = true;
    const auto$ = cont.querySelector('[data-p="auto"]'), man$ = cont.querySelector('[data-p="manual"]');
    for (const c of auto) auto$.appendChild(tarjeta(c, grupos.get(c) || [], hoy));
    for (const c of manuales) man$.appendChild(tarjeta(c, grupos.get(c) || [], hoy));

    UI.acciones(cont, {
      actualizar: el => UI.conBoton(el, () => actualizar(el)),
      capturar: el => abrirCaptura(el.dataset.campo || null),
      'cerrar-resultado': () => { resultado = null; pintarResultado(cont); }
    });
  }

  function tarjeta(campo, filas, hoy) {
    const caja = doc.createElement('section');
    caja.className = 'card';
    caja.style.cssText = 'margin:0;padding:14px;min-width:0';
    caja.setAttribute('aria-label', nombre(campo));
    const unidad = PE.unidadDe(campo);
    const boton = '<button type="button" class="btn small" data-accion="capturar" data-campo="' + UI.esc(campo) + '" data-edita>Capturar</button>';
    const cabeza = estado => '<div class="ph-head" style="align-items:center"><h4 style="margin:0;font-size:12.5px;color:#52514e;text-transform:none;letter-spacing:0">' +
      UI.esc(nombre(campo)) + '</h4>' + estado + '</div>';
    if (!filas.length) {
      caja.innerHTML = cabeza('<span class="badge neutral">Sin dato</span>') +
        '<div style="font-size:20px;font-weight:600;color:#999;margin:4px 0">Sin dato</div>' +
        '<p class="hint">Aún no hay ningún precio de ' + UI.esc(nombre(campo)) + ' (' + UI.esc(UI.unidad(unidad)) + ').' +
        (esManual(campo) ? ' Se captura a mano.' : ' Llega con la bajada diaria o con «Actualizar ahora».') + '</p>' +
        '<div style="margin-top:8px">' + boton + '</div>';
      return caja;
    }
    const ultimo = filas[filas.length - 1];
    const e = estadoDato(ultimo.fecha, hoy);
    const insignia = e.estado === 'vigente' ? '<span class="badge success">Vigente</span>'
      : e.estado === 'futuro' ? '<span class="badge info" title="La fuente lo fecha con el día de Londres; cuenta desde mañana">Fecha de mañana</span>'
        : '<span class="badge danger" title="Tiene más de ' + PE.MAX_DIAS_VIGENCIA + ' días: ya no se usa para valuar">Vencido</span>';
    const hace = e.dias == null || e.dias < 0 ? '' : e.dias === 0 ? ' · de hoy' : e.dias === 1 ? ' · hace 1 día' : ' · hace ' + e.dias + ' días';
    caja.innerHTML = cabeza(insignia) +
      '<div class="tabular" style="font-size:20px;font-weight:600;margin:4px 0">' + UI.esc(UI.num(ultimo.precio, 4)) +
      ' <span class="muted" style="font-size:12px;font-weight:500">' + UI.esc(UI.unidad(unidad)) + '</span></div>' +
      '<div class="ph-meta">Dato del ' + UI.esc(FE.dia(ultimo.fecha)) + UI.esc(hace) + '</div>' +
      '<div class="ph-meta" style="overflow-wrap:anywhere;margin-top:2px">' + fuenteHtml(ultimo.fuente) + '</div>' +
      (e.estado === 'vencido' ? '<div class="alert danger" style="margin:8px 0 0;padding:6px 10px;font-size:12px">Vencido: los contratos que lo usan no se valúan hasta que haya un dato de la última semana.' +
        (esManual(campo) ? '' : ' Prueba con «Actualizar ahora» o captúralo.') + '</div>' : '') +
      (esManual(campo) ? '<div style="margin-top:8px">' + boton + '</div>' : '');
    caja.appendChild(global.GraficaPrecios.crear(filas.map(f => ({ precio: f.precio, fecha: f.fecha })), {
      titulo: 'Histórico',
      formato: v => UI.cotizacion(v, unidad),
      soloDia: true
    }));
    return caja;
  }

  // La edge guarda «atribución · URL»: la atribución se lee y la URL va de enlace, solo si es https.
  function fuenteHtml(fuente) {
    const t = String(fuente || '').trim();
    if (!t) return 'Fuente: sin fuente registrada';
    const i = t.lastIndexOf(' · ');
    const url = i >= 0 ? t.slice(i + 3).trim() : '';
    if (!/^https:\/\/[^\s"'<>]+$/.test(url)) return 'Fuente: ' + UI.esc(t);
    return 'Fuente: ' + UI.esc(t.slice(0, i)) + ' · <a href="' + UI.esc(url) + '" target="_blank" rel="noopener noreferrer">ver fuente</a>';
  }

  function pintarResultado(cont) {
    const caja = cont.querySelector('[data-p="resultado"]');
    if (!caja) return;
    if (!resultado) { caja.innerHTML = ''; return; }
    const r = resultado;
    const tipo = r.tipo || (r.omitidos.length || r.avisos.length ? 'warning' : 'success');
    caja.innerHTML = '<div class="alert ' + tipo + '" role="status">' +
      '<div style="display:flex;gap:8px;align-items:flex-start"><div style="flex:1;min-width:0;overflow-wrap:anywhere">' +
      '<strong>' + UI.esc(r.titulo) + '</strong>' +
      (r.avisos.length ? '<div style="margin-top:6px">Avisos (' + r.avisos.length + '):</div>' + lista(r.avisos) : '') +
      (r.omitidos.length ? '<div style="margin-top:6px">Sin dato o sin recalcular (' + r.omitidos.length + '):</div>' + lista(r.omitidos) : '') +
      '</div><button type="button" class="btn small" data-accion="cerrar-resultado">Cerrar</button></div></div>';
  }

  // El resultado de una llamada a la edge que falló. El Error ya trae los omitidos y avisos de la edge y dice si la
  // vista se volvió a leer (recargado) o si la edge respondió bien y lo que falló fue la recarga (guardado).
  // `antes`: lo que ya quedó hecho (la captura manual), al inicio del título.
  function resultadoDeError(e, modo, antes) {
    const pre = antes ? antes + ' ' : '';
    const listas = { avisos: (e.avisos || []).map(legible), omitidos: (e.omitidos || []).map(legible) };
    if (e.guardado) {
      const r = resumen(e.resultado, modo);
      return Object.assign(r, { titulo: pre + r.titulo + ' ' + e.message, tipo: 'warning' });
    }
    const vista = e.recargado ? ' Se muestra lo que hay en la base.' : ' No se pudo volver a leer la base: recarga la pantalla.';
    // Las cotizaciones sí se guardaron; lo que falló es el recálculo de los commodities (el mensaje lo dice).
    if (e.code === 'RECALCULO_FALLIDO') return Object.assign({ titulo: pre + e.message + vista, tipo: 'warning' }, listas);
    const que = modo === 'recalcular' ? 'No se pudo confirmar el recálculo del valor de los commodities' : 'No se pudo confirmar la actualización de los precios';
    return Object.assign({
      titulo: pre + que + ': ' + String(e.message || e).replace(/\.$/, '') + '.' + vista +
        (modo === 'recalcular' ? ' Se recalcula en la corrida diaria o con «Actualizar ahora».' : ''),
      tipo: 'danger'
    }, listas);
  }

  async function actualizar(boton) {
    const texto = boton.textContent;
    boton.textContent = 'Actualizando…';
    try {
      const r = await DB.actualizarPrecios();
      resultado = resumen(r, 'fijas');
      UI.aviso('Precios actualizados.', 'ok');
    } catch (e) {
      resultado = resultadoDeError(e, 'fijas');
      if (e.sesionVencida) throw e;
    } finally {
      boton.textContent = texto;
    }
    await UI.refrescar();
  }

  // ---------- Captura manual ----------

  function abrirCaptura(elegido) {
    const hoy = hoyLocal();
    const grupos = porCampo(DB.estado.benchmarks);
    const inicial = elegido && PE.CAMPOS.includes(elegido) ? elegido : campoInicial();
    const metales = [{ key: 'usdmxn', nombre: 'Tipo de cambio USD/MXN' }].concat(CE.METALES.map(m => ({ key: m.key, nombre: m.nombre })));
    const dlg = UI.modal({
      titulo: 'Capturar precio',
      ancho: 520,
      textoGuardar: 'Guardar precio',
      cuerpo:
        '<div class="row">' +
        '<div class="field"><label>Metal</label><select data-p="metal">' +
        metales.map(m => '<option value="' + UI.esc(m.key) + '">' + UI.esc(m.nombre) + '</option>').join('') + '</select></div>' +
        '<div class="field"><label>Benchmark</label><select data-p="benchmark"></select></div></div>' +
        '<div class="row">' +
        '<div class="field"><label data-p="precio-label">Precio</label><input type="text" inputmode="decimal" class="num" data-p="precio" autocomplete="off">' +
        '<div class="hint" data-p="rango"></div></div>' +
        '<div class="field"><label>Fecha del dato</label><input type="date" data-p="fecha" value="' + UI.esc(hoy) + '" max="' + UI.esc(hoy) +
        '" min="' + UI.esc(restarDias(hoy, PE.MAX_DIAS_VIGENCIA)) + '"><div class="hint">La del día que reporta la fuente, de la última semana.</div></div></div>' +
        '<p class="hint" data-p="ultimo"></p>' +
        '<div class="alert warning" data-p="existe" hidden></div>' +
        '<p class="hint">Se guarda con la fuente «Captura manual» y después se recalcula el valor de los commodities con contrato.</p>',
      guardar: () => guardarCaptura(dlg, hoy)
    });
    const $ = k => dlg.querySelector('[data-p="' + k + '"]');
    const [m0, b0] = inicial.split(':');
    $('metal').value = m0;

    function pintarBenchmarks(preferido) {
      const metal = $('metal').value;
      const opciones = metal === 'usdmxn' ? [{ key: 'fx', nombre: 'FIX' }] : CE.metal(metal).benchmarks.map(b => CE.benchmark(b));
      $('benchmark').innerHTML = opciones.map(b => '<option value="' + UI.esc(b.key) + '">' + UI.esc(b.nombre) + '</option>').join('');
      if (preferido && opciones.some(b => b.key === preferido)) $('benchmark').value = preferido;
      $('benchmark').disabled = opciones.length === 1;
    }
    function actualizarAyudas() {
      const campo = $('metal').value + ':' + $('benchmark').value;
      const unidad = PE.unidadDe(campo);
      $('precio-label').textContent = 'Precio (' + UI.unidad(unidad) + ')';
      const rango = CE.RANGOS_PRECIO[campo];
      $('rango').textContent = rango ? 'Rango aceptado: ' + UI.num(rango[0], 4) + ' a ' + UI.cotizacion(rango[1], unidad) + '.' : '';
      const filas = grupos.get(campo) || [];
      const u = filas[filas.length - 1];
      $('ultimo').textContent = u ? 'Último guardado: ' + UI.cotizacion(u.precio, unidad) + ' del ' + FE.dia(u.fecha) + ' (' + (u.fuente || 'sin fuente') + ').'
        : 'Aún no hay ningún precio de ' + nombre(campo) + '.';
      const mismo = filas.find(f => String(f.fecha).slice(0, 10) === $('fecha').value);
      $('existe').hidden = !mismo;
      if (mismo) $('existe').textContent = 'Ya hay un precio de ese día: ' + UI.cotizacion(mismo.precio, unidad) + ' (' + (mismo.fuente || 'sin fuente') + '). Guardar lo reemplaza.';
    }
    pintarBenchmarks(b0);
    actualizarAyudas();
    $('metal').addEventListener('change', () => { pintarBenchmarks(null); actualizarAyudas(); });
    $('benchmark').addEventListener('change', actualizarAyudas);
    $('fecha').addEventListener('change', actualizarAyudas);
    $('fecha').addEventListener('input', actualizarAyudas);
    $('precio').focus();
  }

  async function guardarCaptura(dlg, hoy) {
    const $ = k => dlg.querySelector('[data-p="' + k + '"]');
    const metal = $('metal').value, benchmark = $('benchmark').value;
    const campo = metal + ':' + benchmark;
    const precio = UI.leer($('precio'));
    const fecha = $('fecha').value;
    const error = errorCaptura({ campo, precio, fecha }, hoy);
    if (error) throw UI.invalido(error.texto, $(error.donde));
    const v = PE.validarPrecio({ metal, benchmark, precio, unidad: PE.unidadDe(campo), fecha, fuente: 'Captura manual' }, hoy);
    if (!v.ok) throw UI.invalido(legible(v.motivo), $('precio'));
    try {
      await DB.guardarBenchmark({ metal, benchmark, precio: v.fila.precio, unidad: v.fila.unidad, fecha });
    } catch (e) {
      // Se guardó y falló la recarga: el recálculo de abajo vuelve a cargar.
      if (!e.guardado) throw e;
    }
    const guardado = nombre(campo) + ': ' + UI.cotizacion(v.fila.precio, v.fila.unidad) + ' del ' + FE.dia(fecha) + ' guardado.';
    UI.aviso(guardado, 'ok');
    try {
      const r = await DB.actualizarPrecios('recalcular');
      resultado = resumen(r, 'recalcular');
      resultado.titulo = guardado + ' ' + resultado.titulo;
    } catch (e) {
      resultado = resultadoDeError(e, 'recalcular', guardado);
      if (e.sesionVencida) throw e;
    }
    await UI.refrescar();
    return true;
  }

  UI.registrar({ id: 'precios', titulo: 'Precios', orden: 40, render });
})(typeof window !== 'undefined' ? window : globalThis);
