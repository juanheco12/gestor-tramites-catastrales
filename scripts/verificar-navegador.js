'use strict';

/**
 * Antes de compilar: el instalador lleva SOLO las versiones de Chromium que
 * usa el Playwright instalado, listadas a mano en build.extraResources.
 * Con un comodín ("chromium-*") se colaban también versiones viejas o de
 * otros proyectos, y el instalador pasaba de 300 a 550 MB. Con la lista
 * exacta, si se actualiza Playwright hay que actualizarla; este script
 * detiene la publicación si no coinciden o si el navegador no está en disco,
 * en vez de publicar un instalador sin el navegador que necesita.
 */
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '..');
const paquete = require(path.join(raiz, 'package.json'));
const { browsers } = require(path.join(raiz, 'node_modules/playwright-core/browsers.json'));

const recurso = (paquete.build.extraResources || []).find((r) => r.to === 'ms-playwright');
if (!recurso) {
  console.error('No hay extraResources hacia "ms-playwright" en package.json.');
  process.exit(1);
}

const carpeta = (nombre) => nombre.replace(/-/g, '_');
const necesarios = browsers
  .filter((b) => ['chromium', 'chromium-headless-shell', 'winldd'].includes(b.name))
  .map((b) => `${carpeta(b.name)}-${b.revision}`);

const problemas = [];
for (const dir of necesarios) {
  if (!recurso.filter.includes(`${dir}/**`)) {
    problemas.push(`falta "${dir}/**" en build.extraResources.filter`);
  }
  if (!fs.existsSync(path.join(recurso.from, dir))) {
    problemas.push(`no existe ${path.join(recurso.from, dir)} (ejecute "npx playwright install chromium")`);
  }
}

if (problemas.length > 0) {
  console.error(`El navegador del instalador no coincide con Playwright:\n - ${problemas.join('\n - ')}`);
  process.exit(1);
}
console.log(`Navegador del instalador verificado: ${necesarios.join(', ')}`);
