#!/usr/bin/env node
/** Bundles the avatar engine into one self-contained HTML page for the app's web view. */
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const out = path.join(root, '..', 'assets', 'avatar', 'engine.html');

const result = esbuild.buildSync({
  entryPoints: [path.join(root, 'src/main.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['safari16', 'chrome100'],
  loader: { '.json': 'json' },
  write: false,
  legalComments: 'none',
});
const js = result.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
#stage{display:block;width:100vw;height:100vh;touch-action:none}</style></head>
<body><canvas id="stage"></canvas><script>${js}</script></body></html>`;
fs.writeFileSync(out, html);
console.log(`engine.html ${(html.length / 1024 / 1024).toFixed(2)} MB`);
