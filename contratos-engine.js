// Motor de contratos de metales (venta y compra): liquidación por fórmula,
// precios de benchmark × términos del contrato, portada del Excel Calc PCB.
// Módulo puro: sin DOM ni base. Formas en memoria:
//   contrato: { id, nombre, tc, costoFlete, costoEmpaque, capacidadCamion,
//               metales: [{ metal, benchmark, deduccion, payablePct, rc }] }
//   ensayes:  { cu: 0.1722, au: 164.56, ... }
//   precios:  { 'cu:lme': { precio, unidad }, 'au:lbma': {...}, 'usdmxn:fx': {...} }
// Unidades (convención única del sistema):
//   ley/contenido: fracción 0–1 (cu/al/zn/ni/pb/sn) · gramos por tonelada (au/ag/pd)
//   deduccion: misma unidad que la ley · payablePct: fracción (0.965 = 96.5%)
//   rc: USD/lb (metales base) · USD/ozt (preciosos) · tc y cargos logísticos: USD
//   precios benchmark: unidad nativa ('usd_t' LME, 'usd_lb' COMEX, 'usd_ozt' LBMA)
// Cargado con <script> por las páginas, require() por los tests de node e
// import de efecto secundario (globalThis.ContratosEngine) por la edge function.
(function (global) {
  'use strict';

  const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

  const LB_POR_TON = 2204.62262185; // libras avoirdupois por tonelada métrica
  const G_POR_OZT = 31.1034768;     // gramos por onza troy

  // Metales canónicos: fuente única para selects, unidades y combos válidos
  // metal×benchmark. tipoLey 'fraccion' = metal base; 'gpt' = precioso.
  // Zinc, níquel, plomo y estaño solo cotizan en LME (Westmetall publica su
  // cash settlement); su RC se captura en USD/lb como el del cobre.
  const METALES = [
    { key: 'cu', nombre: 'Cobre',    tipoLey: 'fraccion', benchmarks: ['lme', 'comex'], unidadRc: 'usd_lb' },
    { key: 'al', nombre: 'Aluminio', tipoLey: 'fraccion', benchmarks: ['lme', 'comex'], unidadRc: 'usd_lb' },
    { key: 'zn', nombre: 'Zinc',     tipoLey: 'fraccion', benchmarks: ['lme'], unidadRc: 'usd_lb' },
    { key: 'ni', nombre: 'Níquel',   tipoLey: 'fraccion', benchmarks: ['lme'], unidadRc: 'usd_lb' },
    { key: 'pb', nombre: 'Plomo',    tipoLey: 'fraccion', benchmarks: ['lme'], unidadRc: 'usd_lb' },
    { key: 'sn', nombre: 'Estaño',   tipoLey: 'fraccion', benchmarks: ['lme'], unidadRc: 'usd_lb' },
    { key: 'au', nombre: 'Oro',      tipoLey: 'gpt', benchmarks: ['lbma'], unidadRc: 'usd_ozt' },
    { key: 'ag', nombre: 'Plata',    tipoLey: 'gpt', benchmarks: ['lbma'], unidadRc: 'usd_ozt' },
    { key: 'pd', nombre: 'Paladio',  tipoLey: 'gpt', benchmarks: ['lbma'], unidadRc: 'usd_ozt' }
  ];
  function metal(key) { return METALES.find(m => m.key === key) || null; }

  const BENCHMARKS = [
    { key: 'lme', nombre: 'LME', unidad: 'usd_t' },
    { key: 'comex', nombre: 'COMEX', unidad: 'usd_lb' },
    { key: 'lbma', nombre: 'LBMA', unidad: 'usd_ozt' }
  ];
  function benchmark(key) { return BENCHMARKS.find(b => b.key === key) || null; }

  // Rangos de sanidad por 'metal:benchmark' en la unidad nativa del benchmark:
  // descartan precios absurdos de una fuente o de una captura con un dedo de
  // más. Son amplios a propósito: un rango estrecho rechazaría un mercado que
  // se mueve de verdad. 'usdmxn:fx' = tipo de cambio MXN por USD.
  const RANGOS_PRECIO = {
    'cu:lme': [3000, 30000], 'cu:comex': [1.5, 15],
    'al:lme': [1000, 10000], 'al:comex': [0.5, 5],
    'zn:lme': [1500, 6000], 'ni:lme': [8000, 60000],
    'pb:lme': [1000, 5000], 'sn:lme': [12000, 80000],
    'au:lbma': [1000, 10000], 'ag:lbma': [10, 200], 'pd:lbma': [300, 6000],
    'usdmxn:fx': [10, 40]
  };
  function precioEnRango(metalKey, benchmarkKey, precio) {
    const r = RANGOS_PRECIO[metalKey + ':' + benchmarkKey];
    if (!r) return false;
    const p = parseFloat(precio);
    return isFinite(p) && p >= r[0] && p <= r[1];
  }

  // Metal pagable (Excel: =IF((ley-ded)>0, MIN(ley-ded, pct*ley), 0)):
  // se aplica la deducción absoluta o el tope de payable, lo menor para el
  // vendedor. Resultado en la misma unidad que la ley.
  function payable(ley, deduccion, payablePct) {
    const l = num(ley), d = num(deduccion), p = num(payablePct);
    return (l - d) > 0 ? Math.min(l - d, p * l) : 0;
  }

  // Precio del benchmark normalizado a la unidad interna del metal:
  // metal base → USD por tonelada de metal · precioso → USD por gramo.
  // null = unidad inválida para el metal o precio no numérico.
  function precioUnitario(metalKey, precio, unidad) {
    const m = metal(metalKey);
    if (!m) return null;
    const p = parseFloat(precio);
    if (!isFinite(p)) return null;
    if (m.tipoLey === 'fraccion') {
      if (unidad === 'usd_t') return p;
      if (unidad === 'usd_lb') return p * LB_POR_TON;
      return null;
    }
    return unidad === 'usd_ozt' ? p / G_POR_OZT : null;
  }

  // Refining Charge normalizado: base USD/lb → USD/t de metal pagable;
  // precioso USD/ozt → USD/g pagable. rc 0 o ausente = sin RC.
  function rcUnitario(metalKey, rc) {
    const m = metal(metalKey);
    if (!m) return 0;
    return m.tipoLey === 'fraccion' ? num(rc) * LB_POR_TON : num(rc) / G_POR_OZT;
  }

  // Cargo logístico por tonelada: (flete + empaque) USD por camión entre la
  // capacidad del camión en toneladas. Sin flete ni empaque = sin cargo (0).
  // Con flete o empaque y sin capacidad > 0 el cargo no se puede repartir:
  // null (la liquidación no inventa un total sin la logística).
  function cargoLogisticoPorTon(contrato) {
    if (!contrato) return 0;
    const costo = num(contrato.costoFlete) + num(contrato.costoEmpaque);
    if (!costo) return 0;
    const cap = num(contrato.capacidadCamion);
    return cap > 0 ? costo / cap : null;
  }

  // Liquidación por tonelada métrica seca de material:
  //   total = Σ(payable_i × precioUnit_i − payable_i × rcUnit_i) − tc − cargoLogistico
  // En metales base payable es fracción y precioUnit USD/t de metal; en
  // preciosos payable es g/t y precioUnit USD/g: ambos productos quedan en
  // USD/t de material. Metal del contrato sin ensaye → ley 0 (no aporta).
  // Metal con payable > 0 pero sin precio → sinPrecio y totalUsdTon = null
  // (nunca se inventa un precio); sin precio pero payable 0 no bloquea el
  // total. Flete o empaque sin capacidad del camión también da null.
  function liquidacion(contrato, ensayes, precios) {
    if (!contrato) return { detalle: [], tc: 0, cargoLogistico: 0, totalUsdTon: null };
    const detalle = (contrato.metales || []).map(mc => {
      const ley = num((ensayes || {})[mc.metal]);
      const pag = payable(ley, mc.deduccion, mc.payablePct);
      const fila = (precios || {})[mc.metal + ':' + mc.benchmark];
      const precioUnit = fila ? precioUnitario(mc.metal, fila.precio, fila.unidad) : null;
      const sinPrecio = precioUnit == null;
      const valorBruto = sinPrecio ? (pag > 0 ? null : 0) : pag * precioUnit;
      const cargoRc = pag * rcUnitario(mc.metal, mc.rc);
      return {
        metal: mc.metal, ley, payable: pag, precioUnit, valorBruto, cargoRc,
        neto: valorBruto == null ? null : valorBruto - cargoRc, sinPrecio
      };
    });
    const tc = num(contrato.tc);
    const cargoLogistico = cargoLogisticoPorTon(contrato);
    const bloqueado = cargoLogistico == null || detalle.some(d => d.neto == null);
    const totalUsdTon = bloqueado ? null :
      detalle.reduce((s, d) => s + d.neto, 0) - tc - cargoLogistico;
    return { detalle, tc, cargoLogistico, totalUsdTon };
  }

  // Valor de un commodity ligado a contrato: su contenido metálico
  // ([{metal, contenido}]) hace de ensaye. → USD por tonelada seca, o null si
  // falta el precio de algún metal con contenido.
  // Sin contenido > 0 de algún metal del contrato (lista vacía, todo en 0 o
  // solo metales ajenos) tampoco hay valor: el −(TC + logística) sería un
  // artefacto. Con contenidos, un total negativo es válido (vender ese
  // material cuesta).
  function valorCommodity(contrato, metalesCommodity, precios) {
    if (!contrato) return null;
    const ensayes = {};
    (metalesCommodity || []).forEach(m => { ensayes[m.metal] = num(m.contenido); });
    if (!(contrato.metales || []).some(mc => ensayes[mc.metal] > 0)) return null;
    return liquidacion(contrato, ensayes, precios).totalUsdTon;
  }

  const ContratosEngine = {
    LB_POR_TON, G_POR_OZT, METALES, BENCHMARKS, RANGOS_PRECIO,
    metal, benchmark, precioEnRango, payable, precioUnitario, rcUnitario,
    cargoLogisticoPorTon, liquidacion, valorCommodity
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = ContratosEngine;
  global.ContratosEngine = ContratosEngine;
})(typeof window !== 'undefined' ? window : globalThis);
