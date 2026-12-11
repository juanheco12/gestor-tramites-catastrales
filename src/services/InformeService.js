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

/** NPN que la bandeja de edis trae en su columna NPN (guardado en datos_extra). */
function npnDe(t) {
  try {
    return String(JSON.parse(t.datos_extra || '{}').npn || '').trim();
  } catch {
    return '';
  }
}

/**
 * Cifras del informe de cierre: SOLO lo que queda hoy en la bandeja.
 * - porClase: cantidad de trámites pendientes por tipo de trámite.
 */
function calcularInforme(tramites) {
  const bandeja = tramites
    .filter((t) => t.presente_en_bandeja)
    .map((t) => ({ ...t, clase: claseDe(t.tipo), asignacion: isoDeFechaBandeja(t.fecha), npn: npnDe(t) }))
    .sort((a, b) => (a.asignacion || '9999').localeCompare(b.asignacion || '9999') ||
      String(a.numero_tramite).localeCompare(String(b.numero_tramite), 'es', { numeric: true }));

  const contar = (clave) => {
    const mapa = new Map();
    for (const t of bandeja) mapa.set(clave(t), (mapa.get(clave(t)) || 0) + 1);
    return mapa;
  };
  const porClase = [...contar((t) => t.clase).entries()]
    .map(([clase, cantidad]) => ({ clase, cantidad }))
    .sort((a, b) => b.cantidad - a.cantidad || a.clase.localeCompare(b.clase, 'es'));
  return { bandeja, porClase, total: bandeja.length };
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
function rPr({ negrita = false, tamano = 20 } = {}) {
  return (
    '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' +
    (negrita ? '<w:b/><w:bCs/>' : '') +
    `<w:color w:val="000000"/><w:sz w:val="${tamano}"/><w:szCs w:val="${tamano}"/><w:lang w:val="es-CO"/></w:rPr>`
  );
}

/**
 * Párrafo. `partes` es texto o una lista de [texto, negrita] para mezclar,
 * como en el informe original (cifras y meses en negrita).
 */
function parrafo(partes, { alinear = 'both', negrita = false, conSiguiente = false } = {}) {
  const lista = Array.isArray(partes) ? partes : [[partes, negrita]];
  const runs = lista
    .filter(([t]) => t !== '' && t != null)
    .map(([t, b]) => `<w:r>${rPr({ negrita: b })}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`)
    .join('');
  const junto = conSiguiente ? '<w:keepNext/>' : '';
  return `<w:p><w:pPr>${junto}<w:spacing w:after="0"/><w:jc w:val="${alinear}"/>${rPr({ negrita })}</w:pPr>${runs}</w:p>`;
}

const vacio = (conSiguiente = false) => parrafo('', { conSiguiente });

/** Frase que presenta una tabla: no se queda sola al pie de una página. */
const introduccion = (partes) => [parrafo(partes, { conSiguiente: true }), vacio(true)];

function celda(texto, { ancho, negrita = false, alinear = 'center', bordes = '', conSiguiente = false, tamano = 20 }) {
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${ancho}" w:type="dxa"/>` +
    (bordes ? `<w:tcBorders>${bordes}</w:tcBorders>` : '') +
    '<w:vAlign w:val="center"/></w:tcPr>' +
    `<w:p><w:pPr>${conSiguiente ? '<w:keepNext/>' : ''}<w:spacing w:after="0"/><w:jc w:val="${alinear}"/>${rPr({ negrita, tamano })}</w:pPr>` +
    (texto !== '' && texto != null
      ? `<w:r>${rPr({ negrita, tamano })}<w:t xml:space="preserve">${esc(texto)}</w:t></w:r>`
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
function tabla(anchos, encabezado, filas, total, { alinear = [], titulo = '', tamano = 20 } = {}) {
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
          conSiguiente: Boolean(extra.conSiguiente),
          tamano,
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
  filas.forEach((f, i) => {
    xml += fila(f, { ceroVacio: true, conSiguiente: Boolean(total) && i === filas.length - 1 });
  });
  if (total) xml += fila(total, { negrita: true, bordes: linea('top') });
  return `${xml}</w:tbl>`;
}

/** "1003393612" -> "1.003.393.612" (si ya trae puntos se deja). */
function formatoCedula(cedula) {
  const solo = String(cedula || '').replace(/\D/g, '');
  if (!solo || /[.,]/.test(String(cedula))) return String(cedula || '').trim();
  return solo.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function fechaLarga(fecha) {
  return `${fecha.getDate()} de ${MESES[fecha.getMonth()]} de ${fecha.getFullYear()}`;
}

const fechaCorta = (iso) => (iso ? iso.split('-').reverse().join('/') : 'sin fecha');

/** Arma el cuerpo del documento (todo lo que va entre el membrete y el pie). */
function cuerpoInforme(d, { nombre, cedula, observaciones = '', fechaCorte = new Date() }) {
  const n = d.total;
  const partes = [];
  const titulo = (t) => partes.push(parrafo(t, { alinear: 'center', negrita: true }));

  partes.push(vacio());
  titulo('INFORME DE TRÁMITES ASIGNADOS PENDIENTES EN BANDEJA');
  partes.push(vacio());

  if (n === 0) {
    partes.push(
      parrafo([
        ['Para el cierre del aplicativo, con corte al ', false],
        [fechaLarga(fechaCorte), true],
        [', no quedaron trámites pendientes en la bandeja de asignaciones.', false],
      ])
    );
  } else {
    partes.push(
      parrafo([
        ['Para el cierre del aplicativo, con corte al ', false],
        [fechaLarga(fechaCorte), true],
        [', quedaron en la bandeja de asignaciones ', false],
        [String(n), true],
        [` trámite${n === 1 ? '' : 's'} pendiente${n === 1 ? '' : 's'} por ejecutar, los cuales se discriminan por tipo de trámite en la siguiente tabla:`, false],
      ], { conSiguiente: true })
    );
    partes.push(vacio(true));
    partes.push(
      tabla(
        [5200, 1800],
        ['TIPO DE TRÁMITE', 'CANTIDAD'],
        d.porClase.map((c) => [c.clase, c.cantidad]),
        ['Total general', n]
      )
    );
    partes.push(vacio());

    // Lectura de la tabla: qué tipos concentran la bandeja.
    const top = d.porClase.slice(0, Math.min(3, d.porClase.length));
    const pct = (k) => `${Math.round((k / n) * 100)} %`;
    if (d.porClase.length === 1) {
      partes.push(parrafo([['La totalidad de los trámites pendientes corresponde a ', false], [top[0].clase, true], ['.', false]]));
    } else {
      const piezas = [['La mayor parte de los trámites pendientes corresponde a ', false]];
      top.forEach((c, i) => {
        if (i > 0) piezas.push([i === top.length - 1 ? ' y ' : ', ', false]);
        piezas.push([c.clase, true], [` con ${c.cantidad} (${pct(c.cantidad)})`, false]);
      });
      const resto = n - top.reduce((s, c) => s + c.cantidad, 0);
      piezas.push([
        resto > 0
          ? `; los ${resto} restantes se reparten entre los demás tipos de trámite.`
          : '.',
        false,
      ]);
      partes.push(parrafo(piezas));
    }
    partes.push(vacio());

    // Detalle completo.
    partes.push(...introduccion('A continuación, se relacionan los trámites pendientes en la bandeja de asignaciones:'));
    partes.push(
      tabla(
        [450, 1150, 2550, 3200, 1450],
        ['N°', 'RADICADO', 'TIPO DE TRÁMITE', 'NPN', 'FECHA DE ASIGNACIÓN'],
        d.bandeja.map((t, i) => [i + 1, t.numero_tramite, t.clase, t.npn || '—', fechaCorta(t.asignacion)]),
        ['', 'Total', '', '', n],
        { alinear: ['center', 'center', 'left', 'center', 'center'], tamano: 18 }
      )
    );
  }

  const extra = String(observaciones || '')
    .split(/\r?\n/)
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
   * @param {{nombre: string, cedula?: string, observaciones?: string}} opciones
   * @returns {Promise<{ruta: string, datos: object}>}
   */
  async generar(opciones) {
    if (!String(opciones.nombre || '').trim()) {
      throw new Error('Escriba a nombre de quién sale el informe.');
    }
    if (!fs.existsSync(this.rutaPlantilla)) {
      throw new Error(`No se encontró la plantilla del informe en ${this.rutaPlantilla}.`);
    }

    const datos = calcularInforme(this.gestion.listarConGestion({ limite: 100000 }));
    const fechaCorte = opciones.fechaCorte || new Date();
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(fs.readFileSync(this.rutaPlantilla));
    const doc = await zip.file('word/document.xml').async('string');
    zip.file('word/document.xml', doc.replace('{{CUERPO}}', cuerpoInforme(datos, { ...opciones, fechaCorte })));

    fs.mkdirSync(this.carpetaSalida, { recursive: true });
    const sello = `${fechaCorte.getFullYear()}-${String(fechaCorte.getMonth() + 1).padStart(2, '0')}-${String(fechaCorte.getDate()).padStart(2, '0')}`;
    const ruta = await this._escribir(zip, path.join(this.carpetaSalida, `Informe de tramites en bandeja ${sello}.docx`));
    this.logger.info(`Informe de bandeja generado: ${ruta} (${datos.total} trámites)`);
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

module.exports = { InformeService, calcularInforme, claseDe, cuerpoInforme, npnDe };
