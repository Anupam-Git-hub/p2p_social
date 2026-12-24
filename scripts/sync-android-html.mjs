import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcHtml = path.join(rootDir, 'p2p-room.html');
const destDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'assets');
const destHtml = path.join(destDir, 'p2p-room.html');

if (!fs.existsSync(srcHtml)) {
  console.error('Missing p2p-room.html. Run "npm run build" first.');
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(srcHtml, destHtml);
console.log(`Synced ${srcHtml} -> ${destHtml}`);
