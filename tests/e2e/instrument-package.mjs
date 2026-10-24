import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackage, extractAll } from '@electron/asar';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, 'dist/linux-unpacked');
const target = path.join(root, 'dist/linux-e2e');
const unpackedAsar = path.join(root, 'dist/e2e-asar');
const loader = path.join(root, 'node_modules/playwright-core/lib/server/electron/loader.js');

if (!fs.existsSync(path.join(source, 'whatsapp-dual'))) {
  throw new Error('Build dist/linux-unpacked first with npm run build:linux -- --linux deb AppImage');
}

for (const directory of [target, unpackedAsar]) {
  fs.rmSync(directory, { recursive: true, force: true });
}
fs.cpSync(source, target, { recursive: true });

const asarPath = path.join(target, 'resources/app.asar');
extractAll(asarPath, unpackedAsar);
const mainPath = path.join(unpackedAsar, 'src/main/main.js');
const main = fs.readFileSync(mainPath, 'utf8');
fs.writeFileSync(mainPath, `require(${JSON.stringify(loader)});\n${main}`);
await createPackage(unpackedAsar, asarPath);

fs.rmSync(unpackedAsar, { recursive: true, force: true });
console.log('Instrumented package created at dist/linux-e2e');
