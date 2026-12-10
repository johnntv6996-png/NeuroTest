const STORAGE_KEY = 'ai_aggregator_v3';

export const PROVIDER_PRESETS = {
  empty: {
    title: 'Новый провайдер',
    baseUrl: '',
    model: '',
    apiKeys: [],
    enabled: true,
    temperature: 0.3,
    maxTokens: 8192,
    autoContinue: true,
    customHeaders: ''
  },
  zai: {
    title: 'Z.ai (GLM)',
    baseUrl: 'https://' + 'api.z.ai' + '/api/paas/v4',
    model: 'glm-4.7-flash',
    apiKeys: [],
    enabled: true,
    temperature: 0.25,
    maxTokens: 8192,
    autoContinue: true,
    customHeaders: ''
  },
  gemini: {
    title: 'Google Gemini (VPN)',
    baseUrl: 'https://' + 'https://googleapis.com' + '/v1beta/openai',
    model: 'gemini-2.5-pro',
    apiKeys: [],
    enabled: true,
    temperature: 0.3,
    maxTokens: 8192,
    autoContinue: true,
    customHeaders: ''
  },
  openrouter: {
    title: 'OpenRouter',
    baseUrl: 'https://' + 'openrouter.ai' + '/api/v1',
    model: 'deepseek/deepseek-r1:free',
    apiKeys: [],
    enabled: true,
    temperature: 0.3,
    maxTokens: 8192,
    autoContinue: true,
    customHeaders: ''
  },
  groq: {
    title: 'Groq Cloud',
    baseUrl: 'https://' + 'https://groq.com' + '/openai/v1',
    model: 'qwen/qwen3-32b',
    apiKeys: [],
    enabled: true,
    temperature: 0.3,
    maxTokens: 8192,
    autoContinue: true,
    customHeaders: ''
  }
};

const DEFAULT_STATE = {
  activeProject: 'default_app',
  github: {
    token: '',
    repo: '',
    branch: 'main',
    rootPath: '',
    autoPush: false
  },
  providers: [
    { id: 'prov_1', ...structuredClone(PROVIDER_PRESETS.zai) }
  ],
  roles: {
    architect: 'Ты — ведущий архитектор ПО. Проектируй решение строго под запрос пользователя, ставь четкие ТЗ разработчику и проверяй его код на баги. Не выдумывай лишних файлов. Сам код не пиши — только ТЗ с точными путями файлов.',
    developer: 'Ты — опытный разработчик. Строго выполняй ТЗ архитектора и пиши полный рабочий код без заглушек. ОБЯЗАТЕЛЬНО оформляй каждый файл строго так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```',
    universal: 'Ты — универсальный ИИ-помощник и разработчик. Отвечай четко по делу. Если создаешь или меняешь файлы, оформляй каждый так:\n### ФАЙЛ: путь/имя_файла.расширение\n```язык\nкод файла\n```'
  },
  ruleProfiles: {
    'Универсальный': [
      { text: 'Строго выполняй текущую задачу. Не создавай лишние файлы, о которых не просили.', enabled: true },
      { text: 'Если файл кода превышает 300 строк, разбивай его на логические модули.', enabled: true }
    ],
    'Веб PWA (GitHub + Offline)': [
      { text: 'Приложение должно работать онлайн и офлайн: при наличии сети грузить обновления с GitHub, без сети — брать локальные файлы из корня или папки index.', enabled: true },
      { text: 'Все шрифты и иконки подключай исключительно через интернет (CDN), без локальных файлов.', enabled: true },
      { text: 'Каждый файл кода должен быть не длиннее 300 строк.', enabled: true }
    ]
  },
  presets: [
    { label: '🔍 Найти баги', text: 'Проверь отмеченные файлы проекта на ошибки, утечки и логические баги.' },
    { label: '✂️ Разбить <300 строк', text: 'Разбей длинный код на логические модули, чтобы каждый файл был не длиннее 300 строк.' },
    { label: '📶 Проверка Offline', text: 'Проверь корректность работы при отсутствии интернета и переключения на локальные файлы.' }
  ],
  projects: {
    default_app: {
      ruleProfile: 'Универсальный',
      files: {}
    }
  },
  workspace: {
    default_app: {}
  },
  backups: {}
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

  resetDefaults() {
    this.state = structuredClone(DEFAULT_STATE);
    this.save();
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

  saveToProject(path, content, selected = true) {
    const proj = this.getActiveProject();
    proj.files[path] = { content, selected };
    this.save();
  },

  approveToWorkspace(path, content, modelTitle = 'Manual') {
    const pName = this.state.activeProject;
    this.ensureProject(pName);
    const oldContent = this.state.workspace[pName][path] ?? this.getActiveProject().files[path]?.content;
    if (oldContent !== undefined) {
      this.addBackup(modelTitle, path, oldContent);
    }
    this.state.workspace[pName][path] = content;
    this.saveToProject(path, content, true);
  },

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
        parts.push(`--- ФАЙЛ (${this.state.activeProject}/${path}) ---\n${info.content}`);
      }
    }
    return parts.length ? parts.join('\n\n') : 'В активном проекте нет отмеченных файлов.';
  },

  exportConfig(includeSecrets = true) {
    const copy = structuredClone(this.state);
    if (!includeSecrets) {
      copy.github.token = '';
      copy.providers.forEach((p) => (p.apiKeys = []));
    }
    const blob = new Blob([JSON.stringify(copy, null, 2)], { type: 'application/json' });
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
    if (!window.JSZip) throw new Error('Библиотека JSZip не загружена (проверьте сеть).');
    const zip = new window.JSZip();
    const pName = this.state.activeProject;

    for (const [path, info] of Object.entries(this.getActiveProject().files)) {
      zip.file(`projects/${pName}/${path}`, info.content);
    }
    for (const [path, content] of Object.entries(this.state.workspace[pName] || {})) {
      zip.file(`workspace/${pName}/${path}`, content);
    }
    for (const [model, list] of Object.entries(this.state.backups)) {
      list.forEach((b, idx) => {
        const cleanTime = b.time.replace(/[:.,\s]/g, '-');
        zip.file(`backups/${model}/${cleanTime}_${idx}_${b.path.replace(/\//g, '_')}`, b.content);
      });
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${pName}_bundle.zip`;
    a.click();
  }
};
