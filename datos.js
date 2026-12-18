// window.DB: sesión, lectura y guardado contra Supabase (docs/diseno.md §4.1).
// En la base los nombres van en snake_case y en memoria en camelCase; la conversión es recursiva y por nombre.
// Las partes puras (conversión, traducción de errores) y la fábrica crearDB(sb) se exportan para probarlas con node
// y un cliente falso; en el navegador el cliente sale de supabase-js y de window.CONFIG.
(function (global) {
  'use strict';

  // Filas por página que se piden: el tope por respuesta de la Data API. Toda lectura va por páginas con orden total.
  const PAGINA = 1000;
  // Freno de una lectura: más páginas que esto es un servidor que no respeta el rango, no una tabla.
  const MAX_PAGINAS = 10000;

  // ---------- Conversión de nombres ----------

  const aCamel = s => String(s).replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
  const aSnake = s => String(s).replace(/[A-Z]/g, c => '_' + c.toLowerCase());

  const esPlano = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
    (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

  // Convierte las llaves de objetos y arreglos anidados; los valores sueltos (uuid, fechas, números) no se tocan.
  function convertir(v, fn) {
    if (Array.isArray(v)) return v.map(x => convertir(x, fn));
    if (!esPlano(v)) return v;
    const out = {};
    for (const k of Object.keys(v)) out[fn(k)] = convertir(v[k], fn);
    return out;
  }
  const camel = v => convertir(v, aCamel);
  const snake = v => convertir(v, aSnake);

  // ---------- Entidades ----------

  // Columnas que se mandan al guardar, en camelCase. Lo que no está aquí no viaja (generadas, sellos de tiempo,
  // campos que las pantallas agreguen para pintar). Las hijas van sin la llave del padre: la pone la RPC.
  const ENTIDADES = {
    contrato: {
      tabla: 'contratos', rpc: 'contrato_guardar',
      columnas: ['id', 'lado', 'nombre', 'contraparte', 'tipoPrecio', 'desde', 'hasta', 'tc', 'costoFlete', 'costoEmpaque',
        'capacidadCamion', 'notas', 'activo'],
      hijas: {
        metales: ['metal', 'benchmark', 'deduccion', 'payablePct', 'rc', 'orden'],
        precios: ['commodityId', 'precio', 'unidad']
      }
    },
    commodity: {
      tabla: 'commodities', rpc: 'commodity_guardar',
      columnas: ['id', 'nombre', 'tipo', 'valor', 'contratoVentaId', 'notas', 'activo'],
      hijas: { metales: ['metal', 'contenido'], transportes: ['tipoTransporteId', 'toneladas'] }
    },
    puntoVenta: {
      tabla: 'puntos_venta', rpc: 'punto_venta_guardar',
      columnas: ['id', 'nombre', 'tipo', 'comprador', 'ciudad', 'estado', 'direccion', 'notas', 'activo'],
      listas: ['commodities']
    },
    proyecto: {
      tabla: 'proyectos', rpc: 'proyecto_guardar', sinActivo: true,
      // actualizadoEn es la versión que se leyó: al actualizar, proyecto_guardar la exige igual a la guardada (PRV01).
      columnas: ['id', 'nombre', 'fabricaId', 'estado', 'fechaInicio', 'meses', 'redondearViajes', 'preciosAl', 'notas',
        'actualizadoEn'],
      hijas: {
        materiales: ['id', 'orden', 'commodityId', 'toneladasMes', 'compraModo', 'precioCompra', 'contratoCompraId',
          'precioVenta', 'modalidad', 'puntoVentaId', 'tipoTransporteId', 'toneladasViaje', 'costoViaje'],
        personal: ['tipoOperadorId', 'cantidad'],
        otros: ['id', 'orden', 'concepto', 'tipo', 'montoMensual']
      }
    },
    tipoTransporte: { tabla: 'tipos_transporte', columnas: ['id', 'nombre', 'capacidadTon', 'notas', 'activo'] },
    fabrica: { tabla: 'fabricas', columnas: ['id', 'nombre', 'cliente', 'ciudad', 'estado', 'direccion', 'notas', 'activo'] },
    tipoOperador: { tabla: 'tipos_operador', columnas: ['id', 'nombre', 'sueldoMensual', 'cargaSocialPct', 'notas', 'activo'] }
  };

  // Toma de obj solo las columnas dadas; una llave ausente no viaja (la base pone su default).
  function tomar(obj, columnas) {
    const out = {};
    for (const c of columnas) if (obj && Object.hasOwn(obj, c) && obj[c] !== undefined) out[c] = obj[c];
    return out;
  }

  // El agregado listo para su RPC, en snake_case. Una columna ausente no viaja: en un alta toma su default y en una
  // actualización conserva lo guardado. Igual las listas de hijas: ausentes se quedan como están y presentes (aunque
  // vacías) las reemplazan. El orden de las hijas es el del arreglo: `orden` se renumera.
  function cargaRpc(ent, obj) {
    const p = tomar(obj, ent.columnas);
    if (!('id' in p)) p.id = null;
    for (const [nombre, cols] of Object.entries(ent.hijas || {})) {
      if (!Array.isArray(obj[nombre])) continue;
      p[nombre] = obj[nombre].map((h, i) => {
        const fila = tomar(h, cols);
        if (cols.includes('orden')) fila.orden = i;
        return fila;
      });
    }
    for (const nombre of ent.listas || []) if (Array.isArray(obj[nombre])) p[nombre] = obj[nombre].slice();
    return snake(p);
  }

  // ---------- Errores ----------

  const TABLAS = {
    perfiles: 'perfiles', tipos_transporte: 'tipos de transporte', contratos: 'contratos', contrato_metales: 'metales de un contrato',
    contrato_precios: 'la lista de precios de un contrato', commodities: 'commodities', commodity_metales: 'metales de un commodity',
    commodity_transportes: 'tonelaje por transporte de un commodity', benchmark_precios: 'precios de benchmarks',
    precios_historicos: 'histórico de precios', fabricas: 'fábricas', puntos_venta: 'puntos de venta',
    punto_venta_commodities: 'lo que compra un punto de venta', tarifas_flete: 'el tarifario', tipos_operador: 'tipos de operador',
    proyectos: 'proyectos', proyecto_materiales: 'materiales de un proyecto', proyecto_personal: 'personal de un proyecto',
    proyecto_otros: 'otros conceptos de un proyecto'
  };
  const tablaLegible = t => (t && Object.hasOwn(TABLAS, t) ? TABLAS[t] : t || 'otro registro');

  const SESION = new Set(['PGRST301', 'PGRST302', 'PGRST303', 'session_not_found', 'refresh_token_not_found', 'bad_jwt']);
  const RED = /failed to fetch|fetch failed|networkerror|network request failed|load failed|err_internet|timed? ?out|econnrefused|enotfound/i;

  // Arma el Error en español conservando code (el SQLSTATE, el de PostgREST o el de Auth). `original` guarda el crudo.
  function traducirError(e, ctx) {
    if (e && e.traducido) return e;
    const crudo = e || {};
    const code = crudo.code != null && crudo.code !== '' ? String(crudo.code) : '';
    const msg = String(crudo.message || crudo.msg || crudo.error_description || crudo.error || '');
    const det = String(crudo.details || '');
    let texto = '';
    let codigo = code;
    let sesionVencida = false;
    let enUsoFk = false;
    let conflicto = false;

    if (SESION.has(code) || crudo.status === 401 || /jwt expired|invalid jwt|jwt.*(expired|invalid)/i.test(msg)) {
      texto = 'Tu sesión venció. Vuelve a entrar.';
      sesionVencida = true;
      if (!codigo) codigo = 'sesion_vencida';
    } else if (!code && (RED.test(msg) || crudo.name === 'AuthRetryableFetchError' || crudo.name === 'FunctionsFetchError' ||
      (crudo.name === 'TypeError' && /fetch/i.test(msg)))) {
      texto = 'No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.';
      codigo = 'red';
    } else if (code === '23505') {
      // Se decide por la restricción, que viene en el mensaje. El detalle «Key (…)=(…)» no llega en las tablas con RLS:
      // solo da el valor repetido cuando viene.
      const r = /unique constraint "([^"]+)"/i.exec(msg);
      const restriccion = r ? r[1] : '';
      const m = /Key \(([^)]*)\)=\((.*)\) already exists/i.exec(det);
      if (/_nombre_key$/.test(restriccion)) {
        const campos = m ? m[1].split(',').map(s => s.trim()) : [];
        const v = m && campos.includes('nombre') ? m[2].split(',').map(s => s.trim())[campos.indexOf('nombre')] : '';
        const tabla = restriccion.replace(/(_lado)?_nombre_key$/, '');
        texto = 'Ya existe uno con ese nombre' + (v ? ' («' + v + '»)' : '') +
          (Object.hasOwn(TABLAS, tabla) ? ' en ' + TABLAS[tabla] : '') + '. Usa otro nombre.';
      } else if (restriccion === 'benchmark_precios_dia_key') {
        texto = 'Ya hay un precio de ese benchmark en esa fecha.';
      } else {
        texto = 'Hay un dato repetido: cada renglón debe ser distinto.';
      }
    } else if (code === '23503' || code === '23001') {
      // 23001 es la FK «on delete restrict»; 23503, la de «no action» y la referencia rota al guardar. Borrar algo referido
      // da «… on table "x"» en el mensaje; guardar una referencia rota, «not present in table "x"» en el detalle (que
      // con RLS puede no llegar).
      const enUso = /^update or delete on table "[^"]+" violates (?:RESTRICT setting of )?foreign key constraint "[^"]+" on table "([^"]+)"/i.exec(msg) ||
        /(?:still )?referenced from table "([^"]+)"/i.exec(det);
      const falta = /is not present in table "([^"]+)"/i.exec(det);
      if (enUso || code === '23001' || (ctx && ctx.accion === 'borrar' && !falta)) {
        texto = 'Está en uso' + (enUso ? ' en ' + tablaLegible(enUso[1]) : '') + ': no se puede borrar.';
        enUsoFk = true;
      } else {
        texto = 'Hace referencia a algo que ya no existe' + (falta ? ' (' + tablaLegible(falta[1]) + ')' : '') +
          '. Recarga la pantalla e intenta de nuevo.';
      }
    } else if (code === '23514') {
      const m = /check constraint "([^"]+)"/i.exec(msg);
      texto = 'Un valor está fuera de rango o no es válido' + (m ? ' (regla ' + m[1] + ')' : '') + '.';
    } else if (code === '23502') {
      const m = /column "([^"]+)"/i.exec(msg);
      texto = 'Falta un dato obligatorio' + (m ? ': ' + m[1] : '') + '.';
    } else if (code === '22003') {
      texto = 'Un número es demasiado grande.';
    } else if (code === '22P02' || code === '22007' || code === '22008') {
      texto = 'Un valor no tiene el formato correcto.';
    } else if (code === 'PRV01') {
      // Control de versión: otra persona guardó después de que se leyó. La base dice qué y dónde.
      texto = msg || 'Otra persona lo guardó después de que lo abriste. Recarga la pantalla para ver su versión.';
      conflicto = true;
    } else if (code === '42501') {
      texto = 'No tienes permiso para esta acción. Pide a un administrador que revise tu perfil.';
    } else if (code === 'P0002' || code === 'PGRST116') {
      texto = 'No se encontró el registro: quizá alguien más lo borró. Recarga la pantalla.';
    } else if (code === 'PGRST202' || code === 'PGRST205' || code === '42883' || code === '42P01') {
      texto = 'La base no tiene lo que pide la página (' + (msg || code) + '): falta aplicar una migración.';
    } else if (code === 'invalid_credentials' || (crudo.name === 'AuthApiError' && crudo.status === 400 && !code)) {
      texto = 'Correo o contraseña incorrectos.';
      codigo = 'invalid_credentials';
    } else if (code === 'email_not_confirmed') {
      texto = 'La cuenta no tiene el correo confirmado. Pide a un administrador que la revise.';
    } else if (code === 'over_request_rate_limit' || crudo.status === 429) {
      texto = 'Demasiados intentos seguidos. Espera un momento e intenta de nuevo.';
    } else {
      // P0001 y las demás: el mensaje de la base (las RPC lo escriben en español).
      texto = msg || 'Ocurrió un error inesperado.';
    }
    const err = new Error(texto);
    err.code = codigo || 'error';
    err.traducido = true;
    err.original = e;
    if (sesionVencida) err.sesionVencida = true;
    if (enUsoFk) err.enUso = true;
    if (conflicto) err.conflicto = true;
    return err;
  }

  // ---------- Fábrica ----------

  function crearDB(sb) {
    const estado = {
      commodities: [], contratos: [], tiposTransporte: [], fabricas: [], puntosVenta: [], tarifas: [], tiposOperador: [],
      proyectos: [], benchmarks: []
    };
    const DB = { sb, estado, perfil: null, PAGINA };

    const cliente = () => {
      if (!sb) throw traducirError({ name: 'TypeError', message: 'Failed to fetch: no cargó supabase-js' });
      return sb;
    };
    const resultado = ({ data, error }, ctx) => {
      if (error) throw traducirError(error, ctx);
      return data;
    };

    // Lee una tabla completa por páginas de PAGINA, ordenada por su llave completa (orden total: ninguna fila se
    // repite ni se salta entre páginas). Avanza por las filas que de verdad llegaron y termina con una página vacía,
    // como leerTodas de la edge: si el servidor corta las respuestas por debajo de PAGINA, la lectura sigue completa.
    async function leerTodo(tabla, llave, filtro) {
      const out = [];
      for (let pag = 0; pag < MAX_PAGINAS; pag++) {
        let q = cliente().from(tabla).select('*');
        if (filtro) q = filtro(q);
        for (const c of llave) q = q.order(c, { ascending: true });
        const filas = resultado(await q.range(out.length, out.length + PAGINA - 1));
        if (!Array.isArray(filas)) throw traducirError({ message: 'La lectura de ' + tablaLegible(tabla) + ' no devolvió una lista.' });
        if (!filas.length) return out;
        for (const f of filas) out.push(f);
      }
      throw traducirError({ message: 'La lectura de ' + tablaLegible(tabla) + ' no terminó: más de ' + MAX_PAGINAS + ' páginas.' });
    }
    DB.leerTodo = leerTodo;

    DB.puedeEditar = () => !!(DB.perfil && DB.perfil.activo && (DB.perfil.rol === 'admin' || DB.perfil.rol === 'editor'));

    // Una sesión vencida que ya no se puede renovar cuenta como sin sesión: se borra la local y se vuelve a entrar.
    DB.sesion = async function () {
      try {
        const { data, error } = await cliente().auth.getSession();
        if (error) throw traducirError(error);
        const user = data && data.session ? data.session.user : null;
        if (!user) { DB.perfil = null; return null; }
        const fila = resultado(await cliente().from('perfiles').select('*').eq('id', user.id).maybeSingle());
        const perfil = fila ? camel(fila) : null;
        DB.perfil = perfil && perfil.activo ? perfil : null;
        return { user, perfil: DB.perfil };
      } catch (e) {
        const err = traducirError(e);
        if (!err.sesionVencida) throw err;
        await DB.salir();
        return null;
      }
    };

    DB.entrar = async function (correo, clave) {
      const { error } = await cliente().auth.signInWithPassword({ email: correo, password: clave });
      if (error) throw traducirError(error);
      return DB.sesion();
    };

    // Sin red, Auth no confirma el cierre; la sesión local se borra de todos modos.
    DB.salir = async function () {
      DB.perfil = null;
      try {
        const { error } = await cliente().auth.signOut();
        if (error) throw error;
      } catch (_) {
        try { await cliente().auth.signOut({ scope: 'local' }); } catch (__) { /* ya no hay sesión que borrar */ }
      }
    };

    // Agrupa las hijas por la llave de su padre, sin esa llave.
    function agrupar(filas, llavePadre) {
      const m = new Map();
      for (const f of filas) {
        const h = Object.assign({}, f);
        const p = h[llavePadre];
        delete h[llavePadre];
        if (!m.has(p)) m.set(p, []);
        m.get(p).push(h);
      }
      return m;
    }
    const porNombre = (a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    const porOrden = (a, b) => (a.orden ?? 0) - (b.orden ?? 0);
    const hijas = (m, id, orden) => { const l = m.get(id) || []; return orden ? l.sort(porOrden) : l; };

    DB.cargar = async function () {
      const leer = (t, llave) => leerTodo(t, llave).then(camel);
      const [commodities, comMet, comTra, contratos, conMet, conPre, tiposTransporte, fabricas, puntos, puntoCom, tarifas,
        tiposOperador, proyectos, proMat, proPer, proOtr, benchmarks] = await Promise.all([
        leer('commodities', ['id']),
        leer('commodity_metales', ['commodity_id', 'metal']),
        leer('commodity_transportes', ['commodity_id', 'tipo_transporte_id']),
        leer('contratos', ['id']),
        leer('contrato_metales', ['contrato_id', 'metal']),
        leer('contrato_precios', ['contrato_id', 'commodity_id']),
        leer('tipos_transporte', ['id']),
        leer('fabricas', ['id']),
        leer('puntos_venta', ['id']),
        leer('punto_venta_commodities', ['punto_venta_id', 'commodity_id']),
        leer('tarifas_flete', ['fabrica_id', 'punto_venta_id', 'tipo_transporte_id']),
        leer('tipos_operador', ['id']),
        leer('proyectos', ['id']),
        leer('proyecto_materiales', ['id']),
        leer('proyecto_personal', ['proyecto_id', 'tipo_operador_id']),
        leer('proyecto_otros', ['id']),
        leer('benchmark_precios', ['fecha', 'id'])
      ]);
      const mCM = agrupar(comMet, 'commodityId'), mCT = agrupar(comTra, 'commodityId');
      const mKM = agrupar(conMet, 'contratoId'), mKP = agrupar(conPre, 'contratoId');
      const mPC = agrupar(puntoCom, 'puntoVentaId');
      const mPM = agrupar(proMat, 'proyectoId'), mPP = agrupar(proPer, 'proyectoId'), mPO = agrupar(proOtr, 'proyectoId');

      const nuevo = {
        commodities: commodities.map(c => {
          delete c.contratoVentaLado;
          return Object.assign(c, { metales: hijas(mCM, c.id), transportes: hijas(mCT, c.id) });
        }).sort(porNombre),
        contratos: contratos.map(c => Object.assign(c, { metales: hijas(mKM, c.id, true), precios: hijas(mKP, c.id) })).sort(porNombre),
        tiposTransporte: tiposTransporte.sort(porNombre),
        fabricas: fabricas.sort(porNombre),
        puntosVenta: puntos.map(p => Object.assign(p, { commodities: hijas(mPC, p.id).map(h => h.commodityId) })).sort(porNombre),
        tarifas,
        tiposOperador: tiposOperador.sort(porNombre),
        proyectos: proyectos.map(p => Object.assign(p, {
          materiales: hijas(mPM, p.id, true).map(m => { delete m.contratoCompraLado; return m; }),
          personal: hijas(mPP, p.id),
          otros: hijas(mPO, p.id, true)
        })).sort(porNombre),
        benchmarks
      };
      // Mismo objeto `estado`: quien guardó la referencia ve los datos nuevos.
      Object.assign(estado, nuevo);
      return estado;
    };

    function entidad(nombre) {
      if (!Object.hasOwn(ENTIDADES, nombre)) throw Object.assign(new Error('Entidad desconocida: ' + nombre), { code: 'entidad' });
      return ENTIDADES[nombre];
    }

    // Después de escribir se vuelve a cargar. Si la escritura entró y lo que falla es la recarga, el error lo dice
    // («Se guardó, pero…») y lleva guardado = true y el resultado de la escritura: la pantalla no la trata como un
    // guardado fallido ni la repite.
    async function recargarTras(hecho, valor) {
      try {
        await DB.cargar();
      } catch (e) {
        const t = traducirError(e);
        const motivo = t.code === 'red' ? 'no hubo conexión con el servidor' : t.message.replace(/\.$/, '');
        const err = new Error(hecho + ', pero no se pudo actualizar la vista (' + motivo + '). Recarga la pantalla.');
        err.code = t.code;
        err.traducido = true;
        err.original = t;
        err.guardado = true;
        err.resultado = valor;
        if (t.sesionVencida) err.sesionVencida = true;
        throw err;
      }
      return valor;
    }

    DB.guardar = async function (nombre, obj) {
      const ent = entidad(nombre);
      let id;
      if (ent.rpc) {
        id = resultado(await cliente().rpc(ent.rpc, { p: cargaRpc(ent, obj) }));
      } else {
        const fila = snake(tomar(obj, ent.columnas));
        delete fila.id;
        if (obj.id) {
          const filas = resultado(await cliente().from(ent.tabla).update(fila).eq('id', obj.id).select('id'));
          if (!filas.length) throw await sinFila();
          id = obj.id;
        } else {
          id = resultado(await cliente().from(ent.tabla).insert(fila).select('id').single()).id;
        }
      }
      try {
        return await recargarTras('Se guardó', id);
      } catch (e) {
        if (e.guardado) e.id = id;
        throw e;
      }
    };

    // Un UPDATE o DELETE que la RLS no deja tocar no da error: afecta cero filas. Se pregunta a la base si la cuenta
    // edita (el perfil en memoria es el de la entrada y pudo cambiar): si edita, la fila ya no está.
    async function sinFila() {
      const { data, error } = await cliente().rpc('puede_editar');
      if (error) return traducirError(error);
      return traducirError({ code: data === true ? 'P0002' : '42501' });
    }

    // Cambia celdas del tarifario de una fábrica: [{ puntoVentaId, tipoTransporteId, antes, costo }], con «antes» el
    // costo que la pantalla tenía (null sin tarifa) y «costo» el nuevo (null la quita). Si una celda ya no vale «antes»,
    // la base no cambia nada y responde PRV01. Devuelve cuántas celdas cambió.
    DB.guardarTarifas = async function (fabricaId, cambios) {
      const p = (cambios || []).map(c => ({
        punto_venta_id: c.puntoVentaId, tipo_transporte_id: c.tipoTransporteId, antes: c.antes ?? null, costo: c.costo ?? null
      }));
      const n = resultado(await cliente().rpc('tarifas_cambiar', { p_fabrica: fabricaId, p }));
      return recargarTras('Se guardó el tarifario', n);
    };

    // La captura manual de un día ya capturado lo corrige (única por metal, benchmark y fecha).
    DB.guardarBenchmark = async function (b) {
      const fila = { metal: b.metal, benchmark: b.benchmark, precio: b.precio, unidad: b.unidad, fecha: b.fecha, fuente: 'Captura manual' };
      resultado(await cliente().from('benchmark_precios').upsert(fila, { onConflict: 'metal,benchmark,fecha' }).select('id'));
      await recargarTras('Se guardó el precio');
    };

    DB.activar = async function (nombre, id, activo) {
      const ent = entidad(nombre);
      if (ent.sinActivo) throw Object.assign(new Error('Un ' + nombre + ' no se da de baja: se elimina.'), { code: 'entidad' });
      const filas = resultado(await cliente().from(ent.tabla).update({ activo: !!activo }).eq('id', id).select('id'));
      if (!filas.length) throw await sinFila();
      await recargarTras(activo ? 'Se reactivó' : 'Se dio de baja');
    };

    DB.eliminar = async function (nombre, id) {
      const ent = entidad(nombre);
      const filas = resultado(await cliente().from(ent.tabla).delete().eq('id', id).select('id'), { accion: 'borrar' });
      if (!filas.length) throw await sinFila();
      await recargarTras('Se eliminó');
    };

    DB.historial = async function (commodityId) {
      const filas = await leerTodo('precios_historicos', ['fecha', 'id'], q => q.eq('commodity_id', commodityId));
      return filas.map(f => ({ precio: f.precio, fecha: f.fecha }));
    };

    // La edge pudo escribir aunque su respuesta no llegue (red, tiempo, 5xx de la pasarela): después de llamarla se
    // vuelve a cargar siempre, también tras un error, sin tapar ese error. El error lleva recargado: true si la vista
    // ya muestra lo que hay en la base, o false si tampoco se pudo leer.
    DB.actualizarPrecios = async function (modo) {
      let data = null, fallo = null;
      try {
        const r = await cliente().functions.invoke('precios-metales', { body: { modo: modo || 'fijas' } });
        if (r.error) fallo = await errorEdge(r.error);
        else data = r.data;
      } catch (e) {
        fallo = traducirError(e);
      }
      if (!fallo) return recargarTras('Los precios se actualizaron', data);
      try {
        await DB.cargar();
        fallo.recargado = true;
      } catch (_) {
        fallo.recargado = false;
      }
      throw fallo;
    };

    // El error de la edge trae su cuerpo en `context` (un Response): { ok: false, error: CODIGO, mensaje, omitidos,
    // avisos }. El Error conserva omitidos y avisos (listas vacías si no vinieron).
    async function errorEdge(error) {
      const ctx = error && error.context;
      let cuerpo = null;
      if (ctx && typeof ctx.json === 'function') {
        try { cuerpo = await ctx.clone().json(); } catch (_) { cuerpo = null; }
      }
      let e;
      if (ctx && ctx.status === 401) {
        e = traducirError({ status: 401, message: 'JWT expired' });
      } else if (cuerpo && (cuerpo.error || cuerpo.mensaje)) {
        e = new Error(String(cuerpo.mensaje || cuerpo.message || cuerpo.error || 'La actualización de precios falló.'));
        e.code = String(cuerpo.mensaje && cuerpo.error ? cuerpo.error : cuerpo.code || 'edge');
        e.traducido = true;
        e.original = error;
      } else {
        e = traducirError(error);
      }
      e.omitidos = cuerpo && Array.isArray(cuerpo.omitidos) ? cuerpo.omitidos : [];
      e.avisos = cuerpo && Array.isArray(cuerpo.avisos) ? cuerpo.avisos : [];
      return e;
    }

    return DB;
  }

  const api = { crearDB, aCamel, aSnake, camel, snake, convertir, traducirError, cargaRpc, ENTIDADES, PAGINA, MAX_PAGINAS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (global.window && global.CONFIG) {
    const sb = global.supabase && typeof global.supabase.createClient === 'function'
      ? global.supabase.createClient(global.CONFIG.url, global.CONFIG.llave)
      : null;
    global.DB = crearDB(sb);
  }
})(typeof window !== 'undefined' ? window : globalThis);
