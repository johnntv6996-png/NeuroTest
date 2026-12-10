import { Store } from './store.js';

// Извлечение блоков ### ФАЙЛ: путь ... ```код``` из ответа нейросети
export function extractFiles(text) {
  const regex = /### ФАЙЛ:\s*([^\n]+)\n```[a-zA-Z0-9_-]*\n([\s\(\S\)]*?)```/g;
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

// Построчное сравнение старого и нового кода (Diff)
export function renderDiffHtml(oldText, newText) {
  const oldLines = (oldText || '').split('\n');
  const newLines = (newText || '').split('\n');
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  const out = [];

  oldLines.forEach((line) => {
    if (!newSet.has(line) && line.trim()) {
      out.push(`<span class="diff-del">- ${escapeHtml(line)}</span>`);
    }
  });
  newLines.forEach((line) => {
    if (!oldSet.has(line) && line.trim()) {
      out.push(`<span class="diff-add">+ ${escapeHtml(line)}</span>`);
    } else {
      out.push(`<span>  ${escapeHtml(line)}</span>`);
    }
  });
  return out.join('\n') || 'Изменений не обнаружено.';
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Сборка HTML для Live-предпросмотра из виртуальной папки проекта
export function buildPreviewHtml(sourceType = 'projects') {
  const pName = Store.state.activeProject;
  const rawFiles = sourceType === 'workspace'
    ? (Store.state.workspace[pName] || {})
    : Object.fromEntries(
        Object.entries(Store.getActiveProject().files).map(([k, v]) => [k, v.content])
      );

  let html = rawFiles['index.html'] || '<h2>Файл index.html не найден в выбранной папке</h2>';

  // Перехватчик ошибок JS внутри песочницы для кнопки "Исправить ошибку"
  const errorCatcher = `
    <script>
      window.onerror = function(msg, url, line, col) {
        window.parent.postMessage({ type: 'PREVIEW_ERROR', error: msg + ' (строка ' + line + ')' }, '*');
      };
      window.addEventListener('unhandledrejection', function(e) {
        window.parent.postMessage({ type: 'PREVIEW_ERROR', error: 'Promise Error: ' + e.reason }, '*');
      });
    <\/script>
  `;

  // Подставляем локальные CSS и JS из виртуальной папки прямо в страницу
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
