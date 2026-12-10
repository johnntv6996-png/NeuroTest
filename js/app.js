import { Store } from './store.js';
import { callProvider, testProviderKeys, KeyHealth } from './api.js';
import { extractFiles, renderDiffHtml, buildPreviewHtml } from './preview.js';

let chatHistory = [];
let lastPreviewError = '';

const $ = (id) => document.getElementById(id);

function initApp() {
  Store.init();
  renderSelectors();
  renderPresets();
  bindEvents();
  registerSW();
}

function registerSW() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function renderSelectors() {
  // Список проектов
  const projSel = $('projectSelect');
  projSel.innerHTML = Object.keys(Store.state.projects)
    .map((p) => `<option value="${p}" ${p === Store.state.activeProject ? 'selected' : ''}>📁 ${p}</option>`)
    .join('');

  // Списки провайдеров
  const provOptions = Store.state.providers
    .map((p) => `<option value="${p.id}">${p.title} (${p.apiKeys.length} кл.)</option>`)
    .join('');
  $('primaryModel').innerHTML = provOptions;
  $('devModel').innerHTML = provOptions;
  if (Store.state.providers.length > 1) {
    $('devModel').selectedIndex = 1;
  }

  // Счетчик отмеченных файлов
  const files = Store.getActiveProject().files;
  const selectedCnt = Object.values(files).filter((f) => f.selected).length;
  $('filesBadge').textContent = `${selectedCnt}/${Object.keys(files).length}`;
}

function renderPresets() {
  $('presetsBar').innerHTML = Store.state.presets
    .map((p, i) => `<button class="small" data-preset="${i}">${p.label}</button>`)
    .join('');
}

function addMessage(roleClass, title, text, modelTitle = '') {
  const card = document.createElement('div');
  card.className = `msg ${roleClass}`;

  const files = extractFiles(text);
  const cleanText = text.replace(/### ФАЙЛ:[^\n]+\n```[\s\(\S\)]*?```/g, '').trim();

  card.innerHTML = `
    <div class="msg-header"><span>${title}</span><span>${new Date().toLocaleTimeString('ru-RU')}</span></div>
    <div class="msg-body">${escapeHtml(cleanText || (files.length ? 'Сгенерированы файлы ниже:' : text))}</div>
  `;

  files.forEach((f) => {
    const fBox = document.createElement('div');
    fBox.className = 'file-card';
    fBox.innerHTML = `
      <div class="file-card-head">
        <span>📄 ${f.path}</span>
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
      alert(`Сохранено в исходники проекта: ${f.path}`);
    };
    fBox.querySelector('.btn-approve').onclick = () => {
      Store.approveToWorkspace(f.path, f.content, modelTitle || title);
      renderSelectors();
      alert(`Утверждено в workspace/${Store.state.activeProject}/${f.path} (бэкап создан)`);
    };

    card.appendChild(fBox);
  });

  $('chatArea').appendChild(card);
  $('chatArea').scrollTop = $('chatArea').scrollHeight;
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function handleSend() {
  const text = $('promptInput').value.trim();
  if (!text) return;
  $('promptInput').value = '';

  const mode = $('modeSelect').value;
  addMessage('user', '👤 Вы', text);
  chatHistory.push(`ПОЛЬЗОВАТЕЛЬ: ${text}`);
  if (chatHistory.length > 8) chatHistory = [chatHistory[0], ...chatHistory.slice(-7)];

  const statusEl = $('statusBar');

  try {
    if (mode === 'solo') {
      const pId = $('primaryModel').value;
      const prov = Store.state.providers.find((p) => p.id === pId);
      statusEl.textContent = `⏳ ${prov.title} думает...`;
      const reply = await callProvider(pId, 'universal', chatHistory, (s) => (statusEl.textContent = s));
      addMessage('developer', `🤖 ${prov.title}`, reply, prov.title);
      chatHistory.push(`АССИСТЕНТ: ${reply}`);
    } else if (mode === 'chain') {
      const archId = $('primaryModel').value;
      const devId = $('devModel').value;
      const archProv = Store.state.providers.find((p) => p.id === archId);
      const devProv = Store.state.providers.find((p) => p.id === devId);

      statusEl.textContent = `⏳ Архитектор (${archProv.title}) составляет ТЗ...`;
      const archReply = await callProvider(archId, 'architect', chatHistory, (s) => (statusEl.textContent = s));
      addMessage('architect', `🔵 Архитектор: ${archProv.title}`, archReply, archProv.title);
      chatHistory.push(`АРХИТЕКТОР: ${archReply}`);

      statusEl.textContent = `⏳ Разработчик (${devProv.title}) пишет код...`;
      const devReply = await callProvider(devId, 'developer', chatHistory, (s) => (statusEl.textContent = s));
      addMessage('developer', `🟢 Разработчик: ${devProv.title}`, devReply, devProv.title);
      chatHistory.push(`РАЗРАБОТЧИК: ${devReply}`);
    } else if (mode === 'compare') {
      const activeProvs = Store.state.providers.filter((p) => p.apiKeys.length > 0);
      if (!activeProvs.length) throw new Error('Добавьте ключи хотя бы одному провайдеру.');
      statusEl.textContent = `⏳ Консилиум (${activeProvs.length} моделей)...`;

      await Promise.all(
        activeProvs.map(async (prov) => {
          try {
            const ans = await callProvider(prov.id, 'universal', [`ЗАПРОС: ${text}`]);
            addMessage('developer', `⚖️ ${prov.title}`, ans, prov.title);
          } catch (e) {
            addMessage('developer', `⚠️ ${prov.title}`, `Ошибка: ${e.message}`);
          }
        })
      );
    }
    statusEl.textContent = '✅ Готово';
  } catch (err) {
    statusEl.textContent = `❌ ${err.message}`;
    addMessage('developer', '⚠️ Системная ошибка', err.message);
  }
}
function renderFilesModal() {
  const pName = Store.state.activeProject;
  const proj = Store.getActiveProject();
  const work = Store.state.workspace[pName] || {};

  // Профиль правил для проекта
  const profOpts = Object.keys(Store.state.ruleProfiles)
    .map((r) => `<option value="${r}" ${r === proj.ruleProfile ? 'selected' : ''}>${r}</option>`)
    .join('');

  let html = `
    <div class="row-group">
      <span>Профиль правил проекта:</span>
      <select id="projRuleProfile">${profOpts}</select>
      <button class="small" id="btnUploadFiles">📂 Загрузить файлы</button>
      <input type="file" id="fileUploader" multiple hidden />
    </div>
    <h4>1. Исходники проекта (projects/${pName}/) — отметьте галочками для контекста ИИ:</h4>
  `;

  const projEntries = Object.entries(proj.files);
  if (!projEntries.length) html += `<p style="color:var(--muted)">Папка пуста. Загрузите файлы или сохраните из чата.</p>`;
  projEntries.forEach(([path, info]) => {
    html += `
      <div class="row-group" style="justify-content:space-between; background:var(--bg); padding:6px 10px; border-radius:8px;">
        <label class="row-group">
          <input type="checkbox" class="chk-ctx" data-path="${path}" ${info.selected ? 'checked' : ''} />
          <span>${path}</span>
        </label>
        <button class="small danger btn-del-proj" data-path="${path}">🗑️</button>
      </div>
    `;
  });

  html += `<h4>2. Утвержденная рабочая папка (workspace/${pName}/):</h4>`;
  const workEntries = Object.entries(work);
  if (!workEntries.length) html += `<p style="color:var(--muted)">Пока нет утвержденных файлов.</p>`;
  workEntries.forEach(([path]) => {
    html += `<div class="badge">✅ ${path}</div>`;
  });

  html += `<h4>3. Бэкапы по нейросетям (backups/):</h4>`;
  Object.entries(Store.state.backups).forEach(([model, list]) => {
    html += `<div style="font-size:12px; color:var(--muted)">📦 <b>${model}</b>: сохранено версий — ${list.length}</div>`;
  });

  $('filesModalBody').innerHTML = html;

  $('projRuleProfile').onchange = (e) => {
    proj.ruleProfile = e.target.value;
    Store.save();
  };
  $('btnUploadFiles').onclick = () => $('fileUploader').click();
  $('fileUploader').onchange = async (e) => {
    for (const file of e.target.files) {
      const content = await file.text();
      Store.saveToProject(file.name, content, true);
    }
    renderSelectors();
    renderFilesModal();
  };
  document.querySelectorAll('.chk-ctx').forEach((chk) => {
    chk.onchange = (e) => {
      proj.files[e.target.dataset.path].selected = e.target.checked;
      Store.save();
      renderSelectors();
    };
  });
  document.querySelectorAll('.btn-del-proj').forEach((btn) => {
    btn.onclick = (e) => {
      delete proj.files[e.target.dataset.path];
      Store.save();
      renderSelectors();
      renderFilesModal();
    };
  });
}

function renderSettingsModal() {
  let html = `<h4>Провайдеры и пулы API-ключей (через запятую):</h4>`;
  Store.state.providers.forEach((p, idx) => {
    const dots = p.apiKeys
      .map((_, kIdx) => {
        const st = KeyHealth[`${p.id}_${kIdx}`] || 'ok';
        return `<span class="dot ${st}" title="Ключ #${kIdx + 1}"></span>`;
      })
      .join(' ');

    html += `
      <div style="background:var(--bg); padding:10px; border-radius:8px; display:flex; flex-direction:column; gap:6px;">
        <div class="row-group" style="justify-content:space-between;">
          <b>${p.title}</b>
          <div class="row-group">${dots} <button class="small btn-ping" data-id="${p.id}">🩺 Тест ключей</button></div>
        </div>
        <input class="inp-url" data-idx="${idx}" value="${p.baseUrl}" placeholder="Base URL" />
        <input class="inp-model" data-idx="${idx}" value="${p.model}" placeholder="Model ID" />
        <textarea class="inp-keys" data-idx="${idx}" rows="2" placeholder="API ключи через запятую">${p.apiKeys.join(', ')}</textarea>
      </div>
    `;
  });

  const activeProf = Store.getActiveProject().ruleProfile;
  html += `
    <h4>Строгие правила для профиля "${activeProf}" (каждое с новой строки):</h4>
    <textarea id="rulesEditor" rows="4">${(Store.state.ruleProfiles[activeProf] || []).join('\n')}</textarea>
    <h4>GitHub (для прямого пуша утвержденной папки workspace):</h4>
    <div class="row-group">
      <input id="ghRepo" value="${Store.state.github.repo}" placeholder="user/repo" />
      <input id="ghBranch" value="${Store.state.github.branch}" placeholder="main" style="width:90px" />
      <input id="ghToken" type="password" value="${Store.state.github.token}" placeholder="GitHub Token" />
    </div>
    <button class="primary" id="btnSaveSettings">💾 Сохранить все настройки</button>
  `;

  $('settingsModalBody').innerHTML = html;

  document.querySelectorAll('.btn-ping').forEach((btn) => {
    btn.onclick = async (e) => {
      e.target.textContent = '⏳...';
      await testProviderKeys(e.target.dataset.id, renderSettingsModal);
    };
  });

  $('btnSaveSettings').onclick = () => {
    document.querySelectorAll('.inp-url').forEach((el) => (Store.state.providers[el.dataset.idx].baseUrl = el.value.trim()));
    document.querySelectorAll('.inp-model').forEach((el) => (Store.state.providers[el.dataset.idx].model = el.value.trim()));
    document.querySelectorAll('.inp-keys').forEach((el) => {
      Store.state.providers[el.dataset.idx].apiKeys = el.value.split(',').map((k) => k.trim()).filter(Boolean);
    });
    Store.state.ruleProfiles[activeProf] = $('rulesEditor').value.split('\n').map((s) => s.trim()).filter(Boolean);
    Store.state.github = {
      repo: $('ghRepo').value.trim(),
      branch: $('ghBranch').value.trim() || 'main',
      token: $('ghToken').value.trim()
    };
    Store.save();
    renderSelectors();
    $('settingsModal').classList.remove('open');
  };
}

function bindEvents() {
  $('modeSelect').onchange = (e) => {
    $('devModel').style.display = e.target.value === 'chain' ? 'inline-block' : 'none';
  };
  $('projectSelect').onchange = (e) => {
    Store.state.activeProject = e.target.value;
    Store.save();
    renderSelectors();
  };
  $('btnNewProject').onclick = () => {
    const name = prompt('Имя новой папки проекта (латиницей, например fitness_app):');
    if (name && name.trim()) {
      const clean = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      Store.state.activeProject = clean;
      Store.ensureProject(clean);
      Store.save();
      renderSelectors();
    }
  };
  $('btnClearChat').onclick = () => {
    chatHistory = [];
    $('chatArea').innerHTML = '';
  };
  $('btnSend').onclick = handleSend;
  $('promptInput').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };
  $('presetsBar').onclick = (e) => {
    const idx = e.target.dataset?.preset;
    if (idx !== undefined) {
      $('promptInput').value = Store.state.presets[idx].text;
      $('promptInput').focus();
    }
  };

  // Голосовой ввод для смартфона
  $('btnVoice').onclick = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return alert('Голосовой ввод не поддерживается этим браузером.');
    const rec = new SpeechRec();
    rec.lang = 'ru-RU';
    $('btnVoice').textContent = '🔴';
    rec.onresult = (e) => {
      $('promptInput').value += ' ' + e.results[0][0].transcript;
    };
    rec.onend = () => ($('btnVoice').textContent = '🎙️');
    rec.start();
  };

  // Модальные окна
  $('btnFiles').onclick = () => { renderFilesModal(); $('filesModal').classList.add('open'); };
  $('btnSettings').onclick = () => { renderSettingsModal(); $('settingsModal').classList.add('open'); };
  $('btnZip').onclick = () => Store.downloadZip().catch((e) => alert(e.message));
  $('btnExportCfg').onclick = () => Store.exportConfig();
  $('btnImportCfg').onclick = () => $('cfgUploader').click();
  $('cfgUploader').onchange = async (e) => {
    if (e.target.files[0]) {
      await Store.importConfig(e.target.files[0]);
      renderSelectors();
      alert('Конфиг успешно импортирован!');
    }
  };
  $('btnGithubPush').onclick = async () => {
    try {
      $('statusBar').textContent = '⏳ Отправка workspace на GitHub...';
      await Store.pushWorkspaceToGithub();
      $('statusBar').textContent = '✅ Успешно отправлено на GitHub!';
    } catch (e) {
      alert(e.message);
    }
  };

  // Live-предпросмотр и авто-лечение ошибок
  $('btnPreview').onclick = () => {
    lastPreviewError = '';
    $('previewErrorBox').style.display = 'none';
    $('previewFrame').srcdoc = buildPreviewHtml('projects');
    $('previewModal').classList.add('open');
  };
  $('btnToggleMobile').onclick = () => $('previewFrame').classList.toggle('mobile');
  window.addEventListener('message', (e) => {
    if (e.data?.type === 'PREVIEW_ERROR') {
      lastPreviewError = e.data.error;
      $('previewErrorText').textContent = lastPreviewError;
      $('previewErrorBox').style.display = 'flex';
    }
  });
  $('btnFixError').onclick = () => {
    $('previewModal').classList.remove('open');
    $('promptInput').value = `В песочнице возникла ошибка JavaScript: "${lastPreviewError}". Найди причину в файлах проекта и исправь её.`;
    handleSend();
  };

  document.querySelectorAll('.close-modal').forEach((btn) => {
    btn.onclick = () => btn.closest('.modal').classList.remove('open');
  });
}

initApp();
