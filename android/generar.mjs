// Genera el proyecto de Android a partir de twa-manifest.json (lo usa armar-apk.yml).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(process.cwd() + '/');
const { TwaGenerator, TwaManifest, ConsoleLog } = require('@bubblewrap/core');

const [, , origen, destino] = process.argv;
mkdirSync(destino, { recursive: true });
const manifiesto = await TwaManifest.fromFile(origen);
await new TwaGenerator().createTwaProject(destino, manifiesto, new ConsoleLog('generar'));
console.log('Proyecto listo en', destino);
process.exit(0);
