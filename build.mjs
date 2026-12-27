import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

// Bundle the maintained sources into one portable, offline HTML file.
const template = readFileSync('src/template.html', 'utf8');
const sdk = await build({entryPoints:['src/supabase-sdk.js'],bundle:true,minify:true,format:'iife',globalName:'SupabaseSDK',platform:'browser',write:false,legalComments:'inline'});
const output = template
  .replace('/* APP_STYLES */', readFileSync('src/styles.css', 'utf8'))
  .replace('// SUPABASE_SDK', () => sdk.outputFiles[0].text.replace(/<\/script/gi,'<\\/script'))
  .replace('// CLOUD_CONFIG', () => readFileSync('src/cloud-config.js', 'utf8'))
  .replace('// CLOUD_SCRIPT', () => readFileSync('src/cloud.js', 'utf8'))
  .replace('// PDF_ENGINE', readFileSync('src/pdf.js', 'utf8'))
  .replace('// APP_SCRIPT', readFileSync('src/app.js', 'utf8'));
writeFileSync('index.html', output);
mkdirSync('public', { recursive: true });
writeFileSync('public/index.html', output);
console.log('Built index.html and public/index.html');
