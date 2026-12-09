'use strict';

const fs = require('fs');
const path = require('path');
const { RUTA_RAIZ } = require('../config/config');

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** Color de las líneas de la tabla dinámica de Excel (estilo claro, azul). */
const AZUL_TABLA = '8EA9DB';

function normalizar(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clase del trámite como en la tabla dinámica del informe:
 * "5-Mutación de Quinta-Predios_Nuevos_ Formales" -> "MUTACION DE QUINTA",
 * "7-Cancelación de predio-Doble_Inscripcion" -> "CANCELACION".
 */
function claseDe(tipo) {
  const partes = String(tipo || '').split('-');
  let clase = normalizar(partes.length > 1 ? partes[1] : partes[0]);
  if (clase.startsWith('CANCELACION')) clase = 'CANCELACION';
  return clase || 'SIN CLASE';
}

/** "15/10/2026" -> "2026-10-15" (o '' si no es una fecha). */
function isoDeFechaBandeja(fecha) {
  const m = String(fecha || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
}

/**
 * Un trámite enviado "no procede" cuando se mandó a jurídica: el mismo
 * criterio que usa la ficha (la palabra jurídica o "no procede" en la
 * observación, el seguimiento o el análisis).
 */
function esNoProcede(t) {
  const texto = normalizar(`${t.observacion || ''} ${t.estado_seguimiento || ''} ${t.analisis || ''}`);
  return texto.includes('JURIDIC') || texto.includes('NO PROCEDE');
}

/**
 * Cifras del informe para el periodo [desde, hasta] (AAAA-MM, inclusive).
 * - Realizados: trámites con fecha de envío en el periodo.
 * - Asignados: trámites con fecha de asignación (bandeja) en el periodo.
 * - Bandeja al cierre: los que siguen hoy en la bandeja.
 */
function calcularInforme(tramites, desde, hasta, noProcedeIndicados = []) {
  const enPeriodo = (iso) => iso && iso.slice(0, 7) >= desde && iso.slice(0, 7) <= hasta;
  // Al salir de la bandeja el trámite queda con observación "OK": la marca de
  // jurídica se pierde, así que el usuario puede indicar a mano cuáles no
  // procedieron.
  const indicados = new Set(noProcedeIndicados);

  const realizados = tramites
    .filter((t) => enPeriodo(String(t.fecha_envio || '').slice(0, 10)))
    .map((t) => ({
      ...t,
      clase: claseDe(t.tipo),
      noProcede: esNoProcede(t) || indicados.has(t.numero_tramite),
    }));
  const vistos = new Set(realizados.map((t) => t.numero_tramite));
  const noProcedeSinUbicar = [...indicados].filter((r) => !vistos.has(r));

  const porClase = new Map();
  for (const t of realizados) {
    const fila = porClase.get(t.clase) || { clase: t.clase, tramitado: 0, noProcede: 0 };
    if (t.noProcede) fila.noProcede++;
    else fila.tramitado++;
    porClase.set(t.clase, fila);
  }
  const tabla = [...porClase.values()].sort((a, b) => a.clase.localeCompare(b.clase, 'es'));

  const meses = [];
  for (let [a, m] = desde.split('-').map(Number); `${a}-${String(m).padStart(2, '0')}` <= hasta; ) {
    meses.push(`${a}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; a++; }
  }
  const porMes = meses.map((mes) => {
    const delMes = realizados.filter((t) => String(t.fecha_envio).slice(0, 7) === mes);
    return {
      mes,
      asignados: tramites.filter((t) => isoDeFechaBandeja(t.fecha).slice(0, 7) === mes).length,
      tramitados: delMes.filter((t) => !t.noProcede).length,
      noProcede: delMes.filter((t) => t.noProcede).length,
    };
  });

  const bandeja = tramites
    .filter((t) => t.presente_en_bandeja)
    .map((t) => ({ ...t, clase: claseDe(t.tipo), asignacion: isoDeFechaBandeja(t.fecha) }))
    .sort((a, b) => (a.asignacion || '9999').localeCompare(b.asignacion || '9999') ||
      String(a.numero_tramite).localeCompare(String(b.numero_tramite), 'es', { numeric: true }));

  return {
    desde,
    hasta,
    tabla,
    porMes,
    bandeja,
    totalTramitado: tabla.reduce((s, f) => s + f.tramitado, 0),
    totalNoProcede: tabla.reduce((s, f) => s + f.noProcede, 0),
    noProcedeSinUbicar,
  };
}

/* ------------------------- piezas de Word (WordprocessingML) ------------------------- */

function esc(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Formato del cuerpo del informe original: Arial 10, negro. */
function rPr({ negrita = false } = {}) {
  return (
    '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' +
    (negrita ? '<w:b/><w:bCs/>' : '') +
    '<w:color w:val="000000"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="es-CO"/></w:rPr>'
  );
}

/**
 * Párrafo. `partes` es texto o una lista de [texto, negrita] para mezclar,
 * como en el informe original (cifras y meses en negrita).
 */
function parrafo(partes, { alinear = 'both', negrita = false } = {}) {
  const lista = Array.isArray(partes) ? partes : [[partes, negrita]];
  const runs = lista
    .filter(([t]) => t !== '' && t != null)
    .map(([t, b]) => `<w:r>${rPr({ negrita: b })}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`)
    .join('');
  return `<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="${alinear}"/>${rPr({ negrita })}</w:pPr>${runs}</w:p>`;
}

const vacio = () => parrafo('');

function celda(texto, { ancho, negrita = false, alinear = 'center', bordes = '' }) {
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${ancho}" w:type="dxa"/>` +
    (bordes ? `<w:tcBorders>${bordes}</w:tcBorders>` : '') +
    '<w:vAlign w:val="center"/></w:tcPr>' +
    `<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="${alinear}"/>${rPr({ negrita })}</w:pPr>` +
    (texto !== '' && texto != null
      ? `<w:r>${rPr({ negrita })}<w:t xml:space="preserve">${esc(texto)}</w:t></w:r>`
      : '') +
    '</w:p></w:tc>'
  );
}

/**
 * Tabla con el aspecto de la tabla dinámica de Excel del informe: encabezado
 * en negrita con línea azul debajo, filas sin bordes y fila de total en
 * negrita con línea azul encima.
 * @param {number[]} anchos en twips (dxa)
 * @param {string[]} encabezado
 * @param {Array<Array<string|number>>} filas
 * @param {Array<string|number>|null} total
 * @param {{alinear?: string[], titulo?: string}} [opciones]
 */
function tabla(anchos, encabezado, filas, total, { alinear = [], titulo = '' } = {}) {
  const linea = (lado) => `<w:${lado} w:val="single" w:sz="8" w:space="0" w:color="${AZUL_TABLA}"/>`;
  const fila = (valores, extra = {}) =>
    // Filas que no se parten entre páginas; el encabezado se repite en cada
    // página cuando la tabla es larga (la bandeja puede tener decenas).
    `<w:tr><w:trPr><w:cantSplit/>${extra.encabezado ? '<w:tblHeader/>' : ''}<w:trHeight w:val="300"/></w:trPr>` +
    valores
      .map((v, i) =>
        celda(v === 0 && extra.ceroVacio ? '' : v, {
          ancho: anchos[i],
          negrita: Boolean(extra.negrita),
          alinear: alinear[i] || 'center',
          bordes: extra.bordes || '',
        })
      )
      .join('') +
    '</w:tr>';

  const ancho = anchos.reduce((s, a) => s + a, 0);
  let xml =
    '<w:tbl><w:tblPr>' +
    `<w:tblW w:w="${ancho}" w:type="dxa"/><w:jc w:val="center"/>` +
    '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>' +
    '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar>' +
    '</w:tblPr><w:tblGrid>' +
    anchos.map((a) => `<w:gridCol w:w="${a}"/>`).join('') +
    '</w:tblGrid>';
  if (titulo) {
    xml += fila([titulo, ...anchos.slice(1).map(() => '')], { negrita: true, encabezado: true });
  }
  xml += fila(encabezado, { negrita: true, bordes: linea('bottom'), encabezado: true });
  for (const f of filas) xml += fila(f, { ceroVacio: true });
  if (total) xml += fila(total, { negrita: true, bordes: linea('top') });
  return `${xml}</w:tbl>`;
}

function nombreMes(mes) {
  const [a, m] = mes.split('-').map(Number);
  return `${MESES[m - 1]} de ${a}`;
}

function textoPeriodo(desde, hasta) {
  if (desde === hasta) return { pre: 'Para el mes de ', periodo: nombreMes(desde) };
  const [ad] = desde.split('-');
  const [ah] = hasta.split('-');
  const ini = MESES[Number(desde.split('-')[1]) - 1];
  const fin = MESES[Number(hasta.split('-')[1]) - 1];
  return {
    pre: 'Durante el periodo comprendido entre ',
    periodo: ad === ah ? `${ini} y ${fin} de ${ah}` : `${ini} de ${ad} y ${fin} de ${ah}`,
  };
}

/** "1003393612" -> "1.003.393.612" (si ya trae puntos se deja). */
function formatoCedula(cedula) {
  const solo = String(cedula || '').replace(/\D/g, '');
  if (!solo || /[.,]/.test(String(cedula))) return String(cedula || '').trim();
  return solo.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Arma el cuerpo del documento (todo lo que va entre el membrete y el pie). */
function cuerpoInforme(d, { nombre, cedula, observaciones = '' }) {
  const total = d.totalTramitado + d.totalNoProcede;
  const { pre, periodo } = textoPeriodo(d.desde, d.hasta);
  const partes = [];

  partes.push(vacio());
  partes.push(parrafo('INFORME DE TRAMITES REALIZADOS Y ASIGNADOS', { alinear: 'center', negrita: true }));
  partes.push(vacio());

  const s = total === 1 ? '' : 's';
  partes.push(
    parrafo(
      d.totalNoProcede > 0
        ? [
            [pre, false],
            [periodo, true],
            [' se estudiaron ', false],
            [String(total), true],
            [` trámite${s}, de los cuales `, false],
            [String(d.totalTramitado), true],
            [' fueron ejecutados y enviados a revisión y ', false],
            [String(d.totalNoProcede), true],
            [' se enviaron a jurídica por no procedencia, como se evidencia en la siguiente tabla:', false],
          ]
        : [
            [pre, false],
            [periodo, true],
            [' se estudiaron, ejecutaron y enviaron a revisión ', false],
            [String(total), true],
            [` trámite${s}, como se evidencia en la siguiente tabla:`, false],
          ]
    )
  );
  partes.push(vacio());
  partes.push(
    tabla(
      [4000, 1550, 1550, 1700],
      ['MUTACION', 'TRAMITADO', 'NO PROCEDE', 'Total general'],
      d.tabla.map((f) => [f.clase, f.tramitado, f.noProcede, f.tramitado + f.noProcede]),
      ['Total general', d.totalTramitado, d.totalNoProcede, total],
      { titulo: 'TIPO DE RADICADO' }
    )
  );
  partes.push(vacio());

  if (d.porMes.length > 1) {
    partes.push(parrafo('A continuación, se relaciona por mes la cantidad de trámites asignados y realizados:'));
    partes.push(vacio());
    const sum = (k) => d.porMes.reduce((s, m) => s + m[k], 0);
    partes.push(
      tabla(
        [2350, 1600, 1650, 1600, 1600],
        ['MES', 'ASIGNADOS', 'TRAMITADOS', 'NO PROCEDE', 'REALIZADOS'],
        d.porMes.map((m) => {
          const nombreM = nombreMes(m.mes);
          return [nombreM[0].toUpperCase() + nombreM.slice(1), m.asignados, m.tramitados, m.noProcede, m.tramitados + m.noProcede];
        }),
        ['Total general', sum('asignados'), sum('tramitados'), sum('noProcede'), sum('tramitados') + sum('noProcede')],
        { alinear: ['left'] }
      )
    );
    partes.push(vacio());
  }

  const n = d.bandeja.length;
  if (n === 0) {
    partes.push(parrafo('Para el cierre del aplicativo no quedaron trámites pendientes en la bandeja de asignaciones.'));
  } else {
    const porClase = new Map();
    for (const t of d.bandeja) porClase.set(t.clase, (porClase.get(t.clase) || 0) + 1);
    const resumen = [...porClase.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
      .map(([c, k]) => `${k} de ${c}`);
    const enumerar = resumen.length > 1 ? `${resumen.slice(0, -1).join(', ')} y ${resumen[resumen.length - 1]}` : resumen[0];
    partes.push(
      parrafo([
        ['Para el cierre del aplicativo quedaron ', false],
        [String(n), true],
        [` trámite${n === 1 ? '' : 's'} en la bandeja de asignaciones (${enumerar}), los cuales se relacionan a continuación con su fecha de asignación:`, false],
      ])
    );
    partes.push(vacio());
    const fecha = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
    partes.push(
      tabla(
        [600, 1400, 4000, 2800],
        ['N°', 'RADICADO', 'CLASE', 'FECHA DE ASIGNACIÓN'],
        d.bandeja.map((t, i) => [i + 1, t.numero_tramite, t.clase, fecha(t.asignacion)]),
        ['', 'Total', '', n],
        { alinear: ['center', 'center', 'left', 'center'] }
      )
    );
  }

  const extra = String(observaciones || '')
    .split(/\r?\n\s*\r?\n|\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const p of extra) {
    partes.push(vacio());
    partes.push(parrafo(p));
  }

  for (let i = 0; i < 6; i++) partes.push(vacio());
  partes.push(parrafo('_____________________________'));
  partes.push(parrafo(String(nombre || '').trim()));
  const cc = formatoCedula(cedula);
  if (cc) partes.push(parrafo(`C.C ${cc}`));

  return partes.join('');
}

class InformeService {
  /**
   * @param {import('../database/repositories/GestionRepository').GestionRepository} gestionRepository
   * @param {object} config
   * @param {import('../utils/logger').Logger} logger
   */
  constructor(gestionRepository, config, logger) {
    this.gestion = gestionRepository;
    this.config = config;
    this.logger = logger;
  }

  get rutaPlantilla() {
    return path.join(RUTA_RAIZ, 'plantillas', 'informe-actividades.docx');
  }

  get carpetaSalida() {
    return path.join(path.dirname(this.config.app.dbPath), 'informes');
  }

  /**
   * @param {{nombre: string, cedula?: string, desde: string, hasta: string, observaciones?: string}} opciones
   * @returns {Promise<{ruta: string, datos: object}>}
   */
  async generar(opciones) {
    const { desde, hasta } = opciones;
    if (!/^\d{4}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}$/.test(hasta) || desde > hasta) {
      throw new Error('El periodo no es válido: el mes inicial debe ser anterior o igual al final.');
    }
    if (!String(opciones.nombre || '').trim()) {
      throw new Error('Escriba a nombre de quién sale el informe.');
    }
    if (!fs.existsSync(this.rutaPlantilla)) {
      throw new Error(`No se encontró la plantilla del informe en ${this.rutaPlantilla}.`);
    }

    const datos = calcularInforme(
      this.gestion.listarConGestion({ limite: 100000 }),
      desde,
      hasta,
      opciones.noProcede || []
    );
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(fs.readFileSync(this.rutaPlantilla));
    const doc = await zip.file('word/document.xml').async('string');
    zip.file('word/document.xml', doc.replace('{{CUERPO}}', cuerpoInforme(datos, opciones)));

    fs.mkdirSync(this.carpetaSalida, { recursive: true });
    const nombreArchivo =
      desde === hasta
        ? `Informe de actividades ${nombreMes(desde)}.docx`
        : `Informe de actividades ${desde} a ${hasta}.docx`;
    const ruta = await this._escribir(zip, path.join(this.carpetaSalida, nombreArchivo));
    this.logger.info(
      `Informe de actividades generado: ${ruta} (${datos.totalTramitado} tramitados, ` +
        `${datos.totalNoProcede} no procede, ${datos.bandeja.length} en bandeja)`
    );
    return { ruta, datos };
  }

  /** Si el Word ya está abierto (Windows lo bloquea), se guarda con otro nombre. */
  async _escribir(zip, rutaPreferida) {
    const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const ext = path.extname(rutaPreferida);
    const base = rutaPreferida.slice(0, -ext.length);
    for (let i = 0; i < 30; i++) {
      const ruta = i === 0 ? rutaPreferida : `${base} (${i + 1})${ext}`;
      try {
        fs.writeFileSync(ruta, buffer);
        return ruta;
      } catch (error) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      }
    }
    throw new Error('No se pudo guardar el informe: cierre el Word abierto e intente de nuevo.');
  }
}

module.exports = { InformeService, calcularInforme, claseDe, cuerpoInforme };
