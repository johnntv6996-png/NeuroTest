import { Store } from './store.js';
import { callProvider } from './api.js';
import { extractFiles, renderDiffHtml, buildPreviewHtml } from './preview.js';
import { renderSettingsAccordion } from './settings_ui.js';
import { GitHubService } from './github.js';
import { renderIcons } from './icons.js';

const CHATS_KEY = 'ai_aggregator_chats_v3';
let chats = [];
let activeChatId = null;
let lastPreviewError = '';

const $ = (id) => document.getElementById(id) || {};

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function loadChats() {
  try {
    chats = JSON.parse(localStorage.getItem(CHATS_KEY) || '[]');
  } catch {
    chats = [];
  }
  if (!chats.length) createNewChat(false);
  else activeChatId = chats[0].id;
}

function saveChats() {
  localStorage.setItem(CHATS_KEY, JSON.stringify(chats));
}

function getActiveChat() {
  return chats.find((c) => c.id === activeChatId) || chats[0];
}

function createNewChat(render = true) {
  const id = 'chat_' + Date.now();
  chats.unshift({ id, title: 'Новый чат', messages: [], history: [] });
  activeChatId = id;
  saveChats();
  if (render) {
    renderChatList();
    renderActiveMessages();
    closeSidebar();
  }
}

function renderChatList() {
  const listEl = $('chatList');
  listEl.innerHTML = chats.map((c) => `
    <div class="chat-item ${c.id === activeChatId ? 'active' : ''}" data-id="${c.id}">
      <span class="chat-item-title">${escapeHtml(c.title)}</span>
      <button class="chat-del-btn" data-del="${c.id}" data-icon="trash" title="Удалить"></button>
    </div>
  `).join('');

  listEl.querySelectorAll('.chat-item').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('.chat-del-btn')) return;
      activeChatId = el.dataset.id;
      renderChatList();
      renderActiveMessages();
      closeSidebar();
    };
  });

  listEl.querySelectorAll('.chat-del-btn').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      chats = chats.filter((c) => c.id !== btn.dataset.del);
      if (!chats.length) createNewChat(false);
      else if (activeChatId === btn.dataset.del) activeChatId = chats[0].id;
      saveChats();
      renderChatList();
      renderActiveMessages();
    };
  });
  renderIcons();
}

function renderActiveMessages() {
  const chat = getActiveChat();
  $('chatArea').innerHTML = '';
  chat.messages.forEach((m) => appendMessageToDOM(m.roleClass, m.title, m.text, m.modelTitle, m.time));
}

function renderSelectors() {
  $('projectSelect').innerHTML = Object.keys(Store.state.projects)
    .map((p) => `<option value="${escapeHtml(p)}" ${p === Store.state.activeProject ? 'selected' : ''}>${escapeHtml(p)}</option>`)
    .join('');

  const enabledProvs = Store.state.providers.filter((p) => p.enabled !== false);
  const provOptions = enabledProvs.length
    ? enabledProvs.map((p) => `<option value="${p.id}">${escapeHtml(p.title)} (${escapeHtml(p.model || 'нет модели')})</option>`).join('')
    : '<option value="">Нет активных моделей</option>';

  $('primaryModel').innerHTML = provOptions;
  $('devModel').innerHTML = provOptions;
  if (enabledProvs.length > 1) $('devModel').selectedIndex = 1;

  const files = Store.getActiveProject().files;
  const selectedCnt = Object.values(files).filter((f) => f.selected).length;
  $('filesBadge').textContent = `${selectedCnt}/${Object.keys(files).length}`;
}

function appendMessageToDOM(roleClass, title, text, modelTitle = '', timeStr = '') {
  const card = document.createElement('div');
  card.className = `msg ${roleClass}`;
  const files = extractFiles(text);
  const cleanText = text.replace(/### ФАЙЛ:[^\n]+\n```[\s\(\S\)]*?```/g, '').trim();

  card.innerHTML = `
    <div class="msg-header"><span>${escapeHtml(title)}</span><span>${timeStr}</span></div>
    <div class="msg-body">${escapeHtml(cleanText || (files.length ? 'Сгенерированы файлы:' : text))}</div>
  `;

  files.forEach((f) => {
    const fBox = document.createElement('div');
    fBox.className = 'file-card';
    fBox.innerHTML = `
      <div class="file-card-head">
        <span>${escapeHtml(f.path)}</span>
        <div class="row-group">
          <button class="small btn-diff">Diff</button>
          <button class="small btn-draft">В проект</button>
          <button class="small success btn-approve">Утвердить</button>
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
      alert(`Сохранено в исходники: ${f.path}`);
    };
    fBox.querySelector('.btn-approve').onclick = async () => {
      Store.approveToWorkspace(f.path, f.content, modelTitle || title);
      renderSelectors();
      if (Store.state.github.autoPush && Store.state.github.token && Store.state.github.repo) {
        try {
          $('statusBar').textContent = '⏳ Авто-пуш на GitHub...';
          const sha = await GitHubService.pushWorkspaceSingleCommit(`Approve ${f.path}`);
          $('statusBar').textContent = `✅ Утверждено и отправлено на GitHub [${sha}]`;
        } catch (e) {
          alert(`Утверждено локально, но ошибка GitHub: ${e.message}`);
        }
      } else {
        alert(`Утверждено в workspace/${Store.state.activeProject}/${f.path}`);
      }
    };
    card.appendChild(fBox);
  });

  $('chatArea').appendChild(card);
  $('chatArea').scrollTop = $('chatArea').scrollHeight;
}
function pushMessage(roleClass, title, text, modelTitle = '') {
  const chat = getActiveChat();
  const timeStr = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  chat.messages.push({ roleClass, title, text, modelTitle, time: timeStr });
  if (roleClass === 'user' && chat.title === 'Новый чат') {
    chat.title = text.slice(0, 30) + (text.length > 30 ? '...' : '');
    renderChatList();
  }
  saveChats();
  appendMessageToDOM(roleClass, title, text, modelTitle, timeStr);
}

async function handleSend() {
  const text = $('promptInput').value.trim();
  if (!text) return;
  $('promptInput').value = '';

  const chat = getActiveChat();
  const mode = $('modeSelect').value;
  pushMessage('user', 'Вы', text);
  chat.history.push(`ПОЛЬЗОВАТЕЛЬ: ${text}`);
  if (chat.history.length > 8) chat.history = [chat.history[0], ...chat.history.slice(-7)];
  saveChats();

  const statusEl = $('statusBar');
  try {
    if (mode === 'solo') {
      const pId = $('primaryModel').value;
      const prov = Store.state.providers.find((p) => p.id === pId);
      if (!prov) throw new Error('Выберите активную модель вверху или добавьте её в Настройках.');
      statusEl.textContent = `⏳ ${prov.title} печатает...`;
      const reply = await callProvider(pId, 'universal', chat.history, (s) => (statusEl.textContent = s));
      pushMessage('developer', prov.title, reply, prov.title);
      chat.history.push(`АССИСТЕНТ: ${reply}`);
    } else if (mode === 'chain') {
      const archId = $('primaryModel').value;
      const devId = $('devModel').value;
      const archProv = Store.state.providers.find((p) => p.id === archId);
      const devProv = Store.state.providers.find((p) => p.id === devId);
      if (!archProv || !devProv) throw new Error('Выберите модели Архитектора и Разработчика.');

      statusEl.textContent = `⏳ Архитектор (${archProv.title})...`;
      const archReply = await callProvider(archId, 'architect', chat.history, (s) => (statusEl.textContent = s));
      pushMessage('architect', `Архитектор: ${archProv.title}`, archReply, archProv.title);
      chat.history.push(`АРХИТЕКТОР: ${archReply}`);

      statusEl.textContent = `⏳ Разработчик (${devProv.title})...`;
      const devReply = await callProvider(devId, 'developer', chat.history, (s) => (statusEl.textContent = s));
      pushMessage('developer', `Разработчик: ${devProv.title}`, devReply, devProv.title);
      chat.history.push(`РАЗРАБОТЧИК: ${devReply}`);
    } else if (mode === 'compare') {
      const activeProvs = Store.state.providers.filter((p) => p.enabled !== false && p.apiKeys.length > 0);
      if (!activeProvs.length) throw new Error('Нет включенных провайдеров с ключами.');
      statusEl.textContent = `⏳ Консилиум (${activeProvs.length} моделей)...`;

      await Promise.all(activeProvs.map(async (prov) => {
        try {
          const ans = await callProvider(prov.id, 'universal', [`ЗАПРОС: ${text}`]);
          pushMessage('developer', prov.title, ans, prov.title);
        } catch (e) {
          pushMessage('developer', prov.title, `Ошибка: ${e.message}`);
        }
      }));
    }
    saveChats();
    statusEl.textContent = 'Готов к работе';
  } catch (err) {
    statusEl.textContent = `Ошибка: ${err.message}`;
    pushMessage('developer', 'Система', err.message);
  }
}

function openSidebar() { $('sidebar').classList.add('open'); $('sidebarBackdrop').classList.add('open'); }
function closeSidebar() { $('sidebar').classList.remove('open'); $('sidebarBackdrop').classList.remove('open'); }

function renderFilesModal() {
  const pName = Store.state.activeProject;
  const proj = Store.getActiveProject();
  const work = Store.state.workspace[pName] || {};

  let html = `
    <div class="row-group">
      <button class="small primary" id="btnUploadFiles">📂 Загрузить файлы с устройства</button>
      <input type="file" id="fileUploader" multiple hidden />
    </div>
    <h4>1. Исходники проекта (projects/${escapeHtml(pName)}/) — отметьте для контекста ИИ:</h4>
  `;

  const projEntries = Object.entries(proj.files);
  if (!projEntries.length) html += `<p style="color:var(--text-muted)">Папка пуста.</p>`;
  projEntries.forEach(([path, info]) => {
    html += `
      <div class="row-group" style="justify-content:space-between; background:var(--bg-main); padding:6px 10px; border-radius:8px;">
        <label class="row-group">
          <input type="checkbox" class="chk-ctx" data-path="${escapeHtml(path)}" ${info.selected ? 'checked' : ''} style="width:auto;" />
          <span>${escapeHtml(path)}</span>
        </label>
        <button class="small danger btn-del-proj" data-path="${escapeHtml(path)}">Удалить</button>
      </div>
    `;
  });

  html += `<h4>2. Утвержденная рабочая папка (workspace/${escapeHtml(pName)}/):</h4>`;
  const workEntries = Object.entries(work);
  html += workEntries.length
    ? workEntries.map(([path]) => `<span class="badge" style="display:inline-block; margin:2px;">✅ ${escapeHtml(path)}</span>`).join('')
    : `<p style="color:var(--text-muted)">Нет утвержденных файлов.</p>`;

  html += `<h4>3. Бэкапы по нейросетям (backups/):</h4>`;
  Object.entries(Store.state.backups).forEach(([model, list]) => {
    html += `<div style="font-size:12px; color:var(--text-muted)">📦 <b>${escapeHtml(model)}</b>: версий — ${list.length}</div>`;
  });

  $('filesModalBody').innerHTML = html;
  $('btnUploadFiles').onclick = () => $('fileUploader').click();
  $('fileUploader').onchange = async (e) => {
    for (const file of e.target.files) Store.saveToProject(file.name, await file.text(), true);
    renderSelectors();
    renderFilesModal();
  };
  document.querySelectorAll('.chk-ctx').forEach((chk) => {
    chk.onchange = (e) => { proj.files[e.target.dataset.path].selected = e.target.checked; Store.save(); renderSelectors(); };
  });
  document.querySelectorAll('.btn-del-proj').forEach((btn) => {
    btn.onclick = (e) => { delete proj.files[e.target.dataset.path]; Store.save(); renderSelectors(); renderFilesModal(); };
  });
}

function bindEvents() {
  $('btnOpenSidebar').onclick = openSidebar;
  $('btnCloseSidebar').onclick = closeSidebar;
  $('sidebarBackdrop').onclick = closeSidebar;
  $('btnNewChat').onclick = () => createNewChat(true);

  $('modeSelect').onchange = (e) => { $('devModel').style.display = e.target.value === 'chain' ? 'inline-block' : 'none'; };
  $('projectSelect').onchange = (e) => { Store.state.activeProject = e.target.value; Store.save(); renderSelectors(); };
  $('btnNewProject').onclick = () => {
    const name = prompt('Имя новой папки проекта (латиницей):');
    if (name && name.trim()) {
      const clean = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      Store.state.activeProject = clean;
      Store.ensureProject(clean);
      Store.save();
      renderSelectors();
    }
  };

  $('btnSend').onclick = handleSend;
  $('promptInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } };
  $('presetsBar').innerHTML = Store.state.presets.map((p, i) => `<button data-preset="${i}">${escapeHtml(p.label)}</button>`).join('');
  $('presetsBar').onclick = (e) => {
    const idx = e.target.dataset?.preset;
    if (idx !== undefined) { $('promptInput').value = Store.state.presets[idx].text; $('promptInput').focus(); }
  };

  $('btnVoice').onclick = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return alert('Голосовой ввод не поддерживается браузером.');
    const rec = new SpeechRec();
    rec.lang = 'ru-RU';
    rec.onresult = (e) => ($('promptInput').value += ' ' + e.results[0][0].transcript);
    rec.start();
  };

  $('btnFiles').onclick = () => { closeSidebar(); renderFilesModal(); $('filesModal').classList.add('open'); };
  $('btnSettings').onclick = () => {
    closeSidebar();
    renderSettingsAccordion($('settingsModalBody'), renderSelectors);
    $('settingsModal').classList.add('open');
  };

  $('btnPreview').onclick = () => {
    closeSidebar();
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
    $('promptInput').value = `В песочнице возникла ошибка JS: "${lastPreviewError}". Исправь её в файлах проекта.`;
    handleSend();
  };

  document.querySelectorAll('.close-modal').forEach((btn) => {
    if (!btn.closest('#settingsModal')) {
      btn.onclick = () => btn.closest('.modal').classList.remove('open');
    }
  });
}

Store.init();
loadChats();
renderSelectors();
renderChatList();
renderActiveMessages();
bindEvents();
renderIcons();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
