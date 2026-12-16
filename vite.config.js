import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 单文件产物默认使用 <script type="module">；改成经典脚本后，
// 部分浏览器 / WebView 直接双击 file:// 打开时也不会受模块脚本限制影响。
function classicSingleFileOutput() {
  let outDir = 'dist';
  return {
    name: 'texsketch-classic-single-file',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const file = path.join(outDir, 'index.html');
      if (!fs.existsSync(file)) return;
      let html = fs.readFileSync(file, 'utf8');
      html = html.replace(/<script type="module" crossorigin>/g, '<script>');
      if (!html.startsWith('\uFEFF')) html = '\uFEFF' + html;
      fs.writeFileSync(file, html, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [viteSingleFile(), classicSingleFileOutput()],
  build: {
    target: 'es2018',
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 100_000,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
});
