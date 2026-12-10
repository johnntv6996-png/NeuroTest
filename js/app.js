// app.js — UI-слой, связывает Store / API / preview.
// Архитектура оригинала сохранена (импорты модулей, chatHistory, handleSend, render-функции).
// Интерфейс переписан: верхняя панель заменена боковой навигацией, файлы/настройки/предпросмотр
// стали видами вместо модалок, изумрудно-графитовая палитра.

import { Store } from './store.js';
import { callProvider, testProviderKeys, KeyHealth } from './api.js';
import { extractFiles, renderDiffHtml, buildPreviewHtml } from './preview.js';

let chatHistory = [];
let lastPreviewError = '';
let currentView = 'chat';

const $ = (id) => document.getElementById(id);

function initApp() {
  Store.init();
  renderSelectors();
  renderPresets();
  renderSettingsView();
  bindEvents();
  registerSW();
  switchView('chat');
}

function registerSW() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function setStatus(text) {
  $('statusBar').textContent = text;
}

/* ---------- Переключение видов ---------- */
function switchView(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  const target = $(`view-${view}`);
  if (target) target.classList.add('active');
  document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === view));

  const titles = { chat: 'Диалог', files: 'Файлы проекта', preview: 'Live-предпросмотр', settings: 'Настройки' };
  $('viewTitle').textContent = titles[view] || view;

  if (view === 'files') renderFilesView();
  if (view === 'settings') renderSettingsView();
  if (view === 'preview') openPreview();

  // на мобильном — закрыть боковое меню после выбора
  $('sidebar').classList.remove('mobile-open');
}

/* ---------- Селекторы ---------- */
function renderSelectors() {
  const projSel = $('projectSelect');
  projSel.innerHTML = Object.keys(Store.state.projects)
    .map((p) => `<option value="${p}" ${p === Store.state.activeProject ? 'selected' : ''}>📁 ${escapeHtml(p)}</option>`)
    .join('');

  const provOptions = Store.state.providers
    .map((p) => `<option value="${p.id}">${escapeHtml(p.title)} (${p.apiKeys.length} кл.)</option>`)
    .join('');
  $('primaryModel').innerHTML = provOptions;
  $('devModel').innerHTML = provOptions;
  if (Store.state.providers.length > 1) $('devModel').selectedIndex = 1;

  const files = Store.getActiveProject().files;
  const selectedCnt = Object.values(files).filter((f) => f.selected).length;
  $('navFilesBadge').textContent = `${selectedCnt}`;
  $('projNameLabel').textContent = `· ${Store.state.activeProject}`;
}

function renderPresets() {
  $('presetsBar').innerHTML = Store.state.presets
    .map((p, i) => `<button class="small" data-preset="${i}">${escapeHtml(p.label)}</button>`)
    .join('');
}

/* ---------- Сообщения чата ---------- */
function addMessage(roleClass, title, text, modelTitle = '') {
  const card = document.createElement('div');
  card.className = `msg ${roleClass}`;

  const files = extractFiles(text);
  const cleanText = text.replace(/### ФАЙЛ:[^\n]+\n```[\s\S]*?```/g, '').trim();

  card.innerHTML = `
    <div class="msg-header"><span>${escapeHtml(title)}</span><span>${new Date().toLocaleTimeString('ru-RU')}</span></div>
    <div class="msg-body">${escapeHtml(cleanText || (files.length ? 'Сгенерированы файлы ниже:' : text))}</div>
  `;

  files.forEach((f) => {
    const fBox = document.createElement('div');
    fBox.className = 'file-card';
    fBox.innerHTML = `
      <div class="file-card-head">
        <span>📄 ${escapeHtml(f.path)}</span>
        <div class="row-group">
          <button class="small btn-diff">🔍 Diff</button>
          <button class="small btn-draft">💾 В проект</button>
          <button class="small success btn-approve">✅ Утвердить</button>
        </div>
      </div>
      <pre>${escapeHtml(f.content)}</pre>
    `;
    fBox.querySelector('.btn-diff').onclick = () => {
      const old = Store.getActiveProject().files[f.path]?.content || '';
      $('diffBody').innerHTML = renderDiffHtml(old, f.content);
      $('diffModal').classList.add('open');
    };
    fBox.querySelector('.btn-draft').onclick = () => {
      Store.saveToProject(f.path, f.content, true);
      renderSelectors();
      setStatus(`Сохранено в исходники: ${f.path}`);
    };
    fBox.querySelector('.btn-approve').onclick = () => {
      Store.approveToWorkspace(f.path, f.content, modelTitle || title);
      renderSelectors();
      setStatus(`Утверждено в workspace/${Store.state.activeProject}/${f.path} (бэкап создан)`);
    };
    card.appendChild(fBox);
  });

  $('chatArea').appendChild(card);
  $('chatArea').scrollTop = $('chatArea').scrollHeight;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ---------- Отправка (3 режима) ---------- */
async function handleSend(overrideText) {
  const text = (overrideText !== undefined ? overrideText : $('promptInput').value).trim();
  if (!text) return;
  $('promptInput').value = '';
  autoGrow();

  const mode = $('modeSelect').value;
  addMessage('user', '👤 Вы', text);
  chatHistory.push(`ПОЛЬЗОВАТЕЛЬ: ${text}`);
  if (chatHistory.length > 8) chatHistory = [chatHistory[0], ...chatHistory.slice(-7)];

  $('btnSend').disabled = true;
  try {
    if (mode === 'solo') {
      const pId = $('primaryModel').value;
      const prov = Store.state.providers.find((p) => p.id === pId);
      setStatus(`⏳ ${prov.title} думает…`);
      const reply = await callProvider(pId, 'universal', chatHistory, setStatus);
      addMessage('developer', `🤖 ${prov.title}`, reply, prov.title);
      chatHistory.push(`АССИСТЕНТ: ${reply}`);
    } else if (mode === 'chain') {
      const archId = $('primaryModel').value;
      const devId = $('devModel').value;
      const archProv = Store.state.providers.find((p) => p.id === archId);
      const devProv = Store.state.providers.find((p) => p.id === devId);
      setStatus(`⏳ Архитектор (${archProv.title}) составляет ТЗ…`);
      const archReply = await callProvider(archId, 'architect', chatHistory, setStatus);
      addMessage('architect', `🔵 Архитектор: ${archProv.title}`, archReply, archProv.title);
      chatHistory.push(`АРХИТЕКТОР: ${archReply}`);
      setStatus(`⏳ Разработчик (${devProv.title}) пишет код…`);
      const devReply = await callProvider(devId, 'developer', [...chatHistory], setStatus);
      addMessage('developer', `🟢 Разработчик: ${devProv.title}`, devReply, devProv.title);
      chatHistory.push(`РАЗРАБОТЧИК: ${devReply}`);
    } else if (mode === 'compare') {
      // Исправление: compare теперь использует историю диалога (оригинал — только текущий запрос).
      const activeProvs = Store.state.providers.filter((p) => p.apiKeys.length > 0);
      if (!activeProvs.length) throw new Error('Добавьте ключи хотя бы одному провайдеру.');
      setStatus(`⏳ Консилиум (${activeProvs.length} моделей)…`);
      await Promise.all(
        activeProvs.map(async (prov) => {
          try {
            const ans = await callProvider(prov.id, 'universal', chatHistory, setStatus);
            addMessage('developer', `⚖️ ${prov.title}`, ans, prov.title);
          } catch (e) {
            addMessage('developer', `⚠️ ${prov.title}`, `Ошибка: ${e.message}`);
          }
        })
      );
    }
    setStatus('✅ Готово');
  } catch (err) {
    setStatus(`❌ ${err.message}`);
    addMessage('developer', '⚠️ Системная ошибка', err.message);
  } finally {
    $('btnSend').disabled = false;
    renderSelectors();
  }
}

/* ---------- Вид: Файлы ---------- */
function renderFilesView() {
  const pName = Store.state.activeProject;
  const proj = Store.getActiveProject();
  const work = Store.state.workspace[pName] || {};

  const projEntries = Object.entries(proj.files);
  $('projFileList').innerHTML = projEntries.length
    ? projEntries.map(([path, info]) => `
      <div class="file-row">
        <input type="checkbox" class="chk-ctx" data-path="${escapeHtml(path)}" ${info.selected ? 'checked' : ''} aria-label="Включить ${escapeHtml(path)} в контекст" />
        <code>${escapeHtml(path)}</code>
        <span class="spacer"></span>
        <span class="muted-label">${info.content.length} сим.</span>
        <button class="small danger btn-del-proj" data-path="${escapeHtml(path)}" aria-label="Удалить">🗑️</button>
      </div>`).join('')
    : '<p class="muted-label">Папка пуста. Загрузите файлы или сохраните из чата.</p>';

  const workEntries = Object.entries(work);
  $('workFileList').innerHTML = workEntries.length
    ? workEntries.map(([path]) => `<div class="file-row"><span>✅</span><code>${escapeHtml(path)}</code></div>`).join('')
    : '<p class="muted-label">Пока нет утверждённых файлов.</p>';

  const backups = Object.entries(Store.state.backups);
  $('backupList').innerHTML = backups.length
    ? backups.map(([model, list]) => `<div class="file-row"><span>📦</span><code>${escapeHtml(model)}</code><span class="spacer"></span><span class="muted-label">${list.length} версий</span></div>`).join('')
    : '<p class="muted-label">Бэкапов пока нет.</p>';

  // обработчики
  document.querySelectorAll('.chk-ctx').forEach((chk) => {
    chk.onchange = (e) => {
      proj.files[e.target.dataset.path].selected = e.target.checked;
      Store.save();
      renderSelectors();
    };
  });
  document.querySelectorAll('.btn-del-proj').forEach((btn) => {
    btn.onclick = (e) => {
      if (confirm(`Удалить файл ${e.target.dataset.path} из проекта?`)) {
        delete proj.files[e.target.dataset.path];
        Store.save();
        renderSelectors();
        renderFilesView();
      }
    };
  });
}

/* ---------- Вид: Настройки ---------- */
function renderSettingsView() {
  const list = $('providersList');
  list.innerHTML = Store.state.providers.map((p, idx) => {
    const dots = p.apiKeys
      .map((_, kIdx) => {
        const st = KeyHealth[`${p.id}_${kIdx}`] || 'idle';
        const cls = st === 'idle' ? '' : ` ${st}`;
        return `<span class="dot${cls}" title="Ключ #${kIdx + 1}: ${st}"></span>`;
      })
      .join(' ');
    return `
      <div class="provider-card">
        <div class="provider-card-head">
          <b>${escapeHtml(p.title)}</b>
          <div class="row-group"><span class="key-dots">${dots}</span><button class="small btn-ping" data-id="${p.id}">🩺 Тест</button></div>
        </div>
        <input class="inp-url" data-idx="${idx}" value="${escapeHtml(p.baseUrl)}" placeholder="Base URL" aria-label="Base URL" />
        <input class="inp-model" data-idx="${idx}" value="${escapeHtml(p.model)}" placeholder="Model ID" aria-label="Model ID" />
        <input class="inp-maxtok" data-idx="${idx}" type="number" value="${p.maxTokens}" placeholder="max_tokens" aria-label="max_tokens" />
        <textarea class="inp-keys" data-idx="${idx}" rows="2" placeholder="API ключи через запятую" aria-label="API ключи">${escapeHtml(p.apiKeys.join(', '))}</textarea>
      </div>`;
  }).join('');

  const profiles = Object.keys(Store.state.ruleProfiles);
  const activeProf = Store.getActiveProject().ruleProfile;
  $('settingsProfile').innerHTML = profiles.map((r) => `<option value="${r}" ${r === activeProf ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('');
  $('rulesEditor').value = (Store.state.ruleProfiles[activeProf] || []).join('\n');
  $('ghRepo').value = Store.state.github.repo;
  $('ghBranch').value = Store.state.github.branch;
  $('ghToken').value = Store.state.github.token;

  document.querySelectorAll('.btn-ping').forEach((btn) => {
    btn.onclick = async (e) => {
      e.target.textContent = '⏳…';
      await testProviderKeys(e.target.dataset.id, renderSettingsView);
    };
  });
}

function saveSettings() {
  document.querySelectorAll('.inp-url').forEach((el) => (Store.state.providers[el.dataset.idx].baseUrl = el.value.trim()));
  document.querySelectorAll('.inp-model').forEach((el) => (Store.state.providers[el.dataset.idx].model = el.value.trim()));
  document.querySelectorAll('.inp-maxtok').forEach((el) => (Store.state.providers[el.dataset.idx].maxTokens = Number(el.value) || 4092));
  document.querySelectorAll('.inp-keys').forEach((el) => {
    Store.state.providers[el.dataset.idx].apiKeys = el.value.split(',').map((k) => k.trim()).filter(Boolean);
  });
  const prof = $('settingsProfile').value;
  Store.getActiveProject().ruleProfile = prof;
  Store.state.ruleProfiles[prof] = $('rulesEditor').value.split('\n').map((s) => s.trim()).filter(Boolean);
  Store.state.github = {
    repo: $('ghRepo').value.trim(),
    branch: $('ghBranch').value.trim() || 'main',
    token: $('ghToken').value.trim()
  };
  Store.save();
  renderSelectors();
  setStatus('✅ Настройки сохранены');
}

/* ---------- Предпросмотр ---------- */
function openPreview() {
  lastPreviewError = '';
  $('previewErrorBox').classList.add('hidden');
  const src = $('previewSource').value;
  $('previewFrame').srcdoc = buildPreviewHtml(src);
}

// Исправление: валидация источника postMessage (оригинал принимал любое сообщение).
window.addEventListener('message', (e) => {
  const iframe = $('previewFrame');
  if (e.source !== iframe.contentWindow) return;
  if (e.data?.type === 'PREVIEW_ERROR') {
    lastPreviewError = e.data.error;
    $('previewErrorText').textContent = lastPreviewError;
    $('previewErrorBox').classList.remove('hidden');
  }
});

/* ---------- Привязка событий ---------- */
function autoGrow() {
  const ta = $('promptInput');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}

function bindEvents() {
  // Навигация
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => switchView(btn.dataset.view);
  });
  $('btnSidebarToggle').onclick = () => $('sidebar').classList.toggle('collapsed');
  $('btnMenuOpen').onclick = () => $('sidebar').classList.toggle('mobile-open');

  // Проекты
  $('projectSelect').onchange = (e) => {
    Store.state.activeProject = e.target.value;
    Store.save();
    renderSelectors();
    if (currentView === 'files') renderFilesView();
    if (currentView === 'settings') renderSettingsView();
  };
  $('btnNewProject').onclick = () => {
    const name = prompt('Имя нового проекта (латиницей, например fitness_app):');
    if (!name || !name.trim()) return;
    const clean = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    Store.state.activeProject = clean;
    Store.ensureProject(clean);
    Store.save();
    renderSelectors();
    if (currentView === 'files') renderFilesView();
    setStatus(`Создан проект: ${clean}`);
  };

  // Режим и чат
  $('modeSelect').onchange = (e) => {
    $('devModel').classList.toggle('hidden', e.target.value !== 'chain');
  };
  $('btnClearChat').onclick = () => {
    if (!confirm('Очистить ленту и историю диалога?')) return;
    chatHistory = [];
    $('chatArea').innerHTML = '';
    setStatus('Чат очищен.');
  };
  $('btnSend').onclick = () => handleSend();
  $('promptInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); }
  });
  $('promptInput').addEventListener('input', autoGrow);
  $('presetsBar').addEventListener('click', (e) => {
    const idx = e.target?.dataset?.preset;
    if (idx !== undefined) {
      $('promptInput').value = Store.state.presets[idx].text;
      autoGrow();
      $('promptInput').focus();
    }
  });

  // Голосовой ввод
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    $('btnVoice').disabled = true;
    $('btnVoice').title = 'Голосовой ввод не поддерживается';
  } else {
    const rec = new SpeechRec();
    rec.lang = 'ru-RU';
    rec.interimResults = false;
    let listening = false;
    $('btnVoice').onclick = () => {
      if (listening) { rec.stop(); return; }
      try { rec.start(); listening = true; $('btnVoice').textContent = '🔴'; setStatus('Слушаю…'); } catch {}
    };
    rec.onresult = (e) => {
      $('promptInput').value = ($('promptInput').value + ' ' + e.results[0][0].transcript).trim();
      autoGrow();
    };
    rec.onend = () => { listening = false; $('btnVoice').textContent = '🎙️'; setStatus('Готово'); };
    rec.onerror = (e) => { listening = false; $('btnVoice').textContent = '🎙️'; setStatus(`Голос: ${e.error}`); };
  }

  // Файлы
  $('btnUploadFiles').onclick = () => $('fileUploader').click();
  $('fileUploader').onchange = async (e) => {
    for (const file of e.target.files) {
      const content = await file.text();
      Store.saveToProject(file.name, content, true);
    }
    renderSelectors();
    renderFilesView();
    e.target.value = '';
  };

  // Предпросмотр
  $('previewSource').onchange = openPreview;
  $('btnToggleMobile').onclick = () => $('previewFrame').classList.toggle('mobile');
  $('btnFixError').onclick = () => {
    switchView('chat');
    handleSend(`В песочнице возникла ошибка JavaScript: "${lastPreviewError}". Найди причину в файлах проекта и исправь её.`);
  };

  // Настройки
  $('settingsProfile').onchange = (e) => {
    $('rulesEditor').value = (Store.state.ruleProfiles[e.target.value] || []).join('\n');
  };
  $('btnSaveSettings').onclick = saveSettings;
  $('btnExportCfg').onclick = () => {
    const withSecrets = confirm('Включить ключи и токен GitHub в экспорт?\n\nОтмена = БЕЗ секретов (рекомендуется). ОК = С секретами.');
    Store.exportConfig(withSecrets);
  };
  $('btnImportCfg').onclick = () => $('cfgUploader').click();
  $('cfgUploader').onchange = async (e) => {
    if (e.target.files[0]) {
      await Store.importConfig(e.target.files[0]);
      renderSelectors();
      renderSettingsView();
      setStatus('✅ Конфиг импортирован');
    }
    e.target.value = '';
  };
  $('btnZip').onclick = async () => {
    try { await Store.downloadZip(); setStatus('✅ ZIP создан'); }
    catch (e) { setStatus(`❌ ${e.message}`); }
  };
  $('btnGithubPush').onclick = async () => {
    try {
      setStatus('⏳ Отправка workspace на GitHub…');
      const ok = await Store.pushWorkspaceToGithub();
      setStatus(`✅ Отправлено файлов: ${ok}`);
    } catch (e) { setStatus(`❌ ${e.message}`); }
  };

  // Модалки
  document.querySelectorAll('.close-modal').forEach((btn) => {
    btn.onclick = () => btn.closest('.modal').classList.remove('open');
  });
  document.querySelectorAll('.modal').forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('open'); });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal.open').forEach((m) => m.classList.remove('open')); });
}

initApp();
