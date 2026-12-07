import Alpine from 'alpinejs';

const THEME_KEY = 'tui-grade-theme';
const LIMIT_FIELDS = ['build_timeout_sec', 'run_timeout_sec', 'output_limit_bytes', 'screen_scrollback_lines'];
// What each folder/file picker of the dashboard lists (API modes of /api/fs).
const BROWSE_MODES = { assignment: 'assignment', submissions: 'submissions', manual: 'file', rescoreManual: 'file', results: 'dir' };
const BROWSE_TITLES = {
  assignment: 'Choose assignment folder',
  submissions: 'Choose submissions folder or ZIP',
  manual: 'Choose manual points file (YAML)',
  rescoreManual: 'Choose manual points file (YAML)',
  results: 'Choose results folder',
};
const KIND_ORDER = ['step', 'check', 'builder', 'reporter', 'scorer'];

const emptyLimits = () => Object.fromEntries(LIMIT_FIELDS.map((key) => [key, '']));

/** A text field as a number: '' is "not set" (null), anything that is not a finite number is an error. */
function numberField(text, label) {
  const value = String(text ?? '').trim();
  if (value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(label + ' must be a number');
  return number;
}
const EVENT_TYPES = [
  'run-start',
  'submissions',
  'submission-start',
  'build',
  'scenario-start',
  'scenario-end',
  'submission-score',
  'submission-end',
  'run-end',
];

function applyTheme(mode) {
  const dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['X-TUI-Grade'] = '1';
  const response = await fetch(path, { ...options, method, headers });
  const text = await response.text();
  let data = null;
  if (text !== '') {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: { message: text } };
    }
  }
  if (!response.ok) throw new Error(data?.error?.message || response.statusText);
  return data;
}

document.addEventListener('alpine:init', () => {
  Alpine.data('dashboard', () => ({
    version: '',
    resultsRoot: '',
    runs: [],
    run: null,
    events: [],
    view: 'run',
    error: '',
    notice: '',
    busy: false,
    serverStopped: false,
    theme: localStorage.getItem(THEME_KEY) || 'system',
    // keepWorkdirs: '' = the stored setting, 'yes' / 'no' = this run only. failUnder: '' = stored, 'none' = off, or a number.
    form: { assignmentDir: '', inputPath: '', only: '', locale: '', keepWorkdirs: '', failUnder: '', manualFile: '', limits: emptyLimits() },
    settings: null,
    settingsDraft: null,
    settingsSaved: '',
    reference: { dir: '', entries: [], loaded: false, filter: '' },
    rescore: { locale: '', manualFile: '' },
    inspection: null,
    studentResult: null,
    manualGroups: [],
    manualValues: {},
    progress: { total: 0, done: 0, student: '', scenario: '' },
    browser: { open: false, target: 'assignment', mode: 'assignment', path: '', parent: null, entries: [] },
    overlay: null,
    source: null,
    sourceRunId: null,
    media: null,

    init() {
      applyTheme(this.theme);
      this.media = window.matchMedia('(prefers-color-scheme: dark)');
      this.media.addEventListener('change', () => {
        if (this.theme === 'system') applyTheme('system');
      });
      window.addEventListener('hashchange', () => this.handleHash());
      void this.loadState().then(() => this.handleHash());
      void this.loadSettings();
    },

    // The browser keeps the theme in localStorage only so that theme.js can paint before the page loads;
    // settings.json is the stored truth and is written whenever the theme changes.
    setTheme(mode) {
      this.theme = mode;
      localStorage.setItem(THEME_KEY, mode);
      applyTheme(mode);
      api('/api/settings', { method: 'PUT', body: JSON.stringify({ theme: mode }) })
        .then((data) => {
          this.settings = data;
          if (this.settingsDraft) this.settingsDraft.theme = mode;
        })
        .catch(() => {});
    },

    adoptStoredTheme(stored) {
      if (!stored || stored === this.theme) return;
      this.theme = stored;
      localStorage.setItem(THEME_KEY, stored);
      applyTheme(stored);
    },

    async loadState() {
      try {
        const data = await api('/api/state');
        this.version = data.version;
        this.resultsRoot = data.resultsRoot;
        this.runs = data.runs || [];
        if (data.active && !this.runs.some((run) => run.id === data.active.id)) this.runs = [data.active, ...this.runs];
        // Paths given on the command line win over the ones remembered from the last run.
        if (!this.form.assignmentDir) this.form.assignmentDir = data.initial?.assignmentDir || data.settings?.lastAssignmentDir || '';
        if (!this.form.inputPath) this.form.inputPath = data.initial?.inputPath || data.settings?.lastInputPath || '';
        this.adoptStoredTheme(data.settings?.theme);
        if (data.settingsIssues?.length && !this.settings) this.notice = data.settingsIssues.map((issue) => issue.message).join('; ');
      } catch (error) {
        this.error = error.message;
      }
    },

    // ---- settings ----------------------------------------------------------------------------

    draftOf(settings) {
      return {
        locale: settings.locale || '',
        resultsRoot: settings.resultsRoot || '',
        keepWorkdirs: settings.keepWorkdirs === undefined ? '' : settings.keepWorkdirs ? 'yes' : 'no',
        failUnder: settings.failUnder === undefined ? '' : String(settings.failUnder),
        theme: settings.theme || '',
        limits: { ...emptyLimits(), ...Object.fromEntries(Object.entries(settings.limits || {}).map(([key, value]) => [key, String(value)])) },
      };
    },

    async loadSettings() {
      try {
        this.settings = await api('/api/settings');
        this.settingsDraft = this.draftOf(this.settings.settings);
        this.adoptStoredTheme(this.settings.settings.theme);
      } catch (error) {
        this.error = error.message;
      }
    },

    /** The draft as a patch of the stored settings: an empty field removes the stored value. */
    settingsPatch() {
      const draft = this.settingsDraft;
      const limits = {};
      for (const key of LIMIT_FIELDS) limits[key] = numberField(draft.limits[key], key);
      const failUnder = numberField(draft.failUnder, 'Fail-under');
      return {
        locale: draft.locale || null,
        resultsRoot: draft.resultsRoot.trim() || null,
        keepWorkdirs: draft.keepWorkdirs === 'yes' ? true : draft.keepWorkdirs === 'no' ? false : null,
        failUnder,
        theme: draft.theme || null,
        limits,
      };
    },

    async saveSettings() {
      this.error = '';
      this.settingsSaved = '';
      this.busy = true;
      try {
        this.settings = await api('/api/settings', { method: 'PUT', body: JSON.stringify(this.settingsPatch()) });
        this.settingsDraft = this.draftOf(this.settings.settings);
        this.adoptStoredTheme(this.settings.settings.theme);
        this.settingsSaved = 'Settings saved.';
        await this.loadState();
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    async resetSettings() {
      if (!confirm('Delete the stored settings and go back to the built-in values?')) return;
      this.error = '';
      this.settingsSaved = '';
      this.busy = true;
      try {
        this.settings = await api('/api/settings', { method: 'DELETE' });
        this.settingsDraft = this.draftOf(this.settings.settings);
        this.settingsSaved = 'Settings were reset.';
        await this.loadState();
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    async forgetLastPaths() {
      try {
        this.settings = await api('/api/settings', { method: 'PUT', body: JSON.stringify({ lastAssignmentDir: null, lastInputPath: null }) });
        this.settingsSaved = 'Remembered paths removed.';
      } catch (error) {
        this.error = error.message;
      }
    },

    /** The limits the validated assignment will run with (assignment, then stored settings, then built-in values). */
    limitEntries() {
      return Object.entries(this.inspection?.assignment?.limits ?? {}).map(([key, value]) => ({ key, value }));
    },

    /** Placeholder of a limit field: the value that applies when the field is empty. */
    limitHint(key) {
      return this.settings ? String(this.settings.effective.limits[key]) : '';
    },

    // ---- reference (describe / schema) ---------------------------------------------------------

    async loadReference() {
      this.error = '';
      try {
        this.reference.entries = await api('/api/describe', { method: 'POST', body: JSON.stringify({ assignmentDir: this.reference.dir.trim() }) });
        this.reference.loaded = true;
      } catch (error) {
        this.reference.entries = [];
        this.reference.loaded = false;
        this.error = error.message;
      }
    },

    referenceKinds() {
      const filter = this.reference.filter.trim().toLowerCase();
      return KIND_ORDER.map((kind) => ({
        kind,
        entries: this.reference.entries.filter(
          (entry) => entry.kind === kind && (filter === '' || (entry.name + ' ' + entry.description).toLowerCase().includes(filter)),
        ),
      })).filter((group) => group.entries.length > 0);
    },

    paramsText(entry) {
      return JSON.stringify(entry.params, null, 2);
    },

    async downloadSchema() {
      try {
        const schema = await api('/api/schema', { method: 'POST', body: JSON.stringify({ assignmentDir: this.reference.dir.trim() }) });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(schema, null, 2)], { type: 'application/json' }));
        link.download = 'tui-grade-schema.json';
        link.click();
        URL.revokeObjectURL(link.href);
      } catch (error) {
        this.error = error.message;
      }
    },

    // ---- rescore -------------------------------------------------------------------------------

    async rescoreRun() {
      if (!this.run) return;
      this.error = '';
      this.notice = '';
      this.busy = true;
      try {
        const body = {};
        if (this.rescore.locale) body.locale = this.rescore.locale;
        if (this.rescore.manualFile.trim()) body.manualFile = this.rescore.manualFile.trim();
        const data = await api('/api/runs/' + encodeURIComponent(this.run.id) + '/rescore', { method: 'POST', body: JSON.stringify(body) });
        this.notice = 'Results re-scored from the stored results.';
        if (data.issues?.length) this.notice += ' ' + data.issues.map((issue) => issue.message).join('; ');
        await this.loadRun(this.run.id, false);
        await this.loadState();
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    isBelowThreshold(studentId) {
      return Array.isArray(this.run?.belowThreshold) && this.run.belowThreshold.includes(studentId);
    },

    async handleHash() {
      const hash = location.hash.replace(/^#\/?/, '');
      const parts = hash.split('/').filter(Boolean);
      if (parts[0] === 'settings') {
        this.view = 'settings';
        this.run = null;
        this.closeSource();
        this.settingsSaved = '';
        await this.loadSettings();
        return;
      }
      if (parts[0] === 'reference') {
        this.view = 'reference';
        this.run = null;
        this.closeSource();
        if (!this.reference.loaded) await this.loadReference();
        return;
      }
      if (parts[0] === 'history') {
        this.view = 'history';
        this.run = null;
        this.closeSource();
        await this.loadState();
        return;
      }
      if (parts[0] === 'run' && parts[1]) {
        await this.loadRun(parts[1]);
        if (parts[2] === 'student' && parts[3]) {
          await this.loadStudent(parts[1], parts[3]);
        } else {
          this.view = 'run';
          this.studentResult = null;
        }
        return;
      }
      this.view = 'run';
      this.run = null;
      this.studentResult = null;
      this.events = [];
      this.closeSource();
    },

    async loadRun(id, attach = true) {
      try {
        const run = await api('/api/runs/' + encodeURIComponent(id));
        this.run = run;
        this.progress.total = Math.max(this.progress.total, run.students.length);
        this.progress.done = run.students.length;
        if (run.status === 'running' && attach) this.openSource(run.id);
      } catch (error) {
        this.error = error.message;
      }
    },

    async refreshRun(id) {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await this.loadRun(id, false);
        if (this.run?.status !== 'running') break;
      }
      await this.loadState();
    },

    async validate() {
      this.error = '';
      this.notice = '';
      this.busy = true;
      try {
        this.inspection = await api('/api/inspect', {
          method: 'POST',
          body: JSON.stringify({ assignmentDir: this.form.assignmentDir }),
        });
        this.notice = this.inspection.ok ? 'Assignment is valid.' : 'The assignment has errors.';
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    async startRun() {
      this.error = '';
      this.notice = '';
      this.busy = true;
      try {
        const only = this.form.only
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean);
        // Empty fields are left out: the stored settings (and the assignment) decide. Filled ones win over everything.
        const failUnderText = this.form.failUnder.trim();
        const failUnder = failUnderText.toLowerCase() === 'none' ? null : numberField(failUnderText, 'Fail-under');
        const limits = {};
        for (const key of LIMIT_FIELDS) {
          const value = numberField(this.form.limits[key], key);
          if (value !== null) limits[key] = value;
        }
        const data = await api('/api/runs', {
          method: 'POST',
          body: JSON.stringify({
            assignmentDir: this.form.assignmentDir,
            inputPath: this.form.inputPath,
            ...(only.length > 0 ? { only } : {}),
            ...(this.form.locale ? { locale: this.form.locale } : {}),
            ...(this.form.keepWorkdirs === 'yes' ? { keepWorkdirs: true } : this.form.keepWorkdirs === 'no' ? { keepWorkdirs: false } : {}),
            ...(failUnderText === '' ? {} : { failUnder }),
            ...(this.form.manualFile.trim() ? { manualFile: this.form.manualFile.trim() } : {}),
            ...(Object.keys(limits).length > 0 ? { limits } : {}),
          }),
        });
        this.run = data.run;
        this.events = [];
        this.progress = { total: 0, done: 0, student: '', scenario: '' };
        this.view = 'run';
        this.studentResult = null;
        this.openSource(data.runId);
        if (location.hash !== '#/run/' + data.runId) location.hash = '#/run/' + data.runId;
        this.notice = 'Run started.';
        await this.loadState();
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    async stopRun() {
      if (!this.run) return;
      if (!confirm('Stop the active grading run?')) return;
      try {
        this.run = await api('/api/runs/' + encodeURIComponent(this.run.id) + '/stop', { method: 'POST' });
        this.notice = 'Stopping…';
      } catch (error) {
        this.error = error.message;
      }
    },

    async openRun(id) {
      if (location.hash === '#/run/' + id) await this.loadRun(id);
      else location.hash = '#/run/' + id;
    },

    async openStudent(studentId) {
      if (!this.run) return;
      const hash = '#/run/' + this.run.id + '/student/' + studentId;
      if (location.hash === hash) await this.loadStudent(this.run.id, studentId);
      else location.hash = hash;
    },

    backToRun() {
      if (this.run) location.hash = '#/run/' + this.run.id;
    },

    async loadStudent(runId, studentId) {
      this.busy = true;
      try {
        this.studentResult = await api('/api/runs/' + encodeURIComponent(runId) + '/students/' + encodeURIComponent(studentId));
        this.view = 'student';
        this.manualGroups = [];
        this.manualValues = {};
        if (this.run?.completed) await this.loadManual(runId, studentId);
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    async loadManual(runId, studentId) {
      try {
        const manual = await api('/api/runs/' + encodeURIComponent(runId) + '/manual');
        this.manualGroups = manual.groups || [];
        this.manualValues = manual.values || {};
        this.manualValues[studentId] ??= {};
      } catch {
        this.manualGroups = [];
      }
    },

    async saveManual() {
      if (!this.run || !this.studentResult) return;
      this.busy = true;
      this.error = '';
      try {
        const data = await api('/api/runs/' + encodeURIComponent(this.run.id) + '/manual', {
          method: 'PUT',
          body: JSON.stringify({ points: this.manualValues }),
        });
        this.notice = 'Manual points saved and results re-scored.';
        await this.loadRun(this.run.id);
        await this.loadStudent(this.run.id, this.studentResult.student.id);
        if (data.issues?.length) this.notice += ' ' + data.issues.map((issue) => issue.message).join('; ');
      } catch (error) {
        this.error = error.message;
      } finally {
        this.busy = false;
      }
    },

    openSource(id) {
      if (this.source !== null && this.sourceRunId === id) return;
      this.closeSource();
      const source = new EventSource('/api/runs/' + encodeURIComponent(id) + '/events');
      this.source = source;
      this.sourceRunId = id;
      for (const type of EVENT_TYPES) {
        source.addEventListener(type, (event) => this.onEvent(event));
      }
      source.onerror = () => {
        if (this.run && this.run.status !== 'running') this.closeSource();
      };
    },

    closeSource() {
      if (this.source) {
        this.source.close();
        this.source = null;
        this.sourceRunId = null;
      }
    },

    onEvent(event) {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        return;
      }
      const seq = Number(event.lastEventId) || this.events.length + 1;
      this.events.push({ seq, event: payload });
      if (this.events.length > 1000) this.events.splice(0, this.events.length - 1000);
      if (payload.type === 'run-start') {
        if (this.run) {
          this.run.assignment = payload.assignment;
          this.run.locale = payload.locale;
          const item = this.runs.find((run) => run.id === this.run.id);
          if (item) item.assignment = payload.assignment;
        }
      }
      if (payload.type === 'submissions') this.progress.total = payload.count;
      if (payload.type === 'submission-start') {
        this.progress.student = payload.displayName || payload.studentId;
        this.progress.scenario = '';
      }
      if (payload.type === 'scenario-start') this.progress.scenario = payload.title || payload.scenarioId;
      if (payload.type === 'scenario-end') this.progress.scenario = '';
      if (payload.type === 'submission-end') {
        this.progress.done += 1;
        if (this.run && payload.result?.student) {
          const student = payload.result.student;
          const row = {
            studentId: student.id,
            displayName: student.displayName,
            points: payload.result.score.points,
            max: payload.result.score.max,
          };
          const index = this.run.students.findIndex((item) => item.studentId === student.id);
          if (index === -1) this.run.students.push(row);
          else this.run.students[index] = row;
        }
      }
      if (payload.type === 'run-end') {
        this.progress.done = this.progress.total;
        this.closeSource();
        if (this.run) void this.refreshRun(this.run.id);
      }
    },

    /** Opens the picker for `target`: assignment, submissions, manual, rescoreManual or results. */
    async browse(target) {
      this.browser.open = true;
      this.browser.target = target;
      this.browser.mode = BROWSE_MODES[target];
      const start = {
        assignment: this.form.assignmentDir,
        submissions: this.form.inputPath,
        manual: this.form.manualFile,
        rescoreManual: this.rescore.manualFile,
        results: this.settingsDraft?.resultsRoot,
      }[target];
      // A chosen file is shown by its folder.
      const folder = target === 'manual' || target === 'rescoreManual' ? (start || '').replace(/[\\/][^\\/]*$/, '') : start;
      await this.browseTo(folder || '');
    },

    browserTitle() {
      return BROWSE_TITLES[this.browser.target] || 'Choose';
    },

    browserShowsFiles() {
      return this.browser.mode !== 'assignment' && this.browser.mode !== 'dir';
    },

    async browseTo(path) {
      try {
        const data = await api('/api/fs?mode=' + this.browser.mode + '&path=' + encodeURIComponent(path));
        this.browser.path = data.path;
        this.browser.parent = data.parent;
        this.browser.entries = data.entries;
      } catch (error) {
        this.error = error.message;
      }
    },

    assignChoice(path) {
      const target = this.browser.target;
      if (target === 'assignment') this.form.assignmentDir = path;
      else if (target === 'submissions') this.form.inputPath = path;
      else if (target === 'manual') this.form.manualFile = path;
      else if (target === 'rescoreManual') this.rescore.manualFile = path;
      else if (target === 'results' && this.settingsDraft) this.settingsDraft.resultsRoot = path;
      this.browser.open = false;
    },

    chooseCurrent() {
      this.assignChoice(this.browser.path);
    },

    chooseFile(path) {
      this.assignChoice(path);
    },

    async loadArtifact(path) {
      if (!this.run || !this.studentResult) return;
      try {
        const url =
          '/api/runs/' +
          encodeURIComponent(this.run.id) +
          '/students/' +
          encodeURIComponent(this.studentResult.student.id) +
          '/artifact?path=' +
          encodeURIComponent(path);
        const response = await fetch(url);
        if (!response.ok) throw new Error('Artifact not found');
        this.openText(path, await response.text());
      } catch (error) {
        this.error = error.message;
      }
    },

    openText(title, text) {
      this.overlay = { title, text: text || '(empty)' };
    },

    openCheck(check) {
      const parts = [];
      if (check.message) parts.push(check.message);
      if (check.expected) parts.push('Expected:\n' + check.expected);
      if (check.actual) parts.push('Actual:\n' + check.actual);
      this.openText(check.description, parts.join('\n\n'));
    },

    async quitServer() {
      if (this.run?.status === 'running' && !confirm('A run is in progress. Stop it and quit the server?')) return;
      if (this.run?.status !== 'running' && !confirm('Stop the tui-grade server?')) return;
      try {
        await api('/api/shutdown', { method: 'POST' });
      } catch {
        // The server may close before the response is read.
      }
      this.serverStopped = true;
    },

    progressPercent() {
      return this.progress.total > 0 ? Math.min(100, Math.round((this.progress.done / this.progress.total) * 100)) : 0;
    },

    formatNumber(value) {
      return Number(Number(value).toFixed(2));
    },

    formatDate(value) {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
    },

    statusClass(status) {
      if (status === 'passed') return 'text-success';
      if (status === 'error') return 'text-danger';
      return 'text-warning';
    },

    eventText(event) {
      if (event.type === 'run-start') return event.assignment;
      if (event.type === 'submissions') return event.count + ' submissions';
      if (event.type === 'submission-start') return event.displayName || event.studentId;
      if (event.type === 'build') return (event.ok ? 'build ok' : 'build failed') + ' (' + event.durationMs + ' ms)';
      if (event.type === 'scenario-start') return event.title || event.scenarioId;
      if (event.type === 'scenario-end') return event.scenarioId + ' · ' + event.status;
      if (event.type === 'submission-score') return event.points + ' / ' + event.max;
      if (event.type === 'submission-end') return event.studentId;
      if (event.type === 'run-end') return event.interrupted ? 'stopped' : 'finished';
      return '';
    },
  }));
});

Alpine.start();
