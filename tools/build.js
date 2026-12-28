// Bundle src/ui/main.js and inline it into dist/index.html. `--serve` serves dist/ and rebuilds on change.
import * as esbuild from 'esbuild';
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, resolve, join, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const serve = process.argv.includes('--serve');
const exists = p => access(p).then(() => true, () => false);

// Modules written separately may be absent: substitute an empty module.
const optional = {
  name: 'optional-modules',
  setup(build) {
    build.onResolve({ filter: /\/(displays|audio|plant|ics)\.js$/ }, async args => {
      const path = resolve(args.resolveDir, args.path);
      if (await exists(path)) return null;
      console.warn('missing, stubbed:', args.path);
      return { path, namespace: 'stub', watchFiles: [path] };
    });
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export {};', loader: 'js' }));
  },
};

// `import source from 'sim-worker'` gives the physics thread as text, so the game stays one file.
const worker = {
  name: 'sim-worker',
  setup(build) {
    build.onResolve({ filter: /^sim-worker$/ }, () => ({ path: 'sim-worker', namespace: 'worker' }));
    build.onLoad({ filter: /.*/, namespace: 'worker' }, async () => {
      const r = await esbuild.build({ entryPoints: [join(root, 'src/ui/worker.js')], bundle: true, format: 'iife', target: 'es2022', minify: true, write: false, metafile: true, charset: 'utf8' });
      return { contents: r.outputFiles[0].text, loader: 'text', watchFiles: Object.keys(r.metafile.inputs).map(f => resolve(f)) };
    });
  },
};

const emit = {
  name: 'inline-html',
  setup(build) {
    build.onEnd(async result => {
      if (result.errors.length) return;
      const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
      const html = await readFile(join(root, 'src/index.html'), 'utf8');
      await mkdir(dist, { recursive: true });
      await writeFile(join(dist, 'index.html'), html.replace('<!-- APP -->', () => `<script type="module">\n${js}</script>`));
      console.log(`dist/index.html ${(js.length / 1024).toFixed(0)} kB of script`);
    });
  },
};

const options = {
  entryPoints: [join(root, 'src/ui/main.js')], bundle: true, format: 'esm', target: 'es2022', minify: !serve, loader: { '.css': 'text' },
  write: false, plugins: [optional, worker, emit], logLevel: 'warning', legalComments: 'none', charset: 'utf8',
};

if (serve) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.ics': 'text/calendar' };
  const port = +process.env.PORT || 8080;
  createServer(async (req, res) => {
    const rel = normalize(decodeURIComponent(req.url.split('?')[0])).replace(/^[/\\]+/, '') || 'index.html';
    try {
      const file = join(dist, rel);
      if (!file.startsWith(dist)) throw new Error('outside dist');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404); res.end('not found'); }
  }).listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/  (add ?mock for the mock plant)`));
} else {
  await esbuild.build(options);
}
