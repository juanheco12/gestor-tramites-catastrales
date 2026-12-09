'use strict';

const btnSincronizar = document.getElementById('btn-sincronizar');
const btnExportar = document.getElementById('btn-exportar');
const btnImportar = document.getElementById('btn-importar');
const btnPerfil = document.getElementById('btn-perfil');
const panelEstado = document.getElementById('estado');
const panelEstadoMensaje = document.getElementById('estado-mensaje');
const cuerpoTramites = document.querySelector('#tabla-tramites tbody');
const cuerpoLogs = document.querySelector('#tabla-logs tbody');
const cuerpoHistorico = document.querySelector('#tabla-historico tbody');
const cuerpoPos = document.querySelector('#tabla-pos tbody');
const cuerpoEstadisticas = document.querySelector('#tabla-estadisticas tbody');
const contadorTramites = document.getElementById('contador-tramites');
const contadorHistorico = document.getElementById('contador-historico');
const contadorPos = document.getElementById('contador-pos');
const buscador = document.getElementById('buscador');
const buscadorHistorico = document.getElementById('buscador-historico');
const buscadorPos = document.getElementById('buscador-pos');
const chips = document.getElementById('chips');
const chipsAnio = document.getElementById('chips-anio');
const chipsCategoria = document.getElementById('chips-categoria');
const chipsAnioEstadisticas = document.getElementById('chips-anio-estadisticas');

const ESTADOS = [
  ['por_estudiar', 'Por estudiar'],
  ['estudiado', 'Estudiado'],
  ['visita', 'Visita'],
  ['enviado', 'Enviado'],
  ['devuelto', 'Devuelto'],
  ['finalizado', 'Finalizado'],
];
let tramites = [];
let seguimientos = [];
let filtroActivo = 'bandeja';
let textoBusqueda = '';
let anioActivo = 'todos';
let textoHistorico = '';
let categoriaActiva = 'todas';
let textoPos = '';

/* ------------------------- utilidades ------------------------- */

let temporizadorEstado = null;

/**
 * Muestra un mensaje en la franja superior. Se oculta sola tras unos
 * segundos (o al pulsar la X) para que los avisos no se queden
 * "congelados" acumulando ruido visual.
 */
function mostrarEstado(tipo, mensaje) {
  panelEstado.className = `estado ${tipo}`;
  panelEstadoMensaje.textContent = mensaje;

  if (temporizadorEstado) clearTimeout(temporizadorEstado);
  const duracionMs = tipo === 'error' ? 20000 : 9000;
  temporizadorEstado = setTimeout(() => panelEstado.classList.add('oculto'), duracionMs);
}

document.getElementById('estado-cerrar').addEventListener('click', () => {
  if (temporizadorEstado) clearTimeout(temporizadorEstado);
  panelEstado.classList.add('oculto');
});

function extraDe(t) {
  try { return t.datos_extra ? JSON.parse(t.datos_extra) : {}; } catch { return {}; }
}

function sectorDe(t) {
  if (t.sector) return t.sector;
  const npn = String(extraDe(t).npn || '');
  const seg = npn.split('-');
  if (seg.length < 2) return '';
  if (seg[0] !== '01') return 'R';
  const n = parseInt(seg[1], 10);
  return Number.isFinite(n) && n > 0 ? String(n) : '';
}

function diasDe(t) {
  const n = parseInt(extraDe(t).dias, 10);
  return Number.isFinite(n) ? n : null;
}

/** Celda cuyo texto se copia al portapapeles con un clic (en edis no se puede copiar). */
function celdaCopiable(texto) {
  if (!texto) return celda('—');
  const td = celda(texto, 'celda-copiable');
  td.title = 'Clic para copiar';
  td.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(texto);
    } catch {
      const tmp = document.createElement('textarea');
      tmp.value = texto;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
    }
    mostrarEstado('exito', `Copiado: ${texto}`);
  });
  return td;
}

function celda(contenido, clase) {
  const td = document.createElement('td');
  if (clase) td.className = clase;
  if (contenido instanceof HTMLElement) td.appendChild(contenido);
  else td.textContent = contenido ?? '—';
  return td;
}

/** Quita tildes y pasa a mayúsculas (mismo criterio que usa la base de datos para detectar "jurídica"). */
function normalizarTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase();
}

/** Un trámite es de revisión jurídica si la palabra aparece en observación, estado de seguimiento o análisis. */
function esRevisionJuridica(t) {
  return normalizarTexto(`${t.observacion || ''} ${t.estado_seguimiento || ''} ${t.analisis || ''}`).includes('JURIDIC');
}

/**
 * Ordenamiento por columna (clic en el encabezado). Cada ejecutor tiene su
 * propia lógica de trabajo (uno por fecha de realización, otro por
 * radicado), así que esto NO se guarda en la base de datos compartida:
 * queda solo en este PC (localStorage), uno por tabla. El orden "de
 * fábrica" de cada vista (el que ya existía) sigue siendo el default: un
 * tercer clic sobre la misma columna lo quita y vuelve a ese default.
 */
const ORDEN_STORAGE_PREFIX = 'gestor-orden-';

function cargarOrden(tabla) {
  try {
    const guardado = localStorage.getItem(ORDEN_STORAGE_PREFIX + tabla);
    return guardado ? JSON.parse(guardado) : null;
  } catch {
    return null;
  }
}

const ordenActivo = {
  tramites: cargarOrden('tramites'),
  historico: cargarOrden('historico'),
  pos: cargarOrden('pos'),
};

// Accesores de valor por columna: casi todas son campos directos de la
// fila, pero algunas (sector/días en Bandeja) son calculadas.
const VALOR_COLUMNA = {
  tramites: {
    numero_tramite: (t) => t.numero_tramite || '',
    tipo: (t) => t.tipo || '',
    sector: (t) => sectorDe(t),
    dias: (t) => diasDe(t),
    // dd/mm/aaaa se ordena como aaaammdd para que el orden sea de fechas, no de texto.
    fecha: (t) => {
      const m = String(t.fecha || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      return m ? `${m[3]}${m[2].padStart(2, '0')}${m[1].padStart(2, '0')}` : '';
    },
    mi_estado: (t) => t.mi_estado || '',
    prioridad: (t) => t.prioridad || '',
    observacion: (t) => t.observacion || '',
    presente_en_bandeja: (t) => (t.presente_en_bandeja ? 1 : 0),
  },
  historico: {
    numero_tramite: (t) => t.numero_tramite || '',
    tipo: (t) => t.tipo || '',
    fmi: (t) => t.fmi || '',
    fecha_realizacion: (t) => t.fecha_realizacion || '',
    fecha_envio: (t) => t.fecha_envio || '',
    estado_seguimiento: (t) => t.estado_seguimiento || '',
    observacion: (t) => t.observacion || '',
    analisis: (t) => t.analisis || '',
  },
  pos: {
    categoria: (s) => s.categoria || '',
    radicado: (s) => s.radicado || '',
    detalle: (s) => s.detalle || '',
  },
};

function compararValores(va, vb) {
  if (typeof va === 'number' && typeof vb === 'number') {
    if (va === null || Number.isNaN(va)) return 1;
    if (vb === null || Number.isNaN(vb)) return -1;
    return va - vb;
  }
  return String(va ?? '').localeCompare(String(vb ?? ''), 'es', { numeric: true, sensitivity: 'base' });
}

/** Aplica el orden por columna elegido por el usuario, o el default de la vista si no eligió ninguno. */
function aplicarOrden(lista, tabla, comparadorDefault) {
  const orden = ordenActivo[tabla];
  if (!orden) return comparadorDefault ? [...lista].sort(comparadorDefault) : lista;
  const obtener = VALOR_COLUMNA[tabla][orden.col];
  const signo = orden.dir === 'desc' ? -1 : 1;
  return [...lista].sort((a, b) => signo * compararValores(obtener(a), obtener(b)));
}

function pintarFlechasOrden(tablaId, tabla) {
  const orden = ordenActivo[tabla];
  document.querySelectorAll(`#${tablaId} thead th[data-col]`).forEach((th) => {
    th.classList.remove('orden-asc', 'orden-desc');
    if (orden && th.dataset.col === orden.col) {
      th.classList.add(orden.dir === 'desc' ? 'orden-desc' : 'orden-asc');
    }
  });
}

/** Engancha el clic en los encabezados ordenables de una tabla. */
function activarOrdenable(tablaId, tabla, repintar) {
  document.querySelectorAll(`#${tablaId} thead th[data-col]`).forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.dataset.col;
      const actual = ordenActivo[tabla];
      let nuevo;
      if (actual && actual.col === col) {
        nuevo = actual.dir === 'asc' ? { col, dir: 'desc' } : null;
      } else {
        nuevo = { col, dir: 'asc' };
      }
      ordenActivo[tabla] = nuevo;
      if (nuevo) localStorage.setItem(ORDEN_STORAGE_PREFIX + tabla, JSON.stringify(nuevo));
      else localStorage.removeItem(ORDEN_STORAGE_PREFIX + tabla);
      pintarFlechasOrden(tablaId, tabla);
      repintar();
    });
  });
  pintarFlechasOrden(tablaId, tabla);
}

/**
 * Guarda un campo y refresca TODO desde la base de datos (tabla, tarjetas
 * e histórico). No basta con parchear el campo editado en memoria: el
 * sistema aplica reglas automáticas (p. ej. escribir una observación puede
 * cambiar "mi_estado" a Estudiado solo) y esas reglas deben verse en
 * pantalla de inmediato, sin esperar a la próxima sincronización.
 */
async function guardarCampo(tramiteId, campo, valor) {
  const r = await window.bandejaApi.gestionActualizar(tramiteId, { [campo]: valor });
  if (!r.ok) {
    mostrarEstado('error', `No se pudo guardar: ${r.error}`);
    return;
  }
  await Promise.all([cargarTramites(), cargarResumen()]);
}

/* ------------------------- vista bandeja ------------------------- */

function pasaFiltro(t) {
  if (filtroActivo === 'todos') return true;
  if (filtroActivo === 'bandeja') return t.presente_en_bandeja === 1;
  return (t.mi_estado || 'por_estudiar') === filtroActivo;
}

function pasaBusqueda(t, texto) {
  if (!texto) return true;
  const contenido = `${t.numero_tramite} ${t.tipo || ''} ${t.observacion || ''} ${t.fmi || ''} ${t.solicitante || ''} ${t.analisis || ''}`.toLowerCase();
  return contenido.includes(texto);
}

function filaBandeja(t) {
  const fila = document.createElement('tr');
  if (t.mi_estado === 'devuelto') fila.classList.add('fila-devuelta');

  const enlace = document.createElement('a');
  enlace.className = 'enlace-radicado';
  enlace.textContent = t.numero_tramite;
  enlace.addEventListener('click', () => abrirFicha(t.id));
  fila.appendChild(celda(enlace));

  const tdTipo = celda(t.tipo, 'celda-tipo');
  tdTipo.title = t.tipo || '';
  fila.appendChild(tdTipo);

  fila.appendChild(celda(sectorDe(t)));

  const dias = diasDe(t);
  if (dias === null || !t.presente_en_bandeja) {
    fila.appendChild(celda('—'));
  } else {
    // Mismo semáforo del aplicativo edis: positivo = vencido (rojo),
    // de -3 a 0 = próximo a vencer (amarillo), más negativo = dentro de
    // los tiempos legales (verde). Antes estaba invertido.
    const chip = document.createElement('span');
    chip.className = `chip-dias ${dias > 0 ? 'dias-rojo' : dias >= -3 ? 'dias-amarillo' : 'dias-verde'}`;
    chip.textContent = String(dias);
    fila.appendChild(celda(chip));
  }

  fila.appendChild(celdaCopiable(t.fecha));

  const sel = document.createElement('select');
  sel.className = 'sel-estado';
  for (const [valor, etiqueta] of ESTADOS) {
    const opcion = document.createElement('option');
    opcion.value = valor;
    opcion.textContent = etiqueta;
    sel.appendChild(opcion);
  }
  sel.value = t.mi_estado || 'por_estudiar';
  sel.classList.add(`estado-${sel.value}`);
  sel.addEventListener('change', () => {
    sel.className = `sel-estado estado-${sel.value}`;
    guardarCampo(t.id, 'mi_estado', sel.value);
  });
  fila.appendChild(celda(sel));

  const inpPrioridad = document.createElement('input');
  inpPrioridad.className = 'inp-gestion inp-sector';
  inpPrioridad.value = t.prioridad || '';
  inpPrioridad.placeholder = '—';
  inpPrioridad.addEventListener('change', () =>
    guardarCampo(t.id, 'prioridad', inpPrioridad.value.trim())
  );
  fila.appendChild(celda(inpPrioridad));

  // Observación: se muestra COMPLETA (con saltos de línea); clic abre la ficha.
  const divObs = document.createElement('div');
  if (t.observacion) {
    divObs.textContent = t.observacion;
  } else {
    divObs.innerHTML = '<span class="obs-vacia">Clic para escribir observación...</span>';
  }
  const tdObs = celda(divObs, 'celda-obs');
  tdObs.addEventListener('click', () => abrirFicha(t.id));
  fila.appendChild(tdObs);

  const chipBandeja = document.createElement('span');
  chipBandeja.className = `chip-bandeja ${t.presente_en_bandeja ? 'si' : 'no'}`;
  chipBandeja.textContent = t.presente_en_bandeja ? 'Sí' : 'No';
  fila.appendChild(celda(chipBandeja));

  return fila;
}

function pintarTramites() {
  const filtrados = tramites.filter((t) => pasaFiltro(t) && pasaBusqueda(t, textoBusqueda));
  const visibles = aplicarOrden(filtrados, 'tramites', null);
  contadorTramites.textContent = String(visibles.length);
  cuerpoTramites.replaceChildren(...visibles.slice(0, 800).map(filaBandeja));
}

/* ------------------------- vista histórico ------------------------- */

function anioDe(t) {
  const m = String(t.numero_tramite || '').match(/^(\d{2,4})-/);
  if (!m) return '';
  const n = m[1];
  // Radicados con año de 2 dígitos ("24-...") o con un cero perdido al
  // capturar el dato ("026-..." en vez de "2026-...").
  if (n.length === 2) return `20${n}`;
  if (n.length === 3 && n[0] === '0') return `2${n}`;
  return n;
}

function pintarChipsAnio() {
  const anios = [...new Set(tramites.filter(pasaHistorico).map(anioDe).filter(Boolean))].sort();
  chipsAnio.replaceChildren();
  const crear = (valor, etiqueta) => {
    const b = document.createElement('button');
    b.className = `chip ${anioActivo === valor ? 'activo' : ''}`;
    b.textContent = etiqueta;
    b.addEventListener('click', () => { anioActivo = valor; pintarChipsAnio(); pintarHistorico(); });
    chipsAnio.appendChild(b);
  };
  crear('todos', 'Todos los años');
  anios.forEach((a) => crear(a, a));
}

/**
 * El Histórico replica la hoja anual de la bitácora del usuario: NO es un
 * espejo de la bandeja (eso incluiría hasta los "Por estudiar" o
 * "Devuelto" que solo son estado interno de trabajo). Un trámite entra al
 * Histórico únicamente cuando tiene fecha de realización o de envío —
 * exactamente lo que el usuario anotaba a mano al lograrlo o al enviarlo,
 * con el botón "Agregar trámite" o al cerrarse solo por salir de bandeja.
 */
function pasaHistorico(t) {
  return Boolean(t.fecha_realizacion || t.fecha_envio);
}

/**
 * Orden de Histórico: replica el orden real de la bitácora en Excel.
 * Los trámites YA ENVIADOS van primero, ordenados por fecha de envío (así
 * queda registrado el orden en que se enviaron a revisión). Los que están
 * "en espera" (ya en parte gráfica, con fecha de realización pero SIN
 * fecha de envío todavía) van siempre al final, ordenados entre sí por su
 * fecha de realización. En cuanto un trámite en espera se envía, sube
 * automáticamente al bloque ordenado por fecha de envío.
 */
function ordenHistoricoDefault(a, b) {
  const aEnviado = Boolean(a.fecha_envio);
  const bEnviado = Boolean(b.fecha_envio);
  if (aEnviado !== bEnviado) return aEnviado ? -1 : 1;
  if (aEnviado) {
    const fe = a.fecha_envio.localeCompare(b.fecha_envio);
    if (fe !== 0) return fe;
    return (a.fecha_realizacion || '').localeCompare(b.fecha_realizacion || '');
  }
  return (a.fecha_realizacion || '').localeCompare(b.fecha_realizacion || '');
}

function pintarHistorico() {
  const filtrados = tramites.filter((t) => {
    if (!pasaHistorico(t)) return false;
    if (anioActivo !== 'todos' && anioDe(t) !== anioActivo) return false;
    return pasaBusqueda(t, textoHistorico);
  });
  const visibles = aplicarOrden(filtrados, 'historico', ordenHistoricoDefault);
  contadorHistorico.textContent = String(visibles.length);

  cuerpoHistorico.replaceChildren(
    ...visibles.slice(0, 1000).map((t) => {
      const fila = document.createElement('tr');
      if (t.mi_estado === 'devuelto') fila.classList.add('fila-devuelta');
      const enlace = document.createElement('a');
      enlace.className = 'enlace-radicado';
      enlace.textContent = t.numero_tramite;
      enlace.addEventListener('click', () => abrirFicha(t.id));
      fila.appendChild(celda(enlace));
      const tdTipo = celda(t.tipo, 'celda-tipo');
      tdTipo.title = t.tipo || '';
      fila.appendChild(tdTipo);
      fila.append(
        celda(t.fmi),
        celda(t.fecha_realizacion),
        celda(t.fecha_envio),
        celda(t.estado_seguimiento)
      );
      const obs = celda(t.observacion || '—', 'celda-obs');
      obs.addEventListener('click', () => abrirFicha(t.id));
      fila.appendChild(obs);
      const ana = celda(t.analisis || '—', 'celda-obs');
      ana.addEventListener('click', () => abrirFicha(t.id));
      fila.appendChild(ana);
      return fila;
    })
  );
}

/* ------------------------- vista seguimientos ------------------------- */

function pintarChipsCategoria() {
  const categorias = [...new Set(seguimientos.map((s) => s.categoria).filter(Boolean))];
  chipsCategoria.replaceChildren();
  const crear = (valor, etiqueta) => {
    const b = document.createElement('button');
    b.className = `chip ${categoriaActiva === valor ? 'activo' : ''}`;
    b.textContent = etiqueta;
    b.addEventListener('click', () => { categoriaActiva = valor; pintarChipsCategoria(); pintarPos(); });
    chipsCategoria.appendChild(b);
  };
  crear('todas', 'Todas');
  categorias.forEach((c) => crear(c, c.length > 26 ? c.slice(0, 26) + '…' : c));
}

function pintarPos() {
  const filtrados = seguimientos.filter((s) => {
    if (categoriaActiva !== 'todas' && s.categoria !== categoriaActiva) return false;
    if (textoPos && !String(s.radicado).toLowerCase().includes(textoPos)) return false;
    return true;
  });
  const visibles = aplicarOrden(filtrados, 'pos', null);
  contadorPos.textContent = String(visibles.length);
  cuerpoPos.replaceChildren(
    ...visibles.slice(0, 1000).map((s) => {
      const fila = document.createElement('tr');
      fila.append(celda(s.categoria), celda(s.radicado), celda(s.detalle || '—', 'celda-obs'));
      return fila;
    })
  );
}

/* ------------------------- vista estadísticas ------------------------- */

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
let anioEstadisticas = String(new Date().getFullYear());

/**
 * A diferencia del Histórico (que agrupa por el año del número de
 * radicado, para separar por hoja de bitácora), las estadísticas agrupan
 * por la fecha de envío real: es lo que responde "cuántos mandé este
 * mes", sin importar de qué año sea el radicado.
 *
 * Solo se cuentan fechas ya normalizadas a AAAA-MM-DD. Una fecha de envío
 * con un formato que el importador no pudo reconocer NO se descarta en
 * silencio: pintarEstadisticas() la señala aparte para que se note el
 * dato raro en vez de faltar un trámite sin explicación.
 */
const PATRON_FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

function anioEnvioDe(t) {
  return PATRON_FECHA_ISO.test(t.fecha_envio || '') ? t.fecha_envio.slice(0, 4) : null;
}

function mesEnvioDe(t) {
  if (!PATRON_FECHA_ISO.test(t.fecha_envio || '')) return null;
  const n = parseInt(t.fecha_envio.slice(5, 7), 10);
  return n >= 1 && n <= 12 ? n - 1 : null;
}

function pintarChipsAnioEstadisticas() {
  const enviados = tramites.filter((t) => t.fecha_envio);
  const anios = [...new Set(enviados.map(anioEnvioDe).filter(Boolean))].sort();
  if (anios.length > 0 && !anios.includes(anioEstadisticas)) {
    anioEstadisticas = anios[anios.length - 1];
  }
  chipsAnioEstadisticas.replaceChildren();
  const crear = (valor, etiqueta) => {
    const b = document.createElement('button');
    b.className = `chip ${anioEstadisticas === valor ? 'activo' : ''}`;
    b.textContent = etiqueta;
    b.addEventListener('click', () => { anioEstadisticas = valor; pintarChipsAnioEstadisticas(); pintarEstadisticas(); });
    chipsAnioEstadisticas.appendChild(b);
  };
  anios.forEach((a) => crear(a, a));
}

let mesSeleccionadoEstadisticas = null;

function pintarEstadisticas() {
  const conFechaEnvio = tramites.filter((t) => t.fecha_envio);
  const enviados = conFechaEnvio.filter((t) => anioEnvioDe(t) !== null);
  const noReconocidos = conFechaEnvio.length - enviados.length;
  const delAnio = enviados.filter((t) => anioEnvioDe(t) === anioEstadisticas);

  document.getElementById('m-enviados-anio').textContent = String(delAnio.length);
  document.getElementById('m-enviados-total').textContent = String(enviados.length);

  const avisoEl = document.getElementById('estadisticas-aviso');
  if (noReconocidos > 0) {
    avisoEl.textContent =
      `${noReconocidos} trámite(s) tienen fecha de envío pero en un formato que no se pudo interpretar ` +
      `(no están contados arriba). Abra su ficha y vuelva a escribir la fecha de envío para corregirlo.`;
    avisoEl.classList.remove('oculto');
  } else {
    avisoEl.classList.add('oculto');
  }

  // El conteo general (tarjetas y acumulado) siempre suma todo junto; el
  // desglose jurídica/normal solo se calcula para el mes que se abre con
  // el gráfico circular, no para el total del año.
  const porMes = Array.from({ length: 12 }, () => []);
  for (const t of delAnio) {
    const mes = mesEnvioDe(t);
    if (mes !== null) porMes[mes].push(t);
  }

  let acumulado = 0;
  cuerpoEstadisticas.replaceChildren(
    ...porMes.map((lista, i) => {
      acumulado += lista.length;
      const fila = document.createElement('tr');
      fila.className = 'fila-mes';
      if (mesSeleccionadoEstadisticas === i) fila.classList.add('fila-mes-activa');
      fila.append(celda(MESES[i]), celda(lista.length), celda(acumulado));
      fila.addEventListener('click', () => mostrarDetalleMes(i, lista));
      return fila;
    })
  );

  // Si el mes que estaba abierto sigue teniendo datos, se refresca (p. ej.
  // tras sincronizar); si ya no tiene ninguno, se cierra el panel para no
  // dejar un detalle desactualizado en pantalla.
  if (mesSeleccionadoEstadisticas !== null) {
    const lista = porMes[mesSeleccionadoEstadisticas];
    if (lista.length > 0) mostrarDetalleMes(mesSeleccionadoEstadisticas, lista, { repintarFilas: false });
    else cerrarDetalleMes();
  }
}

/** Gráfico circular jurídica/normal de un mes puntual (clic en su fila). */
const SVG_NS = 'http://www.w3.org/2000/svg';
const DONUT_RADIO = 48;
const DONUT_GROSOR = 22;
const DONUT_PERIMETRO = 2 * Math.PI * DONUT_RADIO;
// Hueco entre segmentos: los deja legibles como dos piezas separadas en vez
// de un solo anillo con un cambio de color (también ayuda a quien no
// distingue bien los dos colores).
const DONUT_SEPARACION = 4;

function arcoDonut(color, largo, desde) {
  const arco = document.createElementNS(SVG_NS, 'circle');
  arco.setAttribute('cx', '60');
  arco.setAttribute('cy', '60');
  arco.setAttribute('r', String(DONUT_RADIO));
  arco.setAttribute('fill', 'none');
  arco.setAttribute('stroke', color);
  arco.setAttribute('stroke-width', String(DONUT_GROSOR));
  // Punta recta, no redondeada: en una porción chica (p. ej. 3%) las puntas
  // redondeadas agregan medio grosor a cada lado y la hacen ver bastante más
  // grande de lo que es. El tamaño del arco tiene que decir la verdad.
  arco.setAttribute('stroke-linecap', 'butt');
  arco.setAttribute('stroke-dasharray', `${largo} ${DONUT_PERIMETRO - largo}`);
  arco.setAttribute('stroke-dashoffset', String(-desde));
  return arco;
}

function pintarDonut(normal, juridica) {
  const svg = document.getElementById('grafico-donut');
  const total = normal + juridica;
  svg.replaceChildren();

  if (total === 0) {
    svg.appendChild(arcoDonut('var(--donut-vacio)', DONUT_PERIMETRO, 0));
    return;
  }

  const largoNormal = (normal / total) * DONUT_PERIMETRO;
  const largoJuridica = (juridica / total) * DONUT_PERIMETRO;
  // Con una sola categoría presente el anillo va entero, sin hueco.
  const sep = normal > 0 && juridica > 0 ? DONUT_SEPARACION : 0;

  if (normal > 0) {
    svg.appendChild(arcoDonut('var(--serie-normal)', Math.max(largoNormal - sep, 2), 0));
  }
  if (juridica > 0) {
    svg.appendChild(
      arcoDonut('var(--serie-juridica)', Math.max(largoJuridica - sep, 2), largoNormal)
    );
  }
}

function mostrarDetalleMes(mesIndex, lista, { repintarFilas = true } = {}) {
  mesSeleccionadoEstadisticas = mesIndex;

  const juridica = lista.filter(esRevisionJuridica).length;
  const normal = lista.length - juridica;
  const total = lista.length;
  const porcentaje = (n) => (total > 0 ? `${Math.round((n / total) * 100)}%` : '—');

  document.getElementById('mes-juridica-nombre').textContent = MESES[mesIndex];
  document.getElementById('donut-total').textContent = String(total);
  document.getElementById('conteo-normal').textContent = String(normal);
  document.getElementById('conteo-juridica').textContent = String(juridica);
  document.getElementById('pct-normal').textContent = porcentaje(normal);
  document.getElementById('pct-juridica').textContent = porcentaje(juridica);

  pintarDonut(normal, juridica);

  document.getElementById('panel-mes-juridica').classList.remove('oculto');

  if (repintarFilas) {
    document.querySelectorAll('#tabla-estadisticas tbody tr').forEach((tr, i) => {
      tr.classList.toggle('fila-mes-activa', i === mesIndex);
    });
  }
}

function cerrarDetalleMes() {
  mesSeleccionadoEstadisticas = null;
  document.getElementById('panel-mes-juridica').classList.add('oculto');
}

document.getElementById('cerrar-mes-juridica').addEventListener('click', cerrarDetalleMes);

/* ------------------------- ficha del trámite ------------------------- */

const modalFicha = document.getElementById('modal-ficha');
const fichaEstado = document.getElementById('ficha-estado');
let fichaTramiteId = null;
let fichaEstadoOriginal = null;
let fichaFechaRealizacionOriginal = '';
let fichaFechaEnvioOriginal = '';

for (const [valor, etiqueta] of ESTADOS) {
  const opcion = document.createElement('option');
  opcion.value = valor;
  opcion.textContent = etiqueta;
  fichaEstado.appendChild(opcion);
}

function abrirFicha(tramiteId) {
  const t = tramites.find((x) => x.id === tramiteId);
  if (!t) return;
  fichaTramiteId = tramiteId;

  document.getElementById('ficha-titulo').textContent = `Trámite ${t.numero_tramite}`;
  document.getElementById('ficha-acta-estado').textContent = '';

  const extra = extraDe(t);
  // "..." al final = el propio aplicativo (no nuestro sistema) ya recorta
  // este texto en su tabla resumen; el valor completo solo existe en el
  // detalle del trámite dentro de edis.
  const observacionRecortada = /\.{3}\s*$/.test(String(extra.observaciones || '').trim());
  const datos = [
    ['Trámite', t.tipo],
    ['NPN', extra.npn],
    ['Estado en el aplicativo', t.estado],
    ['Fecha asignación', t.fecha],
    ['Días', extra.dias],
    ['En bandeja', t.presente_en_bandeja ? 'Sí' : 'No'],
    [
      observacionRecortada ? 'Vista previa del aplicativo (recortada por edis)' : 'Observación del sistema',
      extra.observaciones,
    ],
  ].filter(([, v]) => v);

  const cont = document.getElementById('ficha-datos');
  cont.replaceChildren();
  for (const [etiqueta, valor] of datos) {
    const e = document.createElement('span');
    e.className = 'dato-etiqueta';
    e.textContent = etiqueta;
    const v = document.createElement('span');
    v.className = 'dato-valor';
    v.textContent = valor;
    cont.append(e, v);
  }

  fichaEstadoOriginal = t.mi_estado || 'por_estudiar';
  fichaEstado.value = fichaEstadoOriginal;
  document.getElementById('ficha-estado-seguimiento').value = t.estado_seguimiento || '';
  document.getElementById('ficha-prioridad').value = t.prioridad || '';
  document.getElementById('ficha-sector').value = sectorDe(t);
  document.getElementById('ficha-fmi').value = t.fmi || '';
  fichaFechaRealizacionOriginal = t.fecha_realizacion || '';
  fichaFechaEnvioOriginal = t.fecha_envio || '';
  document.getElementById('ficha-fecha-realizacion').value = fichaFechaRealizacionOriginal;
  document.getElementById('ficha-fecha-envio').value = fichaFechaEnvioOriginal;
  document.getElementById('ficha-observacion').value = t.observacion || '';
  document.getElementById('ficha-analisis').value = t.analisis || '';

  modalFicha.classList.remove('oculto');
}

document.getElementById('ficha-cancelar').addEventListener('click', () => {
  modalFicha.classList.add('oculto');
});

document.getElementById('ficha-acta').addEventListener('click', async () => {
  if (fichaTramiteId === null) return;
  const boton = document.getElementById('ficha-acta');
  const aviso = document.getElementById('ficha-acta-estado');
  boton.disabled = true;
  // Los datos de contacto se consultan en edis al momento, así que puede
  // tardar unos segundos: sin este aviso parece que el botón no hizo nada.
  aviso.textContent = 'Generando el acta y buscando los datos del interesado en edis...';
  try {
    const r = await window.bandejaApi.generarActa(fichaTramiteId);
    if (!r.ok) {
      aviso.textContent = `No se pudo generar: ${r.error}`;
      return;
    }
    if (r.faltantes.length === 0) {
      aviso.textContent = 'Acta generada y abierta en Word.';
    } else {
      const motivo = r.motivoSinDatos ? ` (${r.motivoSinDatos})` : '';
      aviso.textContent = `Acta generada. Complete a mano: ${r.faltantes.join(', ')}${motivo}.`;
    }
  } finally {
    boton.disabled = false;
  }
});

/* ------------------------- consultar NPN de una lista ------------------------- */

const modalNpn = document.getElementById('modal-npn');
const npnEstado = document.getElementById('npn-estado');
const npnTexto = document.getElementById('npn-radicados');

/** Admite uno por línea, o varios separados por coma, punto y coma o espacios. */
const radicadosDe = (texto) =>
  texto.split(/[\s,;]+/).map((r) => r.trim()).filter(Boolean);

function refrescarConteoNpn() {
  const n = new Set(radicadosDe(npnTexto.value)).size;
  document.getElementById('npn-conteo').textContent =
    n === 0 ? 'Pegue aquí su lista de radicados.' : `${n} radicado(s) distintos en la lista.`;
}

npnTexto.addEventListener('input', refrescarConteoNpn);

document.getElementById('btn-npn-menu').addEventListener('click', () => {
  npnEstado.textContent = '';
  refrescarConteoNpn();
  modalNpn.classList.remove('oculto');
});

document.getElementById('npn-cancelar').addEventListener('click', () => {
  modalNpn.classList.add('oculto');
});

document.getElementById('npn-consultar').addEventListener('click', async () => {
  const boton = document.getElementById('npn-consultar');
  const radicados = radicadosDe(npnTexto.value);
  if (radicados.length === 0) {
    npnEstado.textContent = 'Pegue al menos un radicado.';
    return;
  }

  boton.disabled = true;
  npnEstado.textContent = 'Preparando...';
  try {
    const r = await window.bandejaApi.consultarNpn({ radicados });
    if (!r.ok) {
      npnEstado.textContent = `No se pudo consultar: ${r.error}`;
      return;
    }
    const partes = [`${r.conNpn} de ${r.total} radicado(s) con NPN.`];
    if (r.sinNpn.length > 0) {
      // Van igual en el Excel con el motivo, para no tener que cotejar a mano
      // contra la lista original cuál se cayó.
      partes.push(`Sin NPN (van en el Excel con el motivo): ${r.sinNpn.join(', ')}.`);
    }
    if (r.foto) {
      partes.push(`Se guardó una foto de lo que vio el robot en: ${r.foto}`);
    }
    npnEstado.textContent = partes.join(' ');
    mostrarEstado('exito', `NPN: ${partes.join(' ')} Archivo: ${r.ruta}`);
  } finally {
    boton.disabled = false;
  }
});

/* ------------------------- informe de actividades ------------------------- */

const modalInforme = document.getElementById('modal-informe');
const informeEstado = document.getElementById('informe-estado');
const INFORME_CLAVE = 'informe-actividades';

document.getElementById('btn-informe-menu').addEventListener('click', () => {
  let guardado = {};
  try {
    guardado = JSON.parse(localStorage.getItem(INFORME_CLAVE) || '{}');
  } catch {
    guardado = {};
  }
  const hoy = new Date();
  const mesActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
  document.getElementById('informe-nombre').value = guardado.nombre || '';
  document.getElementById('informe-cedula').value = guardado.cedula || '';
  // Por defecto, el año en curso hasta el mes actual (informe de fin de año).
  document.getElementById('informe-desde').value = `${hoy.getFullYear()}-01`;
  document.getElementById('informe-hasta').value = mesActual;
  informeEstado.textContent = '';
  informeEstado.style.color = '';
  modalInforme.classList.remove('oculto');
  document.getElementById(guardado.nombre ? 'informe-desde' : 'informe-nombre').focus();
});

document.getElementById('informe-cancelar').addEventListener('click', () => {
  modalInforme.classList.add('oculto');
});

document.getElementById('informe-generar').addEventListener('click', async () => {
  const boton = document.getElementById('informe-generar');
  const nombre = document.getElementById('informe-nombre').value.trim();
  const cedula = document.getElementById('informe-cedula').value.trim();
  const desde = document.getElementById('informe-desde').value;
  const hasta = document.getElementById('informe-hasta').value;
  informeEstado.style.color = 'var(--color-error)';
  if (!nombre) {
    informeEstado.textContent = 'Escriba a nombre de quién sale el informe.';
    document.getElementById('informe-nombre').focus();
    return;
  }
  if (!desde || !hasta || desde > hasta) {
    informeEstado.textContent = 'Revise el periodo: el mes inicial debe ser anterior o igual al final.';
    return;
  }
  try {
    localStorage.setItem(INFORME_CLAVE, JSON.stringify({ nombre, cedula }));
  } catch {
    // no crítico
  }

  boton.disabled = true;
  informeEstado.style.color = '';
  informeEstado.textContent = 'Generando el informe...';
  try {
    const r = await window.bandejaApi.informeActividades({
      nombre,
      cedula,
      desde,
      hasta,
      noProcede: radicadosDe(document.getElementById('informe-no-procede').value),
      observaciones: document.getElementById('informe-observaciones').value,
    });
    if (!r.ok) {
      informeEstado.style.color = 'var(--color-error)';
      informeEstado.textContent = `No se pudo generar: ${r.error}`;
      return;
    }
    const partes = [
      `Informe generado: ${r.tramitados} tramitado(s), ${r.noProcede} no procede, ${r.enBandeja} en bandeja.`,
    ];
    if (r.noProcedeSinUbicar.length > 0) {
      informeEstado.style.color = 'var(--color-error)';
      partes.push(
        `Estos radicados no aparecen enviados en el periodo y no se contaron: ${r.noProcedeSinUbicar.join(', ')}.`
      );
    }
    informeEstado.textContent = partes.join(' ');
    mostrarEstado('exito', `${partes[0]} Archivo: ${r.ruta}`);
  } finally {
    boton.disabled = false;
  }
});

/* ------------------------- predios creados en segunda ------------------------- */

const modalPredios = document.getElementById('modal-predios');
const prediosEstado = document.getElementById('predios-estado');

const prediosResultados = document.getElementById('predios-resultados');
const prediosAreas = document.getElementById('predios-areas');

/**
 * Relación NPN → área pegada por el usuario (dos columnas de Excel, o
 * separadas por espacio, coma o punto y coma). El área se normaliza a punto
 * decimal: "585.048,90" y "585048,9" quedan "585048.90".
 */
function leerRelacionAreas(texto) {
  const areas = {};
  const malas = [];
  const repetidas = [];
  for (const linea of texto.split(/\r?\n/)) {
    const limpia = linea.replace(/[‐-―−]/g, '-').trim();
    if (!limpia) continue;
    const m = limpia.match(/(\d{2}-\d{2}-\d{2}-\d{2}-\d{4}-\d{4}-\d-\d{2}-\d{2}-\d{4})[\s;,:|]+([\d.,]+)\s*(m2|m²)?$/i);
    if (!m) {
      malas.push(limpia.slice(0, 40));
      continue;
    }
    let t = m[2];
    if (/^\d{1,3}[.,]\d{3}$/.test(t)) {
      malas.push(`${m[2]} es ambiguo (¿miles o decimales?)`);
      continue;
    }
    const coma = t.lastIndexOf(',');
    const punto = t.lastIndexOf('.');
    if (coma >= 0 && punto >= 0) {
      t = coma > punto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    } else if (coma >= 0) {
      t = /^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
    } else if (/^\d{1,3}(\.\d{3}){2,}$/.test(t)) {
      t = t.replace(/\./g, '');
    }
    const n = parseFloat(t);
    if (!(n > 0)) {
      malas.push(limpia.slice(0, 40));
      continue;
    }
    if (areas[m[1]]) repetidas.push(m[1]);
    areas[m[1]] = n.toFixed(2);
  }
  return { areas, malas, repetidas };
}

function refrescarConteoAreas() {
  const { areas, malas, repetidas } = leerRelacionAreas(prediosAreas.value);
  const n = Object.keys(areas).length;
  const partes = [];
  if (n > 0) partes.push(`${n} área(s) leídas.`);
  if (repetidas.length > 0) partes.push(`Repetidos (vale el último): ${repetidas.join(', ')}.`);
  if (malas.length > 0) partes.push(`No se entendieron: ${malas.join(' | ')}.`);
  const el = document.getElementById('predios-areas-conteo');
  el.textContent = partes.join(' ');
  el.style.color = malas.length > 0 ? 'var(--color-error)' : '';
}
prediosAreas.addEventListener('input', refrescarConteoAreas);

function pintarResultadosZonas(tramites) {
  prediosResultados.replaceChildren();
  const fila = (clase, ...partes) => {
    const li = document.createElement('li');
    if (clase) li.className = clase;
    for (const [texto, cls] of partes) {
      const span = document.createElement('span');
      span.textContent = texto;
      if (cls) span.className = cls;
      li.appendChild(span);
    }
    prediosResultados.appendChild(li);
  };
  for (const t of tramites) {
    fila('pr-tramite', [`Trámite ${t.radicado}`]);
    if (t.error) fila('', ['✗', 'pr-error'], [t.error, 'pr-error']);
    // Los errores primero: son los que hay que revisar a mano.
    const orden = [...t.resultados].sort((a, b) => Number(a.ok) - Number(b.ok));
    for (const r of orden) {
      fila(
        '',
        [r.ok ? '✓' : '✗', r.ok ? 'pr-ok' : 'pr-error'],
        [r.npn, 'pr-npn'],
        [r.ok ? `zonas aplicadas (${r.mensaje})` : `tiene error: ${r.mensaje}`, r.ok ? '' : 'pr-error']
      );
    }
  }
}

document.getElementById('predios-zonas').addEventListener('click', async () => {
  const boton = document.getElementById('predios-zonas');
  const radicados = radicadosDe(document.getElementById('predios-radicados').value);
  if (radicados.length === 0) {
    prediosEstado.textContent = 'Escriba al menos un radicado.';
    return;
  }
  const relacion = leerRelacionAreas(prediosAreas.value);
  if (relacion.malas.length > 0) {
    prediosEstado.textContent = `Corrija la relación de áreas antes de seguir: ${relacion.malas.join(' | ')}.`;
    prediosEstado.style.color = 'var(--color-error)';
    return;
  }
  boton.disabled = true;
  prediosResultados.replaceChildren();
  prediosEstado.style.color = '';
  prediosEstado.textContent = 'Abriendo edis...';
  try {
    const r = await window.bandejaApi.zonasPredios({
      radicados,
      incluirMatriz: document.getElementById('predios-incluir-matriz').checked,
      areas: relacion.areas,
    });
    if (!r.ok) {
      prediosEstado.textContent = `No se pudo aplicar zonas: ${r.error}`;
      return;
    }
    pintarResultadosZonas(r.tramites);
    const malos = r.tramites.flatMap((t) => t.resultados.filter((x) => !x.ok).map((x) => `${x.npn}: ${x.mensaje}`));
    const tramitesMalos = r.tramites.filter((t) => t.error).map((t) => `${t.radicado}: ${t.error}`);
    const resumen =
      `Zonas aplicadas en ${r.aplicados} predio(s)` +
      (r.conError > 0 ? `, ${r.conError} con error.` : '.') +
      (tramitesMalos.length > 0 ? ` Trámites sin procesar: ${tramitesMalos.join(' | ')}.` : '') +
      (r.areasSinUsar && r.areasSinUsar.length > 0
        ? ` NPN de la relación que no están en esos trámites: ${r.areasSinUsar.join(', ')}.`
        : '');
    const hayErrores =
      malos.length > 0 || tramitesMalos.length > 0 || (r.areasSinUsar || []).length > 0;
    prediosEstado.textContent = resumen;
    prediosEstado.style.color = hayErrores ? 'var(--color-error)' : '';
    mostrarEstado(
      hayErrores ? 'error' : 'exito',
      malos.length > 0 ? `${resumen} Revise: ${malos.join(' | ')}` : resumen
    );
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('btn-predios-menu').addEventListener('click', () => {
  prediosEstado.textContent = '';
  prediosEstado.style.color = '';
  prediosResultados.replaceChildren();
  refrescarConteoAreas();
  modalPredios.classList.remove('oculto');
  document.getElementById('predios-radicados').focus();
});

document.getElementById('predios-cancelar').addEventListener('click', () => {
  modalPredios.classList.add('oculto');
});

document.getElementById('predios-extraer').addEventListener('click', async () => {
  const boton = document.getElementById('predios-extraer');
  const radicados = radicadosDe(document.getElementById('predios-radicados').value);
  if (radicados.length === 0) {
    prediosEstado.textContent = 'Escriba al menos un radicado.';
    return;
  }
  boton.disabled = true;
  prediosEstado.textContent = 'Abriendo edis...';
  try {
    const r = await window.bandejaApi.extraerPredios({ radicados });
    if (!r.ok) {
      prediosEstado.textContent = `No se pudo extraer: ${r.error}`;
      return;
    }
    const partes = [`${r.predios} predio(s) de ${r.total} trámite(s).`];
    if (r.sinPredios.length > 0) {
      partes.push(`Sin predios (van en el Excel con el motivo): ${r.sinPredios.join(', ')}.`);
    }
    prediosEstado.textContent = partes.join(' ');
    mostrarEstado(r.sinPredios.length > 0 ? 'progreso' : 'exito', `${partes.join(' ')} Archivo: ${r.ruta}`);
  } finally {
    boton.disabled = false;
  }
});

/* ------------------------- actas de visita en bloque ------------------------- */

const modalActas = document.getElementById('modal-actas');
const actasEstado = document.getElementById('actas-estado');
const campoRadicados = document.getElementById('actas-campo-radicados');

/** Radio elegido ahora mismo en el modal. */
const modoActas = () =>
  document.querySelector('input[name="actas-modo"]:checked').value;

function refrescarModoActas() {
  campoRadicados.classList.toggle('oculto', modoActas() !== 'radicados');
}

for (const radio of document.querySelectorAll('input[name="actas-modo"]')) {
  radio.addEventListener('change', refrescarModoActas);
}

function abrirModalActas() {
  const cuantas = document.getElementById('m-visita').textContent;
  document.getElementById('actas-conteo-visitas').textContent =
    cuantas === '—' ? 'Según la bandeja actual' : `${cuantas} trámite(s) en la bandeja`;
  actasEstado.textContent = '';
  refrescarModoActas();
  // El desplegable de Acciones se cierra solo al hacer clic en una opción
  // (ver configurarMenu), así que aquí no hay que cerrarlo a mano.
  modalActas.classList.remove('oculto');
}

document.getElementById('btn-actas-lote').addEventListener('click', abrirModalActas);
document.getElementById('btn-actas-menu').addEventListener('click', abrirModalActas);
document.getElementById('actas-cancelar').addEventListener('click', () => {
  modalActas.classList.add('oculto');
});

document.getElementById('actas-generar').addEventListener('click', async () => {
  const boton = document.getElementById('actas-generar');
  const modo = modoActas();

  // Se admite un radicado por línea, o varios separados por coma o espacios:
  // así se puede pegar tal cual desde el Excel o desde un chat.
  const radicados = modo === 'radicados'
    ? document.getElementById('actas-radicados').value
        .split(/[\s,;]+/)
        .map((r) => r.trim())
        .filter(Boolean)
    : [];

  if (modo === 'radicados' && radicados.length === 0) {
    actasEstado.textContent = 'Escriba al menos un radicado.';
    return;
  }

  const unido = document.getElementById('actas-unido').checked;

  boton.disabled = true;
  actasEstado.textContent = 'Preparando...';
  try {
    const r = await window.bandejaApi.generarActasLote({ modo, radicados, unido });
    if (!r.ok) {
      actasEstado.textContent = `No se pudo generar: ${r.error}`;
      return;
    }
    if (r.total === 0) {
      actasEstado.textContent = modo === 'radicados'
        ? 'Ninguno de esos radicados está en el sistema. Sincronice la bandeja o revise los números.'
        : 'No hay trámites marcados para visita en la bandeja.';
      return;
    }

    const hechas = r.generadas.length + r.incompletas.length;
    const partes = [
      r.archivoUnico
        ? `${hechas} acta(s) en un solo Word, una por hoja.`
        : `${hechas} de ${r.total} acta(s) generada(s).`,
    ];
    if (r.incompletas.length > 0) {
      partes.push(`${r.incompletas.length} quedaron con datos por llenar a mano (${r.incompletas[0].motivo || 'sin datos en edis'}).`);
    }
    if (r.fallidas.length > 0) {
      partes.push(`${r.fallidas.length} fallaron: ${r.fallidas.map((f) => f.radicado).join(', ')}.`);
    }
    if (r.noEncontrados.length > 0) {
      partes.push(`No están en el sistema: ${r.noEncontrados.join(', ')}.`);
    }
    actasEstado.textContent = partes.join(' ');
    mostrarEstado('exito',
      `Actas de visita: ${partes.join(' ')} ${r.archivoUnico ? `Archivo: ${r.archivoUnico}` : `Carpeta: ${r.carpeta}`}`);
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('ficha-eliminar').addEventListener('click', async () => {
  if (fichaTramiteId === null) return;
  const r = await window.bandejaApi.eliminarManual(fichaTramiteId);
  if (r.ok) {
    modalFicha.classList.add('oculto');
    mostrarEstado('exito', 'Trámite eliminado.');
    await refrescarTodo();
  } else if (!r.cancelado) {
    mostrarEstado('error', `No se pudo eliminar: ${r.error}`);
  }
});

document.getElementById('ficha-guardar').addEventListener('click', async () => {
  if (fichaTramiteId === null) return;
  const campos = {
    estado_seguimiento: document.getElementById('ficha-estado-seguimiento').value.trim(),
    prioridad: document.getElementById('ficha-prioridad').value.trim(),
    sector: document.getElementById('ficha-sector').value.trim(),
    fmi: document.getElementById('ficha-fmi').value.trim(),
    observacion: document.getElementById('ficha-observacion').value.trim(),
    analisis: document.getElementById('ficha-analisis').value.trim(),
  };
  // Solo se envía "mi_estado" si el usuario lo cambió a mano en el
  // desplegable. Si lo deja igual, el sistema puede aplicar sus reglas
  // automáticas (observación => Estudiado, VISITA => Visita) sobre lo
  // recién guardado; si el usuario ya eligió un estado, se respeta tal cual.
  if (fichaEstado.value !== fichaEstadoOriginal) {
    campos.mi_estado = fichaEstado.value;
  }
  // Las fechas SOLO se envían si el usuario realmente las tocó: guardar la
  // ficha sin cambiar nada más no debe escribir "" en estos campos (eso
  // rompería el respaldo automático al enviar, que solo completa la fecha
  // cuando el campo está vacío de verdad, no con cadena vacía) ni, mucho
  // menos, hacer que el trámite aparezca solo en Histórico.
  const fechaRealizacionValor = document.getElementById('ficha-fecha-realizacion').value;
  const fechaEnvioValor = document.getElementById('ficha-fecha-envio').value;
  // Se guarda NULL (no "") cuando queda vacío, para que el respaldo
  // automático de marcarEnviados (COALESCE) siga funcionando si más
  // adelante el trámite se envía.
  if (fechaRealizacionValor !== fichaFechaRealizacionOriginal) {
    campos.fecha_realizacion = fechaRealizacionValor || null;
  }
  if (fechaEnvioValor !== fichaFechaEnvioOriginal) {
    campos.fecha_envio = fechaEnvioValor || null;
  }
  const r = await window.bandejaApi.gestionActualizar(fichaTramiteId, campos);
  if (!r.ok) {
    mostrarEstado('error', `No se pudo guardar: ${r.error}`);
    return;
  }
  modalFicha.classList.add('oculto');
  await Promise.all([cargarTramites(), cargarResumen()]);
});

/* ------------------------- carga de datos ------------------------- */

async function cargarTramites() {
  tramites = await window.bandejaApi.gestionListar();
  pintarTramites();
  pintarChipsAnio();
  pintarHistorico();
  pintarChipsAnioEstadisticas();
  pintarEstadisticas();
}

async function cargarResumen() {
  const r = await window.bandejaApi.gestionResumen();
  document.getElementById('m-bandeja').textContent = r.en_bandeja ?? 0;
  document.getElementById('m-estudiar').textContent = r.por_estudiar ?? 0;
  document.getElementById('m-visita').textContent = r.visita ?? 0;
  document.getElementById('m-devueltos').textContent = r.devueltos ?? 0;
}

async function cargarLogs() {
  const logs = await window.bandejaApi.listarLogs({ limite: 15 });
  cuerpoLogs.replaceChildren();
  for (const log of logs) {
    const errores = log.errores ? JSON.parse(log.errores) : [];
    const fila = document.createElement('tr');
    const chip = document.createElement('span');
    chip.className = `chip ${log.estado}`;
    chip.textContent = log.estado;
    fila.append(
      celda(log.fecha_inicio),
      celda(log.duracion_ms != null ? `${(log.duracion_ms / 1000).toFixed(1)} s` : null),
      celda(log.registros_leidos),
      celda(log.registros_nuevos),
      celda(log.registros_actualizados),
      celda(log.registros_sin_cambios),
      celda(chip),
      celda(errores.length > 0 ? errores.map((e) => e.mensaje).join(' | ') : '—')
    );
    cuerpoLogs.appendChild(fila);
  }
}

async function cargarSeguimientos() {
  seguimientos = await window.bandejaApi.posListar();
  pintarChipsCategoria();
  pintarPos();
}

async function refrescarTodo() {
  await Promise.all([
    cargarTramites(),
    cargarResumen(),
    cargarLogs(),
    cargarSeguimientos(),
  ]);
}

/* ------------------------- navegación y filtros ------------------------- */

document.querySelector('.vistas').addEventListener('click', (e) => {
  const boton = e.target.closest('button.vista');
  if (!boton) return;
  document.querySelectorAll('.vista').forEach((v) => v.classList.remove('activo'));
  boton.classList.add('activo');
  const vista = boton.dataset.vista;
  document.getElementById('vista-bandeja').classList.toggle('oculto', vista !== 'bandeja');
  document.getElementById('vista-historico').classList.toggle('oculto', vista !== 'historico');
  document.getElementById('vista-seguimientos').classList.toggle('oculto', vista !== 'seguimientos');
  document.getElementById('vista-estadisticas').classList.toggle('oculto', vista !== 'estadisticas');
});

activarOrdenable('tabla-tramites', 'tramites', pintarTramites);
activarOrdenable('tabla-historico', 'historico', pintarHistorico);
activarOrdenable('tabla-pos', 'pos', pintarPos);

chips.addEventListener('click', (e) => {
  const boton = e.target.closest('button.chip');
  if (!boton) return;
  chips.querySelectorAll('.chip').forEach((c) => c.classList.remove('activo'));
  boton.classList.add('activo');
  filtroActivo = boton.dataset.filtro;
  pintarTramites();
});

buscador.addEventListener('input', () => {
  textoBusqueda = buscador.value.trim().toLowerCase();
  pintarTramites();
});

buscadorHistorico.addEventListener('input', () => {
  textoHistorico = buscadorHistorico.value.trim().toLowerCase();
  pintarHistorico();
});

buscadorPos.addEventListener('input', () => {
  textoPos = buscadorPos.value.trim().toLowerCase();
  pintarPos();
});

/* ------------------------- acciones ------------------------- */

btnSincronizar.addEventListener('click', async () => {
  btnSincronizar.disabled = true;
  btnSincronizar.classList.add('girando');
  mostrarEstado('progreso', 'Iniciando sincronización...');
  try {
    const respuesta = await window.bandejaApi.sincronizar();
    if (respuesta.ok) {
      const r = respuesta.resumen;
      const devueltosTexto = r.devueltos > 0 ? ` ${r.devueltos} devuelto(s).` : '';
      mostrarEstado(
        r.estado === 'exitoso' ? 'exito' : 'progreso',
        `Sincronización ${r.estado}: ${r.leidos} leídos, ${r.nuevos} nuevos, ` +
        `${r.actualizados} actualizados (${(r.duracionMs / 1000).toFixed(1)} s).${devueltosTexto} ` +
        (r.mensajeNuevos || '')
      );
    } else {
      mostrarEstado('error', `Error: ${respuesta.error}`);
    }
  } catch (error) {
    mostrarEstado('error', `Error inesperado: ${error.message}`);
  } finally {
    btnSincronizar.disabled = false;
    btnSincronizar.classList.remove('girando');
    await refrescarTodo();
  }
});

btnExportar.addEventListener('click', async () => {
  btnExportar.disabled = true;
  mostrarEstado('progreso', 'Generando archivo Excel...');
  try {
    const respuesta = await window.bandejaApi.exportarExcel();
    mostrarEstado(respuesta.ok ? 'exito' : 'error',
      respuesta.ok ? `Excel generado: ${respuesta.ruta}` : `Error al exportar: ${respuesta.error}`);
  } finally {
    btnExportar.disabled = false;
  }
});

btnImportar.addEventListener('click', async () => {
  btnImportar.disabled = true;
  mostrarEstado('progreso', 'Seleccione el archivo Excel a importar...');
  try {
    const respuesta = await window.bandejaApi.importarBitacora();
    if (respuesta.ok) {
      const r = respuesta.resumen;
      const hojas = Object.entries(r.hojas)
        .map(([hoja, res]) => `${hoja}: ${res.importadas ?? 0}`)
        .join(', ');
      const reglas = respuesta.reglas
        ? ` Estados aplicados: ${respuesta.reglas.aVisita} a Visita, ${respuesta.reglas.aEstudiado} a Estudiado.`
        : '';
      // Hojas que son listas de predios por visitar (radicado + sector +
      // observación, sin fechas): se avisa aparte para que quede claro por qué
      // esos trámites quedaron en Visita sin decirlo fila por fila.
      const listas = Object.entries(r.hojas)
        .filter(([, res]) => res.esListaDeVisitas)
        .map(([hoja]) => hoja);
      const visitas = listas.length > 0
        ? ` Se tomó como lista de visitas: ${listas.join(', ')} (${r.marcadosVisita || 0} trámites marcados para visita).`
        : '';
      mostrarEstado('exito',
        `Importación completada (${r.tramitesCreados} trámites nuevos, ` +
        `${r.gestionesCompletadas} fichas completadas). Filas por hoja: ${hojas}.${visitas}${reglas}`);
    } else if (respuesta.cancelado) {
      mostrarEstado('progreso', 'Importación cancelada.');
    } else {
      mostrarEstado('error', `Error al importar: ${respuesta.error}`);
    }
  } finally {
    btnImportar.disabled = false;
    await refrescarTodo();
  }
});

document.getElementById('btn-exportar-visitas').addEventListener('click', async () => {
  mostrarEstado('progreso', 'Generando Excel de visitas...');
  const r = await window.bandejaApi.exportarVisitas();
  mostrarEstado(r.ok ? 'exito' : 'error',
    r.ok ? `Excel de visitas generado: ${r.ruta}` : `Error: ${r.error}`);
});

document.getElementById('btn-restablecer').addEventListener('click', async () => {
  const r = await window.bandejaApi.restablecerSistema();
  if (r.ok) {
    mostrarEstado('exito', 'Sistema restablecido a cero. Puede importar un Excel o sincronizar para empezar.');
    await refrescarTodo();
  } else if (!r.cancelado) {
    mostrarEstado('error', `No se pudo restablecer: ${r.error}`);
  }
});

/* ------------------------- agregar trámite al histórico ------------------------- */

const modalAgregar = document.getElementById('modal-agregar');
const agregarEstado = document.getElementById('agregar-estado');

document.getElementById('btn-agregar-historico').addEventListener('click', () => {
  document.getElementById('agregar-radicado').value = '';
  document.getElementById('agregar-tramite').value = '';
  // ORIP Montería: casi todos los FMI empiezan con este prefijo, solo falta
  // completar el número. Se deja listo para que el usuario siga escribiendo.
  document.getElementById('agregar-fmi').value = '140-';
  document.getElementById('agregar-fecha-realizacion').value = new Date().toISOString().slice(0, 10);
  document.getElementById('agregar-estado-seguimiento').value = 'EN ESPERA';
  document.getElementById('agregar-observacion').value = 'PARTE GRAFICA';
  agregarEstado.textContent = '';
  modalAgregar.classList.remove('oculto');
  document.getElementById('agregar-radicado').focus();
});

document.getElementById('agregar-cancelar').addEventListener('click', () => {
  modalAgregar.classList.add('oculto');
});

document.getElementById('agregar-guardar').addEventListener('click', async () => {
  const datos = {
    radicado: document.getElementById('agregar-radicado').value.trim(),
    tramite: document.getElementById('agregar-tramite').value.trim(),
    fmi: document.getElementById('agregar-fmi').value.trim(),
    fecha_realizacion: document.getElementById('agregar-fecha-realizacion').value,
    estado_seguimiento: document.getElementById('agregar-estado-seguimiento').value.trim(),
    observacion: document.getElementById('agregar-observacion').value.trim(),
  };
  if (!datos.radicado) {
    agregarEstado.textContent = 'Escriba el número de radicado.';
    return;
  }
  const r = await window.bandejaApi.agregarHistorico(datos);
  if (!r.ok) {
    agregarEstado.textContent = `Error: ${r.error}`;
    return;
  }
  modalAgregar.classList.add('oculto');
  mostrarEstado('exito', `Trámite ${datos.radicado} agregado al histórico.`);
  await cargarTramites();
});

/* ------------------------- agregar varios (masivo) ------------------------- */

const modalLote = document.getElementById('modal-agregar-lote');
const loteEstado = document.getElementById('lote-estado');
const loteTexto = document.getElementById('lote-radicados');
const loteObsPreset = document.getElementById('lote-observacion-preset');
const loteObsLibre = document.getElementById('lote-observacion');

/** Admite uno por línea, o varios separados por coma, punto y coma o espacios. */
const radicadosDeLote = (texto) =>
  texto.split(/[\s,;]+/).map((r) => r.trim()).filter(Boolean);

function refrescarConteoLote() {
  const n = new Set(radicadosDeLote(loteTexto.value)).size;
  document.getElementById('lote-conteo').textContent =
    n === 0 ? 'Pegue aquí los radicados.' : `${n} radicado(s) distintos en la lista.`;
}

/** La observación puede ser una de las rápidas o una escrita a mano. */
function observacionDelLote() {
  return loteObsPreset.value === '__otra__'
    ? loteObsLibre.value.trim()
    : loteObsPreset.value;
}

loteTexto.addEventListener('input', refrescarConteoLote);
loteObsPreset.addEventListener('change', () => {
  loteObsLibre.classList.toggle('oculto', loteObsPreset.value !== '__otra__');
  if (loteObsPreset.value === '__otra__') loteObsLibre.focus();
});

document.getElementById('btn-agregar-lote').addEventListener('click', () => {
  loteTexto.value = '';
  document.getElementById('lote-tramite').value = '';
  loteObsPreset.value = 'PARTE GRAFICA';
  loteObsLibre.value = '';
  loteObsLibre.classList.add('oculto');
  document.getElementById('lote-estado-seguimiento').value = 'EN ESPERA';
  document.getElementById('lote-fecha-realizacion').value = new Date().toISOString().slice(0, 10);
  loteEstado.textContent = '';
  refrescarConteoLote();
  modalLote.classList.remove('oculto');
  loteTexto.focus();
});

document.getElementById('lote-cancelar').addEventListener('click', () => {
  modalLote.classList.add('oculto');
});

document.getElementById('lote-guardar').addEventListener('click', async () => {
  const boton = document.getElementById('lote-guardar');
  const radicados = radicadosDeLote(loteTexto.value);
  if (radicados.length === 0) {
    loteEstado.textContent = 'Pegue al menos un radicado.';
    return;
  }

  const comunes = {
    tramite: document.getElementById('lote-tramite').value.trim(),
    observacion: observacionDelLote(),
    estado_seguimiento: document.getElementById('lote-estado-seguimiento').value.trim(),
    fecha_realizacion: document.getElementById('lote-fecha-realizacion').value,
  };

  boton.disabled = true;
  loteEstado.textContent = 'Agregando...';
  try {
    const r = await window.bandejaApi.agregarHistoricoLote({ radicados, comunes });
    if (!r.ok) {
      loteEstado.textContent = `Error: ${r.error}`;
      return;
    }
    const partes = [];
    if (r.creados.length > 0) partes.push(`${r.creados.length} nuevo(s)`);
    if (r.completados.length > 0) partes.push(`${r.completados.length} ya existían (se completaron)`);
    if (r.fallidos.length > 0) partes.push(`${r.fallidos.length} con error: ${r.fallidos.map((f) => f.radicado).join(', ')}`);
    modalLote.classList.add('oculto');
    mostrarEstado('exito', `${r.total} radicado(s): ${partes.join(', ')}.`);
    await cargarTramites();
  } finally {
    boton.disabled = false;
  }
});

/* ------------------------- migrar datos entre trámites ------------------------- */

const modalMigrar = document.getElementById('modal-migrar');
const migrarEstado = document.getElementById('migrar-estado');

/**
 * Los "Datos adicionales" (fuente administrativa, fecha de tenencia, etc.) son
 * casi siempre los mismos entre trámites, así que se guardan y se recargan
 * para no tener que escribirlos cada vez. Los radicados NO se guardan.
 */
// Solo se recuerda lo que se repite entre trámites: la escritura y las
// constantes del propietario. Lo que cambia en cada trámite NO se recuerda,
// porque se lee del radicado origen y un valor viejo guardado sobrescribía el
// correcto sin que se notara (matrículas y direcciones de otro trámite).
const MIGRAR_CAMPOS_RECORDADOS = [
  'migrar-tipo-predio',
  'migrar-tipo-doc',
  'migrar-porcentaje',
  'migrar-fecha-tenencia',
  'migrar-sexo',
  'migrar-tipo-fuente',
  'migrar-num-fuente',
  'migrar-fecha-fuente',
  'migrar-ente',
  'migrar-fecha-insc',
  'migrar-fecha-vigencia',
];

// Propios de cada trámite: se vacían al abrir la ventana para que siempre
// manden los datos leídos del origen.
const MIGRAR_CAMPOS_POR_TRAMITE = [
  'migrar-destino-eco',
  'migrar-mat-circulo',
  'migrar-mat-numero',
  'migrar-direccion',
  'migrar-tipo-dir',
  'migrar-nombre',
  'migrar-documento',
];
const MIGRAR_CLAVE = 'migrar-datos-adicionales';

/**
 * Escritura que hoy se repite en todos los trámites. Vienen puestos de fábrica
 * para no escribirlos cada vez; los campos siguen siendo editables y lo que se
 * escriba manda sobre esto.
 */
const MIGRAR_VALORES_FIJOS = {
  'migrar-fecha-tenencia': '06/10/2022',
  'migrar-tipo-fuente': 'Escritura Publica',
  'migrar-num-fuente': '2943',
  'migrar-fecha-fuente': '09/09/2022',
  'migrar-ente': 'Notaria Segunda De Monteria',
  'migrar-fecha-insc': '10/09/2026',
  'migrar-fecha-vigencia': '01/01/2027',
};

function cargarDatosMigracion() {
  let guardado = {};
  try {
    guardado = JSON.parse(localStorage.getItem(MIGRAR_CLAVE) || '{}');
  } catch {
    guardado = {};
  }
  for (const id of MIGRAR_CAMPOS_RECORDADOS) {
    const campo = document.getElementById(id);
    if (!campo) continue;
    const valor = guardado[id] || MIGRAR_VALORES_FIJOS[id] || '';
    if (valor) campo.value = valor;
  }
  for (const id of MIGRAR_CAMPOS_POR_TRAMITE) {
    const campo = document.getElementById(id);
    if (campo) campo.value = '';
  }
}

function guardarDatosMigracion() {
  const datos = {};
  for (const id of MIGRAR_CAMPOS_RECORDADOS) {
    const campo = document.getElementById(id);
    if (campo && campo.value.trim()) datos[id] = campo.value.trim();
  }
  try {
    localStorage.setItem(MIGRAR_CLAVE, JSON.stringify(datos));
  } catch {
    // Sin almacenamiento disponible: no es crítico.
  }
}

/* --- Mutación de tercera: valores que da el usuario, sin trámite origen --- */

const TERCERA_CLAVE = 'migrar-tercera';
const TERCERA_VALORES_FIJOS = {
  'ter-destino-eco': 'Habitacional',
  'ter-tipo-predio': 'Predio.Privado',
  'ter-unidad': 'A',
  'ter-tipo-cons': 'Residencial',
  'ter-uso': 'Residencial.Vivienda_Hasta_3_Pisos',
  'ter-pisos': '2',
  'ter-area': '204.27',
  'ter-anio': '2025',
  'ter-conservacion': 'Intermedio',
  'ter-clase': 'Casa',
  'ter-tipologia': 'Tipo 4',
  'ter-codigo': '2432022',
  'ter-tipo-fuente': 'Escritura_Publica',
  'ter-num-fuente': '291',
  'ter-fecha-fuente': '25/02/2026',
  'ter-ente': 'NOTARIA PRIMERA DE MONTERIA',
  'ter-fecha-insc': '08/10/2026',
  'ter-fecha-vigencia': '01/01/2027',
  'ter-resultado-visita': 'Exitoso',
  'ter-tipo-doc-visita': 'Cedula_Ciudadania',
  'ter-modelo-texto': 'Mutación de Tercera',
  'ter-corte': 'Que la Resolución 1149 de 2021',
  'ter-considerando': [
    'Que la Resolución 1040 de 2023 del Instituto Geográfico Agustín Codazzi (IGAC), en el artículo 4.5.1 numeral 3, señala que las mutaciones de tercera clase son aquellas que se refieren a los cambios que ocurren en los predios por nuevas construcciones o edificaciones, demoliciones y modificaciones de las condiciones y características constructivas. Así mismo, se incluyen los cambios que se presenten respecto del uso de la unidad de construcción y destino económico del predio.',
    'Que el(la) señor(a) ANDRES FELIPE MOLANO RODRIGUEZ, identificado(a) con CC. 80.018.815, quien actúa como representante legal de la sociedad CONSTRUARK SOLUCIONES S.A.S, identificada con NIT. 900505833, en su condición de propietario del folio de matrícula No. {MATRICULA} vinculado al número predial No. {NPN}, inscrito en la base de datos catastral, presentó ante la Oficina adscrita a la secretaria de Planeación del municipio de Montería, una solicitud de incorporación o modificación del elemento constructivo, soportada en los siguientes documentos aportados: Solicitud, cedula de ciudadanía, certificado de tradición de la matrícula inmobiliaria {MATRICULA}, cámara de comercio, escritura publica No. 291 del 25/02/2026 de la notaría primera de Monteria y plano arquitectónico.',
    'Que en atención a la solicitud presentada se realizó la verificación de la documentación aportada y visita técnica realizada el día 08 de octubre del 2026, se concluye que se procede a incorporar el elemento constructivo al predio con referencia catastral No. {NPN}, para un total de área de 204.27 metros cuadrados.',
    'Que, revisados los antecedentes catastrales del municipio de Montería, verificada la documentación aportada por el(la) solicitante, se procede la validación correspondiente en los términos del artículo 2.2.2.2.6. del Decreto 1170 de 2015, modificado por el Decreto 148 de 2020, se pudo establecer que para el predio con referencia catastral predial {NPN} procede la mutación de tercera clase, por incorporar o modificar las unidades y su correspondiente inscripción en el catastro, conforme lo indica el artículo 4.5.1 numeral 3 de la Resolución 1040 de 2023, en concordancia del artículo 2.2.2.2.2 literal C del 1170 de 2015, modificado por el Decreto 148 de 2020.',
  ].join('\n\n'),
  'ter-articulos': [
    'ARTICULO SEGUNDO: La inscripción ordenada en el artículo anterior se realizará de conformidad con lo dispuesto en el capítulo 6, artículos 4.6.1 y subsiguientes de la Resolución 1040 de 2023 expedida por el IGAC.',
    'ARTÍCULO TERCERO: la notificación de la presente resolución se realizará conforme lo dispuesto en el inciso 3 del artículo 4.8.2 de la Resolución 1040 de 2023, del Instituto Geográfico Agustín Codazzi.',
    'ARTÍCULO CUARTO: Contra la presente resolución procede el recurso de reposición ante el secretario de Planeación, y el recurso de apelación se podrá interponer directamente o como subsidiario al de reposición ante el superior inmediato, dentro de los diez (10) días siguientes a la notificación, de conformidad a los artículos 76 y 77 de la Ley 1437 de 2011 y lo dispuesto en artículo 4.8.4 de la Resolución 1040 de 2023. Cuando sea rechazado el recurso de apelación procede el recurso de queja de conformidad con lo establecido en el artículo 74 y siguientes de la Ley 1437 de 2011. Recursos que se concederán en efecto suspensivo',
    'ARTÍCULO QUINTO: Los avalúos inscritos con posterioridad al primero (1°) de enero tendrán vigencia fiscal para el año siguiente, ajustados con el índice que determine el Gobierno Nacional, de conformidad con lo dispuesto en el artículo 4.7.13 de la Resolución 1040 de 2023 expedida por el Instituto Geográfico Agustín Codazzi – IGAC.',
    'ARTÍCULO SEXTO: REMITIR copia del acto administrativo, cuando quede en firme, a la Dirección de Rentas del municipio de Montería para la actualización de la información para fines fiscales y tributarios.',
    'COMUNÍQUESE Y CÚMPLASE',
  ].join('\n\n'),
};
const TERCERA_CAMPOS = [
  ...Object.keys(TERCERA_VALORES_FIJOS),
  'ter-fecha-visita',
  'ter-nombre1',
  'ter-apellido1',
  'ter-doc-visita',
];

const valorTer = (id) => document.getElementById(id).value.trim();

function hoyDdMmAaaa() {
  const d = new Date();
  const dos = (n) => String(n).padStart(2, '0');
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function cargarDatosTercera() {
  let guardado = {};
  try {
    guardado = JSON.parse(localStorage.getItem(TERCERA_CLAVE) || '{}');
  } catch {
    guardado = {};
  }
  for (const id of TERCERA_CAMPOS) {
    document.getElementById(id).value = guardado[id] || TERCERA_VALORES_FIJOS[id] || '';
  }
  if (!valorTer('ter-fecha-visita')) {
    document.getElementById('ter-fecha-visita').value = hoyDdMmAaaa();
  }
  document.getElementById('ter-subir-fotos').checked = guardado['ter-subir-fotos'] !== false;
  document.getElementById('ter-motivada-activa').checked = guardado['ter-motivada-activa'] !== false;
  document.getElementById('ter-radicado').value = '';
}

async function pintarFotosTercera() {
  const lista = document.getElementById('ter-fotos-lista');
  const r = await window.bandejaApi.fotosTerceraListar();
  lista.replaceChildren();
  if (!r || !r.ok) {
    lista.textContent = `No se pudo leer la carpeta de fotos${r && r.error ? `: ${r.error}` : ''}.`;
    return;
  }
  if (r.fotos.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'La carpeta está vacía: ponga ahí los JPG con el título como nombre.';
    lista.appendChild(li);
    return;
  }
  for (const foto of r.fotos) {
    const li = document.createElement('li');
    li.textContent = foto.valido
      ? foto.titulo
      : `${foto.archivo} — nombre de más de 10 letras, acórtelo`;
    if (!foto.valido) li.className = 'ter-foto-mala';
    lista.appendChild(li);
  }
}

document.getElementById('ter-abrir-fotos').addEventListener('click', async () => {
  const r = await window.bandejaApi.fotosTerceraAbrir();
  if (r && !r.ok) migrarEstado.textContent = `No se pudo abrir la carpeta: ${r.error}`;
});
document.getElementById('ter-refrescar-fotos').addEventListener('click', pintarFotosTercera);

function guardarDatosTercera() {
  const datos = {};
  for (const id of TERCERA_CAMPOS) {
    if (valorTer(id)) datos[id] = valorTer(id);
  }
  datos['ter-subir-fotos'] = document.getElementById('ter-subir-fotos').checked;
  datos['ter-motivada-activa'] = document.getElementById('ter-motivada-activa').checked;
  try {
    localStorage.setItem(TERCERA_CLAVE, JSON.stringify(datos));
  } catch {
    // Sin almacenamiento disponible: no es crítico.
  }
}

const migrarTipo = document.getElementById('migrar-tipo');

function mostrarSeccionMigracion() {
  const tercera = migrarTipo.value === 'tercera';
  document.getElementById('migrar-seccion-tercera').classList.toggle('oculto', !tercera);
  document.getElementById('migrar-seccion-quinta').classList.toggle('oculto', tercera);
  document.getElementById('migrar-ejecutar').textContent = tercera
    ? 'Llenar trámite de tercera'
    : 'Migrar datos';
  try {
    localStorage.setItem('migrar-tipo', migrarTipo.value);
  } catch {
    // no crítico
  }
}

migrarTipo.addEventListener('change', () => {
  migrarEstado.textContent = '';
  mostrarSeccionMigracion();
});

document.getElementById('btn-migrar-menu').addEventListener('click', () => {
  migrarEstado.textContent = '';
  cargarDatosMigracion();
  cargarDatosTercera();
  try {
    migrarTipo.value = localStorage.getItem('migrar-tipo') || 'quinta';
  } catch {
    migrarTipo.value = 'quinta';
  }
  mostrarSeccionMigracion();
  modalMigrar.classList.remove('oculto');
  pintarFotosTercera().catch(() => {});
});

async function ejecutarTercera(boton) {
  const radicado = valorTer('ter-radicado');
  if (!radicado) {
    migrarEstado.textContent = 'Escriba el radicado del trámite de tercera.';
    return;
  }
  const tercera = {
    destino: valorTer('ter-destino-eco'),
    tipoPredio: valorTer('ter-tipo-predio'),
    construccion: {
      unidad: valorTer('ter-unidad'),
      tipo: valorTer('ter-tipo-cons'),
      uso: valorTer('ter-uso'),
      pisos: valorTer('ter-pisos'),
      area: valorTer('ter-area'),
      anio: valorTer('ter-anio'),
      conservacion: valorTer('ter-conservacion'),
      clase: valorTer('ter-clase'),
      tipologia: valorTer('ter-tipologia'),
      codigo: valorTer('ter-codigo'),
    },
    fuente: {
      tipoFuente: valorTer('ter-tipo-fuente'),
      numeroFuente: valorTer('ter-num-fuente'),
      fechaFuente: valorTer('ter-fecha-fuente'),
      enteEmisor: valorTer('ter-ente'),
      fechaInscripcion: valorTer('ter-fecha-insc'),
      fechaVigencia: valorTer('ter-fecha-vigencia'),
    },
    visita: {
      resultado: valorTer('ter-resultado-visita'),
      fecha: valorTer('ter-fecha-visita'),
      nombre1: valorTer('ter-nombre1'),
      apellido1: valorTer('ter-apellido1'),
      tipoDocumento: valorTer('ter-tipo-doc-visita'),
      documento: valorTer('ter-doc-visita'),
    },
    subirFotos: document.getElementById('ter-subir-fotos').checked,
    modeloTexto: valorTer('ter-modelo-texto'),
    motivada: {
      activa: document.getElementById('ter-motivada-activa').checked,
      corte: valorTer('ter-corte'),
      considerando: valorTer('ter-considerando'),
      articulos: valorTer('ter-articulos'),
    },
  };
  guardarDatosTercera();

  boton.disabled = true;
  migrarEstado.textContent = 'Abriendo edis...';
  try {
    const r = await window.bandejaApi.migrarTramite({ tipo: 'tercera', destino: radicado, tercera });
    if (!r.ok) {
      migrarEstado.textContent = `Error: ${r.error}`;
      return;
    }
    migrarEstado.textContent = r.mensaje;
    mostrarEstado(r.avisos && r.avisos.length > 0 ? 'progreso' : 'exito', r.mensaje);
  } finally {
    boton.disabled = false;
  }
}

document.getElementById('migrar-cancelar').addEventListener('click', () => {
  modalMigrar.classList.add('oculto');
});

document.getElementById('migrar-ejecutar').addEventListener('click', async () => {
  const boton = document.getElementById('migrar-ejecutar');
  if (migrarTipo.value === 'tercera') {
    await ejecutarTercera(boton);
    return;
  }
  const origen = document.getElementById('migrar-origen').value.trim();
  const destino = document.getElementById('migrar-destino').value.trim();

  if (!origen || !destino) {
    migrarEstado.textContent = 'Escriba el radicado origen y el destino.';
    return;
  }
  if (origen === destino) {
    migrarEstado.textContent = 'El origen y el destino no pueden ser el mismo.';
    return;
  }

  const extras = {
    destino: document.getElementById('migrar-destino-eco').value.trim(),
    matriculaCirculo: document.getElementById('migrar-mat-circulo').value.trim(),
    matriculaNumero: document.getElementById('migrar-mat-numero').value.trim(),
    tipoPredio: document.getElementById('migrar-tipo-predio').value.trim(),
    direccion: document.getElementById('migrar-direccion').value.trim(),
    tipoDireccion: document.getElementById('migrar-tipo-dir').value.trim(),
    nombre: document.getElementById('migrar-nombre').value.trim(),
    tipoDocumento: document.getElementById('migrar-tipo-doc').value.trim(),
    documento: document.getElementById('migrar-documento').value.trim(),
    porcentaje: document.getElementById('migrar-porcentaje').value.trim(),
    fechaTenencia: document.getElementById('migrar-fecha-tenencia').value.trim(),
    sexo: document.getElementById('migrar-sexo').value.trim(),
    tipoFuente: document.getElementById('migrar-tipo-fuente').value.trim(),
    numeroFuente: document.getElementById('migrar-num-fuente').value.trim(),
    fechaFuente: document.getElementById('migrar-fecha-fuente').value.trim(),
    enteEmisor: document.getElementById('migrar-ente').value.trim(),
    fechaInscripcion: document.getElementById('migrar-fecha-insc').value.trim(),
    fechaVigencia: document.getElementById('migrar-fecha-vigencia').value.trim(),
  };

  guardarDatosMigracion();

  boton.disabled = true;
  migrarEstado.textContent = 'Abriendo edis...';
  try {
    const r = await window.bandejaApi.migrarTramite({ origen, destino, extras });
    if (!r.ok) {
      migrarEstado.textContent = `Error: ${r.error}`;
      return;
    }
    migrarEstado.textContent = r.mensaje;
    mostrarEstado('exito', r.mensaje);
  } finally {
    boton.disabled = false;
  }
});

/* ------------------------- mi perfil ------------------------- */

const modalPerfil = document.getElementById('modal-perfil');
const perfilAccesoEstado = document.getElementById('perfil-acceso-estado');

async function abrirPerfil() {
  const estado = await window.bandejaApi.credencialesEstado();
  perfilAccesoEstado.textContent = estado.guardadas
    ? 'Acceso guardado: el robot inicia sesión solo cuando la sesión vence.'
    : (estado.disponible
        ? 'Sin acceso guardado: cuando la sesión venza tendrá que iniciar sesión a mano.'
        : 'El cifrado del sistema no está disponible.');
  const info = await window.bandejaApi.appVersion();
  document.getElementById('perfil-version').textContent =
    info.version + (info.instalada ? '' : ' (modo desarrollo)');
  document.getElementById('perfil-actualizacion-estado').textContent = '';

  await cargarLogs();
  modalPerfil.classList.remove('oculto');
}

btnPerfil.addEventListener('click', abrirPerfil);

document.getElementById('btn-buscar-actualizacion').addEventListener('click', async () => {
  const boton = document.getElementById('btn-buscar-actualizacion');
  const aviso = document.getElementById('perfil-actualizacion-estado');
  boton.disabled = true;
  aviso.textContent = 'Consultando...';
  try {
    const r = await window.bandejaApi.appBuscarActualizacion();
    aviso.textContent = r.ok ? r.mensaje : r.error;
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('perfil-cerrar').addEventListener('click', () => {
  modalPerfil.classList.add('oculto');
});

/* ------------------------- acceso edis ------------------------- */

const modalAcceso = document.getElementById('modal-acceso');
const accesoUsuario = document.getElementById('acceso-usuario');
const accesoClave = document.getElementById('acceso-clave');
const accesoEstado = document.getElementById('acceso-estado');

document.getElementById('btn-cambiar-acceso').addEventListener('click', async () => {
  const estado = await window.bandejaApi.credencialesEstado();
  accesoEstado.textContent = estado.guardadas
    ? 'Ya hay credenciales guardadas: el robot inicia sesión solo.'
    : (estado.disponible ? '' : 'El cifrado del sistema no está disponible.');
  accesoUsuario.value = '';
  accesoClave.value = '';
  modalAcceso.classList.remove('oculto');
  accesoUsuario.focus();
});

document.getElementById('acceso-cancelar').addEventListener('click', () => {
  modalAcceso.classList.add('oculto');
});

document.getElementById('acceso-borrar').addEventListener('click', async () => {
  await window.bandejaApi.credencialesBorrar();
  accesoEstado.textContent = 'Credenciales borradas.';
  perfilAccesoEstado.textContent = 'Sin acceso guardado: cuando la sesión venza tendrá que iniciar sesión a mano.';
});

document.getElementById('acceso-guardar').addEventListener('click', async () => {
  const usuario = accesoUsuario.value.trim();
  const clave = accesoClave.value;
  if (!usuario || !clave) {
    accesoEstado.textContent = 'Escriba usuario y clave.';
    return;
  }
  const r = await window.bandejaApi.credencialesGuardar(usuario, clave);
  if (r.ok) {
    modalAcceso.classList.add('oculto');
    perfilAccesoEstado.textContent = 'Acceso guardado: el robot inicia sesión solo cuando la sesión vence.';
    mostrarEstado('exito', 'Acceso guardado: el robot iniciará sesión automáticamente de ahora en adelante.');
  } else {
    accesoEstado.textContent = `Error: ${r.error}`;
  }
});

/* ------------------------- menús desplegables -------------------------
 * Controla la apertura/cierre de los desplegables de la barra superior
 * (Acciones y Tema). Los botones internos conservan sus IDs y sus handlers
 * originales sin ninguna modificación. */

const menusDesplegables = [];

function configurarMenu(boton, lista) {
  const cerrar = () => {
    lista.classList.add('oculto');
    boton.setAttribute('aria-expanded', 'false');
  };
  boton.addEventListener('click', (e) => {
    e.stopPropagation();
    const estabaAbierto = !lista.classList.contains('oculto');
    menusDesplegables.forEach((m) => m.cerrar()); // solo un menú abierto a la vez
    if (!estabaAbierto) {
      lista.classList.remove('oculto');
      boton.setAttribute('aria-expanded', 'true');
    }
  });
  // Al elegir una opción se cierra el menú (los handlers de cada botón ya
  // corrieron en su propio listener; este solo cierra el desplegable).
  lista.addEventListener('click', cerrar);
  const api = { cerrar };
  menusDesplegables.push(api);
  return api;
}

configurarMenu(document.getElementById('btn-acciones'), document.getElementById('menu-acciones-lista'));
configurarMenu(document.getElementById('btn-tema'), document.getElementById('menu-tema-lista'));

document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu-acciones')) menusDesplegables.forEach((m) => m.cerrar());
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') menusDesplegables.forEach((m) => m.cerrar());
});

/* ------------------------- selector de tema -------------------------
 * Cambia el tema en tiempo real (data-tema en <html>) y recuerda la
 * preferencia del usuario en localStorage. */

const TEMA_KEY = 'gestor-tema';
const TEMAS_VALIDOS = ['claro', 'oscuro', 'corporativo'];
const itemsTema = Array.from(document.querySelectorAll('.menu-item-tema'));

function aplicarTema(tema) {
  const elegido = TEMAS_VALIDOS.includes(tema) ? tema : 'claro';
  document.documentElement.setAttribute('data-tema', elegido);
  itemsTema.forEach((it) => it.classList.toggle('activo', it.dataset.tema === elegido));
  try {
    localStorage.setItem(TEMA_KEY, elegido);
  } catch {
    // Si localStorage no está disponible, el tema aplica igual en esta sesión.
  }
}

itemsTema.forEach((it) => it.addEventListener('click', () => aplicarTema(it.dataset.tema)));

(function inicializarTema() {
  let guardado = 'claro';
  try {
    guardado = localStorage.getItem(TEMA_KEY) || 'claro';
  } catch {
    guardado = 'claro';
  }
  aplicarTema(guardado);
})();

/* ------------------------- panel lateral (sidebar) -------------------------
 * Solo controla el colapso visual y el cierre de la aplicación. La
 * navegación (Bandeja/Histórico/Seguimientos) y Mi perfil conservan sus
 * clases, IDs y handlers originales sin modificación. */

const SIDEBAR_KEY = 'gestor-sidebar-colapsado';
const sidebar = document.getElementById('sidebar');
const btnColapsar = document.getElementById('btn-colapsar');

function aplicarColapso(colapsado) {
  sidebar.classList.toggle('colapsado', colapsado);
  const etiqueta = colapsado ? 'Expandir menú' : 'Contraer menú';
  btnColapsar.setAttribute('aria-label', etiqueta);
  btnColapsar.title = etiqueta;
  try {
    localStorage.setItem(SIDEBAR_KEY, colapsado ? '1' : '0');
  } catch {
    // Sin localStorage el colapso aplica igual en esta sesión.
  }
}

btnColapsar.addEventListener('click', () =>
  aplicarColapso(!sidebar.classList.contains('colapsado'))
);

(function inicializarSidebar() {
  let colapsado = false;
  try {
    colapsado = localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    colapsado = false;
  }
  aplicarColapso(colapsado);
})();

document.getElementById('btn-cerrar-sesion').addEventListener('click', () => {
  // App de un solo usuario: "Cerrar sesión" cierra la aplicación. Todo el
  // trabajo se guarda al instante, así que no hay estado sin persistir.
  window.close();
});

/* ------------------------- eventos del proceso principal ------------------------- */

window.bandejaApi.onProgreso((datos) => {
  if (datos.evento === 'migracion') {
    if (migrarEstado) migrarEstado.textContent = datos.mensaje;
    mostrarEstado('progreso', datos.mensaje);
  } else if (datos.evento === 'predios') {
    if (prediosEstado) prediosEstado.textContent = datos.mensaje;
    mostrarEstado('progreso', datos.mensaje);
  } else if (datos.evento === 'npn-lote') {
    if (npnEstado) npnEstado.textContent = datos.mensaje;
    mostrarEstado('progreso', datos.mensaje);
  } else if (datos.evento === 'acta-lote') {
    // El avance se muestra dentro del modal, que es donde el usuario está
    // mirando, y también en la barra de estado por si lo cerró.
    if (actasEstado) actasEstado.textContent = datos.mensaje;
    mostrarEstado('progreso', datos.mensaje);
  } else if (datos.evento === 'progreso') {
    mostrarEstado('progreso', datos.mensaje);
  } else if (datos.evento === 'fallo') {
    mostrarEstado('error', `Error: ${datos.mensaje}`);
  } else if (datos.evento === 'finalizado' && datos.resumen) {
    const r = datos.resumen;
    mostrarEstado('exito',
      `Sincronización ${r.estado} (${new Date().toLocaleTimeString()}): ` +
      `${r.leidos} leídos, ${r.nuevos} nuevos. ${r.mensajeNuevos || ''}`);
    // Sin el catch, un fallo al recargar cualquier panel se perdía como
    // promesa rechazada y dejaba tarjetas en "—" sin ninguna explicación.
    refrescarTodo().catch((error) => {
      mostrarEstado('error', `No se pudo refrescar la pantalla: ${error.message}`);
    });
  }
});

refrescarTodo().catch((error) => {
  mostrarEstado('error', `No se pudieron cargar los datos: ${error.message}`);
});
