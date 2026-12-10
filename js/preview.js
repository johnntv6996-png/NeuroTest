// preview.js — извлечение файлов, diff, сборка preview.
// Архитектура оригинала сохранена (экспорт extractFiles, renderDiffHtml, buildPreviewHtml).
// Исправления: regex файлов, LCS-diff вместо множеств, валидация источника postMessage.

import { Store } from './store.js';

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Исправление: regex оригинала /[\s\(\S\)]*? — избыточный и сбивающий класс.
// Теперь: [\s\S]*? — корректный «любой символ, нежадный».
export function extractFiles(text) {
  const regex = /### ФАЙЛ:\s*([^\n]+)\n```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g;
  const files = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    files.push({
      path: match[1].trim().replace(/^\/+/, ''),
      content: match[2].trim()
    });
  }
  return files;
}

// Исправление: настоящий diff на базе LCS (наибольшая общая подпоследовательность).
// Оригинал использовал множества строк — ломался на повторах и сдвигах.
function lcsDiff(oldText, newText) {
  const a = (oldText || '').split('\n');
  const b = (newText || '').split('\n');
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) { out.push({ t: 'eq', x: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: 'del', x: a[i] }); i++; }
    else { out.push({ t: 'add', x: b[j] }); j++; }
  }
  while (i < m) out.push({ t: 'del', x: a[i++] });
  while (j < n) out.push({ t: 'add', x: b[j++] });
  return out;
}

export function renderDiffHtml(oldText, newText) {
  const diff = lcsDiff(oldText, newText);
  if (!diff.some((r) => r.t !== 'eq')) return 'Изменений не обнаружено.';
  return diff
    .map((r) => {
      const x = escapeHtml(r.x);
      if (r.t === 'add') return `<span class="diff-add">+ ${x}</span>`;
      if (r.t === 'del') return `<span class="diff-del">- ${x}</span>`;
      return `<span>  ${x}</span>`;
    })
    .join('\n');
}

export function buildPreviewHtml(sourceType = 'projects') {
  const pName = Store.state.activeProject;
  const rawFiles = sourceType === 'workspace'
    ? (Store.state.workspace[pName] || {})
    : Object.fromEntries(
        Object.entries(Store.getActiveProject().files).map(([k, v]) => [k, v.content])
      );

  let html = rawFiles['index.html'] || '<h2 style="font-family:sans-serif;color:#333">Файл index.html не найден в выбранной папке</h2>';

  // Перехватчик ошибок JS внутри песочницы для кнопки "Исправить ошибку".
  // Примечание: песочница (sandbox без allow-same-origin) имеет origin "null",
  // поэтому postMessage вынужден идти с targetOrigin '*'. Защита — на приёмнике
  // в app.js через проверку event.source === iframe.contentWindow.
  const errorCatcher = `
    <script>
      window.onerror = function(msg, url, line, col) {
        try { window.parent.postMessage({ type: 'PREVIEW_ERROR', error: msg + ' (строка ' + line + ', кол ' + col + ')' }, '*'); } catch(e) {}
        return false;
      };
      window.addEventListener('unhandledrejection', function(e) {
        try { window.parent.postMessage({ type: 'PREVIEW_ERROR', error: 'Promise Error: ' + (e.reason && e.reason.message ? e.reason.message : e.reason) }, '*'); } catch(err) {}
      });
    <\/script>
  `;

  html = html.replace(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/gi, (tag, href) => {
    const clean = href.replace(/^\.?\//, '');
    return rawFiles[clean] ? `<style>\n${rawFiles[clean]}\n</style>` : tag;
  });

  html = html.replace(/<script[^>]+src=["']([^"']+\.js)["'][^>]*><\/script>/gi, (tag, src) => {
    const clean = src.replace(/^\.?\//, '');
    return rawFiles[clean] ? `<script type="module">\n${rawFiles[clean]}\n<\/script>` : tag;
  });

  return errorCatcher + html;
}
