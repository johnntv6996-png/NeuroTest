const STORAGE_KEY = 'ai_aggregator_state_v1';

const DEFAULT_STATE = {
  activeProject: 'default_app',
  github: { token: '', repo: '', branch: 'main' },
  providers: [
    {
      id: 'zai',
      title: 'Z.ai (GLM-4.7 Flash)',
      baseUrl: 'https://z.ai',
      model: 'glm-4.7-flash',
      temperature: 0.25,
      apiKeys: []
    },
    {
      id: 'gemini',
      title: 'Google Gemini (нужен VPN)',
      baseUrl: 'https://googleapis.com',
      model: 'gemini-2.5-pro',
      temperature: 0.3,
      apiKeys: []
    },
    {
      id: 'openrouter',
      title: 'OpenRouter (Free)',
      baseUrl: 'https://openrouter.ai',
      model: 'deepseek/deepseek-r1:free',
      temperature: 0.3,
      apiKeys: []
    }
  ],
  roles: {
    architect: 'Ты — ведущий архитектор ПО. Проектируй решение строго под запрос, ставь четкие ТЗ и проверяй код. Сам код не пиши — только ТЗ с точными путями файлов.',
    developer: 'Ты — опытный разработчик. Пиши полный рабочий код без заглушек. ОБЯЗАТЕЛЬНО оформляй каждый файл строго так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```',
    universal: 'Ты — универсальный ИИ-разработчик. Отвечай по делу. Если создаешь или правишь файлы, оформляй каждый так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```'
  },
  ruleProfiles: {
    'Универсальный': [
      'Строго выполняй текущую задачу. Не создавай лишние файлы, о которых не просили.',
      'Если файл кода превышает 300 строк, разбивай его на логические модули.'
    ],
    'Веб PWA (GitHub + Offline)': [
      'Приложение должно работать онлайн и офлайн: при наличии сети грузить обновления с GitHub, без сети — брать локальные файлы из корня или папки index.',
      'Все шрифты и иконки подключай исключительно через интернет (CDN), без локальных файлов.',
      'Каждый файл кода не длиннее 300 строк.'
    ]
  },
  presets: [
    { label: '🔍 Найти баги', text: 'Проверь отмеченные файлы проекта на ошибки, утечки и логические баги.' },
    { label: '✂️ Разбить <300 строк', text: 'Разбей длинный код на логические модули, чтобы каждый файл был не длиннее 300 строк.' },
    { label: '📶 Проверка Offline', text: 'Проверь корректность работы при отсутствии интернета и переключения на локальные файлы.' }
  ],
  // Трехконтурное хранилище: projects, workspace, backups
  projects: {
    default_app: {
      ruleProfile: 'Универсальный',
      files: {} // { 'index.html': { content: '...', selected: true } }
    }
  },
  workspace: {
    default_app: {} // { 'index.html': 'content...' }
  },
  backups: {} // { 'Z.ai': [ { path, content, time, project } ] }
};

export const Store = {
  state: null,

  init() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        this.state = { ...structuredClone(DEFAULT_STATE), ...JSON.parse(raw) };
      } catch {
        this.state = structuredClone(DEFAULT_STATE);
      }
    } else {
      this.state = structuredClone(DEFAULT_STATE);
    }
    this.ensureProject(this.state.activeProject);
    this.save();
  },

  save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  },

  ensureProject(name) {
    if (!this.state.projects[name]) {
      this.state.projects[name] = { ruleProfile: 'Универсальный', files: {} };
    }
    if (!this.state.workspace[name]) {
      this.state.workspace[name] = {};
    }
  },

  getActiveProject() {
    this.ensureProject(this.state.activeProject);
    return this.state.projects[this.state.activeProject];
  },

  // Сохранение в исходники проекта (projects/<проект>/)
  saveToProject(path, content, selected = true) {
    const proj = this.getActiveProject();
    proj.files[path] = { content, selected };
    this.save();
  },

  // Утверждение в рабочую папку (workspace/<проект>/) + автобэкап по имени нейросети
  approveToWorkspace(path, content, modelTitle = 'Manual') {
    const pName = this.state.activeProject;
    this.ensureProject(pName);
    const oldContent = this.state.workspace[pName][path] || this.getActiveProject().files[path]?.content;
    if (oldContent !== undefined) {
      this.addBackup(modelTitle, path, oldContent);
    }
    this.state.workspace[pName][path] = content;
    this.saveToProject(path, content, true);
  },

  // Сохранение снимка в backups/<нейросеть>/
  addBackup(modelTitle, path, content) {
    const safeModel = modelTitle.replace(/[^a-zA-Z0-9а-яА-Я_.-]/g, '_');
    if (!this.state.backups[safeModel]) this.state.backups[safeModel] = [];
    this.state.backups[safeModel].unshift({
      project: this.state.activeProject,
      path,
      content,
      time: new Date().toLocaleString('ru-RU')
    });
    if (this.state.backups[safeModel].length > 50) {
      this.state.backups[safeModel].pop();
    }
    this.save();
  },

  getSelectedContext() {
    const proj = this.getActiveProject();
    const parts = [];
    for (const [path, info] of Object.entries(proj.files)) {
      if (info.selected) {
        parts.push(`--- ФАЙЛ ПРОЕКТА (${this.state.activeProject}/${path}) ---\n${info.content}`);
      }
    }
    return parts.length ? parts.join('\n\n') : 'В активном проекте нет отмеченных файлов.';
  },

  exportConfig() {
    const blob = new Blob([JSON.stringify(this.state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ai_aggregator_config.json';
    a.click();
  },

  async importConfig(file) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    this.state = { ...structuredClone(DEFAULT_STATE), ...parsed };
    this.save();
  },

  async downloadZip() {
    if (!window.JSZip) throw new Error('Библиотека JSZip не загружена (проверьте интернет).');
    const zip = new window.JSZip();
    const pName = this.state.activeProject;

    // 1. Папка projects/<проект>
    const projFiles = this.getActiveProject().files;
    for (const [path, info] of Object.entries(projFiles)) {
      zip.file(`projects/${pName}/${path}`, info.content);
    }
    // 2. Папка workspace/<проект>
    const workFiles = this.state.workspace[pName] || {};
    for (const [path, content] of Object.entries(workFiles)) {
      zip.file(`workspace/${pName}/${path}`, content);
    }
    // 3. Папка backups/<нейросеть>
    for (const [model, list] of Object.entries(this.state.backups)) {
      list.forEach((b, idx) => {
        const cleanTime = b.time.replace(/[:.,\s]/g, '-');
        zip.file(`backups/${model}/${cleanTime}_${idx}_${b.path.replace(/\//g, '_')}`, b.content);
      });
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${pName}_full_bundle.zip`;
    a.click();
  },

  async pushWorkspaceToGithub() {
    const { token, repo, branch } = this.state.github;
    if (!token || !repo) throw new Error('Укажите GitHub Token и репозиторий (owner/repo) в настройках.');
    const pName = this.state.activeProject;
    const files = this.state.workspace[pName] || {};
    const entries = Object.entries(files);
    if (!entries.length) throw new Error('В рабочей папке (workspace) пока нет утвержденных файлов.');

    for (const [path, content] of entries) {
      const apiUrl = `https://github.com{repo}/contents/${path}`;
      let sha = undefined;
      const checkRes = await fetch(`${apiUrl}?ref=${branch || 'main'}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (checkRes.ok) {
        const data = await checkRes.json();
        sha = data.sha;
      }
      const encoded = btoa(unescape(encodeURIComponent(content)));
      const putRes = await fetch(apiUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          message: `Update ${path} from AI Aggregator`,
          content: encoded,
          branch: branch || 'main',
          sha
        })
      });
      if (!putRes.ok) throw new Error(`Ошибка GitHub при загрузке ${path}: ${putRes.status}`);
    }
  }
};
