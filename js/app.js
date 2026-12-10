// app.js — UI-слой, связывает Store / API / preview.
// Архитектура оригинала сохранена (импорты модулей, chatHistory, handleSend, render-функции).
// Раздел «Настройки» переписан под ТЗ: 4 аккордеона <details>, полный модуль GitHub,
// встроенные SVG-иконки (без внешних CDN).

import { Store } from './store.js';
import { callProvider, testProviderKeys, KeyHealth } from './api.js';
import { extractFiles, renderDiffHtml, buildPreviewHtml } from './preview.js';

let chatHistory = [];
let lastPreviewError = '';
let currentView = 'chat';

const $ = (id) => document.getElementById(id);

/* ---------- Встроенные SVG-иконки (спрайты, без CDN) ---------- */
const SVG = {
  dup:  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  del:  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',
  ping: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'
};
const icon = (name) => SVG[name] || '';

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

function setStatus(text) { $('statusBar').textContent = text; }

/* ---------- Переключение видов ---------- */
function switchView(view) {
  currentView = view;
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(`view-${view}`)?.classList.add('active');
  document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === view));
  const titles = { chat: 'Диалог', files: 'Файлы проекта', preview: 'Live-предпросмотр', settings: 'Настройки' };
  $('viewTitle').textContent = titles[view] || view;
  if (view === 'files') renderFilesView();
  if (view === 'settings') renderSettingsView();
  if (view === 'preview') openPreview();
  $('sidebar').classList.remove('mobile-open');
}

/* ---------- Селекторы ---------- */
function renderSelectors() {
  $('projectSelect').innerHTML = Object.keys(Store.state.projects)
    .map((p) => `<option value="${p}" ${p === Store.state.activeProject ? 'selected' : ''}>📁 ${escapeHtml(p)}</option>`)
    .join('');

  // В списке чата — только включённые провайдеры с ключами.
  const enabled = Store.state.providers.filter((p) => p.enabled);
  const opts = enabled.map((p) => `<option value="${p.id}">${escapeHtml(p.title)} (${p.apiKeys.length} кл.)</option>`).join('') || '<option value="">— нет активных —</option>';
  $('primaryModel').innerHTML = opts;
  $('devModel').innerHTML = opts;
  if (enabled.length > 1) $('devModel').selectedIndex = 1;

  const files = Store.getActiveProject().files;
  $('navFilesBadge').textContent = Object.values(files).filter((f) => f.selected).length;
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
      $('diffBody').innerHTML = renderDiffHtml(Store.getActiveProject().files[f.path]?.content || '', f.content);
      $('diffModal').classList.add('open');
    };
    fBox.querySelector('.btn-draft').onclick = () => {
      Store.saveToProject(f.path, f.content, true);
      renderSelectors();
      setStatus(`Сохранено в исходники: ${f.path}`);
    };
    // Авто-пуш при утверждении обрабатывается внутри Store.approveToWorkspace.
    fBox.querySelector('.btn-approve').onclick = async () => {
      try {
        await Store.approveToWorkspace(f.path, f.content, modelTitle || title);
        renderSelectors();
        setStatus(Store.state.github.autoPush && Store.state.github.repo
          ? `✅ Утверждено и отправлено на GitHub: ${f.path}`
          : `Утверждено в workspace/${Store.state.activeProject}/${f.path} (бэкап создан)`);
      } catch (e) { setStatus(`❌ ${e.message}`); }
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
      const pId = $('primaryModel').value; if (!pId) throw new Error('Нет активного провайдера с ключами.');
      const prov = Store.state.providers.find((p) => p.id === pId);
      setStatus(`⏳ ${prov.title} думает…`);
      const reply = await callProvider(pId, 'universal', chatHistory, setStatus);
      addMessage('developer', `🤖 ${prov.title}`, reply, prov.title);
      chatHistory.push(`АССИСТЕНТ: ${reply}`);
    } else if (mode === 'chain') {
      const archId = $('primaryModel').value; const devId = $('devModel').value;
      if (!archId || !devId) throw new Error('Нужно минимум 2 активных провайдера для режима «Команда».');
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
      const activeProvs = Store.getEnabledProviders();
      if (!activeProvs.length) throw new Error('Добавьте ключи хотя бы одному включённому провайдеру.');
      setStatus(`⏳ Консилиум (${activeProvs.length} моделей)…`);
      await Promise.all(activeProvs.map(async (prov) => {
        try { const ans = await callProvider(prov.id, 'universal', chatHistory, setStatus); addMessage('developer', `⚖️ ${prov.title}`, ans, prov.title); }
        catch (e) { addMessage('developer', `⚠️ ${prov.title}`, `Ошибка: ${e.message}`); }
      }));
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
        <code>${escapeHtml(path)}</code><span class="spacer"></span>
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
  document.querySelectorAll('.chk-ctx').forEach((chk) => {
    chk.onchange = (e) => { proj.files[e.target.dataset.path].selected = e.target.checked; Store.save(); renderSelectors(); };
  });
  document.querySelectorAll('.btn-del-proj').forEach((btn) => {
    btn.onclick = (e) => { if (confirm(`Удалить файл ${e.target.dataset.path} из проекта?`)) { delete proj.files[e.target.dataset.path]; Store.save(); renderSelectors(); renderFilesView(); } };
  });
}

/* ============================================================
   ВИД: НАСТРОЙКИ — 4 аккордеона
   ============================================================ */
function renderSettingsView() {
  renderProvidersAccordion();
  renderRulesAccordion();
  renderGithubAccordion();
  renderDataAccordion();
}

/* ----- Блок 1: Провайдеры и пулы ключей ----- */
function renderProvidersAccordion() {
  const list = $('providersList');
  list.innerHTML = Store.state.providers.map((p) => {
    const dots = p.apiKeys.map((_, kIdx) => {
      const st = KeyHealth[`${p.id}_${kIdx}`] || 'idle';
      const cls = st === 'idle' ? '' : ` ${st}`;
      return `<span class="dot${cls}" title="Ключ #${kIdx + 1}: ${st}"></span>`;
    }).join(' ');

    const modelField = p.manualModel
      ? `<input class="inp-model" data-id="${p.id}" value="${escapeHtml(p.model)}" placeholder="Model ID" aria-label="Model ID" />`
      : `<select class="inp-model" data-id="${p.id}" aria-label="Модель">${(p.modelsList.length ? p.modelsList : [p.model]).map((m) => `<option value="${escapeHtml(m)}" ${m === p.model ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('')}</select>`;

    return `
      <div class="provider-card" data-pid="${p.id}">
        <div class="provider-card-head">
          <label class="toggle" title="Вкл/Выкл участие в чате">
            <input type="checkbox" class="chk-enabled" ${p.enabled ? 'checked' : ''} />
          </label>
          <span class="title">${escapeHtml(p.title)}</span>
          <span class="key-dots">${dots}</span>
          <span class="actions">
            <button class="ghost-btn small btn-dup" title="Дублировать">${icon('dup')}</button>
            <button class="ghost-btn small danger btn-del-prov" title="Удалить">${icon('del')}</button>
          </span>
        </div>
        <input class="inp-title" data-id="${p.id}" value="${escapeHtml(p.title)}" placeholder="Имя шаблона" aria-label="Имя шаблона" />
        <input class="inp-url" data-id="${p.id}" value="${escapeHtml(p.baseUrl)}" placeholder="Base URL" aria-label="Base URL" />
        <div class="model-row">
          ${modelField}
          <button class="ghost-btn small btn-load-models" title="Загрузить модели">${icon('refresh')} Загрузить</button>
          <button class="ghost-btn small btn-toggle-manual" title="Ручной ввод/выбор">${icon('edit')}</button>
        </div>
        <textarea class="inp-keys" data-id="${p.id}" rows="2" placeholder="API ключи через запятую" aria-label="API ключи">${escapeHtml(p.apiKeys.join(', '))}</textarea>
        <div class="row-group">
          <button class="ghost-btn small btn-ping" data-id="${p.id}">${icon('ping')} 🩺 Тест пула</button>
        </div>
        <details class="sub-acc adv-toggle">
          <summary>Дополнительные параметры</summary>
          <div class="adv-body">
            <div class="row-group">
              <label class="muted-label">Температура (0.0–1.0)</label>
              <input class="inp-temp" data-id="${p.id}" type="number" min="0" max="1" step="0.05" value="${p.temperature}" style="width:90px" />
            </div>
            <div class="row-group">
              <label class="muted-label">max_tokens</label>
              <input class="inp-maxtok" data-id="${p.id}" type="number" value="${p.maxTokens}" style="width:110px" />
            </div>
            <label class="toggle">
              <input type="checkbox" class="chk-autocont" ${p.autoContinue ? 'checked' : ''} />
              <span>Авто-докачка при обрыве длинного ответа</span>
            </label>
            <label class="muted-label">Custom Headers (JSON)</label>
            <textarea class="inp-headers" data-id="${p.id}" rows="2" placeholder='{"X-Org":"abc"}'>${escapeHtml(JSON.stringify(p.customHeaders || {}, null, 0))}</textarea>
          </div>
        </details>
      </div>`;
  }).join('');

  // --- обработчики карточек ---
  list.querySelectorAll('.provider-card').forEach((card) => {
    const pid = card.dataset.pid;
    const prov = () => Store.state.providers.find((p) => p.id === pid);

    card.querySelector('.chk-enabled').onchange = (e) => { prov().enabled = e.target.checked; Store.save(); renderSelectors(); };
    card.querySelector('.inp-title').oninput = (e) => { prov().title = e.target.value; Store.save(); card.querySelector('.title').textContent = e.target.value; renderSelectors(); };
    card.querySelector('.inp-url').oninput = (e) => { prov().baseUrl = e.target.value; Store.save(); };
    card.querySelector('.inp-model').oninput = (e) => { prov().model = e.target.value; Store.save(); };
    card.querySelector('.inp-keys').oninput = (e) => { prov().apiKeys = e.target.value.split(',').map((k) => k.trim()).filter(Boolean); Store.save(); renderSelectors(); };
    card.querySelector('.inp-temp').oninput = (e) => { prov().temperature = Number(e.target.value) || 0; Store.save(); };
    card.querySelector('.inp-maxtok').oninput = (e) => { prov().maxTokens = Number(e.target.value) || 4092; Store.save(); };
    card.querySelector('.chk-autocont').onchange = (e) => { prov().autoContinue = e.target.checked; Store.save(); };
    card.querySelector('.inp-headers').oninput = (e) => {
      try { prov().customHeaders = e.target.value.trim() ? JSON.parse(e.target.value) : {}; e.target.style.borderColor = ''; }
      catch { e.target.style.borderColor = 'var(--danger)'; }
      Store.save();
    };

    card.querySelector('.btn-dup').onclick = () => { Store.duplicateProvider(pid); renderSettingsView(); renderSelectors(); };
    card.querySelector('.btn-del-prov').onclick = () => { if (confirm('Удалить провайдер?')) { Store.deleteProvider(pid); renderSettingsView(); renderSelectors(); } };

    card.querySelector('.btn-load-models').onclick = async (e) => {
      const btn = e.currentTarget; const old = btn.innerHTML;
      btn.innerHTML = '⏳'; btn.disabled = true;
      try { const list2 = await Store.fetchProviderModels(pid); if (list2.length) { prov().manualModel = false; Store.save(); } renderSettingsView(); setStatus(`✅ Загружено моделей: ${list2.length}`); }
      catch (err) { setStatus(`❌ ${err.message}`); btn.innerHTML = old; btn.disabled = false; }
    };
    card.querySelector('.btn-toggle-manual').onclick = () => { prov().manualModel = !prov().manualModel; Store.save(); renderSettingsView(); };

    card.querySelector('.btn-ping').onclick = async (e) => {
      const btn = e.currentTarget; const old = btn.innerHTML;
      btn.innerHTML = '⏳ Тест…'; btn.disabled = true;
      await testProviderKeys(pid, renderProvidersAccordion);
      btn.innerHTML = old; btn.disabled = false;
    };
  });
}

/* ----- Блок 2: Профиль правил проекта ----- */
function renderRulesAccordion() {
  const profiles = Object.keys(Store.state.ruleProfiles);
  const activeProf = Store.getActiveProject().ruleProfile;
  $('settingsProfile').innerHTML = profiles.map((r) => `<option value="${r}" ${r === activeProf ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('');

  const rules = Store.state.ruleProfiles[activeProf] || [];
  $('rulesList').innerHTML = rules.length
    ? rules.map((r, idx) => `
      <div class="rule-row">
        <input type="checkbox" class="chk-rule" data-idx="${idx}" ${r.active ? 'checked' : ''} aria-label="Активность правила" />
        <input type="text" class="inp-rule" data-idx="${idx}" value="${escapeHtml(r.text)}" aria-label="Текст правила" />
        <button class="ghost-btn small danger btn-del-rule" data-idx="${idx}" aria-label="Удалить правило">${icon('del')}</button>
      </div>`).join('')
    : '<p class="muted-label">В профиле нет правил.</p>';

  $('rulesList').querySelectorAll('.chk-rule').forEach((chk) => {
    chk.onchange = (e) => { Store.toggleRule(activeProf, Number(e.target.dataset.idx)); };
  });
  $('rulesList').querySelectorAll('.inp-rule').forEach((inp) => {
    inp.oninput = (e) => { Store.editRule(activeProf, Number(e.target.dataset.idx), e.target.value); };
  });
  $('rulesList').querySelectorAll('.btn-del-rule').forEach((btn) => {
    btn.onclick = (e) => { Store.deleteRule(activeProf, Number(e.target.dataset.idx)); renderRulesAccordion(); };
  });

  // Системные роли
  $('roleArchitect').value = Store.state.roles.architect;
  $('roleDeveloper').value = Store.state.roles.developer;
  $('roleUniversal').value = Store.state.roles.universal;
  $('roleArchitect').oninput = (e) => { Store.state.roles.architect = e.target.value; Store.save(); };
  $('roleDeveloper').oninput = (e) => { Store.state.roles.developer = e.target.value; Store.save(); };
  $('roleUniversal').oninput = (e) => { Store.state.roles.universal = e.target.value; Store.save(); };

  // Пресеты
  $('presetsList').innerHTML = Store.state.presets.map((p, idx) => `
    <div class="preset-row">
      <input class="label inp-plabel" data-idx="${idx}" value="${escapeHtml(p.label)}" placeholder="Метка" aria-label="Метка пресета" />
      <input class="inp-ptext" data-idx="${idx}" value="${escapeHtml(p.text)}" placeholder="Текст команды" aria-label="Текст пресета" />
      <button class="ghost-btn small danger btn-del-preset" data-idx="${idx}" aria-label="Удалить пресет">${icon('del')}</button>
    </div>`).join('');
  $('presetsList').querySelectorAll('.inp-plabel').forEach((inp) => { inp.oninput = (e) => { Store.state.presets[Number(e.target.dataset.idx)].label = e.target.value; Store.save(); renderPresets(); }; });
  $('presetsList').querySelectorAll('.inp-ptext').forEach((inp) => { inp.oninput = (e) => { Store.state.presets[Number(e.target.dataset.idx)].text = e.target.value; Store.save(); }; });
  $('presetsList').querySelectorAll('.btn-del-preset').forEach((btn) => { btn.onclick = (e) => { Store.deletePreset(Number(e.target.dataset.idx)); renderRulesAccordion(); renderPresets(); }; });
}

/* ----- Блок 3: GitHub ----- */
function renderGithubAccordion() {
  const gh = Store.state.github;
  $('ghToken').value = gh.token;
  $('ghRepo').innerHTML = (gh.repos.length ? gh.repos : (gh.repo ? [gh.repo] : []))
    .map((r) => `<option value="${r}" ${r === gh.repo ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('') || '<option value="">— подключитесь —</option>';
  $('ghBranch').innerHTML = (gh.branches.length ? gh.branches : (gh.branch ? [gh.branch] : ['main']))
    .map((b) => `<option value="${b}" ${b === gh.branch ? 'selected' : ''}>${escapeHtml(b)}</option>`).join('');
  $('ghPath').value = gh.path;
  $('ghAutoPush').checked = gh.autoPush;
  $('ghCommitMsg').value = gh.commitMessage;
}

async function ghConnect() {
  Store.state.github.token = $('ghToken').value.trim();
  Store.save();
  const btn = $('btnGithubConnect'); const old = btn.innerHTML; btn.innerHTML = '⏳'; btn.disabled = true;
  try {
    const { login, repos } = await Store.connect();
    renderGithubAccordion();
    setStatus(`✅ Подключено как @${login}. Репозиториев: ${repos.length}`);
    await Store.listBranches(); renderGithubAccordion();
  } catch (e) { setStatus(`❌ ${e.message}`); }
  btn.innerHTML = old; btn.disabled = false;
}

async function ghLoadCommits() {
  const btn = $('btnLoadCommits'); const old = btn.innerHTML; btn.innerHTML = '⏳'; btn.disabled = true;
  $('commitsList').innerHTML = '<p class="commits-empty">Загрузка…</p>';
  try {
    const commits = await Store.listCommits();
    $('commitsList').innerHTML = commits.length ? commits.map((c) => `
      <div class="commit-row" data-sha="${c.sha}">
        <div class="c-top">
          <span class="c-hash">${c.short}</span>
          <span class="c-msg">${escapeHtml(c.message)}</span>
        </div>
        <div class="c-meta">${c.date} · ${escapeHtml(c.author)}</div>
        <div class="c-actions">
          <button class="ghost-btn small btn-revert" data-sha="${c.sha}">⏪ Откатить ветку к этой версии</button>
          <button class="ghost-btn small btn-take" data-sha="${c.sha}">📥 Взять в projects</button>
        </div>
      </div>`).join('') : '<p class="commits-empty">Коммитов нет.</p>';
    $('commitsList').querySelectorAll('.btn-revert').forEach((b) => {
      b.onclick = async () => { if (!confirm('Создать коммит отката поверх текущей ветки? (история не ломается)')) return; try { await Store.rollbackToCommit(b.dataset.sha); setStatus('✅ Откат выполнен новым коммитом'); await ghLoadCommits(); } catch (e) { setStatus(`❌ ${e.message}`); } };
    });
    $('commitsList').querySelectorAll('.btn-take').forEach((b) => {
      b.onclick = async () => { try { const n = await Store.takeCommitToProjects(b.dataset.sha); setStatus(`✅ В projects добавлено файлов: ${n}`); renderSelectors(); } catch (e) { setStatus(`❌ ${e.message}`); } };
    });
  } catch (e) { $('commitsList').innerHTML = `<p class="commits-empty">❌ ${escapeHtml(e.message)}</p>`; setStatus(`❌ ${e.message}`); }
  btn.innerHTML = old; btn.disabled = false;
}

/* ----- Блок 4: Данные и резервное копирование ----- */
function renderDataAccordion() { /* статичная вёрстка, состояние кнопок в bindEvents */ }

/* ---------- Предпросмотр ---------- */
function openPreview() {
  lastPreviewError = '';
  $('previewErrorBox').classList.add('hidden');
  $('previewFrame').srcdoc = buildPreviewHtml($('previewSource').value);
}
window.addEventListener('message', (e) => {
  if (e.source !== $('previewFrame').contentWindow) return;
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
  document.querySelectorAll('.nav-item').forEach((btn) => { btn.onclick = () => switchView(btn.dataset.view); });
  $('btnSidebarToggle').onclick = () => $('sidebar').classList.toggle('collapsed');
  $('btnMenuOpen').onclick = () => $('sidebar').classList.toggle('mobile-open');

  // Проекты
  $('projectSelect').onchange = (e) => { Store.state.activeProject = e.target.value; Store.save(); renderSelectors(); if (currentView === 'files') renderFilesView(); if (currentView === 'settings') renderSettingsView(); };
  $('btnNewProject').onclick = () => {
    const name = prompt('Имя нового проекта (латиницей, например fitness_app):');
    if (!name || !name.trim()) return;
    const clean = name.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    Store.state.activeProject = clean; Store.ensureProject(clean); Store.save();
    renderSelectors(); if (currentView === 'files') renderFilesView(); setStatus(`Создан проект: ${clean}`);
  };

  // Чат
  $('modeSelect').onchange = (e) => $('devModel').classList.toggle('hidden', e.target.value !== 'chain');
  $('btnClearChat').onclick = () => { if (!confirm('Очистить ленту и историю диалога?')) return; chatHistory = []; $('chatArea').innerHTML = ''; setStatus('Чат очищен.'); };
  $('btnSend').onclick = () => handleSend();
  $('promptInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } });
  $('promptInput').addEventListener('input', autoGrow);
  $('presetsBar').addEventListener('click', (e) => { const idx = e.target?.dataset?.preset; if (idx !== undefined) { $('promptInput').value = Store.state.presets[idx].text; autoGrow(); $('promptInput').focus(); } });

  // Голосовой ввод
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) { $('btnVoice').disabled = true; $('btnVoice').title = 'Голосовой ввод не поддерживается'; }
  else {
    const rec = new SpeechRec(); rec.lang = 'ru-RU'; rec.interimResults = false; let listening = false;
    $('btnVoice').onclick = () => { if (listening) { rec.stop(); return; } try { rec.start(); listening = true; $('btnVoice').textContent = '🔴'; setStatus('Слушаю…'); } catch {} };
    rec.onresult = (e) => { $('promptInput').value = ($('promptInput').value + ' ' + e.results[0][0].transcript).trim(); autoGrow(); };
    rec.onend = () => { listening = false; $('btnVoice').textContent = '🎙️'; setStatus('Готово'); };
    rec.onerror = (e) => { listening = false; $('btnVoice').textContent = '🎙️'; setStatus(`Голос: ${e.error}`); };
  }

  // Файлы
  $('btnUploadFiles').onclick = () => $('fileUploader').click();
  $('fileUploader').onchange = async (e) => { for (const file of e.target.files) { const content = await file.text(); Store.saveToProject(file.name, content, true); } renderSelectors(); renderFilesView(); e.target.value = ''; };

  // Предпросмотр
  $('previewSource').onchange = openPreview;
  $('btnToggleMobile').onclick = () => $('previewFrame').classList.toggle('mobile');
  $('btnFixError').onclick = () => { switchView('chat'); handleSend(`В песочнице возникла ошибка JavaScript: "${lastPreviewError}". Найди причину в файлах проекта и исправь её.`); };

  /* ===== Настройки — Блок 1: Провайдеры ===== */
  $('btnAddProvider').onclick = () => { Store.addProvider(); renderSettingsView(); renderSelectors(); };
  $('quickPreset').onchange = (e) => { if (!e.target.value) return; Store.addProviderFromPreset(e.target.value); e.target.value = ''; renderSettingsView(); renderSelectors(); };

  /* ===== Блок 2: Профили правил ===== */
  $('settingsProfile').onchange = (e) => { Store.getActiveProject().ruleProfile = e.target.value; Store.save(); renderRulesAccordion(); };
  $('btnNewProfile').onclick = () => { const n = prompt('Имя нового профиля:'); if (n) { Store.newProfile(n); renderRulesAccordion(); } };
  $('btnRenameProfile').onclick = () => {
    const cur = $('settingsProfile').value; const n = prompt('Новое имя профиля:', cur);
    if (n && n !== cur) { if (Store.renameProfile(cur, n)) { Store.getActiveProject().ruleProfile = n; Store.save(); renderRulesAccordion(); } else alert('Имя занято или недопустимо.'); }
  };
  $('btnDeleteProfile').onclick = () => { const cur = $('settingsProfile').value; if (cur === 'Универсальный') { alert('Системный профиль нельзя удалить.'); return; } if (confirm(`Удалить профиль «${cur}»?`)) { Store.deleteProfile(cur); renderRulesAccordion(); } };
  $('btnAddRule').onclick = () => { Store.addRule($('settingsProfile').value); renderRulesAccordion(); };
  $('btnAddPreset').onclick = () => { Store.addPreset(); renderRulesAccordion(); renderPresets(); };

  /* ===== Блок 3: GitHub ===== */
  $('btnGithubConnect').onclick = ghConnect;
  $('ghRepo').onchange = (e) => { Store.state.github.repo = e.target.value; Store.save(); Store.listBranches().then(() => renderGithubAccordion()).catch(() => {}); };
  $('ghBranch').onchange = (e) => { Store.state.github.branch = e.target.value; Store.save(); };
  $('ghPath').oninput = (e) => { Store.state.github.path = e.target.value; Store.save(); };
  $('ghAutoPush').onchange = (e) => { Store.state.github.autoPush = e.target.checked; Store.save(); };
  $('ghCommitMsg').oninput = (e) => { Store.state.github.commitMessage = e.target.value; Store.save(); };
  $('btnGithubPull').onclick = async () => { try { setStatus('⏳ Загрузка из GitHub…'); const n = await Store.pullToProjects(); renderSelectors(); setStatus(`✅ Загружено файлов: ${n}`); } catch (e) { setStatus(`❌ ${e.message}`); } };
  $('btnGithubPush').onclick = async () => { try { setStatus('⏳ Отправка на GitHub…'); const sha = await Store.pushSingleCommit(); setStatus(`✅ Коммит ${sha.slice(0, 7)} отправлен`); } catch (e) { setStatus(`❌ ${e.message}`); } };
  $('btnLoadCommits').onclick = ghLoadCommits;

  /* ===== Блок 4: Данные ===== */
  $('btnExportCfg').onclick = () => { Store.exportConfig($('exportSecrets').checked); setStatus($('exportSecrets').checked ? 'Экспорт с секретами' : 'Экспорт без секретов'); };
  $('btnImportCfg').onclick = () => $('cfgUploader').click();
  $('cfgUploader').onchange = async (e) => { if (e.target.files[0]) { await Store.importConfig(e.target.files[0]); renderSelectors(); renderSettingsView(); setStatus('✅ Конфиг импортирован'); } e.target.value = ''; };
  $('btnZip').onclick = async () => { try { await Store.downloadZip(); setStatus('✅ ZIP создан'); } catch (e) { setStatus(`❌ ${e.message}`); } };
  $('btnReset').onclick = () => { if (confirm('Сбросить ВСЕ настройки и данные? Это необратимо.')) { Store.reset(); renderSelectors(); renderPresets(); renderSettingsView(); setStatus('Сброшено до заводских настроек'); } };

  // Модалки
  document.querySelectorAll('.close-modal').forEach((btn) => { btn.onclick = () => btn.closest('.modal').classList.remove('open'); });
  document.querySelectorAll('.modal').forEach((m) => { m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('open'); }); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.modal.open').forEach((m) => m.classList.remove('open')); });
}

initApp();
