'use strict';

const fs = require('fs');
const path = require('path');
const { ipcMain, shell, dialog, app } = require('electron');
const { autoUpdater } = require('electron-updater');
const { npnDe } = require('../services/InformeService');

const CANALES = {
  SINCRONIZAR: 'bandeja:sincronizar',
  LISTAR_TRAMITES: 'bandeja:listar-tramites',
  LISTAR_LOGS: 'bandeja:listar-logs',
  HISTORIAL: 'bandeja:historial-tramite',
  PROGRESO: 'bandeja:progreso',
  EXPORTAR_EXCEL: 'bandeja:exportar-excel',
  GESTION_LISTAR: 'gestion:listar',
  GESTION_RESUMEN: 'gestion:resumen',
  GESTION_ACTUALIZAR: 'gestion:actualizar',
  IMPORTAR_BITACORA: 'gestion:importar-bitacora',
  POS_LISTAR: 'gestion:pos-listar',
  AGREGAR_HISTORICO: 'gestion:agregar-historico',
  AGREGAR_HISTORICO_LOTE: 'gestion:agregar-historico-lote',
  ELIMINAR_MANUAL: 'gestion:eliminar-manual',
  EXPORTAR_VISITAS: 'bandeja:exportar-visitas',
  SISTEMA_RESTABLECER: 'sistema:restablecer',
  CREDENCIALES_GUARDAR: 'credenciales:guardar',
  CREDENCIALES_ESTADO: 'credenciales:estado',
  CREDENCIALES_BORRAR: 'credenciales:borrar',
  APP_VERSION: 'app:version',
  APP_BUSCAR_ACTUALIZACION: 'app:buscar-actualizacion',
  GENERAR_ACTA: 'bandeja:generar-acta',
  GENERAR_ACTAS_LOTE: 'bandeja:generar-actas-lote',
  CONSULTAR_NPN: 'bandeja:consultar-npn',
  MIGRAR_TRAMITE: 'bandeja:migrar-tramite',
  FOTOS_TERCERA_LISTAR: 'bandeja:fotos-tercera-listar',
  FOTOS_TERCERA_ABRIR: 'bandeja:fotos-tercera-abrir',
  EXTRAER_PREDIOS: 'bandeja:extraer-predios',
  ZONAS_PREDIOS: 'bandeja:zonas-predios',
  INFORME_ACTIVIDADES: 'bandeja:informe-actividades',
};

/**
 * Registra los canales IPC que conectan la UI con los servicios.
 * La UI nunca toca Playwright ni SQLite: solo invoca estos canales.
 *
 * @param {ReturnType<import('./contenedor').crearContenedor>} contenedor
 * @param {() => Electron.BrowserWindow|null} obtenerVentana
 */
function registrarIpc(contenedor, obtenerVentana) {
  const {
    syncService,
    tramiteRepository,
    syncLogRepository,
    exportService,
    gestionRepository,
    importService,
    credencialesService,
    actaService,
    database,
    logger,
  } = contenedor;

  const notificar = (evento, datos) => {
    const ventana = obtenerVentana();
    if (ventana && !ventana.isDestroyed()) {
      ventana.webContents.send(CANALES.PROGRESO, { evento, ...datos });
    }
  };

  syncService.on('progreso', (datos) => notificar('progreso', datos));
  syncService.on('finalizado', (datos) => notificar('finalizado', datos));
  syncService.on('fallo', (datos) => notificar('fallo', datos));

  ipcMain.handle(CANALES.SINCRONIZAR, async () => {
    try {
      const resumen = await syncService.sincronizar();

      // Si la bitácora cambió, se abre el Excel para que el usuario vea
      // las modificaciones de inmediato (solo en sincronización manual).
      const bitacora = resumen.bitacora;
      const config = contenedor.config;
      if (
        bitacora &&
        config.bitacora &&
        config.bitacora.abrirTrasActualizar &&
        (bitacora.agregados.length > 0 || (bitacora.salieron || []).length > 0)
      ) {
        shell.openPath(bitacora.ruta).catch(() => {});
      }

      return { ok: true, resumen };
    } catch (error) {
      logger.error(`IPC sincronizar: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.LISTAR_TRAMITES, (_evento, opciones = {}) => {
    return tramiteRepository.listar(opciones);
  });

  ipcMain.handle(CANALES.LISTAR_LOGS, (_evento, opciones = {}) => {
    return syncLogRepository.listar(opciones);
  });

  ipcMain.handle(CANALES.HISTORIAL, (_evento, tramiteId) => {
    return tramiteRepository.historial(tramiteId);
  });

  ipcMain.handle(CANALES.GESTION_LISTAR, () => {
    return gestionRepository.listarConGestion();
  });

  ipcMain.handle(CANALES.GESTION_RESUMEN, () => {
    return gestionRepository.resumen();
  });

  ipcMain.handle(CANALES.GESTION_ACTUALIZAR, (_evento, { tramiteId, campos }) => {
    try {
      gestionRepository.actualizar(tramiteId, campos);
      return { ok: true };
    } catch (error) {
      logger.error(`IPC gestión actualizar: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.IMPORTAR_BITACORA, async () => {
    try {
      // El usuario elige el archivo: sirve para su bitácora o la de otro ejecutor.
      const seleccion = await dialog.showOpenDialog(obtenerVentana(), {
        title: 'Seleccione la bitácora Excel a importar',
        filters: [{ name: 'Excel', extensions: ['xlsx', 'xlsm'] }],
        properties: ['openFile'],
      });
      if (seleccion.canceled || seleccion.filePaths.length === 0) {
        return { ok: false, cancelado: true };
      }

      const resumen = await importService.importar(seleccion.filePaths[0]);
      // Aplicar las reglas de estado a lo que quedó en bandeja.
      const reglas = gestionRepository.aplicarReglasDeEstado();
      return { ok: true, resumen, reglas };
    } catch (error) {
      logger.error(`IPC importar: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.POS_LISTAR, () => {
    return gestionRepository.listarPosTramite();
  });

  ipcMain.handle(CANALES.ELIMINAR_MANUAL, async (_evento, tramiteId) => {
    try {
      const respuesta = await dialog.showMessageBox(obtenerVentana(), {
        type: 'warning',
        title: 'Eliminar trámite',
        message: '¿Eliminar este trámite por completo?',
        detail:
          'Se borra el trámite, su gestión y su historial. Úselo para quitar duplicados o ' +
          'trámites marcados como enviados por error (p. ej. si desapareció de la bandeja sin ' +
          'haberse enviado en realidad). No se puede deshacer.',
        buttons: ['Cancelar', 'Sí, eliminar'],
        defaultId: 0,
        cancelId: 0,
      });
      if (respuesta.response !== 1) return { ok: false, cancelado: true };

      const eliminado = gestionRepository.eliminar(tramiteId);
      return { ok: eliminado, error: eliminado ? undefined : 'El trámite no existe.' };
    } catch (error) {
      logger.error(`IPC eliminar trámite: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /**
   * Deja el radicado como vive en la base: si viene solo el número ("1330"),
   * le antepone el año actual ("2026-1330"). Un radicado que ya trae año (o
   * cualquier otro formato con guion) se respeta tal cual. Devuelve '' si no
   * hay nada. Única fuente de verdad para el ingreso individual y en lote.
   */
  const normalizarRadicado = (crudo) => {
    const numero = String(crudo || '').trim();
    if (!numero) return '';
    if (/^\d+$/.test(numero)) return `${new Date().getFullYear()}-${numero}`;
    return numero;
  };

  /**
   * Agrega (o completa) UN trámite al histórico. Es la misma lógica que usa
   * el agregado individual; se comparte para que el ingreso masivo siga
   * exactamente las mismas reglas (no crear duplicados si el radicado ya
   * existe, no retroceder un estado ya avanzado, etc.).
   *
   * @returns {{creado: boolean}} creado=true si el radicado no existía
   */
  const agregarUno = (datos) => {
    // Se normaliza el año ANTES de buscar: en la oficina se habla del
    // radicado sin el año ("1330"), pero en la base vive con año
    // ("2026-1330"). Sin esto, escribir el número corto no encontraba el
    // trámite real y creaba un DUPLICADO (presente=0) que además no aparecía
    // bajo el filtro de año del histórico, y dejaba el real intacto en la
    // bandeja. Mismo criterio que el ingreso en lote.
    const radicado = normalizarRadicado(datos.radicado);
    if (!radicado) throw new Error('El radicado es obligatorio.');

    // Igual que en la bitácora de Excel: si el radicado ya existe (p. ej.
    // sigue vivo en la bandeja), se usa el MISMO registro en vez de crear
    // uno nuevo, para que al enviarlo más tarde sea la misma fila la que
    // se cierre con fecha de envío y "EN REVISION".
    let tramite = tramiteRepository.buscarPorNumero(radicado);
    let esNuevo = false;
    if (!tramite) {
      const id = tramiteRepository.insertar(
        { numero_tramite: radicado, tipo: datos.tramite || null, estado: null, fecha: null },
        null,
        { origen: 'manual', presenteEnBandeja: 0 }
      );
      gestionRepository.asegurar(id);
      tramite = { id };
      esNuevo = true;
    }

    const actual = gestionRepository.obtener(tramite.id);
    const campos = {
      fmi: datos.fmi || '',
      // NULL, no "": si queda vacío, el respaldo automático de
      // marcarEnviados (COALESCE) debe poder completarlo al enviarse.
      fecha_realizacion: datos.fecha_realizacion || null,
      estado_seguimiento: datos.estado_seguimiento || 'EN ESPERA',
      observacion: datos.observacion || '',
    };
    // No se retrocede un estado ya avanzado (visita/enviado/devuelto/finalizado);
    // en cualquier otro caso, registrar la nota "en espera" implica Estudiado.
    if (esNuevo || actual.mi_estado === 'por_estudiar') {
      campos.mi_estado = 'estudiado';
    }

    gestionRepository.actualizar(tramite.id, campos);
    return { creado: esNuevo };
  };

  ipcMain.handle(CANALES.AGREGAR_HISTORICO, (_evento, datos) => {
    try {
      return { ok: true, ...agregarUno(datos) };
    } catch (error) {
      logger.error(`IPC agregar histórico: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /**
   * Agrega varios trámites de una sola vez. El tipo, la observación, el
   * estado de seguimiento y la fecha son COMUNES a todos; lo único que
   * cambia por fila es el radicado. Un radicado que falla no detiene a los
   * demás: se anota y se sigue.
   */
  ipcMain.handle(CANALES.AGREGAR_HISTORICO_LOTE, (_evento, { radicados = [], comunes = {} } = {}) => {
    try {
      // Se acepta el número solo ("1234"): en la oficina se habla del
      // radicado sin el año. Y se descartan repetidos. Misma normalización
      // que el ingreso individual (normalizarRadicado).
      const vistos = new Set();
      const lista = [];
      for (const crudo of radicados) {
        const numero = normalizarRadicado(crudo);
        if (!numero) continue;
        if (vistos.has(numero)) continue;
        vistos.add(numero);
        lista.push(numero);
      }

      if (lista.length === 0) {
        return { ok: false, error: 'No se recibió ningún radicado válido.' };
      }

      const creados = [];
      const completados = [];
      const fallidos = [];
      // Todo dentro de UNA transacción: si algo revienta a la mitad, no
      // quedan la mitad de los trámites agregados y la otra mitad no.
      const aplicar = database.transaccion(() => {
        for (const radicado of lista) {
          try {
            const r = agregarUno({ ...comunes, radicado });
            (r.creado ? creados : completados).push(radicado);
          } catch (error) {
            fallidos.push({ radicado, error: error.message });
          }
        }
      });
      aplicar();

      return {
        ok: true,
        total: lista.length,
        creados,
        completados,
        fallidos,
      };
    } catch (error) {
      logger.error(`IPC agregar histórico en lote: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.EXPORTAR_VISITAS, async () => {
    try {
      const ruta = await exportService.exportarVisitas();
      shell.showItemInFolder(ruta);
      return { ok: true, ruta };
    } catch (error) {
      logger.error(`IPC exportar visitas: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.SISTEMA_RESTABLECER, async () => {
    const respuesta = await dialog.showMessageBox(obtenerVentana(), {
      type: 'warning',
      title: 'Restablecer el sistema',
      message: '¿Borrar TODOS los trámites, estados, observaciones y el historial de sincronizaciones?',
      detail:
        'El sistema quedará en cero, como recién instalado. Las credenciales de acceso ' +
        'guardadas se conservan. Esta acción NO se puede deshacer.',
      buttons: ['Cancelar', 'Sí, borrar todo'],
      defaultId: 0,
      cancelId: 0,
    });
    if (respuesta.response !== 1) return { ok: false, cancelado: true };

    try {
      contenedor.database.conexion.exec(`
        DELETE FROM tramites_historial;
        DELETE FROM tramites_gestion;
        DELETE FROM pos_tramite;
        DELETE FROM tramites;
        DELETE FROM sync_logs;
      `);
      logger.warn('Sistema restablecido a cero por el usuario.');
      return { ok: true };
    } catch (error) {
      logger.error(`IPC restablecer: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.CREDENCIALES_ESTADO, () => ({
    disponible: credencialesService.disponible(),
    guardadas: credencialesService.existe(),
  }));

  ipcMain.handle(CANALES.CREDENCIALES_GUARDAR, (_evento, { usuario, clave }) => {
    try {
      if (!usuario || !clave) throw new Error('Usuario y clave son obligatorios.');
      credencialesService.guardar(usuario, clave);
      return { ok: true };
    } catch (error) {
      logger.error(`IPC credenciales: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.CREDENCIALES_BORRAR, () => {
    credencialesService.borrar();
    return { ok: true };
  });

  ipcMain.handle(CANALES.EXPORTAR_EXCEL, async () => {
    try {
      const ruta = await exportService.exportar();
      shell.showItemInFolder(ruta); // abre el Explorador con el archivo seleccionado
      return { ok: true, ruta };
    } catch (error) {
      logger.error(`IPC exportar: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /* ------------------------- acta de visita ------------------------- */

  /**
   * Lee en edis los datos de contacto del interesado de UN radicado.
   *
   * No se exige datos.existe: ese indicador se apoya en los campos de la
   * izquierda de la ficha (estado, fecha, clase), y si esos no se leen se
   * descartaban los datos del interesado AUNQUE hubieran llegado bien.
   * Alcanza con que venga cualquiera de los cuatro.
   *
   * @returns {Promise<{interesado: object, motivo: string}>}
   */
  const leerInteresado = async (page, radicado) => {
    try {
      const datos = await syncService.consultaTramite.consultar(page, radicado);
      if (datos && (datos.interesado || datos.telefono || datos.email || datos.direccion)) {
        logger.info(
          `Acta ${radicado}: interesado="${datos.interesado}" tel="${datos.telefono}" ` +
          `email="${datos.email}" dir="${datos.direccion}"`
        );
        return {
          interesado: {
            nombre: datos.interesado,
            telefono: datos.telefono,
            email: datos.email,
            direccion: datos.direccion,
          },
          motivo: '',
        };
      }
      const motivo = datos
        ? 'edis no devolvió esos datos para este radicado'
        : syncService.consultaTramite.ultimoProblema || 'no se pudo consultar edis';
      logger.warn(`Acta ${radicado}: ${motivo}.`);
      return { interesado: {}, motivo };
    } catch (error) {
      const motivo = error.message.split('\n')[0];
      logger.warn(`Acta ${radicado}: sin datos del interesado (${motivo}).`);
      return { interesado: {}, motivo };
    }
  };

  /**
   * Genera actas de varios trámites de una sola pasada.
   *
   * El navegador se abre UNA vez para todo el lote (no una vez por acta): cada
   * apertura implica verificar la sesión y volver a cargar la página, así que
   * reusarla es la diferencia entre segundos y minutos en 20 actas.
   *
   * Tampoco se abre cada .docx: con 20 actas eso llenaría la pantalla de
   * ventanas de Word. Al final se abre la CARPETA.
   */
  ipcMain.handle(CANALES.GENERAR_ACTAS_LOTE, async (_evento, opciones) => {
    const { modo = 'visitas', radicados = [], unido = false } = opciones || {};
    try {
      const todos = gestionRepository.listarConGestion();
      const porNumero = new Map(todos.map((t) => [String(t.numero_tramite).trim(), t]));

      let seleccionados = [];
      const noEncontrados = [];
      if (modo === 'radicados') {
        const anioActual = String(new Date().getFullYear());
        for (const crudo of radicados) {
          const numero = String(crudo).trim();
          if (!numero) continue;
          // Se acepta el número solo ("7412"): en la oficina se habla del
          // radicado sin el año, y exigirlo completo sería un tropiezo tonto.
          const t = porNumero.get(numero) ||
            (/^\d+$/.test(numero) ? porNumero.get(`${anioActual}-${numero}`) : undefined);
          if (t) seleccionados.push(t);
          else noEncontrados.push(numero);
        }
      } else {
        // Los que requieren visita, en el orden en que están en la bandeja.
        const deVisita = new Set(
          gestionRepository.listarVisitas().map((v) => String(v.numero_tramite).trim())
        );
        seleccionados = todos.filter((t) => deVisita.has(String(t.numero_tramite).trim()));
      }

      // Sin duplicados: pegar una lista con el mismo radicado dos veces no
      // debe consultar edis dos veces ni contar dos actas.
      const vistos = new Set();
      seleccionados = seleccionados.filter((t) => {
        const n = String(t.numero_tramite).trim();
        if (vistos.has(n)) return false;
        vistos.add(n);
        return true;
      });

      if (seleccionados.length === 0) {
        return {
          ok: true,
          total: 0,
          generadas: [],
          incompletas: [],
          fallidas: [],
          noEncontrados,
          archivoUnico: '',
          carpeta: actaService.carpetaSalida,
        };
      }

      const generadas = [];
      const incompletas = [];
      const fallidas = [];
      let page = null;
      let motivoSinNavegador = '';
      let archivoUnico = '';

      if (syncService.enEjecucion) {
        motivoSinNavegador = 'hay una sincronización en curso';
        logger.warn(`Actas en lote: ${motivoSinNavegador}; se generan sin los datos del interesado.`);
      } else {
        // Mismo candado que sincronizar(): comparten navegador y pestaña, y sin
        // esto una sincronización automática le arrebataría la página al lote.
        syncService.enEjecucion = true;
      }

      try {
        if (!motivoSinNavegador) {
          try {
            notificar('acta-lote', {
              mensaje: `Abriendo edis para generar ${seleccionados.length} acta(s)...`,
              hechas: 0,
              total: seleccionados.length,
            });
            page = await syncService.browserManager.abrirConsultaAutenticada({ interactivo: false });
          } catch (error) {
            motivoSinNavegador = error.message.split('\n')[0];
            logger.warn(`Actas en lote: sin navegador (${motivoSinNavegador}).`);
          }
        }

        // Cuando se pide un solo Word, primero se leen TODOS los interesados y
        // al final se arma un único documento: así el navegador se usa una sola
        // vez y el archivo se escribe una sola vez.
        const paraUnir = [];

        for (let i = 0; i < seleccionados.length; i++) {
          const tramite = seleccionados[i];
          notificar('acta-lote', {
            mensaje: `Leyendo datos ${i + 1} de ${seleccionados.length} (${tramite.numero_tramite})...`,
            hechas: i,
            total: seleccionados.length,
          });

          let interesado = {};
          let motivo = motivoSinNavegador;
          if (page) {
            const leido = await leerInteresado(page, tramite.numero_tramite);
            interesado = leido.interesado;
            motivo = leido.motivo;
          }

          const faltantes = actaService.camposFaltantes(tramite, interesado);
          if (faltantes.length > 0) {
            incompletas.push({ radicado: tramite.numero_tramite, faltantes, motivo });
          } else {
            generadas.push(tramite.numero_tramite);
          }

          if (unido) {
            paraUnir.push({ tramite, interesado });
            continue;
          }

          try {
            await actaService.generar(tramite, interesado);
          } catch (error) {
            // Un trámite que falla no debe abortar el lote: se anota y se sigue.
            logger.error(`Acta ${tramite.numero_tramite}: ${error.message}`);
            fallidas.push({ radicado: tramite.numero_tramite, error: error.message });
            // Ya se contó arriba; se saca de donde quedó para no contarla dos veces.
            const quitar = (lista) => {
              const j = lista.findIndex((x) => (x.radicado || x) === tramite.numero_tramite);
              if (j >= 0) lista.splice(j, 1);
            };
            quitar(generadas);
            quitar(incompletas);
          }
        }

        if (unido && paraUnir.length > 0) {
          notificar('acta-lote', {
            mensaje: `Armando el documento con ${paraUnir.length} acta(s)...`,
            hechas: paraUnir.length,
            total: paraUnir.length,
          });
          archivoUnico = await actaService.generarUnido(paraUnir);
        }
      } finally {
        syncService.enEjecucion = false;
        await syncService.browserManager.cerrar().catch(() => {});
      }

      // Un solo archivo se abre directamente (es el que se va a imprimir);
      // si son varios, se abre la carpeta y no 20 ventanas de Word.
      if (archivoUnico) shell.openPath(archivoUnico);
      else if (generadas.length + incompletas.length > 0) shell.openPath(actaService.carpetaSalida);

      return {
        ok: true,
        total: seleccionados.length,
        generadas,
        incompletas,
        fallidas,
        noEncontrados,
        archivoUnico,
        carpeta: actaService.carpetaSalida,
      };
    } catch (error) {
      logger.error(`IPC generar actas en lote: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.GENERAR_ACTA, async (_evento, tramiteId) => {
    try {
      const tramite = gestionRepository
        .listarConGestion()
        .find((t) => t.id === tramiteId);
      if (!tramite) throw new Error('No se encontró el trámite.');

      // Si una sincronización (manual o automática) está usando el navegador
      // en este momento, NO se puede abrir otra página a la vez: comparten el
      // mismo browserManager y la misma pestaña, y una le pisaría la consulta
      // a la otra sin dar ningún error, dejando el acta con los datos vacíos
      // sin explicación. Se avisa y se genera el acta sin esos datos.
      let interesado = {};
      let motivoSinDatos = '';
      if (syncService.enEjecucion) {
        motivoSinDatos = 'hay una sincronización en curso; espere a que termine e intente de nuevo';
        logger.warn(`Acta ${tramite.numero_tramite}: ${motivoSinDatos}.`);
      } else {
        // Se toma el mismo candado que usa sincronizar(): así ninguna
        // sincronización automática puede arrancar (y arrebatar la página)
        // mientras se consulta el trámite para el acta.
        syncService.enEjecucion = true;
        try {
          const page = await syncService.browserManager.abrirConsultaAutenticada({
            interactivo: false,
          });
          const leido = await leerInteresado(page, tramite.numero_tramite);
          interesado = leido.interesado;
          motivoSinDatos = leido.motivo;
        } catch (error) {
          motivoSinDatos = error.message.split('\n')[0];
          logger.warn(`Acta ${tramite.numero_tramite}: sin navegador (${motivoSinDatos}).`);
        } finally {
          syncService.enEjecucion = false;
          await syncService.browserManager.cerrar().catch(() => {});
        }
      }

      const faltantes = actaService.camposFaltantes(tramite, interesado);
      const ruta = await actaService.generar(tramite, interesado);
      shell.openPath(ruta);
      return { ok: true, ruta, faltantes, motivoSinDatos };
    } catch (error) {
      logger.error(`IPC generar acta: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /* ------------------------- consulta de NPN en bloque ------------------------- */

  /**
   * Consulta en edis el NPN (número predial) de una lista de radicados y
   * devuelve un Excel con la relación.
   *
   * El navegador se abre UNA vez para toda la lista, igual que en las actas:
   * abrirlo por radicado multiplicaría por diez el tiempo de una lista larga.
   */
  ipcMain.handle(CANALES.CONSULTAR_NPN, async (_evento, opciones) => {
    const { radicados = [] } = opciones || {};
    try {
      const anioActual = String(new Date().getFullYear());
      // Se acepta el número solo ("7412"): en la oficina se habla del radicado
      // sin el año. Y se descartan repetidos para no consultar dos veces.
      const vistos = new Set();
      const lista = [];
      for (const crudo of radicados) {
        let numero = String(crudo).trim();
        if (!numero) continue;
        if (/^\d+$/.test(numero)) numero = `${anioActual}-${numero}`;
        if (vistos.has(numero)) continue;
        vistos.add(numero);
        lista.push(numero);
      }

      if (lista.length === 0) {
        return { ok: false, error: 'No se recibió ningún radicado válido.' };
      }

      if (syncService.enEjecucion) {
        return {
          ok: false,
          error: 'Hay una sincronización en curso. Espere a que termine e intente de nuevo.',
        };
      }
      syncService.enEjecucion = true;

      // --- Guardado incremental y reanudación ---------------------------
      // Con listas de miles de radicados una corrida dura horas. Guardar
      // solo al final significaría perderlo todo por un corte de luz o un
      // cierre accidental, así que cada resultado se anexa a un CSV apenas
      // se obtiene, y al volver a correr se saltan los ya resueltos.
      const carpetaSalida = path.dirname(path.resolve(contenedor.config.app.exportXlsxPath));
      const rutaAvance = path.join(carpetaSalida, 'NPN-avance.csv');

      const yaResueltos = new Map();
      if (fs.existsSync(rutaAvance)) {
        for (const linea of fs.readFileSync(rutaAvance, 'utf8').split('\n')) {
          const [rad, npn] = linea.split(';');
          if (rad && npn && npn.trim()) yaResueltos.set(rad.trim(), npn.trim());
        }
      }
      if (!fs.existsSync(rutaAvance)) {
        fs.writeFileSync(rutaAvance, 'RADICADO;NPN;OBSERVACION\n', 'utf8');
      }
      const anotar = (radicado, npn, motivo) => {
        try {
          fs.appendFileSync(rutaAvance, `${radicado};${npn || ''};${motivo || ''}\n`, 'utf8');
        } catch (error) {
          logger.warn(`No se pudo anotar el avance de ${radicado}: ${error.message}`);
        }
      };

      const filas = [];
      let foto = '';
      let htmlGuardados = 0;
      let fallosSeguidos = 0;
      let reabiertos = 0;
      try {
        notificar('npn-lote', {
          mensaje: `Abriendo edis para consultar ${lista.length} radicado(s)...`,
          hechas: 0,
          total: lista.length,
        });
        let page = await syncService.browserManager.abrirConsultaAutenticada({ interactivo: false });

        for (let i = 0; i < lista.length; i++) {
          const radicado = lista[i];

          // Ya resuelto en una corrida anterior: no se vuelve a consultar.
          if (yaResueltos.has(radicado)) {
            filas.push({ radicado, npn: yaResueltos.get(radicado) });
            continue;
          }

          notificar('npn-lote', {
            mensaje: `Consultando ${i + 1} de ${lista.length} (${radicado})...`,
            hechas: i,
            total: lista.length,
          });
          try {
            // esperarNpn: se sigue esperando hasta que el NPN aparezca, en vez
            // de conformarse con que cargue cualquier campo. Un campo que
            // aparece antes que los demás cortaba la espera y el NPN salía
            // vacío aunque el trámite sí lo tuviera.
            const datos = await syncService.consultaTramite.consultar(page, radicado, {
              esperarNpn: true,
            });
            if (datos && datos.npn) {
              filas.push({ radicado, npn: datos.npn });
              anotar(radicado, datos.npn, '');
              fallosSeguidos = 0;
            } else {
              // Tres situaciones muy distintas que antes se informaban con el
              // mismo texto: saber cuál es evita repetir el diagnóstico.
              let motivo;
              if (!datos) {
                motivo = syncService.consultaTramite.ultimoProblema || 'no se pudo consultar edis';
              } else if (datos.noEncontrado) {
                motivo = 'edis respondió que ese radicado no existe';
              } else {
                motivo = 'se abrió la ficha pero no se pudo leer el NPN';
                // El HTML de CADA fallo queda guardado: el NPN está dentro,
                // así que aunque la lectura falle los datos no se pierden y
                // se pueden recuperar del archivo. La foto solo del primero:
                // miles de PNG ocuparían más de un giga.
                if (htmlGuardados < 3000) {
                  const guardado = await syncService.consultaTramite.guardarFoto(
                    page, `NPN ${radicado}`, { conFoto: !foto }
                  );
                  if (guardado && !foto) foto = guardado;
                  htmlGuardados++;
                }
              }
              filas.push({ radicado, npn: '', motivo });
              anotar(radicado, '', motivo);
              fallosSeguidos++;
            }
          } catch (error) {
            // Un radicado que falla no debe tumbar la lista entera.
            const motivo = error.message.split('\n')[0];
            logger.warn(`NPN ${radicado}: ${motivo}`);
            filas.push({ radicado, npn: '', motivo });
            anotar(radicado, '', motivo);
            fallosSeguidos++;
          }

          // Una corrida de miles dura horas y la sesión de edis puede vencerse
          // por el camino. Varios fallos seguidos es la señal: se reabre la
          // sesión una vez en vez de desperdiciar el resto de la lista.
          if (fallosSeguidos >= 8 && reabiertos < 5) {
            reabiertos++;
            fallosSeguidos = 0;
            notificar('npn-lote', {
              mensaje: `Reabriendo la sesión de edis (intento ${reabiertos})...`,
              hechas: i,
              total: lista.length,
            });
            logger.warn(`NPN: 8 fallos seguidos; se reabre la sesión (intento ${reabiertos}).`);
            try {
              await syncService.browserManager.cerrar().catch(() => {});
              page = await syncService.browserManager.abrirConsultaAutenticada({ interactivo: false });
            } catch (error) {
              logger.error(`NPN: no se pudo reabrir la sesión: ${error.message}`);
              break;
            }
          }
        }
      } finally {
        syncService.enEjecucion = false;
        await syncService.browserManager.cerrar().catch(() => {});
      }

      const ruta = await exportService.exportarNpn(filas);
      shell.openPath(ruta);
      return {
        ok: true,
        ruta,
        foto,
        avance: rutaAvance,
        total: filas.length,
        conNpn: filas.filter((f) => f.npn).length,
        sinNpn: filas.filter((f) => !f.npn).map((f) => f.radicado),
      };
    } catch (error) {
      logger.error(`IPC consultar NPN: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /* ------------------------- informe de actividades ------------------------- */

  ipcMain.handle(CANALES.INFORME_ACTIVIDADES, async (_evento, opciones = {}) => {
    try {
      // NPN por trámite desde "Consulta trámite" de edis: no depende de tener
      // permiso para ver la bandeja. Lo encontrado se guarda en el trámite
      // para que el próximo informe no tenga que volver a consultarlo.
      const consulta = { consultados: 0, encontrados: 0, sinNpn: [] };
      if (opciones.consultarNpn) {
        const pendientes = gestionRepository
          .listarConGestion({ limite: 100000 })
          .filter((t) => t.presente_en_bandeja)
          .filter((t) => opciones.consultarTodos || !npnDe(t));
        if (pendientes.length > 0) {
          if (syncService.enEjecucion) {
            return {
              ok: false,
              error: 'Hay una sincronización o consulta en curso. Espere a que termine e intente de nuevo.',
            };
          }
          syncService.enEjecucion = true;
          try {
            notificar('informe', { mensaje: `Abriendo edis para consultar ${pendientes.length} NPN...` });
            const page = await syncService.browserManager.abrirConsultaAutenticada({ interactivo: true });
            const guardar = database.conexion.prepare(
              "UPDATE tramites SET datos_extra = json_set(COALESCE(NULLIF(datos_extra, ''), '{}'), '$.npn', ?) WHERE id = ?"
            );
            for (let i = 0; i < pendientes.length; i++) {
              const t = pendientes[i];
              notificar('informe', {
                mensaje: `Consultando NPN ${i + 1} de ${pendientes.length} (${t.numero_tramite})...`,
              });
              consulta.consultados++;
              const datosEdis = await syncService.consultaTramite
                .consultar(page, t.numero_tramite, { esperarNpn: true })
                .catch(() => null);
              if (datosEdis && datosEdis.npn) {
                guardar.run(datosEdis.npn, t.id);
                consulta.encontrados++;
              } else {
                consulta.sinNpn.push(t.numero_tramite);
              }
            }
          } finally {
            syncService.enEjecucion = false;
            await syncService.browserManager.cerrar().catch(() => {});
          }
        }
      }

      notificar('informe', { mensaje: 'Armando el Word...' });
      const { ruta, datos } = await contenedor.informeService.generar({
        nombre: opciones.nombre,
        cedula: opciones.cedula,
        observaciones: opciones.observaciones,
      });
      shell.openPath(ruta);
      return {
        ok: true,
        ruta,
        enBandeja: datos.total,
        tipos: datos.porClase.length,
        consulta,
        sinNpnEnInforme: datos.bandeja.filter((t) => !t.npn).map((t) => t.numero_tramite),
      };
    } catch (error) {
      logger.error(`IPC informe de actividades: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /* ------------------------- predios creados en segunda ------------------------- */

  ipcMain.handle(CANALES.EXTRAER_PREDIOS, async (_evento, opciones) => {
    const { radicados = [] } = opciones || {};
    try {
      const lista = [...new Set(radicados.map(normalizarRadicado).filter(Boolean))];
      if (lista.length === 0) {
        return { ok: false, error: 'No se recibió ningún radicado válido.' };
      }
      if (syncService.enEjecucion) {
        return {
          ok: false,
          error: 'Hay una sincronización en curso. Espere a que termine e intente de nuevo.',
        };
      }
      syncService.enEjecucion = true;

      const resultados = [];
      try {
        notificar('predios', { mensaje: `Abriendo edis para ${lista.length} trámite(s)...` });
        const page = await syncService.browserManager.abrirBandejaAutenticada({ interactivo: true });
        for (let i = 0; i < lista.length; i++) {
          const radicado = lista[i];
          notificar('predios', { mensaje: `Leyendo ${i + 1} de ${lista.length} (${radicado})...` });
          const enBase = tramiteRepository.buscarPorNumero(radicado);
          try {
            const d = await contenedor.migracionService.leerPrediosSegregacion(page, radicado, {
              guardarHtml: i === 0,
            });
            resultados.push({
              radicado,
              clase: d.clase || (enBase && enBase.tipo) || '',
              npnMatriz: d.npnMatriz,
              predios: d.predios,
              motivo: d.predios.length > 0 ? '' : d.como,
            });
          } catch (error) {
            const motivo = error.message.split('\n')[0];
            logger.warn(`Predios ${radicado}: ${motivo}`);
            resultados.push({
              radicado,
              clase: (enBase && enBase.tipo) || '',
              npnMatriz: '',
              predios: [],
              motivo,
            });
          }
        }
      } finally {
        syncService.enEjecucion = false;
        await syncService.browserManager.cerrar().catch(() => {});
      }

      const ruta = await exportService.exportarPrediosSegregacion(resultados);
      shell.openPath(ruta);
      return {
        ok: true,
        ruta,
        total: resultados.length,
        predios: resultados.reduce((s, r) => s + r.predios.length, 0),
        sinPredios: resultados.filter((r) => r.predios.length === 0).map((r) => r.radicado),
      };
    } catch (error) {
      logger.error(`IPC extraer predios: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /**
   * Aplica zonas digitales a cada predio creado en uno o varios trámites de
   * segunda. Nada se corta por un error: cada predio queda con su resultado.
   */
  ipcMain.handle(CANALES.ZONAS_PREDIOS, async (_evento, opciones) => {
    const { radicados = [], incluirMatriz = false, areas = {} } = opciones || {};
    try {
      const lista = [...new Set(radicados.map(normalizarRadicado).filter(Boolean))];
      if (lista.length === 0) {
        return { ok: false, error: 'No se recibió ningún radicado válido.' };
      }
      if (syncService.enEjecucion) {
        return {
          ok: false,
          error: 'Hay una sincronización en curso. Espere a que termine e intente de nuevo.',
        };
      }
      syncService.enEjecucion = true;

      const tramites = [];
      try {
        notificar('predios', { mensaje: `Abriendo edis para ${lista.length} trámite(s)...` });
        const page = await syncService.browserManager.abrirBandejaAutenticada({ interactivo: true });
        const progreso = (mensaje) => notificar('predios', { mensaje });
        for (const radicado of lista) {
          try {
            const r = await contenedor.migracionService.aplicarZonasSegregacion(
              page,
              radicado,
              { incluirMatriz, areas },
              progreso
            );
            tramites.push({
              radicado,
              resultados: r.resultados,
              error: r.resultados.length === 0 ? `no se encontraron predios (${r.sinPredios || 'lista vacía'})` : '',
            });
          } catch (error) {
            const motivo = error.message.split('\n')[0];
            logger.warn(`Zonas ${radicado}: ${motivo}`);
            tramites.push({ radicado, resultados: [], error: motivo });
          }
        }
      } finally {
        syncService.enEjecucion = false;
        await syncService.browserManager.cerrar().catch(() => {});
      }

      const todos = tramites.flatMap((t) => t.resultados);
      const vistos = new Set(todos.map((r) => r.npn));
      return {
        ok: true,
        tramites,
        areasSinUsar: Object.keys(areas).filter((npn) => !vistos.has(npn)),
        aplicados: todos.filter((r) => r.ok).length,
        conError: todos.filter((r) => !r.ok).length,
      };
    } catch (error) {
      logger.error(`IPC zonas de predios: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /* ------------------------- migración de datos entre trámites ------------------------- */

  /**
   * Fotos del trámite de tercera: JPG en una carpeta fija junto a la base de
   * datos. El nombre del archivo (sin extensión) es la referencia en edis,
   * que admite máximo 10 caracteres.
   */
  const carpetaFotosTercera = () =>
    path.join(path.dirname(contenedor.config.app.dbPath), 'fotos-tercera');

  const listarFotosTercera = () => {
    const carpeta = carpetaFotosTercera();
    fs.mkdirSync(carpeta, { recursive: true });
    const fotos = fs
      .readdirSync(carpeta)
      .filter((nombre) => /\.jpe?g$/i.test(nombre))
      .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
      .map((nombre) => {
        const titulo = path.parse(nombre).name.trim();
        return {
          archivo: nombre,
          ruta: path.join(carpeta, nombre),
          titulo,
          valido: titulo.length > 0 && titulo.length <= 10,
        };
      });
    return { carpeta, fotos };
  };

  ipcMain.handle(CANALES.FOTOS_TERCERA_LISTAR, () => {
    try {
      return { ok: true, ...listarFotosTercera() };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle(CANALES.FOTOS_TERCERA_ABRIR, async () => {
    const carpeta = carpetaFotosTercera();
    fs.mkdirSync(carpeta, { recursive: true });
    const error = await shell.openPath(carpeta);
    return error ? { ok: false, error } : { ok: true, carpeta };
  });

  ipcMain.handle(CANALES.MIGRAR_TRAMITE, async (_evento, opciones) => {
    const { tipo = 'quinta', origen, destino, extras = {}, tercera = {} } = opciones || {};
    const esTercera = tipo === 'tercera';
    try {
      if (esTercera ? !destino : !origen || !destino) {
        return {
          ok: false,
          error: esTercera
            ? 'Se necesita el radicado del trámite de tercera.'
            : 'Se necesita un radicado origen y uno destino.',
        };
      }

      // Las fotos se leen de la carpeta en el momento de correr y se validan
      // ANTES de abrir edis: una referencia larga la rechaza edis a mitad.
      const datosTercera = { ...tercera, fotos: [] };
      if (esTercera && tercera.subirFotos) {
        const { fotos } = listarFotosTercera();
        const largas = fotos.filter((f) => !f.valido).map((f) => f.archivo);
        if (largas.length > 0) {
          return {
            ok: false,
            error:
              `Estos nombres de foto pasan de 10 caracteres (edis no los acepta): ` +
              `${largas.join(', ')}. Acórtelos en la carpeta de fotos.`,
          };
        }
        datosTercera.fotos = fotos.map(({ ruta, titulo }) => ({ ruta, titulo }));
      }

      if (syncService.enEjecucion) {
        return {
          ok: false,
          error: 'Hay una sincronización en curso. Espere a que termine e intente de nuevo.',
        };
      }
      syncService.enEjecucion = true;

      try {
        notificar('migracion', {
          mensaje: 'Abriendo edis para migrar datos...',
          fase: 'inicio',
        });

        const page = await syncService.browserManager.abrirBandejaAutenticada({
          interactivo: true,
        });

        const { migracionService } = contenedor;
        const progreso = (mensaje) =>
          notificar('migracion', { mensaje, fase: 'progreso' });

        if (esTercera) {
          const r = await migracionService.escribirTercera(page, destino, datosTercera, progreso);
          const avisos = (r && r.avisos) || [];
          notificar('migracion', {
            mensaje: `Trámite ${destino} llenado. Revise la pantalla.`,
            fase: 'fin',
          });
          return {
            ok: true,
            avisos,
            mensaje:
              `Trámite de tercera ${destino} llenado. Revise la pantalla de edis.` +
              (avisos.length > 0 ? ` Atención: ${avisos.join(' | ')}` : ''),
          };
        }

        // 1. Leer datos del origen
        progreso(`Leyendo datos del trámite ${origen}...`);
        const datosOrigen = await migracionService.leerOrigen(page, origen, progreso);

        // 1b. El trámite origen (cancelación) tampoco trae fuente
        // administrativa y no puede quedar vacía: se le escribe la misma
        // escritura, aprovechando que ya está abierto en pantalla.
        const fuenteOrigen = await migracionService.escribirFuenteEnOrigen(
          page,
          extras,
          progreso
        );

        // 2. Escribir datos en el destino
        progreso(`Escribiendo datos en el trámite ${destino}...`);
        const resultado = await migracionService.escribirDestino(
          page,
          destino,
          datosOrigen,
          extras,
          progreso
        );
        const avisos = [
          ...((fuenteOrigen && fuenteOrigen.avisos) || []),
          ...((resultado && resultado.avisos) || []),
        ];

        notificar('migracion', {
          mensaje: `Datos migrados de ${origen} a ${destino}. Revise la pantalla y guarde.`,
          fase: 'fin',
        });

        return {
          ok: true,
          avisos,
          mensaje:
            `Datos migrados de ${origen} a ${destino}. Revise la pantalla de edis y guarde los cambios manualmente.` +
            (avisos.length > 0 ? ` Atención: ${avisos.join(' | ')}` : ''),
          camposLeidos: {
            predio: Object.keys(datosOrigen.predio || {}).length,
            propietarios: Object.keys(datosOrigen.propietarios || {}).length,
            fuente: Object.keys(datosOrigen.fuente || {}).length,
          },
        };
      } finally {
        syncService.enEjecucion = false;
      }
    } catch (error) {
      logger.error(`IPC migrar trámite: ${error.message}`);
      return { ok: false, error: error.message };
    }
  });

  /* ------------------------- versión y actualizaciones ------------------------- */

  ipcMain.handle(CANALES.APP_VERSION, () => ({
    version: app.getVersion(),
    instalada: app.isPackaged,
  }));

  // Sin esto solo quedaba esperar al ciclo abrir → esperar → cerrar → abrir,
  // sin forma de saber si la versión nueva ya había llegado.
  ipcMain.handle(CANALES.APP_BUSCAR_ACTUALIZACION, async () => {
    if (!app.isPackaged) {
      return { ok: true, mensaje: 'En modo desarrollo no se buscan actualizaciones.' };
    }
    try {
      const resultado = await autoUpdater.checkForUpdates();
      const disponible = resultado && resultado.updateInfo ? resultado.updateInfo.version : null;
      if (!disponible || disponible === app.getVersion()) {
        return { ok: true, mensaje: `Ya tiene la última versión (${app.getVersion()}).` };
      }
      return {
        ok: true,
        mensaje:
          `Descargando la versión ${disponible} en segundo plano. ` +
          'Puede seguir trabajando: se instalará sola al cerrar el programa.',
      };
    } catch (error) {
      logger.error(`IPC buscar actualización: ${error.message}`);
      return { ok: false, error: `No se pudo consultar: ${error.message.split('\n')[0]}` };
    }
  });

}

module.exports = { registrarIpc, CANALES };
