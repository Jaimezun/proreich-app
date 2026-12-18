// Motor puro de los precios de benchmarks: catálogo de fuentes públicas
// gratuitas por campo 'metal:benchmark', parsers de cada formato, validación
// de la cotización (combo, unidad, fecha del dato, vigencia y rango de
// sanidad), vigencia de los contratos y valuación de un commodity ligado a un
// contrato solo con precios vigentes. Sin fetch, DOM ni base: la edge function
// descarga y este módulo interpreta; tests/precios-engine.test.js lo prueba
// con recortes reales de cada fuente.
// Convenciones:
//   - fecha = fecha DEL DATO que reporta la fuente ('YYYY-MM-DD'), nunca la
//     de la corrida: así el upsert por (metal, benchmark, fecha) es idempotente
//     en fines de semana y feriados.
//   - precio en la unidad nativa del benchmark (contratos-engine.js):
//     usd_t (LME) · usd_lb (COMEX) · usd_ozt (LBMA) · mxn_usd (FX).
//   - Un dato con más de MAX_DIAS_VIGENCIA días (o futuro) no vale.
// Cargado con require() por los tests, con import de efecto secundario
// (globalThis.PreciosEngine) por la edge function y como <script> por las
// páginas, siempre DESPUÉS de contratos-engine.js.
(function (global) {
  'use strict';
  const CE = (typeof module !== 'undefined' && module.exports) ? require('./contratos-engine.js') : global.ContratosEngine;
  if (!CE) throw new Error('precios-engine.js: falta contratos-engine.js (cárgalo antes)');

  const MAX_DIAS_VIGENCIA = 7;
  const RE_ISO = /^\d{4}-\d{2}-\d{2}$/;
  // Decimal completo: sin separador de miles, coma decimal ni texto de sobra.
  const RE_DECIMAL = /^\s*-?\d+(\.\d+)?\s*$/;

  // true si d es 'YYYY-MM-DD' y existe en el calendario: Date.parse normaliza
  // '2026-02-30' a otra fecha, así que se exige ida y vuelta exacta.
  function fechaReal(d) {
    if (typeof d !== 'string' || !RE_ISO.test(d)) return false;
    const t = Date.parse(d + 'T00:00:00Z');
    return isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
  }

  // Número de una fuente externa sin transformarlo en silencio: un number
  // pasa tal cual; un texto solo si es un decimal completo ('4.25').
  // '4,25', '4.2abc' o '1,234.5' → NaN (parseFloat los truncaría a 4, 4.2 y 1).
  function numeroLimpio(v) {
    if (typeof v === 'number') return v;
    return typeof v === 'string' && RE_DECIMAL.test(v) ? Number(v) : NaN;
  }

  // Orden canónico de los campos 'metal:benchmark' que se guardan.
  const CAMPOS = ['usdmxn:fx', 'au:lbma', 'ag:lbma', 'pd:lbma', 'cu:lme', 'al:lme',
    'zn:lme', 'ni:lme', 'pb:lme', 'sn:lme', 'cu:comex', 'al:comex'];
  const campoKey = (metal, benchmark) => metal + ':' + benchmark;

  // Nombre legible de un campo para los avisos: 'Cobre LME', 'tipo de cambio USD/MXN'.
  function nombreCampo(campo) {
    const [m, b] = String(campo || '').split(':');
    if (m === 'usdmxn') return 'tipo de cambio USD/MXN';
    const mm = CE.metal(m), bb = CE.benchmark(b);
    return mm && bb ? mm.nombre + ' ' + bb.nombre : String(campo || '');
  }

  // Fuentes deterministas por campo, en orden de preferencia (la primera que
  // responde y valida gana). Lista vacía = sin fuente fija: captura manual en
  // Precios. COMEX no tiene una fuente pública gratuita estable, y la API de
  // LBMA (oro, plata y paladio) responde 403 a quien no es un navegador.
  //   formato: 'xml' | 'json' | 'html' · charset: decodificación del cuerpo
  //   (Banxico manda ISO-8859-1) · parser: nombre de la función exportada,
  //   que se llama con (cuerpo, metal) · fuente: etiqueta de atribución que se
  //   guarda en benchmark_precios.fuente.
  const westmetall = (metal, campo, nombre) => ({
    id: 'westmetall_' + metal, formato: 'html', parser: 'parseWestmetall',
    url: 'https://www.westmetall.com/en/markdaten.php?action=table&field=LME_' + campo + '_cash',
    fuente: 'LME ' + nombre + ' cash settlement vía Westmetall (westmetall.com)'
  });
  const FUENTES = {
    'usdmxn:fx': [
      { id: 'banxico_fix', formato: 'xml', charset: 'iso-8859-1', parser: 'parseBanxicoFix',
        url: 'https://www.banxico.org.mx/rsscb/rss?BMXC_canal=fix&BMXC_idioma=es',
        fuente: 'Banco de México, tipo de cambio FIX (https://www.banxico.org.mx)' },
      { id: 'frankfurter_banxico', formato: 'json', parser: 'parseFrankfurterFix',
        url: 'https://api.frankfurter.dev/v2/rate/USD/MXN?providers=BANXICO',
        fuente: 'Banco de México, tipo de cambio FIX vía Frankfurter (https://api.frankfurter.dev)' }
    ],
    'au:lbma': [],
    'ag:lbma': [],
    'pd:lbma': [],
    'cu:lme': [westmetall('cu', 'Cu', 'Copper')],
    'al:lme': [westmetall('al', 'Al', 'Aluminium')],
    'zn:lme': [westmetall('zn', 'Zn', 'Zinc')],
    'ni:lme': [westmetall('ni', 'Ni', 'Nickel')],
    'pb:lme': [westmetall('pb', 'Pb', 'Lead')],
    'sn:lme': [westmetall('sn', 'Sn', 'Tin')],
    'cu:comex': [],
    'al:comex': []
  };
  const camposFijos = () => CAMPOS.filter(c => FUENTES[c].length > 0);
  const camposManuales = () => CAMPOS.filter(c => FUENTES[c].length === 0);

  // ── Parsers: cuerpo de la fuente → { precio, fecha } o throw ─────────────

  // RSS-CB de Banxico (un solo <item> con el FIX del último día hábil).
  function parseBanxicoFix(xml) {
    const s = String(xml || '');
    const tag = t => { const m = s.match(new RegExp('<cb:' + t + '>\\s*([^<]*?)\\s*</cb:' + t + '>')); return m ? m[1] : null; };
    if (!/^FIX/i.test(tag('rateName') || '') || tag('baseCurrency') !== 'USD' || tag('targetCurrency') !== 'MXN') {
      throw new Error('banxico: el RSS no es el FIX USD/MXN');
    }
    // El valor puede venir con espacios o saltos de línea alrededor (XML
    // válido); se lee entero y solo se acepta un decimal completo y positivo:
    // '16.89.47' o '16..8947' se rechazan en vez de truncarse a 16.89 o 16, y
    // la edge pasa al respaldo con el motivo.
    const v = s.match(/<cb:value[^>]*>\s*([^<]*?)\s*<\/cb:value>/);
    const d = s.match(/<dc:date>\s*(\d{4}-\d{2}-\d{2})/);
    if (!v || !d) throw new Error('banxico: falta cb:value o dc:date');
    if (!/^\d+(\.\d+)?$/.test(v[1])) throw new Error('banxico: valor no numérico (' + v[1] + ')');
    const precio = Number(v[1]);
    if (!(precio > 0)) throw new Error('banxico: valor no positivo (' + v[1] + ')');
    return { precio, fecha: d[1] };
  }

  // Frankfurter v2 /rate/USD/MXN?providers=BANXICO → {date, base, quote, rate}.
  // Sin providers= devuelve una mezcla de bancos centrales; un provider
  // desconocido devuelve [] con HTTP 200: por eso se exige objeto y par.
  function parseFrankfurterFix(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('frankfurter: respuesta vacía (¿sin providers=BANXICO?)');
    if (obj.base !== 'USD' || obj.quote !== 'MXN') throw new Error('frankfurter: par inesperado ' + obj.base + '/' + obj.quote);
    if (typeof obj.rate !== 'number' || !isFinite(obj.rate) || obj.rate <= 0) throw new Error('frankfurter: rate no numérico');
    if (!RE_ISO.test(obj.date || '')) throw new Error('frankfurter: date inválida');
    return { precio: obj.rate, fecha: obj.date };
  }

  // Westmetall (tabla anual de cash settlement de LME). Filas de la más nueva
  // a la más vieja:
  // <td >16. December 2026</td> <td >3,431.00</td> <td >3,425.00</td> <td class="last">…</td>
  // Antes se valida el encabezado del metal: un parámetro malo devuelve la
  // página de resumen con HTTP 200.
  // Se toma SIEMPRE la primera fila de datos (la más reciente): las celdas se
  // capturan como texto y se validan después, así que un 3-month en '-',
  // vacío o '&nbsp;' (informativo, no se guarda) da precio3m null en vez de
  // saltar en silencio a la fila de ayer; si el cash de esa fila no se puede
  // leer se lanza y el campo va al respaldo u omitidos con su motivo.
  const MESES_EN = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
  const WESTMETALL_NOMBRE = { cu: 'Copper', al: 'Aluminium', zn: 'Zinc', ni: 'Nickel', pb: 'Lead', sn: 'Tin' };
  const RE_WESTMETALL_FILA = /<td[^>]*>\s*(\d{1,2})\. ([A-Za-z]+) (\d{4})\s*<\/td>\s*<td[^>]*>([^<]*)<\/td>\s*<td[^>]*>([^<]*)<\/td>/;
  // Importe de una celda: miles con coma ('14,672.00') o sin separador ('9700');
  // '-', vacío, '&nbsp;' o '14,67.2' → NaN.
  const RE_IMPORTE_WM = /^\s*(\d{1,3}(,\d{3})+|\d+)(\.\d+)?\s*$/;
  const importeWM = t => (RE_IMPORTE_WM.test(t) ? Number(t.replace(/,/g, '')) : NaN);
  function parseWestmetall(html, metal) {
    const s = String(html || '');
    const nombre = WESTMETALL_NOMBRE[metal];
    if (!nombre) throw new Error('westmetall: metal sin tabla (' + metal + ')');
    const enc = s.match(new RegExp('<th[^>]*>\\s*LME ' + nombre + ' Cash-Settlement\\s*</th>'));
    if (!enc) {
      throw new Error('westmetall: la página no es la tabla de ' + nombre + ' (¿cambió el HTML o el parámetro?)');
    }
    const m = s.slice(enc.index).match(RE_WESTMETALL_FILA);
    if (!m) throw new Error('westmetall: no se encontró la fila de la tabla (¿cambió el HTML?)');
    const mes = MESES_EN[m[2].toLowerCase()];
    if (!mes) throw new Error('westmetall: mes desconocido ' + m[2]);
    const precio = importeWM(m[4]), precio3m = importeWM(m[5]);
    if (!isFinite(precio) || precio <= 0) throw new Error('westmetall: cash no numérico en la fila más reciente (' + m[4].trim() + ')');
    return { precio, fecha: m[3] + '-' + String(mes).padStart(2, '0') + '-' + m[1].padStart(2, '0'), precio3m: isFinite(precio3m) ? precio3m : null };
  }

  // ── Validación ────────────────────────────────────────────────────────────

  // true si fechaISO está entre hoy-maxDias y hoy (fechas 'YYYY-MM-DD').
  // Fecha futura, inválida o inexistente → false; también un "hoy"
  // inexistente ('2026-02-30'): las dos fechas deben existir (fechaReal).
  function datoVigente(fechaISO, hoyISO, maxDias) {
    if (maxDias == null) maxDias = MAX_DIAS_VIGENCIA;
    if (!fechaReal(fechaISO) || !fechaReal(hoyISO)) return false;
    const dias = Math.round((Date.parse(hoyISO + 'T00:00:00Z') - Date.parse(fechaISO + 'T00:00:00Z')) / 864e5);
    return dias >= 0 && dias <= maxDias;
  }

  // Solo usd_t ⇄ usd_lb (el aluminio COMEX se cotiza en USD/t en varios
  // sitios); misma unidad = identidad; cualquier otro par → null. Un texto
  // que no es un decimal completo ('4,25', '4.2abc') también → null.
  function normalizarPrecio(precio, unidadOrigen, unidadDestino) {
    const p = numeroLimpio(precio);
    if (!isFinite(p)) return null;
    if (unidadOrigen === unidadDestino) return p;
    if (unidadOrigen === 'usd_t' && unidadDestino === 'usd_lb') return p / CE.LB_POR_TON;
    if (unidadOrigen === 'usd_lb' && unidadDestino === 'usd_t') return p * CE.LB_POR_TON;
    return null;
  }

  // Unidad nativa de un campo según contratos-engine ('mxn_usd' para el FX);
  // null si el combo metal×benchmark no existe.
  function unidadDe(campo) {
    const [m, b] = String(campo || '').split(':');
    if (m === 'usdmxn') return b === 'fx' ? 'mxn_usd' : null;
    const mm = CE.metal(m);
    return mm && mm.benchmarks.includes(b) ? CE.benchmark(b).unidad : null;
  }

  // Cotización {metal, benchmark, precio, unidad, fecha, fuente} →
  // { ok:true, fila } (precio en unidad nativa, 6 decimales) o { ok:false, motivo }.
  // opts.maxDias: vigencia en días (0 = solo datos del mismo día); sin él, 7.
  // Sirve igual para la corrida diaria y para la captura manual de Precios.
  function validarPrecio(p, hoyISO, opts) {
    const maxDias = (opts && opts.maxDias != null) ? opts.maxDias : MAX_DIAS_VIGENCIA;
    const campo = campoKey(p && p.metal, p && p.benchmark);
    const unidad = unidadDe(campo);
    if (!unidad) return { ok: false, motivo: campo + ': combo metal/benchmark inválido' };
    const precio = normalizarPrecio(p.precio, p.unidad, unidad);
    if (precio == null) return { ok: false, motivo: campo + ': unidad ' + p.unidad + ' no convertible a ' + unidad };
    if (!RE_ISO.test(p.fecha || '')) return { ok: false, motivo: campo + ': fecha no ISO (' + p.fecha + ')' };
    if (!datoVigente(p.fecha, hoyISO, maxDias)) return { ok: false, motivo: campo + ': dato del ' + p.fecha + ' fuera de vigencia (' + maxDias + ' días)' };
    if (!CE.precioEnRango(p.metal, p.benchmark, precio)) return { ok: false, motivo: campo + ': ' + precio + ' ' + unidad + ' fuera de rango de sanidad' };
    return {
      ok: true,
      fila: { metal: p.metal, benchmark: p.benchmark, precio: Math.round(precio * 1e6) / 1e6, unidad, fecha: p.fecha, fuente: String(p.fuente || '').slice(0, 300) }
    };
  }

  // Fila a partir de una fuente fija del catálogo y el resultado de su parser.
  function filaDesdeFuente(campo, fuente, parsed, hoyISO) {
    const [metal, benchmark] = String(campo || '').split(':');
    return validarPrecio({
      metal, benchmark, precio: parsed && parsed.precio, unidad: unidadDe(campo),
      fecha: parsed && parsed.fecha, fuente: fuente.fuente + ' · ' + fuente.url
    }, hoyISO);
  }

  // ── Vigencia de precios y contratos ───────────────────────────────────────

  // Del último precio conocido por clave ('metal:benchmark' →
  // {precio, unidad, fecha}) separa los vigentes (datoVigente: entre hoy − 7
  // y hoy, también el FX) de los vencidos (clave → fecha de su último dato).
  function preciosVigentes(ultimos, hoyISO) {
    const vigentes = {}, vencidos = {};
    Object.keys(ultimos || {}).forEach(k => {
      const r = ultimos[k];
      if (r && datoVigente(r.fecha, hoyISO)) vigentes[k] = r;
      else vencidos[k] = r && r.fecha ? r.fecha : null;
    });
    return { vigentes, vencidos };
  }

  // Un contrato (de venta o de compra) está vigente si no está dado de baja y
  // hoy cae en [desde, hasta] (hasta opcional, incluido). hoyISO es la fecha
  // con la que se valúa: la de hoy o la de precios de un proyecto. Solo
  // activo === false es de baja (sin la clave, activo). Sin desde no es
  // vigente. Fechas 'YYYY-MM-DD'; se compara el texto (un timestamp cuenta
  // por su día).
  // → { vigente: boolean, motivo: string | null }
  const dia = v => (v == null || v === '' ? null : String(v).slice(0, 10));
  function contratoVigente(contrato, hoyISO) {
    if (!contrato) return { vigente: false, motivo: 'contrato inexistente' };
    const hoy = dia(hoyISO), desde = dia(contrato.desde), hasta = dia(contrato.hasta);
    if (contrato.activo === false) return { vigente: false, motivo: 'contrato dado de baja' };
    if (!desde) return { vigente: false, motivo: 'contrato sin fecha de inicio' };
    if (hoy && desde > hoy) return { vigente: false, motivo: 'contrato vigente desde ' + desde };
    if (hoy && hasta && hasta < hoy) return { vigente: false, motivo: 'contrato vencido el ' + hasta };
    return { vigente: true, motivo: null };
  }

  // Estado de un contrato para la tabla de Contratos y sus alertas:
  //   'baja' (activo === false) · 'futuro' (desde > hoy) · 'vencido' (hasta <
  //   hoy) · 'por_vencer' (vigente y vence en ≤ diasAviso días) · 'vigente'.
  // dias: futuro → días para que empiece; vencido → días desde que venció;
  // vigente y por_vencer → días para que venza (null sin hasta); baja → null.
  // → { estado, dias }
  const diasEntre = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
  function estadoContrato(cv, hoyISO, diasAviso = 30) {
    const v = contratoVigente(cv, hoyISO);
    const hoy = dia(hoyISO), desde = cv ? dia(cv.desde) : null, hasta = cv ? dia(cv.hasta) : null;
    if (!cv || cv.activo === false) return { estado: 'baja', dias: null };
    if (!v.vigente) {
      if (desde && hoy && desde > hoy) return { estado: 'futuro', dias: diasEntre(hoy, desde) };
      if (hasta && hoy && hasta < hoy) return { estado: 'vencido', dias: diasEntre(hasta, hoy) };
      return { estado: 'baja', dias: null };             // sin fecha de inicio: no se valúa, como de baja
    }
    if (!hasta || !hoy) return { estado: 'vigente', dias: null };
    const dias = diasEntre(hoy, hasta);
    return { estado: dias <= diasAviso ? 'por_vencer' : 'vigente', dias };
  }

  // ── Valuación de un commodity ligado a un contrato por fórmula ───────────

  // Valor MXN/kg de un commodity con los términos de un contrato y precios
  // VIGENTES a hoyISO, o el motivo por el que no se puede (quien llama
  // conserva el último valor y lo reporta):
  //   - sin contenido > 0 de algún metal del contrato no se valúa (el
  //     −(TC + logística) sería un artefacto);
  //   - sin FX vigente, o sin precio vigente de un metal con payable > 0, no se
  //     valúa; un metal sin contenido no bloquea;
  //   - una liquidación negativa (el TC y la logística superan lo pagable) no
  //     se usa: commodities.valor es ≥ 0.
  // El valor va con toda la precisión: el caso de negocio lo usa tal cual, y
  // quien lo guarda en commodities.valor lo redondea a 4 decimales (la edge y
  // la pantalla de Commodities), así la corrida diaria no reescribe por ruido.
  // No mira la vigencia del contrato: eso es contratoVigente.
  // → { valor: number } | { valor: null, motivo: string }
  function valuarCommodity(contrato, metalesCommodity, ultimos, hoyISO) {
    if (!contrato) return { valor: null, motivo: 'contrato inexistente' };
    const metales = contrato.metales || [];
    const ensayes = {};
    (metalesCommodity || []).forEach(m => { const n = parseFloat(m && m.contenido); ensayes[m && m.metal] = isFinite(n) ? n : 0; });
    if (!metales.some(mc => ensayes[mc.metal] > 0)) {
      return { valor: null, motivo: 'el commodity no tiene contenido capturado de los metales que paga el contrato (se captura en Commodities)' };
    }
    const { vigentes, vencidos } = preciosVigentes(ultimos, hoyISO);
    const dato = k => nombreCampo(k) + (k in vencidos ? ' (el último es del ' + (vencidos[k] || '?') + ')' : ' (no hay ninguno)');
    const al = hoyISO ? ' al ' + hoyISO : '';
    const fx = vigentes['usdmxn:fx'];
    if (!fx) return { valor: null, motivo: 'sin tipo de cambio vigente' + al + ' (de ' + MAX_DIAS_VIGENCIA + ' días o menos): ' + dato('usdmxn:fx') + '; se captura en Precios' };
    const liq = CE.liquidacion(contrato, ensayes, vigentes);
    if (liq.cargoLogistico == null) return { valor: null, motivo: 'el contrato tiene flete o empaque sin capacidad del camión: el cargo no se puede repartir (se captura en Contratos)' };
    if (liq.totalUsdTon == null) {
      const faltan = liq.detalle.map((d, i) => (d.neto == null ? metales[i].metal + ':' + metales[i].benchmark : null)).filter(Boolean)
        .map(k => (vigentes[k] ? nombreCampo(k) + ' (unidad ' + vigentes[k].unidad + ' no válida)' : dato(k)));
      return { valor: null, motivo: 'sin precio vigente' + al + ' (de ' + MAX_DIAS_VIGENCIA + ' días o menos) de ' + faltan.join(', ') + '; se captura en Precios' };
    }
    const valor = liq.totalUsdTon * fx.precio / 1000;
    if (!isFinite(valor)) return { valor: null, motivo: 'la liquidación no da un número (revisa los precios y los términos del contrato)' };
    if (valor < 0) {
      return { valor: null, motivo: 'la liquidación da negativa (' + valor.toFixed(4) + ' MXN/kg: el TC y la logística superan lo pagable)' };
    }
    return { valor: valor === 0 ? 0 : valor };
  }

  const PreciosEngine = {
    MAX_DIAS_VIGENCIA, CAMPOS, FUENTES, MESES_EN,
    campoKey, nombreCampo, camposFijos, camposManuales, unidadDe, fechaReal, numeroLimpio,
    parseBanxicoFix, parseFrankfurterFix, parseWestmetall,
    datoVigente, normalizarPrecio, validarPrecio, filaDesdeFuente,
    preciosVigentes, valuarCommodity, contratoVigente, estadoContrato
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = PreciosEngine;
  global.PreciosEngine = PreciosEngine;
})(typeof window !== 'undefined' ? window : globalThis);
