'use strict';

process.env.PREVIEW_MODE = process.env.PREVIEW_MODE || '1';
process.env.STORAGE_DRIVER = process.env.STORAGE_DRIVER || 'local';
process.env.APP_URL = process.env.APP_URL || 'http://127.0.0.1:3000';

const { spawnSync } = require('child_process');
const path = require('path');

const seed = spawnSync(process.execPath, [path.join(__dirname, 'seed-preview.js')], {
  stdio: 'inherit',
  env: process.env,
});
if (seed.status !== 0) process.exit(seed.status || 1);

const build = spawnSync('npx', ['esbuild', 'src/agentation-preview.jsx', '--bundle', '--outfile=public/js/agentation.js', '--format=iife'], {
  stdio: 'inherit',
  cwd: path.join(__dirname, '..'),
  env: process.env,
});
if (build.status !== 0) process.exit(build.status || 1);

const { createApp } = require('../src/app');

createApp()
  .then(({ app, config }) => {
    const port = Number(process.env.PORT || config.port || 3000);
    app.listen(port, '127.0.0.1', () => {
      console.log(`Preview: http://127.0.0.1:${port}`);
    });
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
