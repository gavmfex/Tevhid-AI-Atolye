import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { mkdir, readFile, rm, stat, realpath } from 'node:fs/promises';
import { watch } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { parse as parseEnv } from 'dotenv';
import { Sessions } from './sessions.mjs';
import { createScreens } from './screens.mjs';
import { Builds } from './builds.mjs';
import { Perf } from './perf.mjs';
import { Assets } from './assets.mjs';
import { Gallery } from './gallery.mjs';
import { AssetCatalog } from './asset-catalog.mjs';
import { AssetPages } from './asset-pages.mjs';
import { MAX_UPLOAD, ProjectShowcase } from './project-showcase.mjs';
import { EngineRoom } from './engine-room.mjs';
import { TaskGraphs } from './task-graph.mjs';
import { ContextPacks } from './context-pack.mjs';
import { Production } from './production.mjs';
import { Coordinator } from './coordinator.mjs';
import { WorkshopBrowser, isBrowserTool } from './browser.mjs';
import { CONDUCTOR_SERVER, conductorRunner, toolsFor } from './conductor.mjs';
import { CrossHelpers } from './cross-helpers.mjs';
import { BeyinNotices } from './beyin-notify.mjs';
import { RestartChats } from './restart-chats.mjs';
const CHAT_TOOLS_MCP = fileURLToPath(new URL('./chat-tools-mcp.mjs', import.meta.url));
import { Issues, parseAssignee, issuePrompt, outcomeNote, RUN_MODES } from './issues.mjs';
import { IssueQueue, gitBaseline, commitSince } from './issue-queue.mjs';
import { Prototypes } from './prototypes.mjs';
import { Mockups } from './mockups.mjs';
import { answerToast, attentionToast, linkTarget } from './toast.mjs';
import { Screenshots } from './screenshots.mjs';
import { EmojiSets } from './emoji.mjs';
import { Plans } from './plans.mjs';
import { Files, serveFile } from './files.mjs';
import { ImageDownloads } from './image-downloads.mjs';
import { ImageRevisions } from './image-revisions.mjs';
import { importFile, dragFiles, moveFile, recyclePath, MAX_FILE_BYTES } from './file-transfers.mjs';
import { ChatLeftovers } from './chat-leftovers.mjs';
import { inventory } from './agents.mjs';
import { Attachments, attachmentText, MAX_IMAGE_BYTES } from './attachments.mjs';
import { ComposerFiles } from './composer-files.mjs';
import { createRegionCapture } from './region-capture.mjs';
import { createPhoneScreenshot, parseHotkey, DEFAULT_PHONE_HOTKEY } from './phone-screenshot.mjs';
import { ContextLibrary } from './context.mjs';
import { taskTitle } from './titles.mjs';
import { taskEffort } from './effort.mjs';
import { Workspace, localDay } from './workspace.mjs';
import { Projects } from './projects.mjs';
import { Snapshots } from './snapshots.mjs';
import { allowedServers, DEFAULT_ROLES, normalizeAllow, normalizeRoles, ROLE_FULL_ACCESS, rolePermissionMode } from './roles.mjs';
import { defaultWorkTypes, exampleWorkTypes, normalizeWorkTypes, workTypeGuide } from './work-types.mjs';
import { normalizePalettes } from './palettes.mjs';
import { Prompts } from './prompts.mjs';
import { GuiChats, GUI_EFFORTS, GUI_MODES } from './gui-chat.mjs';
import { CODEX_EFFORTS, CODEX_MODES } from './codex-driver.mjs';
import { mentionFiles, resolvePaths } from './file-mention.mjs';
import { openInEditor, openExternal } from './open-editor.mjs';
import { addWorktree, branchesOf } from './worktrees.mjs';
import { claudeConversations, conversationFile, transcriptMessages } from './claude-sessions.mjs';
import { QuickActions } from './quick-actions.mjs';
import { defaultVoiceStyle, voiceSession } from './voice-profile.mjs';
import { NativeSettings } from './native-settings.mjs';
import { McpInventory } from './mcp.mjs';
import { RELAY_TEXT_LIMIT, relayRefusal, relayText } from './chat-relay.mjs';
import { Features } from './features.mjs';
import { Radar } from './radar.mjs';
import { Defter } from './defter.mjs';
import { GitHub } from './github.mjs';
import { AssetNews } from './asset-news.mjs';
import { AssetFindings } from './asset-findings.mjs';
import { AssetWatch } from './asset-watch.mjs';
import { addUnityScript, suggestRecipe } from './build-presets.mjs';
import { Readiness } from './readiness.mjs';
import { FirstBeyin } from './first-beyin.mjs';
import { Updates } from './updates.mjs';
import { Learning } from './learning.mjs';
import { Journal } from './journal.mjs';
import { Muslimo } from './muslimo.mjs';
import { Bitenler } from './bitenler.mjs';
import { WorkReports } from './is-raporu.mjs';
import { Networks } from './networks.mjs';
import { closingReport } from './closing-report.mjs';
import { changedImage, checkedImage, lastRun, resultKind, saveLiveImage, saveResultImage, summaryLines, writtenFiles } from './results.mjs';
import { freePath, noteExists, notePath, parseTarget, quickNote, receivePrompt, writeNote, writeRequest } from './handoff.mjs';
import { isCustomFlag, isCustomStatus, knownCustomMark, labelsFromIssue, mergeChatTags, normalizeChatTags, validChatLabels } from './chat-labels.mjs';
import { applyUltra, normalizeUltra } from './ultra.mjs';
import { ChatLayouts } from './chat-layout.mjs';
import { HomeNotes } from './home-notes.mjs';
import { PendingQuestions } from './pending-questions.mjs';
import { helperTranscript } from './helper-transcript.mjs';
import { body, equalSecret, json, locale, publicError, readJson, realFile, saveJson, say, secret } from './util.mjs';

const listen = server => new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });
/** The native window of one chat on its own. */
const CHAT_WINDOW = /^chat-[\w-]{1,80}$/;

export async function createService({ repo, uiDir, stateDir, token = secret(), native = () => {}, restoreSessions = false, mcpOptions, projectOptions = {}, buildDevice, ensureWorkshopCard = false, leftoverOptions = {}, guiBinary, codexGuiBinary, toasts = { show: async () => false }, titler = null, summarizer = null, suggester = null, recapper = null, plainer: plainWriter = null, journaler = null, profiler = null, screenKeys = null, regionCapture = null, phoneAdb = null, githubOptions = {}, readinessOptions = {}, mobileOptions = {}, trainingOptions = {}, scratchDir, downloadDir, helperWaitMs, nativeBrowser = false }) {
  repo = await realpath(repo);
  stateDir ||= path.join(repo, '.atolye-durum');
  // Chats without a project work here: outside every project, so no project's CLAUDE.md or files come along.
  scratchDir ||= path.join(mcpOptions?.home || os.homedir(), 'Atolye', 'Projesiz');
  const files = new Files(repo);
  const imageDownloads = new ImageDownloads(files, downloadDir);
  const imageRevisions = new ImageRevisions(stateDir);
  const chatLayouts = await new ChatLayouts(stateDir).init();
  const homeNotes = await new HomeNotes(stateDir).init();
  const pendingQuestions = await new PendingQuestions(stateDir).init();
  const attachments = new Attachments(repo);
  const library = new ContextLibrary(repo);
  const mcp = new McpInventory(repo, mcpOptions);
  const features = new Features({ repo, mcp, home: mcpOptions?.home });
  const sessions = new Sessions(repo, stateDir);
  const leftovers = new ChatLeftovers({ repo, sessions, viewUrl: file => files.url(file), ...leftoverOptions });
  // A transcript that could not go with its chat, or older than this rule, goes when the trash clears the chat.
  sessions.onPurge = chats => leftovers.records(chats).then(items => leftovers.recycleItems(items)).catch(() => {});
  await sessions.init();
  // Which MCP servers a visual chat may start: its role's list, else the Workshop-wide list.
  const mcpAllow = session => Array.isArray(session.mcpAllow) ? session.mcpAllow : allowedServers(session.role ? (settings.roles || DEFAULT_ROLES).find(item => item.id === session.role) : null, settings.mcpAllow);
  // AI helpers that spend tokens on their own; each has an off switch in Settings (on unless turned off).
  const aiOn = key => settings[key] !== false;
  // Keeping the plan and asset pages current re-reads a large plan.json in every chat: off unless turned on.
  const suggest = suggester && (text => aiOn('aiSuggestions') ? suggester(text) : []);
  // The chat tools (conductor.mjs): all of them for the chat the user marked as Beyin, the worker set for every other
  // visual chat (2026-11-24), only during its turn. Claude gets them on its own pipes; Codex through chat-tools-mcp.mjs,
  // which calls /chat-tool with its chat's key (kept in memory only, a new one after every service start).
  const chatToolKeys = new Map();
  const chatToolKey = session => { for (const [key, id] of chatToolKeys) if (id === session.id) return key; const key = secret(); chatToolKeys.set(key, session.id); return key; };
  const conductor = {
    browser: nativeBrowser,
    marked: session => session.conductor === true,
    run: (session, name, args) => isBrowserTool(name) ? browser.tool(session, name, args) : conductorRun(session, name, args),
    // run_helper waits up to ten minutes for its helper, longer than Codex's default MCP call limit.
    codexServer: session => ({ name: CONDUCTOR_SERVER, server: { command: process.execPath, args: [CHAT_TOOLS_MCP], env: { ATOLYE_CHAT_TOOL_URL: `${origin}/chat-tool`, ATOLYE_CHAT_TOOL_KEY: chatToolKey(session), ATOLYE_CHAT_TOOL_BEYIN: session.conductor ? '1' : '0', ATOLYE_CHAT_TOOL_BROWSER: nativeBrowser ? '1' : '0' }, tool_timeout_sec: 900 } }),
    // A chat's helpers of the other agent (cross-helpers.mjs) end with its CLI.
    releaseHelpers: session => crossHelpers?.release(session.id),
  };
  let crossHelpers = null;
  const gui = new GuiChats({ sessions, stateDir, repo, mcpAllow, conductor, records: () => settings.aiRecords === true, suggester: suggest, suggestionsOn: () => aiOn('aiSuggestions'), recapper: text => recapper && aiOn('aiSummaries') ? recapper(text) : null, home: mcpOptions?.home || os.homedir(), codexHome: mcpOptions?.env?.CODEX_HOME || process.env.CODEX_HOME || path.join(mcpOptions?.home || os.homedir(), '.codex'), ...(guiBinary ? { binary: guiBinary } : {}), ...(codexGuiBinary ? { codexBinary: codexGuiBinary } : {}) });
  sessions.gui = gui;
  crossHelpers = new CrossHelpers({ sessions, settings: session => gui.settings(session), mcpAllow, claudeMcpFile: session => gui.claudeMcpFile(session), binaries: { claude: () => gui.binary(), codex: () => gui.codex.binary() }, repo, codexHome: gui.codexHome, ...(helperWaitMs ? { waitMs: helperWaitMs } : {}) });
  // New chats get a short title from their first message (main.mjs passes aiTitle); tests keep prompt titles.
  sessions.titler = titler && (text => aiOn('aiTitles') ? titler(text) : Promise.reject(new Error('off')));
  const environment = parseEnv(await readFile(path.join(repo, '.env'), 'utf8').catch(() => ''));
  const settingsPath = path.join(stateDir, 'settings.json');
  let settings = { defaultAgent: 'codex', defaultBypass: false, coordinatorModel: environment.ATOLYE_COORDINATOR_MODEL?.trim() || null, terminalFontSize: 13, terminalAppearance: 'focus', notifications: true, lightMode: false, chatsDocked: true, claudeView: 'gui', codexView: 'gui', theme: 'grafit', language: 'tr', coordinatorEffort: 'medium', voiceName: 'cedar', voiceStyle: defaultVoiceStyle, roles: DEFAULT_ROLES, workTypes: defaultWorkTypes(repo), snapHotkey: true, ...await readJson(settingsPath, {}) };
  settings = { claudeChatTheme: false, codexChatTheme: false, kimiChatTheme: false, ...settings };
  // Chats the user opens run with full access (user rule 2026-11-24); the old saved default (off) is turned on once,
  // after that the switch in Settings decides. Beyin's open_chat still passes its own limit.
  if (!['liste', 'kartlar', 'oncelik', 'cizgi', 'sade'].includes(settings.chatResultTheme)) settings.chatResultTheme = 'liste';
  if (!['comfortable', 'compact'].includes(settings.chatResultDensity)) settings.chatResultDensity = 'comfortable';
  if (!['tr', 'en'].includes(settings.language)) settings.language = 'tr';
  // Earlier versions saved the retired piglet persona as the voice style; a user's own style is kept.
  if (/piglet/i.test(settings.voiceStyle || '')) settings.voiceStyle = defaultVoiceStyle;
  locale.language = settings.language;
  settings.chatTags = normalizeChatTags(settings.chatTags);
  settings.ultra = normalizeUltra(settings.ultra);
  const restartChats = new RestartChats(stateDir, sessions, () => settings.resumeInterruptedChats !== false);
  if (restoreSessions) await restartChats.load();
  let selectedId =sessions.active().some(item => item.id === settings.selectedId) ? settings.selectedId : sessions.active()[0]?.id || null;
  let workspaceRoute = settings.workspaceRoute || null;
  let settingsTimer;
  let settingsSave = Promise.resolve();
  const saveSettings = () => { settingsSave = settingsSave.catch(() => {}).then(() => saveJson(settingsPath, settings)); return settingsSave; };
  const scheduleSettings = () => { clearTimeout(settingsTimer); settingsTimer = setTimeout(() => saveSettings().catch(() => {}), 500); };
  const transcriptPath = path.join(stateDir, 'voice-transcripts.json');
  let voiceHistory = await readJson(transcriptPath, []);
  let transcriptSave = Promise.resolve();
  let voiceOwner = null;
  let closing = false;
  const serviceVersion = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf8')).version;
  const clients = new Set();
  const notices = [];
  const send = (ws, type, value) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, ...value })); };
  const broadcast = (type, value) => { for (const ws of clients) send(ws, type, value); };
  const nativeSettings = new NativeSettings(native, value => broadcast('native-settings', value));
  // A Windows notification with sound, when the user has not turned them off in Settings.
  const notify = toast => { if (settings.notifications) void toasts.show(toast); };
  const show =(window, extra = {}) => { native({ type: 'window', action: 'show', window }); broadcast('navigate', { window, ...extra }); };
  // With chats docked in the Workshop window, opening a chat shows the Workshop with its chat panel.
  const showChats = (extra = {}) => settings.chatsDocked ? show('workspace', { ...extra, dock: true }) : show('chats', extra);
  // A chat dragged out of the list works in a window of its own until that window closes. The list is
  // remembered, so those windows come back with the Workshop.
  const chatWindows = () => settings.chatWindows || [];
  const setChatWindows = ids => { settings.chatWindows = ids; scheduleSettings(); broadcast('settings', { settings }); };
  const showChatWindow = (id, atCursor = false) => native({ type: 'chat-window', action: 'open', id, title: sessions.get(id).name, atCursor, url: `${origin}/?desktop=1&surface=chat&chat=${encodeURIComponent(id)}&token=${token}` });
  const openChatWindow = async (id, atCursor) => {
    const session = sessions.get(id);
    if (!session.open) await sessions.resume(id);
    if (!chatWindows().includes(id)) setChatWindows([...chatWindows(), id]);
    showChatWindow(id, atCursor);
    return { chatWindows: chatWindows() };
  };
  const closeChatWindow = id => {
    if (!chatWindows().includes(id)) return;
    setChatWindows(chatWindows().filter(item => item !== id));
    native({ type: 'chat-window', action: 'close', id });
  };
  const focus = id => {
    sessions.get(id);
    if (chatWindows().includes(id)) { native({ type: 'window', action: 'show', window: `chat-${id}` }); return { selectedId }; }
    selectedId = id; settings.selectedId = id; scheduleSettings(); showChats({ sessionId: id }); return { selectedId: id };
  };
  const registry = async () => readJson(path.join(repo, 'workspace', 'workspace.json'), { entities: [] });
  const workspace = new Workspace(repo, () => broadcast('workspace-changed', {}));
  const projects = new Projects({ repo, workspace, ...projectOptions });
  void projects.installTools().catch(() => {});
  // Checkpoints before and after each agent turn in a project card's folder (local git, no tokens).
  const snapshots = new Snapshots({ stateDir, repo, projects: async () => (await projects.included()).map(entity => ({ id: entity.id, path: entity.project.path, title: entity.title })) });
  snapshots.on('error', () => {});
  snapshots.on('changed', value => broadcast('turns-changed', value));
  // Conversation reader: every Claude and Codex conversation in the projects, from any app (local files, no tokens).
  // Handoff notes and the notebook's chat search read through it.
  const projectList = async () => (await projects.included()).map(entity => ({ id: entity.id, path: entity.project.path, title: entity.title }));
  const browser = await new WorkshopBrowser({
    enabled: nativeBrowser, stateDir, native, publish: broadcast,
    chatName: id => { try { const session = sessions.get(id); return session.conductor ? 'Beyin' : session.name; } catch { return ''; } },
    chatWindow: id => chatWindows().includes(id) ? 'chat-' + id : settings.chatsDocked === false ? 'chats' : 'workspace',
    projectRoot: async session => {
      const roots = (await projectList()).map(project => project.path).filter(Boolean).sort((a, b) => b.length - a.length);
      return roots.find(root => {
        const relative = path.relative(root, session.cwd);
        return !relative || relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
      }) || session.cwd;
    },
  }).init();
  const radar = new Radar({ projects: projectList, workshop: () => [...sessions.items.values()].map(({ id, agent, nativeId, name }) => ({ id, agent, nativeId, name })), home: mcpOptions?.home, codexHome: mcpOptions?.env?.CODEX_HOME });
  radar.on('error', () => {});
  // Project notebook: Git state, application trees, Obsidian link and project-wide search.
  const defter = new Defter({ projects: () => projects.included(), radar });
  // The user's own GitHub sign-in (`gh`), for the Bağlantılar screen, review marks and updates.
  const github = new GitHub(githubOptions);
  // Bağlantılar: is this computer ready to work on games (tools, sign-in, the game's engine, connections).
  const readiness = new Readiness({ github, projects, mcp, stateDir, ...readinessOptions });
  // Güncelleme: a newer release of the Workshop on GitHub, installed with one button (runtime/version.json).
  const updates = new Updates({ versionFile: fileURLToPath(new URL('../version.json', import.meta.url)), developerFile: process.env.APPDATA ? path.join(process.env.APPDATA, 'com.tevhidmedya.atolye', 'developer.json') : null, gh: () => github.ghFile(), native });
  // Self-improving skills: proposal files agents drop in .atolye/oneriler/, reviewed by the user (no AI here).
  const learning = await new Learning({ repo, stateDir, projects: projectList }).init();
  learning.on('changed', () => broadcast('learning-changed', {}));
  learning.start();
  // Work journal and profile: each finished day as context/gunluk/<date>.md, and profile updates as Learning proposals.
  const journal = await new Journal({ repo, stateDir, projects: projectList, activity: date => workspace.activity(date), writer: journaler, profiler, ai: () => aiOn('aiJournal') }).init();
  journal.on('changed', value => broadcast('journal-changed', value));
  journal.on('proposal', () => void learning.scan().catch(() => {}));
  journal.start();
  const screens = createScreens({ attachments, repo, stateDir, projects });
  const captureRegion = regionCapture || createRegionCapture({ attachments, native });
  const phone = createPhoneScreenshot({ attachments, adb: phoneAdb });
  const builds = new Builds({ workspace, projects, stateDir, device: buildDevice || screens });
  builds.on('run', run => broadcast('build', { run }));
  // Read-only performance profile of an app on a device; 'finished' carries the saved profile.
  const perf = new Perf({ device: buildDevice || screens, projects, repo });
  perf.on('update', value => broadcast('perf', { perf: value }));
  const assets = new Assets({ repo, projects });
  const gallery = new Gallery({ projects, files });
  const catalog = new AssetCatalog({ projects, files });
  // Kontrol uyarıları: the catalogue's files against the project's mobile limits (asset-findings.mjs).
  const assetFindings = new AssetFindings({ stateDir });
  // A project's Engine Room: plain-language rules checked against the game's own code (no AI).
  const engine = new EngineRoom({ projects, repo });
  // A project's asset pages (Rozetlerim, İsimlikler…): HTML pages listed in its folder's varliklar.json.
  const assetPages = new AssetPages({ repo, projects, workspace, trash: path.join(stateDir, 'varlik-cop') });
  const showcase = new ProjectShowcase({ pages: assetPages });
  // A project whose assets were looked at is watched; a new or changed file reloads its Assets screen (asset-watch.mjs).
  const assetWatch = new AssetWatch({ repo, projects });
  assetWatch.on('changed', projectId => broadcast('assets-changed', { projectId }));
  const followAssets = projectId => void assetWatch.follow(projectId).catch(() => {});
  // One task on one canvas: request, a part per linked chat, the latest build (existing facts, no AI).
  const taskGraphs = new TaskGraphs({ workspace, sessions, snapshots, builds, projects, files, repo });
  // The to-do list (Görevler): Linear-style issues; "Send" opens a chat with the chosen AI (no AI otherwise).
  // AIs add issues by dropping a file into inbox/gorevler (the gorev-ekle skill); its project is the
  // included project that contains projectPath, the deepest one when projects are nested.
  const projectFor = async folder => {
    const target = path.resolve(folder).toLowerCase();
    const inside = (await projects.included()).filter(entity => entity.project?.path && (target + path.sep).startsWith(path.resolve(entity.project.path).toLowerCase() + path.sep));
    return inside.sort((a, b) => b.project.path.length - a.project.path.length)[0]?.id || '';
  };
  const issues = await new Issues({ stateDir, inboxDir: path.join(repo, 'inbox', 'gorevler'), projectFor, plainer: text => plainWriter && aiOn('aiSummaries') ? plainWriter(text) : null }).init();
  // Yeni eklenenler on the Assets screen: files new or changed since the last look, and the chat and
  // to-do item that wrote them (asset-news.mjs).
  const assetNews = new AssetNews({ stateDir, authors: projectId => snapshots.authors(projectId), itemOfChat: chatId => {
    const { prefix, issues: list } = issues.list();
    const item = list.find(issue => issue.chats?.some(chat => chat.id === chatId));
    return item ? `${prefix}-${item.number} ${item.title}` : '';
  } });
  issues.on('changed', value => broadcast('issues', { issues: value }));
  // Work nets: one per project (and the Workshop's), its chats drawn as a tree on the Work net screen (no AI).
  const networks = await new Networks({ stateDir, hasChat: id => sessions.items.has(id) }).init();
  networks.on('changed', value => broadcast('networks', { networks: value }));
  networks.on('pools', value => broadcast('pools', { pools: value }));
  // Prototypes: playable try-outs under workspace/prototipler; a rewritten build reloads on screen (no AI).
  const prototypes = await new Prototypes({ repo }).init();
  prototypes.on('changed', value => broadcast('prototypes', value));
  // Mockups: HTML screen mockups under workspace/maketler, or an app's own mockup folder linked to a group.
  const mockups = await new Mockups({ repo, viewUrl: (root, relative) => `${files.origin}/view/${files.grant(root)}/${relative}` }).init();
  mockups.on('changed', value => broadcast('mockups', value));
  // Bitenler: Beyin's finished work from beyin/bitenler.md, watched; which lines were opened is kept here (bitenler.mjs).
  const bitenler = await new Bitenler({ repo, stateDir, projects: projectList, viewUrl: file => files.url(file), locateMockup: async file => (await mockups.locate([file], 1))[0] || null }).init();
  bitenler.on('changed', value => broadcast('bitenler-changed', value));
  bitenler.start();
  // İş raporu: the weekly work reports in workspace/is-raporu (one Markdown per week, written by Beyin), watched; read only.
  const workReports = new WorkReports({ repo });
  workReports.on('changed', value => broadcast('is-raporu-changed', value));
  workReports.start();
  // Screenshots: the images and recordings the Workshop saves under inbox/attachments, to look through and delete.
  const screenshots = await new Screenshots({ repo, viewUrl: file => files.url(file) }).init();
  screenshots.on('changed', () => broadcast('screenshots', {}));
  // Emojiler: the emoji sets the chat draws in place of Unicode emojis (workspace/emoji); "ask in a chat" opens one with the emoji-olustur skill.
  const emoji = await new EmojiSets({ repo, viewUrl: file => files.url(file), chat: async ({ agent, name, prompt }) => {
    const session = await createChat({ agent, view: 'gui', cwd: repo, name });
    await sessions.input(session.id, prompt, { coordinator: true, submit: true, manual: true });
    focus(session.id);
    return { chat: session.id };
  } }).init();
  emoji.on('changed', () => broadcast('emoji', {}));
  // Plan Ağı: each game's plan (workspace/planlar): board, cards with detail pages, documents, lists and tables.
  const plans = await new Plans({ repo, chat: async ({ agent, name, prompt }) => {
    const session = await createChat({ agent, view: 'gui', cwd: repo, name });
    await sessions.input(session.id, prompt, { coordinator: true, submit: true, manual: true });
    focus(session.id);
    return { chat: session.id };
  } }).init();
  plans.on('changed', () => broadcast('plans', {}));
  // The installed app shows the Workshop under My projects once; removing the card later is respected.
  if (ensureWorkshopCard && !settings.workshopCard) {
    await projects.include(repo).then(() => { settings.workshopCard = true; return saveSettings(); }).catch(error => process.stderr.write(`Workshop card: ${error.message}\n`));
  }
  const packs = new ContextPacks({ repo, workspace, projects, builds });
  const production = new Production({ repo, workspace, projects });
  const prompts = new Prompts(repo);
  const history = query => sessions.list().filter(item => !query || `${item.name} ${item.agent} ${item.cwd} ${item.preview || ''}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  // What the assistant needs to know about a chat, without its preview, result and spend.
  const briefChat = item => ({ id: item.id, name: item.name, agent: item.agent, state: item.activity || item.status, open: item.open, attention: item.attention || undefined, cwd: item.cwd });
  const closeChat = async id => {
    await sessions.remove(id);
    if (selectedId === id) { selectedId = sessions.active()[0]?.id || null; settings.selectedId = selectedId; scheduleSettings(); broadcast('selection', { selectedId, closed: true }); }
    return { closed: true, savedInHistory: true };
  };
  // Chats leaving their work net for History: each keeps its own closing report (History shows it), and
  // the report of all of them together goes back to the screen that closed them. What was done is the
  // report the agent gave in its last answer, read from the chat (no AI call).
  const changedFiles = session => snapshots.changes(session, 'all').then(value => value.files);
  const answerOf = session => lastAnswer(session, 4000);
  const reportClosing = async ids => {
    const closed = ids.map(id => sessions.items.get(id)).filter(Boolean);
    for (const session of closed) sessions.setReport(session.id, await closingReport([session], changedFiles, answerOf));
    return closingReport(closed, changedFiles, answerOf);
  };
  // A done issue's chats leave the work net for History (the net is for work going on, the list keeps the
  // record); a chat still working stays. Reopening the issue puts back the ones it took off.
  issues.on('finished', issue => {
    const ids = [];
    for (const link of issue.chats || []) {
      const session = sessions.items.get(link.id);
      if (!session?.netId || session.netHidden || session.activity === 'working') continue;
      link.closedByDone = true;
      ids.push(link.id);
    }
    if (!ids.length) return;
    sessions.hideInNet(ids, true);
    void reportClosing(ids).catch(() => {});
    for (const id of ids) if (sessions.items.get(id)?.open) void closeChat(id).catch(() => {});
    void issues.changed();
  });
  issues.on('reopened', issue => {
    const ids = (issue.chats || []).filter(link => link.closedByDone && sessions.items.has(link.id)).map(link => link.id);
    for (const link of issue.chats || []) delete link.closedByDone;
    if (ids.length) sessions.hideInNet(ids, false);
  });
  /** An issue's chat: a new chat with the issue's AI in its project folder, standing in the project's net.
   *  `go` sends the issue as its first message. The queue opens it without asking for permissions. */
  const openIssueChat = async (issue, { unattended = false } = {}) => {
    const assignee = parseAssignee(issue.assignee);
    if (!assignee) throw new Error(say('Choose who should do this issue first.', 'Önce bu işi hangi yapay zekânın yapacağını seçin.'));
    const project = issue.projectId ? (await projectList()).find(item => item.id === issue.projectId) : null;
    if (issue.projectId && !project) throw new Error(say('The project of this issue is no longer in My projects.', 'Bu işin projesi artık Projelerim içinde değil.'));
    const name = issue.title.slice(0, 80);
    // The permission mode and thinking level chosen with the AI; the queue skips permissions whatever was chosen.
    const agent = assignee.kind === 'role' ? (settings.roles || DEFAULT_ROLES).find(item => item.id === assignee.id)?.agent : assignee.id;
    const mode = issue.run?.mode && RUN_MODES[agent]?.includes(issue.run.mode) ? issue.run.mode : '';
    const effort = issue.run?.effort && (agent === 'codex' ? CODEX_EFFORTS : GUI_EFFORTS).includes(issue.run.effort) ? issue.run.effort : '';
    const run = { ...(effort ? { guiEffort: effort } : {}), ...(unattended ? { bypass: true } : mode ? { permissionMode: mode } : {}) };
    const session = await createChat({ ...(assignee.kind === 'role' ? { role: assignee.id } : { agent: assignee.id, view: 'gui' }), cwd: project?.path || repo, name, ...run });
    const labels = labelsFromIssue(issue, issues.list().labels, settings.chatTags);
    if (labels.length) sessions.setLabels(session.id, labels);
    // The chat stands in its project's net with the project's other chats; a sub-issue's chat branches
    // from the newest chat of its parent issue that is still in the net.
    const net = await projectNet(project?.id || null, project?.path || repo);
    const parentChat = issue.parentId ? [...(issues.live(issue.parentId)?.chats || [])].reverse().map(chat => sessions.items.get(chat.id)).find(item => item?.netId === net.id && !item.netHidden) : null;
    await sessions.link(session.id, net.id, parentChat?.id || null);
    const go = async () => {
      await sessions.input(session.id, issuePrompt(issue, issues.list().labels, { unattended }), { coordinator: true, submit: true, manual: true });
      issues.sent(issue.id, { id: session.id, name: session.name, agent: session.agent }, unattended ? 'queue' : 'user');
    };
    return { session, folder: project?.path || repo, go };
  };
  // The to-do queue: ticked issues run one by one while the user is away, each in a new chat; each one's
  // changes become a commit of their own and it ends waiting for approval (or stuck, and the queue goes on).
  const issueQueue = await new IssueQueue({
    stateDir, issues,
    begin: async issue => {
      // The queue always keeps the agent's note and picture for the morning.
      issues.update(issue.id, { keep: { note: true, image: true, cost: !!issue.keep?.cost } });
      const { session, folder, go } = await openIssueChat(issue, { unattended: true });
      return { chatId: session.id, baseline: await gitBaseline(folder).catch(() => null), go };
    },
    interrupt: async chatId => {
      const session = sessions.items.get(chatId);
      if (!session || session.activity !== 'working') return;
      await sessions.input(chatId, '');
      for (let end = Date.now() + 10000; session.activity === 'working' && Date.now() < end;) await new Promise(done => setTimeout(done, 250));
    },
    finish: async (issue, chatId, baseline, stuck) => {
      const session = sessions.items.get(chatId);
      const messages = session?.view === 'gui' ? (await gui.state(session).catch(() => null))?.messages || [] : [];
      // A turn Claude Code ended with an error (step or budget limit, usage limit) is not finished work.
      const last = messages.at(-1);
      const error = last?.role === 'error' ? String(last.text || '').slice(0, 300) : '';
      const title = `TOA-${issue.number}: ${issue.title}${stuck || error ? ' (yarım kaldı)' : ''}`;
      try { return { error, commit: await commitSince(baseline, title) }; } catch (commitError) { return { error, commitError: commitError.message.slice(0, 300) }; }
    },
  }).init();
  issueQueue.on('changed', value => broadcast('issue-queue', { queue: value }));
  // A chat started in a work net: a visual chat in the net's folder whose first message is sent at once,
  // titled from that message (a role chat would otherwise keep the role's name). With `after`, a follow-up
  // whose parent is still at work waits: its message goes when the parent finishes a turn (startQueued).
  // With `wait` (a step of a chain started at once) it waits even if the parent has not begun yet.
  const netChat = async (net, { role, agent, text, parentId, after, wait = false }) => {
    const message = String(text || '').trim();
    if (!message) throw new Error(say('Write what this chat should do.', 'Bu sohbetin ne yapacağını yaz.'));
    if (message.length > 60000) throw new Error(say('Message is too large', 'Mesaj çok büyük'));
    if (parentId && sessions.get(parentId).netId !== net.id) throw new Error(say('That chat is not in this work net.', 'O sohbet bu çalışma ağında değil.'));
    const created = await createChat({ ...(role ? { role: String(role) } : { agent: agent === 'codex' ? 'codex' : 'claude', view: 'gui' }), cwd: net.cwd || repo });
    const session = sessions.get(created.id);
    session.autoName = true;
    await sessions.link(session.id, net.id, parentId || null);
    const parent = after && parentId ? sessions.get(parentId) : null;
    if (parent && (wait || ['working', 'waiting'].includes(parent.activity) || parent.queued)) sessions.setQueued(session.id, { after: parent.id, text: message });
    else await sessions.input(session.id, message, { coordinator: true, submit: true, manual: true });
    void networks.touch(net.id);
    return session.id;
  };
  /** A waiting branch starts: its message is sent now (its parent finished, or the user pressed Start now).
   *  The parent's last answer goes with it, so a step of a chain knows what the step before it did. */
  const startQueued = async id => {
    const session = sessions.get(id);
    if (!session.queued) return { started: false };
    const { text, after } = session.queued;
    sessions.setQueued(id, null);
    const parent = sessions.items.get(after);
    const answer = await lastAnswer(parent, 4000);
    const message = answer ? `${text}\n\n---\n${say(`What “${parent.name}” said at the end of its work:`, `“${parent.name}” işini bitirirken şunu söyledi:`)}\n\n${answer}` : text;
    if (session.view !== 'gui' && !session.process) await sessions.resume(id);
    await sessions.input(id, message, { coordinator: true, submit: true, manual: true });
    return { started: true };
  };
  /** A chat's last answer (a visual chat's last reply, else its preview), its end kept when longer than limit. */
  const lastAnswer = async (session, limit) => {
    let answer = session?.preview || '';
    if (session?.view === 'gui') {
      const last = [...((await gui.state(session).catch(() => null))?.messages || [])].reverse().find(message => message.role === 'assistant');
      answer = last?.blocks?.filter(block => block.type === 'text').map(block => block.text).join('\n') || answer;
    }
    answer = answer.trim();
    return answer.length > limit ? `…${answer.slice(-limit)}` : answer;
  };
  /** A card's result handed to another chat the user picked (TOA-28), any project's: its last answer goes as a
   *  message, under the user's note, with the card's last picture (a path the agent can open) and the files its
   *  turns changed (TOA-41). A busy visual chat keeps it in its queue until its turn ends. */
  const forwardResult = async (fromId, toId, note) => {
    const from = sessions.get(fromId), to = sessions.get(toId);
    if (from.id === to.id) throw new Error(say('Pick another chat.', 'Başka bir sohbet seç.'));
    if (to.agent === 'shell') throw new Error(say('A result can only go to an agent chat.', 'Sonuç yalnızca bir ajan sohbetine gönderilebilir.'));
    const answer = await lastAnswer(from, 12000);
    if (!answer) throw new Error(say(`“${from.name}” has no answer to send yet.`, `“${from.name}” henüz gönderilecek bir cevap vermedi.`));
    const head = say(`The result of “${from.name}” (another chat in the Work net):`, `“${from.name}” sohbetinin sonucu (Çalışma ağındaki başka bir sohbet):`);
    const image = from.result?.image && await stat(from.result.image).then(info => info.isFile(), () => false) ? from.result.image : null;
    const files = await changedFiles(from).catch(() => []);
    // Kept small: a path, not the picture (the agent opens it only if it needs it), and at most 20 files.
    const listed = files.slice(0, 20).map(file => `- ${file.path}${file.status === 'D' ? say(' (deleted)', ' (silindi)') : ''}`);
    if (files.length > listed.length) listed.push(say(`… and ${files.length - listed.length} more`, `… ve ${files.length - listed.length} dosya daha`));
    const extra = [
      image && `${say('Its last picture (open it only if you need it):', 'Son durum resmi (gerekmedikçe açma):')}\n${/\s/.test(image) ? `"${image}"` : image}`,
      listed.length && `${say('Files it changed:', 'Değiştirdiği dosyalar:')}\n${listed.join('\n')}`,
    ].filter(Boolean);
    const message = [String(note || '').trim(), [`${head}\n\n${answer}`, ...extra].join('\n\n')].filter(Boolean).join('\n\n---\n');
    if (!to.open || (to.view !== 'gui' && !to.process)) await sessions.resume(to.id);
    await sessions.input(to.id, message, { coordinator: true, submit: true, manual: true });
    return { sent: true };
  };
  // A stuck agent (the Work net saw no sign of work for minutes): its turn is stopped and, with resume, it is
  // told to go on once the stop has landed (up to 10 s).
  const unstick = async (id, resume) => {
    const session = sessions.get(id);
    await sessions.input(id, '\x03');
    if (!resume) return { stopped: true, resumed: false };
    for (let end = Date.now() + 10000; session.activity === 'working' && Date.now() < end;) await new Promise(done => setTimeout(done, 250));
    await sessions.input(id, say('You seemed stuck, so your last step was stopped. Check where you were and carry on with the task; if something blocks you, say what it is in one line.', 'Takılmış görünüyordun, son adımın durduruldu. Nerede kaldığına bak ve işe devam et; seni engelleyen bir şey varsa tek satırda söyle.'), { coordinator: true, submit: true, manual: true });
    return { stopped: true, resumed: true };
  };
  /** The tool a chat's work is about (Blender, Unity, Android), from its role and words (results.mjs), or null. */
  const toolOf = session => {
    const role = session.role ? (settings.roles || DEFAULT_ROLES).find(item => item.id === session.role) : null;
    return resultKind(session, role?.mcp);
  };
  // A working chat's live screen on its Work net card: its tool, captured at most every 10 s per tool however
  // many cards ask (two Unity chats see the same editor). Asked only while the net shows a working card.
  const liveShots = new Map();
  const liveShot = id => {
    const kind = toolOf(sessions.get(id));
    if (!kind) return { image: null, at: null };
    const last = liveShots.get(kind);
    if (last && Date.now() - last.time < 10000) return last.shot;
    const shot = screens.grab(kind).catch(() => null).then(async data => data?.length
      ? { image: await saveLiveImage(repo, data, kind), at: new Date().toISOString() } : { image: null, at: null });
    liveShots.set(kind, { time: Date.now(), shot });
    return shot;
  };
  // A finished task in a work net: a picture of its last state, chosen from the work (results.mjs), then
  // what was done in a few plain lines, and the last build or run the agent did (whether it worked).
  const recordResult = async (session, entry) => {
    const at = new Date().toISOString(), version = session.completionVersion;
    const messages = session.view === 'gui' ? (await gui.state(session).catch(() => null))?.messages || [] : [];
    let image = null, source = null;
    const checked = checkedImage(messages, session.cwd);
    if (checked && await stat(checked).then(info => info.isFile(), () => false)) { image = checked; source = 'checked'; }
    const project = image ? null : await snapshots.projectFor(session.cwd).catch(() => null);
    const changed = image ? null : changedImage(entry?.files, project?.path);
    if (changed) { image = changed; source = 'files'; }
    else if (!image) {
      const kind = toolOf(session);
      const data = kind ? await screens.grab(kind).catch(() => null) : null;
      if (data?.length) { image = await saveResultImage(repo, data, session.name); source = kind; }
    }
    // Mockups the turn saved or changed: the notification and the chat open them with one click.
    const root = entry?.files?.length ? (project || await snapshots.projectFor(session.cwd).catch(() => null))?.path : null;
    const written = [...writtenFiles(messages, session.cwd), ...(root ? entry.files.filter(file => file.status !== 'D').map(file => path.join(root, file.path)) : [])];
    const made = (await mockups.locate(written, 4).catch(() => [])).map(({ group, key, title, groupTitle }) => ({ group, key, title, groupTitle }));
    sessions.setResult(session.id, { at, version, image, source, run: lastRun(messages), mockups: made, summary: null });
    let text = session.preview || '';
    if (session.view === 'gui') {
      const last = [...messages].reverse().find(message => message.role === 'assistant');
      text = last?.blocks?.filter(block => block.type === 'text').map(block => block.text).join('\n') || last?.text || text;
    }
    // An issue sent with "keep" gets what was chosen of this result: no AI call, all of it is already here.
    issues.outcome(session.id, { text, image, usd: sessions.items.get(session.id)?.spend?.usd || 0 });
    if (!summarizer || !aiOn('aiSummaries')) return;
    const lines = summaryLines(await summarizer(text).catch(() => null));
    if (lines.length && session.result?.at === at) sessions.setResult(session.id, { at, summary: lines });
  };
  /** The net of the project a folder belongs to (the Workshop's net outside every project). */
  const projectNet = async (projectId, folder) => {
    // Without a readable project list (no workspace.json yet) every chat stands in the Workshop's net.
    const project = projectId ? (await projectList().catch(() => [])).find(item => item.id === projectId) : null;
    return networks.forProject(project?.id || null, { title: project?.title || say('Workshop', 'Atölye'), cwd: project?.path || folder || repo });
  };
  const netOfFolder = async folder => projectNet(await projectFor(folder || repo).catch(() => ''), folder);
  // Every chat joins its project's net with its first message (a chat started inside the net already
  // has its place): it stands under the project, next to the project's other chats.
  const opening = new Set();
  const ownNet = async session => {
    if (closing || session.netId || session.agent === 'shell' || !session.firstPrompt || opening.has(session.id)) return;
    opening.add(session.id);
    try {
      const net = await netOfFolder(session.cwd);
      if (sessions.items.get(session.id) === session && !session.netId) await sessions.link(session.id, net.id, null);
    } finally { opening.delete(session.id); }
  };
  sessions.on('first-prompt', session => { void ownNet(session).catch(error => process.stderr.write(`Work net: ${error.message}\n`)); });
  sessions.on('turn', ({ session }) => { if (session.netId) void networks.touch(session.netId).catch(() => {}); });
  // A deleted chat leaves the pools it was in.
  sessions.on('removed', ({ id }) => { void networks.forget(id).catch(() => {}); });
  // Once: the nets from before project nets hand their chats to their project's net (a closed net's
  // chats go to History), and chats that never joined a net join theirs. Without a readable project
  // list it waits for the next start, so no chat lands in the wrong net.
  if (await projectList().then(() => true, () => false)) {
    await networks.migrate({
      chatsOf: netId => [...sessions.items.values()].filter(item => item.netId === netId).map(item => item.id),
      project: async projectId => { const project = projectId ? (await projectList().catch(() => [])).find(item => item.id === projectId) : null; return { title: project?.title || say('Workshop', 'Atölye'), cwd: project?.path || repo }; },
      place: async (ids, netId, hidden) => { for (const id of ids) { const session = sessions.items.get(id); if (!session) continue; session.netId = netId; session.netHidden = hidden || !!session.netHidden; sessions.changed(session); } },
    });
    for (const session of sessions.items.values()) {
      if (session.netId && !networks.items.some(net => net.id === session.netId)) { session.netId = null; session.parentId = null; }
      if (!session.netId && session.agent !== 'shell' && session.firstPrompt) await sessions.link(session.id, (await netOfFolder(session.cwd)).id, null);
    }
  }
  const deleteChat = async id => {
    // The conversation record goes with the chat, unasked; what the chat built stays where it is.
    const records = await leftovers.records([sessions.get(id)]).catch(() => []);
    const result = await sessions.delete(id);
    composerFiles.forget(id);
    await leftovers.recycleItems(records).catch(() => {});
    if (selectedId === id) { selectedId = sessions.active()[0]?.id || null; settings.selectedId = selectedId; scheduleSettings(); broadcast('selection', { selectedId, closed: true }); }
    return result;
  };
  // Files for a visual chat's message box are kept for it (composer-files.mjs) and announced until its composer
  // takes them (it may be in either window, or open a moment later); a terminal chat gets the paths typed into its prompt.
  const composerFiles = await new ComposerFiles(path.join(stateDir, 'composer-files.json')).init();
  const pendingAttachments = new Map();
  // notes: a marked image's revision block (Annotator.tsx); the box shows its notes, the agent gets the whole block.
  const attach = async (id, paths, coordinator = false, notes = '') => {
    const session = sessions.get(id);
    const verified = await attachments.paths(paths);
    if (session.view === 'gui') {
      pendingAttachments.set(id, [...new Set([...(pendingAttachments.get(id) || []), ...verified])].slice(-20));
      composerFiles.change(id, { add: verified.map(file => ({ path: file, ...(typeof notes === 'string' && notes ? { notes } : {}) })) });
      broadcast('gui-attach', { id });
      return { attached: verified, submitted: false };
    }
    await terminalSettled(session);
    sessions.input(id, attachmentText(verified, session.agent), { coordinator, submit: false });
    return { attached: verified, submitted: false };
  };
  // A screenshot with its request (ScreenSnap.tsx): sent at once, or waiting in the message box with the text.
  const sendShot = async (id, paths, text, submit) => {
    const session = sessions.get(id);
    const verified = await attachments.paths(paths);
    const request = typeof text === 'string' ? text.trim().slice(0, 20000) : '';
    if (!submit) {
      // A visual chat's message box may not be on screen; the request waits with the files.
      if (request && session.view === 'gui') composerFiles.addText(id, request);
      await attach(id, verified);
      if (request && session.view !== 'gui') sessions.input(id, `${request} `, { coordinator: true, submit: false, manual: true });
      return { attached: verified, submitted: false };
    }
    // The same message the chat's own composer sends: the request, if there is one, then the image paths.
    if (session.view === 'gui') await sessions.input(id, [request, verified.map(file => /\s/.test(file) ? `"${file}"` : file).join('\n')].filter(Boolean).join('\n\n'), { submit: true });
    else { await terminalSettled(session); sessions.input(id, [request, attachmentText(verified, session.agent).trim()].filter(Boolean).join('\n\n'), { coordinator: true, submit: true, manual: true }); }
    return { attached: verified, submitted: true };
  };
  // An agent CLI that has just started is still drawing itself; typed paths would be lost (PowerShell takes them at once).
  const terminalSettled = async session => {
    while (session.agent !== 'shell' && session.process && Date.now() - (session.startedAt || 0) < 10_000) {
      const quiet = Date.now() - Date.parse(session.lastOutputAt || 0);
      if (Date.now() - session.startedAt > 2500 && quiet > 700) return;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  };
  // Screenshots: the chat whose message box the user last used, the Ctrl+Alt+S helper and clipboard images.
  let lastChatId = null;
  let clipboardImage = null;
  // Telefon Ekranı's shortcut (phone-screenshot.mjs): the phone's screen into the last used chat's message box.
  const phoneHotkeyText = () => settings.phoneHotkey === '' ? '' : parseHotkey(settings.phoneHotkey)?.label || DEFAULT_PHONE_HOTKEY;
  const phoneHotkeyState = () => ({ keys: phoneHotkeyText(), available: !!screenKeys && process.platform === 'win32', registered: !!screenKeys?.state?.phone });
  const phoneSnap = async () => {
    const saved = await phone.take({ first: true });
    const id = [lastChatId, selectedId].find(value => value && sessions.items.has(value));
    if (!id) { broadcast('phone-shot', { path: saved.path, name: saved.name }); throw new Error("Telefon görüntüsü kaydedildi; eklenecek sohbet yok. Telefon Ekranı'ndan bir sohbete gönder."); }
    await attach(id, [saved.path]);
    broadcast('phone-shot', { path: saved.path, name: saved.name, chatId: id });
  };
  const screenKeysState = () => ({ available: !!screenKeys && process.platform === 'win32', enabled: settings.snapHotkey !== false, ...(screenKeys?.state || { hotkey: false, clipboard: false }) });
  const globalSnap = async () => {
    const saved = await captureRegion({ hide: false });
    if (saved.cancelled) return;
    // The window that holds the chats asks where it goes and what to ask for.
    const where = settings.chatsDocked ? 'workspace' : 'chats';
    native({ type: 'window', action: 'show', window: where });
    broadcast('snap-pick', { path: saved.path, name: saved.name, surface: where });
  };
  if (screenKeys) {
    screenKeys.on('hotkey', () => { globalSnap().catch(error => { if (!/already open|Zaten açık/.test(error.message)) broadcast('service-error', { error: publicError(error) }); }); });
    screenKeys.on('clipboard', ({ seq }) => { if (clipboardImage?.seq === seq) return; clipboardImage = { seq, at: new Date().toISOString() }; broadcast('clipboard-image', clipboardImage); });
    screenKeys.on('phone-hotkey', () => { phoneSnap().catch(error => { if (!/zaten alınıyor/.test(error.message)) broadcast('service-error', { error: publicError(error) }); }); });
    screenKeys.on('state', () => { broadcast('screen-keys', screenKeysState()); broadcast('phone-hotkey', phoneHotkeyState()); });
    if (phoneHotkeyText()) screenKeys.phoneHotkey?.(parseHotkey(phoneHotkeyText()));
    // The clipboard is watched whenever the app runs; the shortcut can be turned off in Settings.
    screenKeys.start({ hotkey: settings.snapHotkey !== false });
  }
  const coordinator = await new Coordinator({
    // Kept small: this goes with every request. No profile, journal or full chat records.
    repo, stateDir, toolOrigin: () => origin, settings: () => settings,
    context: () => ({ localDate: localDay(), selectedId, workspaceRoute, chats: sessions.active().map(briefChat), recentNotices: notices.slice(-3), recentRequests: [...coordinator.operations.values(), ...quick.operations.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-3).map(({ text, result, status }) => ({ text: String(text).slice(0, 300), result: String(result ?? '').slice(0, 300), status })) }),
    execute: async (name, args, operationId, requestText) => {
      const latestRequest = requestText || coordinator.operations.get(operationId)?.text || '';
      switch (name) {
        case 'list_chats': return sessions.active().map(briefChat);
        case 'search_history': return history(args.query || '').slice(0, 15).map(briefChat);
        case 'reopen_chat': { const session = await sessions.resume(args.id); focus(session.id); return briefChat(session); }
        case 'close_chat': return closeChat(args.id);
        case 'pin_chat': { const session = sessions.pin(args.id, args.pinned); return { ...briefChat(session), pinned: session.pinned }; }
        case 'open_chat': { const session = await createChat({ ...args, name: taskTitle(args.name), effort: taskEffort(latestRequest, args.effort) }); focus(session.id); return briefChat(session); }
        case 'read_chat': return sessions.read(args.id);
        case 'send_to_chat': return sessions.input(args.id, args.text, { coordinator: true, submit: true });
        case 'attach_files': return attach(args.id, args.paths, true);
        case 'focus_chat': return focus(args.id);
        case 'rename_chat': return briefChat(sessions.rename(args.id, args.name));
        case 'interrupt_chat': sessions.input(args.id, '\x03', { stopBy: { kind: 'assistant' } }); return { delivered: 'Ctrl+C', sessionId: args.id };
        case 'list_workspace': return workspace.list(args);
        case 'read_workspace': return workspace.read(args.entityId, args.step);
        case 'workspace_activity': return workspace.activity(args.date);
        case 'work_journal': return journal.read(args.date);
        case 'update_workspace': return workspace.update(args.entityId, args);
        case 'show_workspace': {
          if (args.entityId && !(await registry()).entities.some(item => item.id === args.entityId)) throw new Error(say('Workspace report does not exist', "Atölye raporu bulunamadı"));
          workspaceRoute = args.entityId ? `#/${encodeURIComponent(args.entityId)}${Number.isInteger(args.step) ? '/' + args.step : ''}` : null;
          settings.workspaceRoute = workspaceRoute; scheduleSettings();
          show('workspace', { route: workspaceRoute }); return { shown: true, route: workspaceRoute };
        }
        case 'preview_file': { const preview = await files.preview(args.path); show('workspace', { preview }); return { shown: preview.path }; }
        case 'list_files': return files.list(args.path || repo, 'all', args.query || '');
        case 'search_context': return library.search(args.query);
        case 'read_context': return library.read(args.path, args.offset);
        case 'list_skills': return library.skills(args.query || '');
        case 'list_mcp': return mcp.list();
        case 'get_app_settings': return { voice: settings.voiceName, style: settings.voiceStyle, assistant: coordinator.agent(), model: coordinator.agent() === 'claude' ? settings.coordinatorClaudeModel || (coordinator.strong() ? 'sonnet' : 'haiku') : coordinator.model || 'Codex default', effort: settings.coordinatorEffort, billing: `${coordinator.agent() === 'claude' ? 'Claude' : 'Codex'} subscription for the assistant; OpenAI API for voice` };
        case 'update_voice': {
          if (typeof args.style === 'string' && args.style.trim()) settings.voiceStyle = args.style.trim().slice(0, 1800);
          if (['cedar', 'marin'].includes(args.voice)) settings.voiceName = args.voice;
          await saveSettings(); broadcast('settings', { settings });
          return { saved: true, voice: settings.voiceName, style: settings.voiceStyle, applies: 'Next voice connection. Reconnect to apply the saved voice and personality.' };
        }
        default: throw new Error(say('Unknown coordinator tool', "Bilinmeyen koordinatör aracı"));
      }
    },
  }).init();
  const quick = await new QuickActions({ stateDir, workspace, context: () => ({ chats: sessions.active(), route: workspaceRoute }), execute: (...args) => coordinator.execute(...args), completed: operation => broadcast('coordinator-result', { operation }) }).init();
  const askMak = async data => {
    if (coordinator.operationPromises.has(data.id) || coordinator.operations.has(data.id)) return coordinator.ask(data);
    return await quick.ask(data) || coordinator.ask(data);
  };
  coordinator.on('state', state => broadcast('coordinator-state', { state }));
  coordinator.on('result', operation => broadcast('coordinator-result', { operation }));
  coordinator.on('error-detail', error => broadcast('service-error', { error }));
  // Müslimo's list of what the chats' last answers leave to the user (muslimo.mjs). No AI.
  const muslimo = await new Muslimo({ stateDir, chats: () => sessions.active(), answerOf: session => lastAnswer(session, 3000) }).init();
  // A site approval waiting or settled changes the Bekleyen sorular list too (pendingList, kind 'site').
  browser.on('approval', () => broadcast('pending-questions', {}));
  browser.on('approval-settled', () => broadcast('pending-questions', {}));
  sessions.on('removed', ({ id }) => { browser.release(id); closeChatWindow(id); broadcast('removed', { id }); });
  sessions.on('trash', () => broadcast('chat-trash', {}));
  // A chat group left without chats goes on its own (chat-layout.mjs): its last chat deleted, archived or moved out,
  // and at start. The windows can bring it back once ("Geri al").
  chatLayouts.members = () => new Set([...sessions.items.values()].filter(item => !item.archived && !item.netHidden).map(item => item.id));
  chatLayouts.onSweep = folders => { broadcast('chat-layout-changed', {}); broadcast('chat-groups-swept', { swept: folders }); };
  let sweepTimer;
  const sweepGroups = () => { clearTimeout(sweepTimer); sweepTimer = setTimeout(() => void chatLayouts.sweep().catch(() => {}), 300); };
  sessions.on('removed', sweepGroups);
  sessions.on('session', session => { if (session.archived || session.netHidden) sweepGroups(); });
  // A list that could not be read must not empty every group.
  if (sessions.items.size) sweepGroups();
  sessions.on('session', session => { broadcast('session', { session }); if (!session.open) { browser.release(session.id); closeChatWindow(session.id); } void snapshots.sessionSeen(session).catch(() => {}); });
  // A turn's checkpoint also tells the conversation reader which files really changed (scripts included).
  sessions.on('turn', ({ session, kind }) => {
    // Tasks linked to this chat: starting reopens the work, finishing only asks for review (never approval).
    if (kind !== 'turn-interrupted') void workspace.chatTurn(session.id, kind).catch(() => {});
    // A production step's chat finished: read the manifest it was asked to write (a file read, no AI).
    if (kind === 'turn-completed') void production.chatFinished(session.id).catch(() => {});
    // Issues sent to this chat: a turn starting means in progress, a finished turn asks for review.
    if (kind !== 'turn-interrupted') issues.chatTurn(session.id, kind);
    // The queue's issue finished (or stopped): its work is saved and the next issue starts.
    issueQueue.turn(session.id, kind);
    // Follow-ups waiting for this chat start once it finishes a turn (a stopped turn keeps them waiting).
    if (kind === 'turn-completed') for (const item of sessions.items.values()) if (item.queued?.after === session.id) void startQueued(item.id).catch(error => process.stderr.write(`Work net: ${error.message}\n`));
    if (kind === 'turn-started') { void snapshots.turnStarted(session).catch(() => {}); return; }
    void snapshots.turnEnded(session).then(async entry => {
      const project = entry && await snapshots.projectFor(session.cwd);
      if (project) radar.addEdits(session.agent, session.nativeId, project.path, entry.files.map(file => file.path));
      if (kind === 'turn-completed' && session.netId) await recordResult(session, entry);
    }).catch(() => {});
  });
  // A chat in a work net shows how many files its turns changed (undone turns left out); a file read, no AI.
  snapshots.on('changed', ({ sessionId }) => {
    const session = sessions.items.get(sessionId);
    if (session?.netId) void snapshots.changes(session, 'all').then(value => sessions.setChanges(sessionId, value.files.length)).catch(() => {});
  });
  gui.on('message', value => broadcast('gui-message', value));
  gui.on('state', value => broadcast('gui-state', value));
  gui.on('draft', value => broadcast('gui-draft', value));
  gui.on('rewound', value => broadcast('gui-rewound', value));
  gui.on('restore', value => broadcast('gui-restore', value));
  gui.on('limits', value => broadcast('gui-limits', value));
  gui.on('commands', value => broadcast('gui-commands', value));
  gui.on('service-error', error => process.stderr.write(`Visual chat: ${error.message}
`));
  // Claude chats open as visual chats unless the user picks the terminal (Settings or New chat).
  // A role chat takes its agent, model, effort and allowed MCP servers from the role table.
  const roleOptions = async options => {
    if (!options.role) return options;
    const role = (settings.roles || DEFAULT_ROLES).find(item => item.id === options.role);
    if (!role) throw new Error(say('That role no longer exists. Check the roles in Settings.', "Bu rol artık yok. Ayarlar'daki rollere bakın."));
    // Role and production-recipe chats open with full access (user rule 2026-11-11) unless a mode was chosen.
    const permissionMode = options.bypass === true ? ROLE_FULL_ACCESS[role.agent] : rolePermissionMode(role, options.permissionMode);
    return { ...options, agent: role.agent, view: 'gui', model: role.model, guiEffort: options.guiEffort || role.effort, permissionMode, role: role.id, roleName: role.name, name: options.name ? `${options.name} · ${role.name}` : role.name };
  };
  // Every agent chat opened here, by the user or by Beyin, shows in Ultra Takip on its own (ultra.mjs, 2026-11-23).
  const createChat = async options => {
    options = await roleOptions(options);
    if (options.mcpAllow !== undefined) options.mcpAllow = normalizeAllow(options.mcpAllow);
    const session = await sessions.create({ ...options, view: options.view ?? (options.agent === 'claude' ? settings.claudeView : options.agent === 'codex' ? settings.codexView : 'terminal'), bypass: options.bypass ?? settings.defaultBypass });
    if (session.agent !== 'shell') await followInUltra(session.id).catch(error => process.stderr.write(`Komuta Merkezi: ${error.message}
`));
    return session;
  };
  /** Follow a chat in Ultra Takip, as its menu item does (ultra.ts followChat). */
  const followInUltra = async id => {
    if (!(settings.ultra?.chats || []).includes(id)) { settings.ultra = applyUltra(settings.ultra, { follow: [id] }); await saveSettings(); broadcast('settings', { settings }); }
    return { following: true, id };
  };
  const relayFromUser = async (id, data) => {
    const from = sessions.get(id), to = sessions.items.get(String(data.to || ''));
    const refused = relayRefusal(from, to);
    if (refused) throw new Error(refused);
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    if (!text) throw new Error(say('Write a message first.', 'Önce bir mesaj yazın.'));
    if (text.length > RELAY_TEXT_LIMIT) throw new Error(say('Message is too large', 'Mesaj çok büyük'));
    const result = await sessions.input(to.id, relayText({ from, text, by: 'user' }), { coordinator: true, submit: true, manual: true });
    return { id: to.id, name: to.name, ...(result && typeof result === 'object' ? result : {}) };
  };
  // İlk Beyin: the first run opens a Beyin chat by itself, once (first-beyin.mjs).
  const firstBeyin = new FirstBeyin({ sessions, agents: async () => (await readiness.agents()).agents, create: createChat, mark: (id, on) => sessions.setConductor(id, on), stateDir,
    send: async (session, text) => { if (!session.open) await sessions.resume(session.id); await gui.send(session, text); } });
  const conductorRun = conductorRunner({ sessions, createChat, briefChat, follow: followInUltra, taskTitle, issues, projectList, layouts: chatLayouts, layoutChanged: () => broadcast('chat-layout-changed', {}), scratch: scratchDir, helpers: crossHelpers,
    deleteChat, questions: session => session.view === 'gui' ? gui.waitingQuestions(session) : [], answerQuestion: (session, requestId, answers) => gui.answer(session, requestId, 'answer', { answers, by: 'beyin' }),
    postQuestion: (session, args) => pendingQuestions.add(session, args) });
  // Bekleyen sorular (pending-questions.mjs): the questions chats left without waiting, and every open question panel.
  pendingQuestions.on('changed', () => broadcast('pending-questions', {}));
  const answerPosted = (id, values) => pendingQuestions.answer(id, values, (chatId, text) => sessions.input(chatId, text, { submit: true }));
  const imageOf = file => ({ path: file, url: files.url(file) });
  const pendingList = async () => {
    await pendingQuestions.prune(id => sessions.items.has(id));
    const items = [];
    for (const item of pendingQuestions.list()) {
      const chat = sessions.items.get(item.chatId);
      items.push({ id: item.id, kind: 'posted', chatId: item.chatId, chatName: chat?.name || item.chatName, agent: item.agent, at: item.at, conductor: !!chat?.conductor,
        images: item.images.map(imageOf), questions: [{ key: 'answer', header: item.header, question: item.question, multiSelect: item.multiSelect, other: true, recommended: item.recommended || null, options: item.options.map(option => ({ label: option.label, description: option.description || '' })) }] });
    }
    for (const session of sessions.active()) {
      if (session.view !== 'gui') continue;
      for (const panel of gui.waitingQuestions(session)) items.push({ id: `panel:${session.id}:${panel.requestId}`, kind: 'panel', chatId: session.id, chatName: session.name, agent: panel.agent, requestId: panel.requestId, conductor: !!session.conductor,
        at: gui.chats.get(session.id)?.messages.find(message => message.permission?.requestId === panel.requestId)?.at || null, images: [], questions: panel.questions.map(question => ({ ...question, recommended: null })) });
    }
    // The built-in browser's site approvals wait here too (2026-12-09); the answer is browser.decide (siteAnswer).
    for (const site of browser.pendingSites()) {
      if (!sessions.items.has(site.chat)) continue;
      const chat = sessions.items.get(site.chat);
      const options = [{ label: SITE_ONCE(), description: say('This chat only', 'Yalnız bu sohbet için') }, { label: SITE_ALWAYS(), description: say(`${site.host} joins the trusted sites`, `${site.host} güvenilir sitelere eklenir`) },
        ...(site.subdomainChoice ? [{ label: SITE_ALL(site.domain), description: say(`${site.domain} and its subdomains join the trusted sites`, `${site.domain} ve alt alan adları güvenilir sitelere eklenir`) }] : []), { label: SITE_DENY(), description: '' }];
      items.push({ id: `site:${site.id}`, kind: 'site', chatId: site.chat, chatName: chat?.name || site.chatName, agent: chat?.agent === 'codex' ? 'codex' : 'claude', at: site.at, conductor: !!chat?.conductor, images: [],
        questions: [{ key: 'answer', header: say(`Site approval · ${site.host}`, `Site onayı · ${site.host}`), question: say(`The chat wants to open ${site.origin} in the built-in browser.`, `Sohbet yerleşik tarayıcıda ${site.origin} adresini açmak istiyor.`), multiSelect: false, other: false, recommended: null, options }] });
    }
    return items.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  };
  const SITE_ONCE = () => say('Once', 'Bir kez'), SITE_ALWAYS = () => say('Always', 'Her zaman'), SITE_ALL = domain => say(`Always, all of ${domain}`, `Her zaman, tüm ${domain}`), SITE_DENY = () => say('Deny', 'Reddet');
  /** A site approval answered from the Bekleyen sorular list: the same decision as the card in the chat. */
  const siteAnswer = async (id, answers) => {
    const site = browser.siteApproval(id);
    if (!site) throw Object.assign(new Error(say('This question is no longer waiting.', 'Bu soru artık beklemiyor.')), { status: 409 });
    const label = String((Array.isArray(answers?.answer) ? answers.answer[0] : answers?.answer) || '');
    const all = site.subdomainChoice && label === SITE_ALL(site.domain);
    const allow = label === SITE_ONCE() ? 'once' : label === SITE_ALWAYS() || all ? 'always' : label === SITE_DENY() ? false : null;
    if (allow === null) throw Object.assign(new Error(say('Choose one of the options.', 'Seçeneklerden birini seçin.')), { status: 400 });
    await browser.decide(sessions.get(site.chat), id, allow, { subdomains: all });
    return { answered: true, id: `site:${id}`, chatId: site.chat };
  };
  // A linked chat finished a turn or asks a question: one line goes to the Beyin chat (beyin-notify.mjs).
  new BeyinNotices({ sessions, send: (id, text) => sessions.input(id, text, { coordinator: true, submit: true, notice: true }), enabled: () => settings.beyinNotify !== false,
    questions: session => session.view === 'gui' ? gui.waitingQuestions(session) : [] });
  sessions.on('screen-cleared', ({ id }) => broadcast('screen-cleared', { id }));
  sessions.on('service-error', error => broadcast('service-error', { error: publicError(error) }));
  sessions.on('output', output => {
    for (const ws of clients) {
      if (!ws.sessionIds.has(output.id)) continue;
      if (ws.bufferedAmount > 2 * 1024 * 1024) { ws.close(1013, 'Reconnect to restore the terminal screen'); continue; }
      send(ws, 'output', output);
    }
  });
  // A chat the user is looking at acknowledges its answer within ~600 ms, so only unseen events reach Windows.
  const toastNotice = notice => {
    if (!['turn-completed', 'attention'].includes(notice.kind)) return;
    let session; try { session = sessions.get(notice.sessionId); } catch { return; }
    const version = session.completionVersion;
    setTimeout(() => {
      if (closing || sessions.items.get(session.id) !== session) return;
      // A newer answer gets its own toast; this one only counts while it is still the latest.
      if (notice.kind === 'turn-completed' && session.completionVersion !== version) return;
      if (notice.kind === 'turn-completed' ? !session.unread : !session.attention) return;
      if (notice.kind === 'attention') return notify({ ...attentionToast(session.name, { ...notice, text: notice.text.replace(`${session.name}: `, '') }), chat: session.id });
      // A work-net chat's result (recordResult) lists the mockups the turn made: the toast waits for it,
      // a little, so it can say so and open them when clicked.
      void resultOf(session, version).then(result => {
        if (closing || session.completionVersion !== version || !session.unread) return;
        const made = result?.mockups || [];
        const note = !made.length ? null : made.length > 1 ? say(`🖼️ ${made.length} mockups`, `🖼️ ${made.length} maket`) : say(`🖼️ Mockup: ${made[0].title}`, `🖼️ Maket: ${made[0].title}`);
        notify({ ...answerToast(session.name, session.preview), note, route: made.length ? mockupsRoute(made) : null, chat: session.id });
      });
    }, 1500).unref();
  };
  /** The result recorded for this answer, or null when the chat has none (outside a work net) or it is late. */
  const resultOf = async (session, version) => {
    for (let end = Date.now() + 10000; !closing && session.netId && session.result?.version !== version && Date.now() < end;) await new Promise(done => setTimeout(done, 250).unref());
    return session.result?.version === version ? session.result : null;
  };
  /** As the chat's "open the mockup" button (MockupShelf openMockups): one mockup itself, several of one group that group. */
  const mockupsRoute = made => made.length > 1 && made.every(item => item.group === made[0].group) ? `#/maketler/${encodeURIComponent(made[0].group)}` : `#/maketler/${encodeURIComponent(made[0].group)}/${encodeURIComponent(made[0].key)}`;
  // An agent may have edited CLAUDE.md or AGENTS.md: keep the pair identical (plain file copy, no AI).
  const syncBrain = notice => {
    if (notice.kind !== 'turn-completed') return;
    let session; try { session = sessions.get(notice.sessionId); } catch { return; }
    projects.syncBrainFor(session.cwd).then(result => { if (result?.cardId && /^copied|^conflict/.test(result.action)) broadcast('brain-changed', { cardId: result.cardId, action: result.action }); }, () => {});
  };
  const pushNotice = notice => { notices.push(notice); if (notices.length > 100) notices.shift(); broadcast('notice', { notice }); };
  sessions.on('notice', notice => { pushNotice(notice); toastNotice(notice); syncBrain(notice); finishHandoff(notice); if (notice.kind === 'attention') issueQueue.attention(notice.sessionId, notice.text.replace(`${notice.name}: `, '')); });

  // Handoff: the outgoing chat's work goes to another agent through a short note file.
  const pendingHandoffs = new Map();
  const handoffSource = async source => {
    if (typeof source?.sessionId === 'string') {
      const session = sessions.get(source.sessionId);
      if (!['claude', 'codex'].includes(session.agent)) throw new Error(say('Only Claude and Codex chats can be handed over.', 'Yalnızca Claude ve Codex sohbetleri devredilebilir.'));
      if (!session.nativeId || !session.hasConversation) throw new Error(say('This chat has nothing to hand over yet.', 'Bu sohbette henüz devredilecek bir konuşma yok.'));
      const info = await radar.inspect({ agent: session.agent, nativeId: session.nativeId, cwd: session.cwd });
      if (!info) throw new Error(say('The conversation file of this chat was not found.', 'Bu sohbetin konuşma dosyası bulunamadı.'));
      return { info: { ...info, title: session.name, appName: 'Atölye' }, session };
    }
    const [agent, nativeId] = String(source?.key || '').split(':');
    const info = await radar.inspect({ agent, nativeId, cwd: typeof source?.cwd === 'string' ? source.cwd : null });
    if (!info) throw new Error(say('That conversation was not found.', 'Bu konuşma bulunamadı.'));
    const session = info.workshopId ? sessions.items.get(info.workshopId) : null;
    return { info, session };
  };
  /** Changed files for the note: the Workshop's checkpoints when it has them, else the conversation's own edits. */
  const handoffFiles = async (info, session) => {
    const files = new Set(info.edits.map(edit => edit.path));
    if (session) for (const file of (await snapshots.changes(session).catch(() => null))?.files || []) files.add(file.path);
    return [...files];
  };
  const openReceiver = async ({ target, info, file, send }) => {
    const prompt = receivePrompt(file);
    const created = await createChat({ ...(target.role ? { role: target.role } : { agent: target.agent }), view: 'gui', cwd: info.cwd || info.projectRoot || repo, name: `${info.title} · ${say('handoff', 'devir')}` });
    if (send) await sessions.input(created.id, prompt, { coordinator: true, submit: true });
    return { sessionId: created.id, prompt, sent: !!send };
  };
  const startHandoff = async data => {
    const target = parseTarget(data.target, settings.roles || DEFAULT_ROLES);
    const { info, session } = await handoffSource(data.source);
    const project = info.projectId ? (await projectList()).find(item => item.id === info.projectId) : null;
    const file = await freePath(notePath({ projectRoot: project?.path || null, repo, title: info.title }));
    if (data.mode === 'ai') {
      if (!session || target.copy) throw new Error(say('Only a Workshop chat can write its own note. Use the quick note here.', 'Notu yalnızca bir Atölye sohbeti kendisi yazabilir. Burada hızlı notu kullanın.'));
      if (session.activity === 'working') throw new Error(say('Wait until the chat finishes its turn.', 'Sohbet turunu bitirene kadar bekleyin.'));
      if (pendingHandoffs.has(session.id)) throw new Error(say('This chat is already writing a handoff note.', 'Bu sohbet zaten bir devir notu yazıyor.'));
      pendingHandoffs.set(session.id, { target, info, project, file, send: data.send === true, at: Date.now() });
      await sessions.input(session.id, writeRequest(file, target.label), { coordinator: true, submit: true, manual: true });
      return { pending: true, file };
    }
    await writeNote(file, quickNote({ info, project, to: target.label, files: await handoffFiles(info, session) }));
    if (target.copy) return { file, prompt: receivePrompt(file) };
    return { file, ...await openReceiver({ target, info, file, send: data.send === true }) };
  };
  // The outgoing chat finished writing its note (or did not): open the receiving chat either way.
  const finishHandoff = notice => {
    if (notice.kind !== 'turn-completed' || !pendingHandoffs.has(notice.sessionId)) return;
    const pending = pendingHandoffs.get(notice.sessionId);
    pendingHandoffs.delete(notice.sessionId);
    void (async () => {
      let fallback = false;
      if (!await noteExists(pending.file)) {
        fallback = true;
        await writeNote(pending.file, quickNote({ info: pending.info, project: pending.project, to: pending.target.label, files: await handoffFiles(pending.info, sessions.items.get(notice.sessionId)) }));
      }
      broadcast('handoff-ready', { file: pending.file, fallback, ...await openReceiver(pending) });
    })().catch(error => broadcast('service-error', { error: publicError(error) }));
  };
  const handoffSweep = setInterval(() => { for (const [id, item] of pendingHandoffs) if (Date.now() - item.at > 20 * 60000) pendingHandoffs.delete(id); }, 60000);
  handoffSweep.unref();

  const contentServer = http.createServer(async (request, response) => {
    try {
      if (request.headers.host !== new URL(files.origin).host || !['GET', 'HEAD'].includes(request.method)) throw Object.assign(new Error('Not allowed'), { status: 403 });
      await files.content(request, response, new URL(request.url, files.origin));
    } catch (error) { if (!response.headersSent) json(response, error.status || 404, { error: publicError(error) }); }
  });
  files.origin = await listen(contentServer);

  function authorize(request) {
    if (request.headers.host !== new URL(origin).host) throw Object.assign(new Error('Unexpected host'), { status: 403 });
    if (request.headers.origin && request.headers.origin !== origin) throw Object.assign(new Error('Unexpected origin'), { status: 403 });
    if (!equalSecret(request.headers.authorization, `Bearer ${token}`)) throw Object.assign(new Error(say('Open the workshop from its desktop launcher', "Atölyeyi masaüstü kısayolundan açın")), { status: 401 });
  }
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, origin);
      if (request.headers.host !== new URL(origin).host) throw Object.assign(new Error('Unexpected host'), { status: 403 });
      if (url.pathname === '/health') return json(response, 200, { service: 'atolye', version: serviceVersion });
      // The Claude assistant's tool calls (coordinator-mcp.mjs), with the key of the turn that is running.
      if (url.pathname === '/coordinator-tool' && request.method === 'POST') {
        if (!coordinator.toolKey || !equalSecret(request.headers.authorization, `Bearer ${coordinator.toolKey}`)) throw Object.assign(new Error('No assistant turn is running.'), { status: 401 });
        const data = await body(request);
        try { return json(response, 200, { result: await coordinator.toolCall(String(data.name || ''), data.arguments) }); }
        catch (error) { return json(response, 400, { error: publicError(error) }); }
      }
      // A visual Codex chat's tools: its key names the chat; the live Beyin mark sets its rights, only during its turn.
      if (url.pathname === '/chat-tool' && request.method === 'POST') {
        const header = String(request.headers.authorization || ''), key = [...chatToolKeys.keys()].find(item => equalSecret(header, `Bearer ${item}`));
        const id = key && chatToolKeys.get(key);
        let session = null; try { session = id ? sessions.get(id) : null; } catch { /* deleted */ }
        if (!session) throw Object.assign(new Error('Unknown chat key.'), { status: 401 });
        const data = await body(request), name = String(data.name || '');
        try {
          if (!toolsFor(session.conductor === true, nativeBrowser).some(item => item.name === name)) throw new Error(say(`${name} is not one of your tools.`, `${name} senin araçlarından biri değil.`));
          if (!gui.chats.get(session.id)?.working) throw new Error(say('The Workshop tools work only during your turn.', 'Atölye araçları yalnızca senin turunda çalışır.'));
          return json(response, 200, { result: await conductor.run(session, name, data.arguments && typeof data.arguments === 'object' ? data.arguments : {}) });
        } catch (error) { return json(response, 400, { error: publicError(error) }); }
      }
      if (url.pathname.startsWith('/api/')) {
        authorize(request);
        const method = request.method;
        // Güvenilir siteler: only the user's own screens (this token) change the list; agents have no tool for it.
        if (url.pathname === '/api/browser/sites') {
          if (method === 'GET') return json(response, 200, { sites: browser.siteList() });
          if (method === 'POST') {
            const data = await body(request);
            try { return json(response, 200, { sites: await browser.trust(data.site, data.subdomains === true) }); }
            catch (error) { return json(response, error.status || 400, { error: publicError(error) }); }
          }
          if (method === 'DELETE') {
            const data = await body(request);
            return json(response, 200, { sites: await browser.revoke(data.site ?? data.origin) });
          }
        }
        const browserRoute = /^\/api\/browser\/chats\/([^/]+)$/.exec(url.pathname);
        if (browserRoute) {
          const session = sessions.get(decodeURIComponent(browserRoute[1]));
          if (method === 'GET') return json(response, 200, browser.state(session.id));
          if (method === 'POST') {
            const data = await body(request);
            return json(response, 200, await browser.user(session, data, data.window) ?? {});
          }
        }
        if (method === 'POST' && url.pathname === '/api/files/import') {
          if (Number(request.headers['content-length']) > MAX_FILE_BYTES) throw Object.assign(new Error(say('Choose files of 1 GB or less.', "1 GB veya daha küçük dosyalar seçin.")), { status: 413 });
          const result = await importFile(request, url.searchParams.get('folder'), url.searchParams.get('name'));
          broadcast('workspace-changed', {});
          return json(response, 201, result);
        }
        // Any dropped file (not only images) the chat attaches by path; the browser drop gives no path of its own.
        if (method === 'POST' && url.pathname === '/api/attachments/file') return json(response, 201, await importFile(request, await attachments.folder(), url.searchParams.get('name')));
        if (method === 'POST' && url.pathname === '/api/attachments') {
          const chunks = []; let length = 0;
          for await (const chunk of request) { length += chunk.length; if (length > MAX_IMAGE_BYTES) throw Object.assign(new Error(say('Choose an image smaller than 25 MB.', "25 MB'tan küçük bir görsel seçin.")), { status: 413 }); chunks.push(chunk); }
          return json(response, 201, await attachments.save(Buffer.concat(chunks), decodeURIComponent(request.headers['x-file-name'] || 'Screenshot')));
        }
        const prototypeUpload = method === 'POST' && /^\/api\/prototypes\/([\w-]+)\/upload$/.exec(url.pathname);
        if (prototypeUpload) return json(response, 201, await prototypes.upload(prototypeUpload[1], decodeURIComponent(request.headers['x-file-name'] || ''), request));
        const mockupUpload = method === 'POST' && /^\/api\/mockups\/([\w-]+)\/upload$/.exec(url.pathname);
        if (mockupUpload) return json(response, 201, await mockups.upload(mockupUpload[1], decodeURIComponent(request.headers['x-file-name'] || ''), request));
        const apkUpload = method === 'POST' && /^\/api\/screens\/android\/([\w.:-]+)\/install-upload$/.exec(url.pathname);
        if (apkUpload) return json(response, 200, await screens.installUpload(request, apkUpload[1], url.searchParams.get('name')));
        if (url.pathname === '/api/emoji' || url.pathname.startsWith('/api/emoji/')) { if (await emoji.handle(method, url, request, response, json)) return; }
        if (url.pathname === '/api/plans' || url.pathname.startsWith('/api/plans/')) { if (await plans.handle(method, url, request, response, json)) return; }
        // A project's own screen: files come as raw bytes, the rest of the request in headers.
        const showcaseUpload = method === 'POST' && /^\/api\/projects\/([\w-]+)\/(showcase\/cover|asset-records)$/.exec(url.pathname);
        if (showcaseUpload) {
          const limit = showcaseUpload[2] === 'asset-records' ? MAX_UPLOAD : 40 * 1024 * 1024, chunks = [];
          let length = 0;
          for await (const chunk of request) { length += chunk.length; if (length > limit) throw Object.assign(new Error('The file is too large.'), { status: 413 }); chunks.push(chunk); }
          const header = name => decodeURIComponent(String(request.headers[name] || ''));
          const value = showcaseUpload[2] === 'asset-records'
            ? await showcase.addAsset(showcaseUpload[1], { page: header('x-asset-page'), type: header('x-asset-type'), name: header('x-asset-name'), fileName: header('x-file-name'), measuring: header('x-asset-measuring') === '1' }, Buffer.concat(chunks))
            : await showcase.putCover(showcaseUpload[1], Buffer.concat(chunks));
          broadcast('assets-changed', { projectId: showcaseUpload[1] });
          return json(response, 201, value);
        }
        const data = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) ? await body(request, ['/api/files/markdown', '/api/files/text'].includes(url.pathname) ? 12 * 1024 * 1024 : url.pathname === '/api/image-revisions' ? 4 * 1024 * 1024 : 256 * 1024) : {};
        if (url.pathname === '/api/screens' || url.pathname.startsWith('/api/screens/')) { if (await screens.handle(method, url, request, response, data, json)) return; }
        if (method === 'GET' && url.pathname === '/api/pending-questions') return json(response, 200, { questions: await pendingList() });
        if (method === 'POST' && url.pathname === '/api/pending-questions/answer') {
          const id = String(data.id || '');
          if (id.startsWith('site:')) return json(response, 200, await siteAnswer(id.slice(5), data.answers));
          const panel = /^panel:([\w-]+):(.+)$/.exec(id);
          if (!panel) return json(response, 200, await answerPosted(id, data.answers?.answer ?? data.values));
          const session = sessions.get(panel[1]);
          if (session.view !== 'gui' || !gui.waitingQuestions(session).some(item => item.requestId === panel[2])) throw Object.assign(new Error(say('This question is no longer waiting.', 'Bu soru artık beklemiyor.')), { status: 409 });
          return json(response, 200, await gui.answer(session, panel[2], 'answer', { answers: data.answers }));
        }
        if (method === 'POST' && url.pathname === '/api/pending-questions/dismiss') return json(response, 200, await pendingQuestions.remove(String(data.id || '')));
        if (method === 'GET' && url.pathname === '/api/home-notes') return json(response, 200, homeNotes.snapshot());
        if (method === 'POST' && url.pathname === '/api/home-notes') return json(response, 200, await homeNotes.save(data.notes));
        // Plan limits outside a chat (the Home page's bar); the same record each visual chat reads.
        if (method === 'GET' && url.pathname === '/api/limits') return json(response, 200, (await gui.sharedState()).limits || {});
        if (method === 'GET' && url.pathname === '/api/chat-layout') return json(response, 200, chatLayouts.snapshot());
        if (method === 'POST' && url.pathname === '/api/chat-layout') {
          const saved = await chatLayouts.change(data.changes);
          broadcast('chat-layout-changed', {});
          return json(response, 200, saved);
        }
        if (method === 'GET' && url.pathname === '/api/bootstrap') {
          const keys = parseEnv(await readFile(path.join(repo, '.env'), 'utf8').catch(() => ''));
          return json(response, 200, { repo, scratch: scratchDir, contentBase: `${files.origin}/view/${files.repoGrant}`, agents: inventory(), sessions: sessions.list(), settings, selectedId, notices, coordinator: coordinator.state, voice: { configured: !!(keys.OPENAI_API_KEY || keys.OPENAI_KEY || process.env.OPENAI_API_KEY), owner: voiceOwner }, voiceHistory, operations: [...coordinator.operations.values(), ...quick.operations.values()].sort((a, b) => a.at.localeCompare(b.at)).slice(-30) });
        }
        if (method === 'GET' && url.pathname === '/api/workspace') return json(response, 200, await registry());
        if (method === 'POST' && url.pathname === '/api/workspace/cards') return json(response, 201, await workspace.create(data));
        const cardRoute = /^\/api\/workspace\/cards\/([\w.-]+)(\/notes)?$/.exec(url.pathname);
        if (cardRoute && method === 'PATCH' && !cardRoute[2]) return json(response, 200, await workspace.edit(cardRoute[1], data));
        if (cardRoute && method === 'POST' && cardRoute[2]) return json(response, 200, await workspace.notes(cardRoute[1]));
        const dataRoute = /^\/api\/workspace\/cards\/([\w.-]+)\/data$/.exec(url.pathname);
        if (dataRoute && method === 'PUT') return json(response, 200, await workspace.saveData(dataRoute[1], data.name, data.data));
        const productionRoute = /^\/api\/workspace\/cards\/([\w.-]+)\/production(?:\/([\w-]+)\/(role|prompt|start|manifest|approve|fail|retry))?$/.exec(url.pathname);
        if (productionRoute && method === 'GET' && !productionRoute[2]) return json(response, 200, await production.view(productionRoute[1]));
        if (productionRoute && method === 'POST' && !productionRoute[2]) return json(response, 200, await production.choose(productionRoute[1], data.recipe));
        if (productionRoute && method === 'POST' && productionRoute[2]) {
          const [, id, key, action] = productionRoute;
          if (action === 'role') return json(response, 200, await production.setRole(id, key, data.role));
          if (action === 'prompt') return json(response, 200, await production.prompt(id, key));
          if (action === 'manifest') return json(response, 200, await production.readManifest(id, key));
          if (action === 'approve') return json(response, 200, await production.approve(id, key, data.paths));
          if (action === 'fail') return json(response, 200, await production.markFailed(id, key, data.note));
          if (action === 'retry') return json(response, 200, await production.retry(id, key));
          if (action === 'start') {
            // Checked before any chat is opened: the previewed prompt, the user's role and paid consent.
            const prompt = await production.prompt(id, key);
            if (prompt.hash !== data.hash) throw Object.assign(new Error(say('The step prompt changed since the preview. Preview it again.', 'Adım istemi önizlemeden sonra değişti. Yeniden önizleyin.')), { status: 409 });
            const step = (await production.view(id)).production.steps.find(item => item.key === key);
            if (!step.role) throw new Error(say('Choose a role for this step first.', 'Önce bu adım için bir rol seçin.'));
            if (step.paid && data.paidConsent !== true) throw new Error(say('This step may start paid generation; confirm it for this run.', 'Bu adım ücretli üretim başlatabilir; bu çalıştırma için onaylayın.'));
            if (step.status === 'running') throw Object.assign(new Error(say('This step is already running.', 'Bu adım zaten çalışıyor.')), { status: 409 });
            const entity = (await registry()).entities.find(item => item.id === id);
            const chatId = typeof data.chatId === 'string' && data.chatId ? data.chatId : (await createChat({ role: step.role, cwd: prompt.root, name: entity.title + ' · ' + step.title })).id;
            await production.begin(id, key, { chat: chatId, paidConsent: data.paidConsent === true });
            await sessions.input(chatId, prompt.text, { coordinator: true, submit: data.submit === true, manual: true });
            if (!data.chatId) focus(chatId);
            return json(response, 200, { chat: chatId, submitted: data.submit === true });
          }
        }
        const contextRoute = /^\/api\/workspace\/cards\/([\w.-]+)\/context(?:\/(preview|send))?$/.exec(url.pathname);
        if (contextRoute && method === 'GET' && !contextRoute[2]) return json(response, 200, await packs.candidates(contextRoute[1]));
        if (contextRoute && method === 'POST' && contextRoute[2] === 'preview') return json(response, 200, await packs.preview(contextRoute[1], data.selection, data.mode));
        if (contextRoute && method === 'POST' && contextRoute[2] === 'send') {
          // Rebuilt from disk: if anything changed since the preview, nothing is sent.
          const pack = await packs.preview(contextRoute[1], data.selection, data.mode);
          if (pack.hash !== data.hash) throw Object.assign(new Error(say('The package changed since the preview. Preview it again.', 'Paket önizlemeden sonra değişti. Yeniden önizleyin.')), { status: 409 });
          if (pack.file) await packs.save(pack.file, pack.text);
          if (data.sessionId) await sessions.input(String(data.sessionId), pack.message, { coordinator: true, submit: data.submit === true, manual: true });
          return json(response, 200, { file: pack.file, tokens: pack.tokens, sent: !!data.sessionId, submitted: !!data.sessionId && data.submit === true });
        }
        const taskRoute = /^\/api\/workspace\/cards\/([\w.-]+)\/task(?:\/(evidence|approve|feedback))?$/.exec(url.pathname);
        if (taskRoute && method === 'PATCH' && !taskRoute[2]) return json(response, 200, await workspace.editTask(taskRoute[1], data));
        if (taskRoute && method === 'POST' && taskRoute[2] === 'evidence') return json(response, 200, await workspace.addEvidence(taskRoute[1], data));
        if (taskRoute && method === 'DELETE' && taskRoute[2] === 'evidence') return json(response, 200, await workspace.removeEvidence(taskRoute[1], data.id));
        if (taskRoute && method === 'POST' && taskRoute[2] === 'feedback') return json(response, 200, await workspace.addFeedback(taskRoute[1], data));
        if (taskRoute && method === 'POST' && taskRoute[2] === 'approve') return json(response, 200, await workspace.approveTask(taskRoute[1], data.approved === true));
        const graphRoute = method === 'GET' && /^\/api\/workspace\/cards\/([\w.-]+)\/task\/graph$/.exec(url.pathname);
        if (graphRoute) return json(response, 200, await taskGraphs.graph(graphRoute[1]));
        if (method === 'GET' && url.pathname === '/api/prompts') return json(response, 200, await prompts.list());
        if (method === 'POST' && url.pathname === '/api/prompts') return json(response, 201, await prompts.add(data));
        if (method === 'DELETE' && url.pathname === '/api/prompts') return json(response, 200, await prompts.remove(data.id));
        if (method === 'GET' && url.pathname === '/api/projects') return json(response, 200, await projects.candidates());
        if (method === 'POST' && url.pathname === '/api/projects') return json(response, 201, await projects.include(data.path));
        const projectRoute = /^\/api\/projects\/([\w-]+)(?:\/(refresh|editor))?$/.exec(url.pathname);
        if (projectRoute && method === 'DELETE' && !projectRoute[2]) return json(response, 200, await projects.remove(projectRoute[1]));
        if (projectRoute && method === 'POST' && projectRoute[2] === 'refresh') return json(response, 200, await projects.refresh(projectRoute[1]));
        if (projectRoute && method === 'POST' && projectRoute[2] === 'editor') return json(response, 200, await projects.openEditor(projectRoute[1]));
        // Hazır tarif: a ready build recipe for the project's kind, and Unity's build script added once.
        const presetRoute = /^\/api\/projects\/([\w-]+)\/recipe\/(suggest|unity-script)$/.exec(url.pathname);
        if (presetRoute) {
          const root = (await projects.card(presetRoute[1])).project.path;
          if (method === 'GET' && presetRoute[2] === 'suggest') return json(response, 200, await suggestRecipe(root, { unityEditor: version => projects.unityEditor(version) }));
          if (method === 'POST' && presetRoute[2] === 'unity-script') return json(response, 200, await addUnityScript(root));
        }
        const buildRoute = /^\/api\/projects\/([\w-]+)\/(builds|recipe)$/.exec(url.pathname);
        if (buildRoute && method === 'GET' && buildRoute[2] === 'builds') return json(response, 200, await builds.list(buildRoute[1]));
        if (buildRoute && method === 'POST' && buildRoute[2] === 'builds') return json(response, 202, await builds.start(buildRoute[1], { allowDevice: data.allowDevice === true, serial: typeof data.serial === 'string' ? data.serial : undefined }));
        if (buildRoute && method === 'POST' && buildRoute[2] === 'recipe') return json(response, 200, await builds.setRecipe(buildRoute[1], data));
        const galleryRoute = method === 'GET' && /^\/api\/projects\/([\w-]+)\/gallery$/.exec(url.pathname);
        if (galleryRoute) { followAssets(galleryRoute[1]); return json(response, 200, await gallery.list(galleryRoute[1])); }
        const deleteRoute = method === 'POST' && /^\/api\/projects\/([\w-]+)\/files\/delete$/.exec(url.pathname);
        if (deleteRoute) { const result = await gallery.remove(deleteRoute[1], data.paths); broadcast('workspace-changed', {}); return json(response, 200, result); }
        const renameRoute = method === 'POST' && /^\/api\/projects\/([\w-]+)\/files\/rename$/.exec(url.pathname);
        if (renameRoute) { const result = await gallery.rename(renameRoute[1], data.from, data.to); broadcast('workspace-changed', {}); return json(response, 200, result); }
        const statesRoute = /^\/api\/projects\/([\w-]+)\/asset-states$/.exec(url.pathname);
        if (statesRoute && method === 'GET') return json(response, 200, await gallery.states(statesRoute[1]));
        if (statesRoute && method === 'POST') return json(response, 200, await gallery.setState(statesRoute[1], data.path, data.state ?? null, (await github.account().catch(() => null))?.login || null));
        if (method === 'GET' && url.pathname === '/api/networks') {
          // Every project in My projects has its net, and the Workshop one more.
          for (const project of await projectList()) await networks.forProject(project.id, { title: project.title, cwd: project.path });
          await networks.forProject(null, { title: say('Workshop', 'Atölye'), cwd: repo });
          return json(response, 200, { networks: networks.list(), pools: networks.listPools() });
        }
        // Pools: chats from any project seen together on one screen. Taking a chat out, or removing the pool, deletes nothing.
        if (method === 'POST' && url.pathname === '/api/pools') return json(response, 201, await networks.createPool(data));
        const poolRoute = /^\/api\/pools\/([\w-]+)(?:\/(add|remove))?$/.exec(url.pathname);
        if (poolRoute) {
          const [, poolId, action] = poolRoute;
          if (method === 'PATCH' && !action) return json(response, 200, await networks.renamePool(poolId, data.title));
          if (method === 'DELETE' && !action) return json(response, 200, await networks.removePool(poolId));
          if (method === 'POST' && action) return json(response, 200, await networks.poolChats(poolId, data.chats, action === 'add'));
        }
        // New chats in a project's net (projectId null: the Workshop's), each with its first message.
        if (method === 'POST' && url.pathname === '/api/networks') {
          const project = data.projectId ? (await projectList()).find(item => item.id === data.projectId) : null;
          if (data.projectId && !project) throw new Error(say('That project is no longer in My projects.', 'Bu proje artık Projelerim içinde değil.'));
          const net = await projectNet(project?.id || null, project?.path || repo);
          const chats = [];
          // A branch with `after` is the next step of a chain: it follows the one before it and waits for it.
          for (const branch of Array.isArray(data.branches) ? data.branches.slice(0, 8) : []) {
            const previous = branch?.after ? chats.at(-1) : null;
            chats.push(await netChat(net, { role: branch?.role, agent: branch?.agent, text: String(branch?.text || '').trim() || data.goal, parentId: previous, after: !!previous, wait: !!previous }));
          }
          return json(response, 201, { network: net, chats });
        }
        const netRoute = /^\/api\/networks\/([\w-]+)(?:\/(branch|attach|hide|start|forward))?$/.exec(url.pathname);
        if (netRoute) {
          const [, netId, action] = netRoute;
          const net = networks.get(netId);
          if (method === 'POST' && action === 'branch') return json(response, 201, { chat: await netChat(net, data) });
          if (method === 'POST' && action === 'forward') {
            if (sessions.get(String(data.from)).netId !== netId) throw new Error(say('That chat is not in this work net.', 'O sohbet bu çalışma ağında değil.'));
            return json(response, 200, await forwardResult(String(data.from), String(data.to), data.note));
          }
          if (method === 'POST' && action === 'start') {
            if (sessions.get(String(data.sessionId)).netId !== netId) throw new Error(say('That chat is not in this work net.', 'O sohbet bu çalışma ağında değil.'));
            return json(response, 200, await startQueued(String(data.sessionId)));
          }
          if (method === 'POST' && action === 'attach') {
            if (data.parentId && sessions.get(data.parentId).netId !== netId) throw new Error(say('That chat is not in this work net.', 'O sohbet bu çalışma ağında değil.'));
            return json(response, 200, await sessions.link(String(data.sessionId), netId, data.parentId || null));
          }
          if (method === 'POST' && action === 'hide') {
            // A closed chat: it and its follow-ups leave the net for History and their tabs close (undo shows them again).
            const ids = (Array.isArray(data.ids) ? data.ids : []).filter(id => sessions.items.get(id)?.netId === netId);
            sessions.hideInNet(ids, data.hidden !== false);
            if (data.hidden === false) return json(response, 200, { ids });
            const report = await reportClosing(ids);
            for (const id of ids) if (sessions.items.get(id)?.open) await closeChat(id).catch(() => {});
            return json(response, 200, { ids, report });
          }
        }
        if (method === 'GET' && url.pathname === '/api/issues/queue') return json(response, 200, issueQueue.list());
        if (method === 'POST' && url.pathname === '/api/issues/queue') {
          // Issues without an AI get the one chosen for the queue (Claude unless another is given).
          const ids = Array.isArray(data.ids) ? data.ids.map(String) : [];
          if (data.assignee) parseAssignee(data.assignee);
          for (const id of ids) { const issue = issues.live(id); if (issue && !issue.assignee) issues.update(id, { assignee: data.assignee || 'agent:claude' }); }
          return json(response, 200, issueQueue.start(ids, { limitMinutes: data.limitMinutes }));
        }
        if (method === 'POST' && url.pathname === '/api/issues/queue/stop') return json(response, 200, issueQueue.stop());
        if (method === 'POST' && url.pathname === '/api/issues/queue/clear') return json(response, 200, issueQueue.clear());
        if (method === 'GET' && url.pathname === '/api/issues') return json(response, 200, issues.list());
        if (method === 'POST' && url.pathname === '/api/issues') return json(response, 201, issues.create(data));
        if (method === 'POST' && url.pathname === '/api/issues/bulk') return json(response, 200, issues.bulk(data.ids, data.patch || {}));
        if (method === 'POST' && url.pathname === '/api/issues/delete') { issues.remove(data.ids); return json(response, 200, { ok: true }); }
        if (method === 'POST' && url.pathname === '/api/issues/restore') { issues.restore(data.ids); return json(response, 200, { ok: true }); }
        if (method === 'POST' && url.pathname === '/api/issues/labels') return json(response, 201, issues.addLabel(data));
        const issueLabelRoute = method === 'DELETE' && /^\/api\/issues\/labels\/([\w-]+)$/.exec(url.pathname);
        if (issueLabelRoute) { issues.removeLabel(issueLabelRoute[1]); return json(response, 200, { ok: true }); }
        if (method === 'POST' && url.pathname === '/api/issues/lists') return json(response, 201, issues.addList(data));
        const issueListRoute = method === 'DELETE' && /^\/api\/issues\/lists\/([\w-]+)$/.exec(url.pathname);
        if (issueListRoute) { issues.removeList(issueListRoute[1]); return json(response, 200, { ok: true }); }
        // How a to-do item's latest chat stands (IssueLive.tsx): the result line of its last answer and the
        // files it changed (its checkpoints). Read only; no AI is asked.
        const issueLiveRoute = method === 'GET' && /^\/api\/issues\/([\w-]+)\/live$/.exec(url.pathname);
        if (issueLiveRoute) {
          const issue = issues.get(issueLiveRoute[1]);
          const chat = [...issue.chats].reverse().map(item => sessions.items.get(item.id)).find(Boolean);
          if (!chat) return json(response, 200, { chat: null, result: '', files: [], total: 0 });
          const [answer, changes] = await Promise.all([lastAnswer(chat, 4000).catch(() => ''), snapshots.changes(chat, 'all').catch(() => null)]);
          const files = changes?.files || [];
          return json(response, 200, { chat: chat.id, result: outcomeNote(answer), files: files.slice(0, 40).map(({ path: file, status }) => ({ path: file, status })), total: files.length });
        }
        const issueRoute = /^\/api\/issues\/([\w-]+)(\/send)?$/.exec(url.pathname);
        if (issueRoute && method === 'PATCH' && !issueRoute[2]) return json(response, 200, issues.update(issueRoute[1], data));
        if (issueRoute && method === 'POST' && issueRoute[2] === '/send') {
          // What of the result goes back to the issue is chosen when sending (the issue keeps the last choice).
          if (data.assignee !== undefined) issues.update(issueRoute[1], { assignee: data.assignee });
          if (data.keep !== undefined) issues.update(issueRoute[1], { keep: data.keep });
          // The chat starts in the background: the user stays on the to-do list to send the next ones.
          const { session, go } = await openIssueChat(issues.get(issueRoute[1]));
          await go();
          return json(response, 200, { chat: session.id });
        }
        if (method === 'GET' && url.pathname === '/api/prototypes') return json(response, 200, await prototypes.list());
        if (method === 'POST' && url.pathname === '/api/prototypes') return json(response, 201, await prototypes.create(data));
        const prototypeRoute = /^\/api\/prototypes\/([\w-]+)(?:\/(plan|send|delete|share))?$/.exec(url.pathname);
        if (prototypeRoute && method === 'GET' && !prototypeRoute[2]) return json(response, 200, await prototypes.get(prototypeRoute[1]));
        if (prototypeRoute && method === 'PATCH' && !prototypeRoute[2]) return json(response, 200, await prototypes.update(prototypeRoute[1], data));
        if (prototypeRoute && method === 'PUT' && prototypeRoute[2] === 'plan') return json(response, 200, await prototypes.savePlan(prototypeRoute[1], data.text));
        if (prototypeRoute && method === 'POST' && prototypeRoute[2] === 'share') {
          const shared = await prototypes.share(prototypeRoute[1], typeof data.file === 'string' ? data.file : null);
          native({ type: 'reveal', path: shared.path }); return json(response, 200, shared);
        }
        if (prototypeRoute && method === 'POST' && prototypeRoute[2] === 'delete') return json(response, 200, await prototypes.remove(prototypeRoute[1], typeof data.file === 'string' ? data.file : null, path.join(stateDir, 'prototip-cop')));
        if (prototypeRoute && method === 'POST' && prototypeRoute[2] === 'send') {
          // Hand the plan to Claude or Codex: a new chat working in the prototype's folder, the plan as its first message.
          if (!['claude', 'codex'].includes(data.agent)) throw new Error(say('Choose Claude or Codex.', 'Claude ya da Codex seçin.'));
          const item = await prototypes.get(prototypeRoute[1]);
          const session = await createChat({ agent: data.agent, view: 'gui', cwd: item.folder, name: say(`Prototype · ${item.title}`, `Prototip · ${item.title}`).slice(0, 80) });
          await sessions.input(session.id, await prototypes.prompt(item.id), { coordinator: true, submit: true, manual: true });
          focus(session.id);
          return json(response, 200, { chat: session.id });
        }
        if (method === 'GET' && url.pathname === '/api/screenshots') return json(response, 200, await screenshots.list());
        if (method === 'POST' && url.pathname === '/api/screenshots/delete') return json(response, 200, await screenshots.remove(data.paths));
        if (method === 'GET' && url.pathname === '/api/mockups') return json(response, 200, await mockups.list());
        if (method === 'POST' && url.pathname === '/api/mockups') return json(response, 201, await mockups.create(data));
        // The mockups a chat's written files belong to, for its "open the mockup" buttons.
        if (method === 'POST' && url.pathname === '/api/mockups-locate') {
          const asked = (Array.isArray(data.paths) ? data.paths : []).filter(file => typeof file === 'string' && file).slice(0, 200);
          const cwd = typeof data.cwd === 'string' && path.isAbsolute(data.cwd) ? data.cwd : repo;
          const found = await mockups.locate(asked.map(file => path.resolve(cwd, file)), 50);
          const of = file => found.find(item => item.files.includes(path.resolve(cwd, file)));
          return json(response, 200, { found: Object.fromEntries(asked.flatMap(file => { const item = of(file); return item ? [[file, { group: item.group, key: item.key, title: item.title, groupTitle: item.groupTitle }]] : []; })) });
        }
        const mockupRoute = /^\/api\/mockups\/([\w-]+)(\/delete|\/share)?$/.exec(url.pathname);
        if (mockupRoute && method === 'GET' && !mockupRoute[2]) return json(response, 200, await mockups.get(mockupRoute[1]));
        if (mockupRoute && method === 'PATCH' && !mockupRoute[2]) return json(response, 200, await mockups.update(mockupRoute[1], data));
        if (mockupRoute && method === 'POST' && mockupRoute[2] === '/share') {
          const shared = await mockups.share(mockupRoute[1], String(data.key || ''));
          native({ type: 'reveal', path: shared.path }); return json(response, 200, shared);
        }
        if (mockupRoute && method === 'POST' && mockupRoute[2] === '/delete') return json(response, 200, await mockups.remove(mockupRoute[1], String(data.key || ''), path.join(stateDir, 'maket-cop')));
        const catalogRoute = method === 'GET' && /^\/api\/projects\/([\w-]+)\/catalog$/.exec(url.pathname);
        if (catalogRoute) {
          const value = await catalog.list(catalogRoute[1]);
          followAssets(catalogRoute[1]);
          if (value.supported) value.news = await assetNews.of(catalogRoute[1], value.items).catch(() => null);
          if (value.supported) value.limits = await assetFindings.apply(catalogRoute[1], value.root, value.items).catch(() => null);
          return json(response, 200, value);
        }
        const limitsRoute = method === 'POST' && /^\/api\/projects\/([\w-]+)\/asset-limits$/.exec(url.pathname);
        if (limitsRoute) { await projects.card(limitsRoute[1]); return json(response, 200, await assetFindings.setLimits(limitsRoute[1], data)); }
        // "Seen" on the Assets screen's new files: the catalogue as it is now becomes the baseline.
        const newsSeenRoute = method === 'POST' && /^\/api\/projects\/([\w-]+)\/asset-news\/seen$/.exec(url.pathname);
        if (newsSeenRoute) {
          const value = await catalog.list(newsSeenRoute[1]);
          return json(response, 200, value.supported ? await assetNews.seen(newsSeenRoute[1], value.items) : { since: null });
        }
        const showcaseRoute = /^\/api\/projects\/([\w-]+)\/showcase$/.exec(url.pathname);
        if (showcaseRoute && method === 'GET') return json(response, 200, await showcase.read(showcaseRoute[1]));
        if (showcaseRoute && method === 'PUT') { const value = await showcase.save(showcaseRoute[1], data); broadcast('assets-changed', { projectId: showcaseRoute[1] }); return json(response, 200, value); }
        const recordsRoute = method === 'GET' && /^\/api\/projects\/([\w-]+)\/asset-records$/.exec(url.pathname);
        if (recordsRoute) { followAssets(recordsRoute[1]); return json(response, 200, await showcase.records(recordsRoute[1])); }
        const pagesRoute = /^\/api\/projects\/([\w-]+)\/asset-pages(?:\/(order|html|[\w-]+))?$/.exec(url.pathname);
        if (pagesRoute && method === 'GET' && !pagesRoute[2]) { followAssets(pagesRoute[1]); return json(response, 200, await assetPages.list(pagesRoute[1])); }
        if (pagesRoute && method === 'GET' && pagesRoute[2] === 'html') return json(response, 200, { files: await assetPages.htmlFiles(pagesRoute[1]) });
        if (pagesRoute && method === 'POST' && !pagesRoute[2]) { const value = await assetPages.save(pagesRoute[1], data); broadcast('workspace-changed', {}); return json(response, 200, value); }
        const pageDataRoute = method === 'PUT' && /^\/api\/projects\/([\w-]+)\/asset-pages\/([\w-]+)\/data$/.exec(url.pathname);
        if (pageDataRoute) return json(response, 200, await assetPages.saveData(pageDataRoute[1], pageDataRoute[2], data.name, data.data));
        if (pagesRoute && method === 'POST' && pagesRoute[2] === 'order') return json(response, 200, await assetPages.order(pagesRoute[1], data.ids));
        if (pagesRoute && method === 'DELETE' && pagesRoute[2] && !['order', 'html'].includes(pagesRoute[2])) { const value = await assetPages.remove(pagesRoute[1], pagesRoute[2], { files: url.searchParams.get('files') === '1' }); broadcast('workspace-changed', {}); return json(response, 200, value); }
        const engineRoute = /^\/api\/projects\/([\w-]+)\/engine(?:\/(try|questions|stamp))?$/.exec(url.pathname);
        if (engineRoute && method === 'GET' && !engineRoute[2]) return json(response, 200, await engine.get(engineRoute[1], { summary: url.searchParams.get('summary') === '1' }));
        if (engineRoute && method === 'GET' && engineRoute[2] === 'questions') return json(response, 200, await engine.questions(engineRoute[1], url.searchParams.get('tester') || '', url.searchParams.get('q') || ''));
        if (engineRoute && method === 'POST' && engineRoute[2] === 'try') return json(response, 200, await engine.tryAnswer(engineRoute[1], data));
        if (engineRoute && method === 'POST' && engineRoute[2] === 'stamp') return json(response, 200, await engine.stamp(engineRoute[1], typeof data.section === 'string' ? data.section : null));
        const assetRoute = /^\/api\/projects\/([\w-]+)\/assets(?:\/([\w-]+)(?:\/(versions|approve|in-game|recheck))?)?$/.exec(url.pathname);
        if (assetRoute && method === 'GET' && !assetRoute[2]) return json(response, 200, await assets.list(assetRoute[1]));
        if (assetRoute && method === 'POST' && !assetRoute[2]) return json(response, 201, await assets.create(assetRoute[1], data));
        if (assetRoute && method === 'PATCH' && assetRoute[2] && !assetRoute[3]) return json(response, 200, await assets.edit(assetRoute[1], assetRoute[2], data));
        if (assetRoute && method === 'POST' && assetRoute[3] === 'versions') return json(response, 201, await assets.addVersion(assetRoute[1], assetRoute[2], data));
        if (assetRoute && method === 'POST' && assetRoute[3] === 'approve') return json(response, 200, await assets.approve(assetRoute[1], assetRoute[2], { stage: data.stage, version: data.version, approved: data.approved !== false }));
        if (assetRoute && method === 'POST' && assetRoute[3] === 'in-game') return json(response, 200, await assets.inGame(assetRoute[1], assetRoute[2], data.version || null));
        if (assetRoute && method === 'POST' && assetRoute[3] === 'recheck') return json(response, 200, await assets.recheck(assetRoute[1], assetRoute[2], data.version));
        const runRoute = /^\/api\/builds\/([a-f0-9]{8})(?:\/(cancel|log))?$/.exec(url.pathname);
        if (runRoute && method === 'GET' && runRoute[2] === 'log') return json(response, 200, { text: await builds.log(runRoute[1], Number(url.searchParams.get('tail')) || 200) });
        if (runRoute && method === 'POST' && runRoute[2] === 'cancel') return json(response, 200, await builds.cancel(runRoute[1]));
        const errorsRoute = method === 'GET' && /^\/api\/projects\/([\w-]+)\/errors$/.exec(url.pathname);
        if (errorsRoute) return json(response, 200, { text: await projects.errors(errorsRoute[1]) });
        const brainRoute = /^\/api\/projects\/([\w-]+)\/brain(?:\/(create|sync))?$/.exec(url.pathname);
        if (brainRoute && method === 'GET' && !brainRoute[2]) return json(response, 200, await (await projects.brain(brainRoute[1])).status());
        if (brainRoute && method === 'POST' && !brainRoute[2]) return json(response, 200, await (await projects.brain(brainRoute[1])).apply({ places: data.places, summaries: data.summaries }));
        if (brainRoute && method === 'POST' && brainRoute[2] === 'create') return json(response, 200, await projects.createBrain(brainRoute[1]));
        if (brainRoute && method === 'POST' && brainRoute[2] === 'sync') { await (await projects.brain(brainRoute[1])).sync({ prefer: data.prefer }); return json(response, 200, await (await projects.brain(brainRoute[1])).status()); }
        if ((url.pathname.startsWith('/api/defter/') || url.pathname === '/api/search') && await defter.handle(method, url, data, response, json)) return;
        if (method === 'GET' && url.pathname === '/api/readiness') return json(response, 200, await readiness.check(url.searchParams.get('project') || null));
        if (method === 'POST' && url.pathname === '/api/readiness/fix') return json(response, 200, await readiness.fix(String(data.id || '')));
        if (method === 'GET' && url.pathname === '/api/readiness/seen') return json(response, 200, await readiness.seen());
        if (method === 'GET' && url.pathname === '/api/readiness/agents') return json(response, 200, await readiness.agents());
        if (method === 'GET' && url.pathname === '/api/readiness/tour') return json(response, 200, await readiness.tourSeen());
        if (method === 'POST' && url.pathname === '/api/readiness/tour') return json(response, 200, await readiness.markTourSeen());
        if (method === 'POST' && url.pathname === '/api/beyin/first') {
          // `introduce`: the tour's Beyin step, once only (first-beyin.mjs); otherwise open the first Beyin if allowed.
          if (typeof data.introduce === 'string' && data.introduce.trim() && data.introduce.length <= 200) return json(response, 200, await firstBeyin.introduce(data.introduce.trim()));
          return json(response, 200, await firstBeyin.ensure({ ask: data.ask === true, waiting: data.waiting === true }));
        }
        if (method === 'GET' && url.pathname === '/api/update') return json(response, 200, await updates.check({ fresh: url.searchParams.has('fresh') }));
        if (method === 'POST' && url.pathname === '/api/update/install') return json(response, 200, await updates.install());
        if (method === 'POST' && url.pathname === '/api/update/restart') return json(response, 200, await updates.restart());
        if (method === 'POST' && url.pathname === '/api/readiness/seen') return json(response, 200, await readiness.markSeen());
        if (url.pathname.startsWith('/api/perf/') && await perf.handle(method, url, data, response, json)) return;
        if ((url.pathname === '/api/learning' || url.pathname.startsWith('/api/learning/')) && await learning.handle(method, url, data, response, json)) return;
        if (method === 'POST' && url.pathname === '/api/journal/open') {
          // A day not written yet (today) is written first; the profile file opens as it is.
          const date = typeof data.date === 'string' ? data.date : localDay();
          const file = data.profile ? path.join(repo, 'context', 'calisma-sekli.md') : journal.pathOf(date);
          if (!data.profile && !(await stat(file).catch(() => null))) await journal.write(date);
          if (data.profile && !(await stat(file).catch(() => null))) throw Object.assign(new Error(say('No work profile yet: it is proposed after a few journal days.', 'Henüz çalışma şeklim dosyası yok: birkaç günlük biriktikten sonra önerilir.')), { status: 404 });
          const preview = await files.preview(file); show('workspace', { preview });
          return json(response, 200, { shown: preview.path });
        }
        if ((url.pathname === '/api/journal' || url.pathname.startsWith('/api/journal/')) && await journal.handle(method, url, data, response, json)) return;
        if (method === 'GET' && url.pathname === '/api/bitenler') return json(response, 200, await bitenler.list());
        if (method === 'GET' && url.pathname === '/api/is-raporu') return json(response, 200, await workReports.weeks());
        if (method === 'GET' && url.pathname === '/api/is-raporu/week') return json(response, 200, await workReports.week(url.searchParams.get('id')));
        if (method === 'POST' && url.pathname === '/api/bitenler/read') { await bitenler.markRead(data.all ? 'all' : data.ids); return json(response, 200, await bitenler.list()); }
        if (method === 'POST' && url.pathname === '/api/bitenler/open') {
          // "Aç": an atolye link or a mockup opens its screen, a picture the viewer, a file or folder its desktop application.
          const target = await bitenler.opened(String(data.id || ''));
          if (target.route) { show('workspace', { route: target.route }); return json(response, 200, { opened: 'route', route: target.route }); }
          if (target.mockup) { const route = `#/maketler/${encodeURIComponent(target.mockup.group)}/${encodeURIComponent(target.mockup.key)}`; show('workspace', { route }); return json(response, 200, { opened: 'route', route }); }
          if (target.kind === 'web') return json(response, 200, { opened: 'web', href: target.href });
          if (!target.path) throw Object.assign(new Error(say('This work has nothing to open.', 'Bu işin açılacak bir yeri yok.')), { status: 404 });
          if (target.kind === 'image' || target.kind === 'mockup') { const preview = await files.preview(target.path); show('workspace', { preview }); return json(response, 200, { opened: 'preview', path: target.path }); }
          return json(response, 200, { opened: 'desktop', ...await openInEditor(target.path, null) });
        }
        if (method === 'GET' && url.pathname === '/api/muslimo/expected') return json(response, 200, { items: await muslimo.expected() });
        if (method === 'POST' && url.pathname === '/api/muslimo/done') { await muslimo.done(String(data.sessionId || '')); return json(response, 200, { items: await muslimo.expected() }); }
        const rulesRoute = /^\/api\/projects\/([\w-]+)\/brain\/rules$/.exec(url.pathname);
        if (rulesRoute && method === 'POST') { const brain = await projects.brain(rulesRoute[1]); const result = await brain.saveRule(data); return json(response, 200, { ...await brain.status(), codex: result.codex }); }
        if (rulesRoute && method === 'DELETE') { const brain = await projects.brain(rulesRoute[1]); const result = await brain.deleteRule(data.slug); return json(response, 200, { ...await brain.status(), codex: result.codex }); }
        if (method === 'POST' && url.pathname === '/api/handoff') return json(response, 200, await startHandoff(data));
        if (method === 'GET' && url.pathname === '/api/native/settings') return json(response, 200, nativeSettings.value);
        // Özellikler: the written feature list plus the live state of what it names (features.mjs).
        if (method === 'GET' && url.pathname === '/api/features') return json(response, 200, await features.list());
        if (method === 'GET' && url.pathname === '/api/mcp') return json(response, 200, await mcp.list());
        if (method === 'POST' && url.pathname === '/api/mcp/check') return json(response, 200, await mcp.check(data.id));
        if (method === 'POST' && url.pathname === '/api/mcp/enabled') {
          const folders = [repo, ...(await projects.included()).map(entity => entity.project.path).filter(folder => path.resolve(folder).toLowerCase() !== path.resolve(repo).toLowerCase())];
          return json(response, 200, await mcp.setEnabled(data.id, data.enabled, { folders, backupDir: path.join(stateDir, 'mcp-yedek') }));
        }
        if (method === 'POST' && url.pathname === '/api/mcp/copy') return json(response, 200, await mcp.copyTo(data.id, { backupDir: path.join(stateDir, 'mcp-yedek') }));
        // Claude Code's own MCP sign-in and claude.ai connectors (mcp.mjs auth, addWeb).
        if (method === 'POST' && url.pathname === '/api/mcp/auth') return json(response, 200, await mcp.auth(String(data.id || ''), String(data.action || '')));
        if (method === 'POST' && url.pathname === '/api/mcp/add-web') return json(response, 200, await mcp.addWeb(data.name, data.url));
        // Yapay zeka bağlantıları: the key goes to .env and the MCP entries to both agents; a list never holds a key.
        if (method === 'GET' && url.pathname === '/api/mcp/apps') return json(response, 200, await screens.apps());
        if (method === 'POST' && url.pathname === '/api/native/settings') return json(response, 200, await nativeSettings.set(data.winKey));
        if (method === 'GET' && url.pathname === '/api/history') return json(response, 200, history(url.searchParams.get('q') || ''));
        if (method === 'POST' && url.pathname === '/api/history/import') return json(response, 201, await sessions.importConversation(data));
        // Claude Code conversations started outside the workshop (a terminal, VS Code), to continue here as visual chats.
        if (method === 'GET' && url.pathname === '/api/claude-conversations') {
          const known = new Set([...sessions.items.values(), ...sessions.trashList()].map(item => item.nativeId).filter(Boolean));
          return json(response, 200, { conversations: await claudeConversations({ home: mcpOptions?.home || os.homedir(), known }) });
        }
        if (method === 'POST' && url.pathname === '/api/claude-conversations/continue') {
          const file = await conversationFile(mcpOptions?.home || os.homedir(), data.id);
          if (!file) throw Object.assign(new Error(say('That conversation was not found.', 'O konuşma bulunamadı.')), { status: 404 });
          const cwd = path.resolve(String(data.cwd || ''));
          if (!(await stat(cwd).catch(() => null))?.isDirectory()) throw new Error(say(`Its folder is gone: ${cwd}`, `Klasörü artık yok: ${cwd}`));
          const made = await sessions.importConversation({ agent: 'claude', nativeId: String(data.id), name: String(data.title || ''), cwd, view: 'gui' });
          await gui.seed(sessions.get(made.id), await transcriptMessages(file));
          const opened = await sessions.resume(made.id); focus(made.id);
          return json(response, 200, opened);
        }
        if (method === 'GET' && url.pathname === '/api/files') return json(response, 200, await files.list(url.searchParams.get('path') || repo, url.searchParams.get('mode') || 'main', url.searchParams.get('q') || ''));
        if (method === 'POST' && url.pathname === '/api/dictate') {
          // Windows voice typing writes into the focused chat box; the user still sends.
          native({ type: 'dictate' }); return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/pick') {
          if (typeof data.requestId !== 'string' || !/^[a-f\d-]{36}$/i.test(data.requestId)) throw new Error(say('Invalid file picker request.', "Geçersiz dosya seçici isteği."));
          native({ type: 'pick-files', window: data.window === 'workspace' || CHAT_WINDOW.test(data.window) ? data.window : 'chats', requestId: data.requestId, start: typeof data.start === 'string' ? data.start : null });
          return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/pick-folder') {
          if (typeof data.requestId !== 'string' || !/^[a-f\d-]{36}$/i.test(data.requestId)) throw new Error(say('Invalid folder picker request.', "Geçersiz klasör seçici isteği."));
          native({ type: 'pick-folder', window: data.window === 'workspace' || CHAT_WINDOW.test(data.window) ? data.window : 'chats', requestId: data.requestId, start: typeof data.start === 'string' ? data.start : null });
          return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/drag') {
          const paths = await dragFiles(data.paths);
          native({ type: 'drag-files', window: 'workspace', paths });
          return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/files/move') {
          const result = await moveFile(data.path, data.folder);
          broadcast('workspace-changed', {});
          return json(response, 200, result);
        }
        if (method === 'POST' && url.pathname === '/api/files/recycle') {
          const file = await recyclePath(data.path, repo);
          native({ type: 'recycle-file', path: file });
          return json(response, 200, { requested: true, path: file });
        }
        if (method === 'GET' && url.pathname === '/api/preview') return json(response, 200, await files.preview(url.searchParams.get('path') || ''));
        if (method === 'GET' && url.pathname === '/api/image-revisions') return json(response, 200, { draft: await imageRevisions.get(url.searchParams.get('scope') || '', url.searchParams.get('image') || '') });
        if (method === 'POST' && url.pathname === '/api/image-revisions') return json(response, 200, { draft: await imageRevisions.save(data) });
        if (method === 'POST' && url.pathname === '/api/files/resolve-link') return json(response, 200, await files.resolveLink(data.href, data.base));
        if (method === 'POST' && url.pathname === '/api/files/download-image') return json(response, 201, await imageDownloads.save(data));
        if (method === 'POST' && url.pathname === '/api/files/import-image') return json(response, 201, await new ImageDownloads(files, attachments.folder()).save(data));
        if (method === 'POST' && url.pathname === '/api/files/text') return json(response, 200, await files.saveText(data));
        if (method === 'POST' && url.pathname === '/api/open-editor') return json(response, 200, await openInEditor(data.path, Number(data.line) || null));
        if (method === 'POST' && url.pathname === '/api/open-external') return json(response, 200, await openExternal(data.href));
        if (method === 'POST' && url.pathname === '/api/files/markdown') {
          const preview = await files.saveMarkdown(data); broadcast('workspace-changed', {});
          return json(response, 200, preview);
        }
        if (method === 'GET' && url.pathname === '/api/work-types/examples') return json(response, 200, exampleWorkTypes(repo));
        if (method === 'GET' && url.pathname === '/api/work-types/context') return json(response, 200, await workTypeGuide(repo, path.resolve(url.searchParams.get('cwd') || repo), await projectList()));
        if (method === 'POST' && url.pathname === '/api/settings') {
          // Validate before mutating any settings; an invalid list leaves the saved state intact.
          const workTypes = data.workTypes === undefined ? undefined : data.workTypes === null ? defaultWorkTypes(repo) : normalizeWorkTypes(data.workTypes);
          const phoneKeys = typeof data.phoneHotkey === 'string' && data.phoneHotkey !== '' ? parseHotkey(data.phoneHotkey) : null;
          if (typeof data.phoneHotkey === 'string' && data.phoneHotkey !== '' && !phoneKeys) throw new Error('Kısayol Ctrl ya da Alt ile birlikte bir harf, rakam veya F tuşu olmalı.');
          if (inventory().some(item => item.id === data.defaultAgent)) settings.defaultAgent = data.defaultAgent;
          if (typeof data.defaultBypass === 'boolean') settings.defaultBypass = data.defaultBypass;
          if (typeof data.notifications === 'boolean') settings.notifications = data.notifications;
          if (typeof data.beyinNotify === 'boolean') settings.beyinNotify = data.beyinNotify;
          if (typeof data.resumeInterruptedChats === 'boolean') settings.resumeInterruptedChats = data.resumeInterruptedChats;
          if (typeof data.snapHotkey === 'boolean') { settings.snapHotkey = data.snapHotkey; screenKeys?.hotkey(data.snapHotkey); }
          if (typeof data.phoneHotkey === 'string') { settings.phoneHotkey = phoneKeys ? phoneKeys.label : ''; screenKeys?.phoneHotkey?.(phoneKeys); }
          if (typeof data.lightMode === 'boolean') settings.lightMode = data.lightMode;
          if (data.chatTags && typeof data.chatTags === 'object') {
            const { next, removed } = mergeChatTags(settings.chatTags, data.chatTags);
            settings.chatTags = next;
            if (removed.length) sessions.dropLabels(removed);
            for (const chat of sessions.list()) if (chat.labels.length > 1) sessions.setLabels(chat.id, validChatLabels(chat.labels, next));
          }
          if (data.ultra && typeof data.ultra === 'object') settings.ultra = applyUltra(settings.ultra, data.ultra);
          if (['liste', 'kartlar', 'oncelik', 'cizgi', 'sade'].includes(data.chatResultTheme)) settings.chatResultTheme = data.chatResultTheme;
          if (['comfortable', 'compact'].includes(data.chatResultDensity)) settings.chatResultDensity = data.chatResultDensity;
          for (const key of ['claudeChatTheme', 'codexChatTheme', 'kimiChatTheme']) if (typeof data[key] === 'boolean') settings[key] = data[key];
          for (const key of ['aiTitles', 'aiSummaries', 'aiSuggestions', 'aiJournal', 'aiRecords']) if (typeof data[key] === 'boolean') settings[key] = data[key];
          if (['gui', 'terminal'].includes(data.claudeView)) settings.claudeView = data.claudeView;
          if (['gui', 'terminal'].includes(data.codexView)) settings.codexView = data.codexView;
          if (typeof data.chatsDocked === 'boolean') {
            // Chats sit in the panel beside the Work net, or in the separate Chats window (e.g. on a second monitor).
            settings.chatsDocked = data.chatsDocked;
            if (data.chatsDocked) { native({ type: 'window', action: 'hide', window: 'chats' }); show('workspace', { dock: true }); } else show('chats');
          }
          if (Number.isInteger(data.terminalFontSize) && data.terminalFontSize >= 10 && data.terminalFontSize <= 24) settings.terminalFontSize = data.terminalFontSize;
          if (['focus', 'original'].includes(data.terminalAppearance)) settings.terminalAppearance = data.terminalAppearance;
          // Ctrl + / Ctrl − size each window on its own (WebView2 zoom).
          if (data.uiZoom && typeof data.uiZoom === 'object') for (const key of ['workspace', 'chats', 'chat']) {
            const value = data.uiZoom[key];
            if (typeof value === 'number' && value >= 0.5 && value <= 2) settings.uiZoom = { ...settings.uiZoom, [key]: Math.round(value * 100) / 100 };
          }
          if (['medium', 'high'].includes(data.coordinatorEffort)) settings.coordinatorEffort = data.coordinatorEffort;
          if (['claude', 'codex'].includes(data.coordinatorAgent)) settings.coordinatorAgent = data.coordinatorAgent;
          // Tema: klasik tema ya da palet kimliği (hazır palet veya kullanıcının paleti; arayüz bilinmeyeni Uyum'a düşürür).
          if (typeof data.theme === 'string' && /^[a-z0-9-]{1,40}$/.test(data.theme)) settings.theme = data.theme;
          if (['muhur', 'firtina', 'safak'].includes(data.kurgu)) settings.kurgu = data.kurgu;
          if (['kart', 'akis'].includes(data.chatStyle)) settings.chatStyle = data.chatStyle;
          if (['terminal', 'gamer', 'mercan'].includes(data.appearance)) settings.appearance = data.appearance;
          if (['dark', 'light'].includes(data.colorScheme)) settings.colorScheme = data.colorScheme;
          if (typeof data.accentColor === 'string' && /^#[0-9a-f]{6}$/i.test(data.accentColor)) settings.accentColor = data.accentColor.toLowerCase();
          if (data.palettes !== undefined) settings.palettes = normalizePalettes(data.palettes);
          if (['tr', 'en'].includes(data.language)) locale.language = settings.language = data.language;
          if (['cedar', 'marin'].includes(data.voiceName)) settings.voiceName = data.voiceName;
          if (data.mcpAllow !== undefined) settings.mcpAllow = normalizeAllow(data.mcpAllow);
          if (data.roles !== undefined) settings.roles = data.roles === null ? DEFAULT_ROLES : normalizeRoles(data.roles);
          if (workTypes !== undefined) settings.workTypes = workTypes;
          await saveSettings(); broadcast('settings', { settings }); return json(response, 200, settings);
        }
        const modelsRoute = method === 'GET' && /^\/api\/models\/(claude|codex)$/.exec(url.pathname);
        if (modelsRoute) return json(response, 200, await gui.models({ agent: modelsRoute[1], cwd: repo }));
        // A new chat's branch and its separate copy (worktree) of a Git repository.
        if (method === 'GET' && url.pathname === '/api/branches') return json(response, 200, await branchesOf(path.resolve(url.searchParams.get('cwd') || repo)));
        if (method === 'POST' && url.pathname === '/api/sessions') {
          const { focus: show = true, scratch, worktree, ...options } = data;
          if (worktree && typeof worktree === 'object') options.cwd = (await addWorktree(path.resolve(String(options.cwd || repo)), { base: typeof worktree.base === 'string' ? worktree.base : null, name: typeof worktree.name === 'string' ? worktree.name : '' })).path;
          // A chat without a project: its folder is made on first use.
          if (scratch === true) { await mkdir(scratchDir, { recursive: true }); options.cwd = scratchDir; }
          const session = await createChat(options); if (show !== false) focus(session.id); return json(response, 201, session);
        }
        // Models a new visual chat could start on (the screenshot picker), before there is a chat to ask.
        if (method === 'GET' && url.pathname === '/api/gui-models') {
          const agent = url.searchParams.get('agent') === 'codex' ? 'codex' : 'claude';
          return json(response, 200, await gui.models({ agent, cwd: path.resolve(url.searchParams.get('cwd') || repo) }));
        }
        const guiRoute = /^\/api\/gui\/([\w-]+)(?:\/(send|permission|interrupt|rewind|settings|models|queue|task|side|fork|limit|recap|goal))?$/.exec(url.pathname);
        if (guiRoute) {
          const session = sessions.get(guiRoute[1]);
          if (session.view !== 'gui') throw new Error(say('This chat is a terminal chat.', 'Bu bir terminal sohbeti.'));
          if (method === 'GET' && !guiRoute[2]) return json(response, 200, await gui.state(session));
          if (method === 'POST' && guiRoute[2] === 'send') return json(response, 200, await gui.send(session, data.text));
          if (method === 'POST' && guiRoute[2] === 'permission') return json(response, 200, await gui.answer(session, data.requestId, data.decision, data));
          if (method === 'POST' && guiRoute[2] === 'queue') return json(response, 200, await gui.queueAction(session, data));
          if (method === 'POST' && guiRoute[2] === 'interrupt') return json(response, 200, await gui.interrupt(session, { by: { kind: 'user' } }));
          // Goal mode: Claude Code's /goal with the Workshop's turn limit (chat-goal.mjs); clear ends it.
          if (method === 'POST' && guiRoute[2] === 'goal') return json(response, 200, data.clear === true ? await gui.clearGoal(session) : await gui.setGoal(session, data));
          // `files`: Restore code (and the conversation with `conversation`); otherwise the conversation only.
          if (method === 'POST' && guiRoute[2] === 'rewind') return json(response, 200, data.files === true ? await gui.rewindFiles(session, { messageId: data.messageId, dryRun: data.dryRun === true, conversation: data.conversation === true }) : await gui.rewind(session, data));
          if (method === 'POST' && guiRoute[2] === 'settings') return json(response, 200, await gui.configure(session, data));
          if (method === 'GET' && guiRoute[2] === 'models') return json(response, 200, await gui.models(session));
          // The tasks pane: stop a background task, read a shell's output, send running work to the background.
          if (method === 'POST' && guiRoute[2] === 'task') return json(response, 200, await gui.task(session, data));
          // A side question (/btw): answered from the conversation, added to nothing.
          if (method === 'POST' && guiRoute[2] === 'recap') return json(response, 200, await gui.recap(session, { since: Number(data.since) || 0 }));
          if (method === 'POST' && guiRoute[2] === 'limit') return json(response, 200, await gui.limitAction(session, data));
          if (method === 'POST' && guiRoute[2] === 'side') return json(response, 200, await gui.sideQuestion(session, data));
          // Fork: a new chat goes on from a copy of this conversation (all of it, or up to one of the user's messages).
          if (method === 'POST' && guiRoute[2] === 'fork') {
            const plan = await gui.forkPlan(session, { messageId: typeof data.messageId === 'string' ? data.messageId : null });
            const made = await createChat({ agent: 'claude', view: 'gui', cwd: session.cwd, name: say(`${session.name} · fork`, `${session.name} · çatal`), model: session.model, guiEffort: session.guiEffort, permissionMode: session.permissionMode });
            const forked = sessions.get(made.id);
            Object.assign(forked, { forkOf: plan.forkOf, addDirs: session.addDirs || [] });
            await gui.seed(forked, plan.messages);
            sessions.changed(forked); await sessions.persist();
            focus(made.id);
            return json(response, 200, { id: made.id, draft: plan.draft });
          }
        }
        // A sub-agent's own conversation, read-only (Ultra Takip): its task, steps and report (helper-transcript.mjs).
        const helperRoute = method === 'GET' && /^\/api\/sessions\/([\w-]+)\/helpers\/([\w-]+)$/.exec(url.pathname);
        if (helperRoute) return json(response, 200, await helperTranscript(sessions.get(helperRoute[1]), helperRoute[2]));
        const changesRoute = /^\/api\/sessions\/([\w-]+)\/changes(?:\/(diff|blob|revert|restore|accept))?$/.exec(url.pathname);
        if (changesRoute) {
          const session = sessions.get(changesRoute[1]);
          const action = changesRoute[2];
          const turn = String((method === 'GET' ? url.searchParams.get('turn') : data.turn) || 'all');
          if (!/^(?:all|[a-f0-9]{6,40})$/.test(turn)) throw new Error(say('Unknown turn', 'Bilinmeyen tur'));
          const file = url.searchParams.get('path') || '';
          if (method === 'GET' && !action) return json(response, 200, await snapshots.changes(session, turn));
          if (method === 'GET' && action === 'diff') return json(response, 200, await snapshots.fileDiff(session, turn, file));
          if (method === 'GET' && action === 'blob') {
            const { type, buffer } = await snapshots.blob(session, turn, file, url.searchParams.get('side') === 'before' ? 'before' : 'after');
            response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
            return response.end(buffer);
          }
          if (method === 'POST' && action === 'accept') return json(response, 200, await snapshots.acceptFiles(session, data.paths, data.accepted !== false));
          if (method === 'POST' && (action === 'revert' || action === 'restore')) {
            const working = await snapshots.workingIn(session, [...sessions.items.values()]);
            if (working.length) throw Object.assign(new Error(say(`Wait until ${working.join(', ')} finishes: files may still change.`, `${working.join(', ')} bitene kadar bekleyin: dosyalar hâlâ değişebilir.`)), { status: 409 });
            return json(response, 200, action === 'revert' ? await snapshots.revertFiles(session, turn, data.paths, { force: data.force === true }) : await snapshots.restoreFiles(session, data.paths));
          }
        }
        const turnRoute = /^\/api\/sessions\/([\w-]+)\/turns(?:\/([a-f0-9]+)\/(undo|redo))?$/.exec(url.pathname);
        if (turnRoute) {
          const session = sessions.get(turnRoute[1]);
          if (method === 'GET' && !turnRoute[2]) return json(response, 200, { ...await snapshots.list(session), working: await snapshots.workingIn(session, [...sessions.items.values()]) });
          if (method === 'POST' && turnRoute[2]) {
            const working = await snapshots.workingIn(session, [...sessions.items.values()]);
            if (working.length && !data.dryRun) throw Object.assign(new Error(say(`Wait until ${working.join(', ')} finishes: files may still change.`, `${working.join(', ')} bitene kadar bekleyin: dosyalar hâlâ değişebilir.`)), { status: 409 });
            const result = turnRoute[3] === 'undo' ? await snapshots.undo(session, turnRoute[2], { dryRun: data.dryRun === true }) : await snapshots.redo(session, turnRoute[2]);
            return json(response, 200, { ...result, working });
          }
        }
        // The chat trash: History deletes several chats at once; deleted ones wait a week to be restored.
        // Deleting asks first: the files a chat left behind are listed, and only the ticked ones go to the Recycle Bin.
        if (method === 'POST' && url.pathname === '/api/chats/leftovers') {
          const items = await leftovers.list((Array.isArray(data.ids) ? data.ids : []).slice(0, 500));
          return json(response, 200, { items: items.map(({ files, stop, ...item }) => item) });
        }
        if (method === 'POST' && url.pathname === '/api/chats/delete') {
          const ids = (Array.isArray(data.ids) ? data.ids : []).slice(0, 500);
          const chosen = await leftovers.plan(ids, data.leftovers);
          const deleted = [], failed = [];
          for (const id of ids) await deleteChat(id).then(() => deleted.push(id), error => failed.push({ id, error: error.message }));
          return json(response, 200, { deleted, failed, leftovers: await leftovers.recycleItems(chosen.filter(item => item.chats.every(id => deleted.includes(id)))) });
        }
        if (method === 'GET' && url.pathname === '/api/chats/trash') return json(response, 200, { chats: sessions.trashList() });
        if (method === 'POST' && url.pathname === '/api/chats/trash/restore') return json(response, 200, await sessions.restoreTrash(Array.isArray(data.ids) ? data.ids : []));
        if (method === 'POST' && url.pathname === '/api/chats/trash/purge') {
          const chosen = data.all === true ? [] : await leftovers.plan(data.ids, data.leftovers);
          return json(response, 200, { ...await sessions.purge(data.all === true ? null : Array.isArray(data.ids) ? data.ids : []), leftovers: await leftovers.recycleItems(chosen) });
        }
        const sessionRoute = /^\/api\/sessions\/([\w-]+)(?:\/(\w+))?$/.exec(url.pathname);
        if (sessionRoute) {
          const [, id, action] = sessionRoute;
          if (method === 'GET' && action === 'screen') return json(response, 200, await sessions.read(id));
          if (method === 'GET' && action === 'mention') { const session = sessions.get(id); return json(response, 200, await mentionFiles([session.cwd, ...(session.addDirs || [])], url.searchParams.get('q') || '')); }
          // Paths in the agent's answers that exist become links (open, attach, show in Explorer).
          if (method === 'POST' && action === 'paths') { const session = sessions.get(id); return json(response, 200, { found: await resolvePaths([session.cwd, ...(session.addDirs || [])], data.paths) }); }
          if (method === 'POST' && action === 'focus') return json(response, 200, focus(id));
          // "@sohbet-adı …" in a chat's message box: the user's text goes to that chat, saying where it came from (chat-relay.mjs).
          if (method === 'POST' && action === 'relay') return json(response, 200, await relayFromUser(id, data));
          if (method === 'POST' && action === 'stop') return json(response, 200, await sessions.stop(id));
          if (method === 'GET' && action === 'live') return json(response, 200, await liveShot(id));
          if (method === 'POST' && action === 'unstick') return json(response, 200, await unstick(id, data.resume === true));
          if (method === 'POST' && action === 'resume') { const session = await sessions.resume(id, data.nativeId); focus(id); return json(response, 200, session); }
          if (method === 'POST' && action === 'attach') return json(response, 200, await attach(id, data.paths, false, data.notes));
          if (method === 'POST' && action === 'snap') return json(response, 200, await sendShot(id, data.paths, data.text, data.submit === true));
          // The composer takes what waits for its message box: the new paths, every file kept for it and a waiting request.
          if (method === 'POST' && action === 'attachments') { sessions.get(id); const paths = pendingAttachments.get(id) || []; pendingAttachments.delete(id); return json(response, 200, { paths, files: await composerFiles.files(id), text: composerFiles.takeText(id) }); }
          if (method === 'POST' && action === 'kept') { sessions.get(id); await composerFiles.change(id, data); return json(response, 200, { saved: true }); }
          if (method === 'POST' && action === 'delete') return json(response, 200, await deleteChat(id));
          if (method === 'POST' && action === 'clear') return json(response, 200, await sessions.clearScreen(id));
          if (method === 'POST' && action === 'reorder') return json(response, 200, await sessions.reorder(id, data.targetId, data.position));
          if (method === 'POST' && action === 'input') return json(response, 200, await sessions.input(id, data.text, { coordinator: data.paste !== false, submit: data.submit !== false, manual: data.manual === true }));
          // The Beyin mark is the user's choice in the chat menu; no chat can set it (conductor.mjs).
          if (method === 'PATCH' && !action && typeof data.conductor === 'boolean') return json(response, 200, await sessions.setConductor(id, data.conductor));
          // The user cuts or ties a chat's link to Beyin on Ultra Takip's line (beyin-notify.mjs linkedToBeyin).
          if (method === 'PATCH' && !action && typeof data.beyinLink === 'boolean') return json(response, 200, await sessions.setBeyinLink(id, data.beyinLink));
          if (method === 'PATCH' && !action && Array.isArray(data.labels)) return json(response, 200, sessions.setLabels(id, validChatLabels(data.labels, settings.chatTags)));
          if (method === 'PATCH' && !action && ('mark' in data || 'tag' in data) && typeof data.pinned !== 'boolean') {
            for (const value of [data.mark, data.tag]) if ((isCustomStatus(value) || isCustomFlag(value)) && !knownCustomMark(value, settings.chatTags)) throw new Error(say('Choose a valid chat mark.', 'Geçerli bir sohbet işareti seçin.'));
            // Approving a chat sent from an issue finishes the issue; "come back" puts it back to do.
            const before = sessions.get(id).mark || null;
            const chat = 'tag' in data ? sessions.tag(id, data.tag, data.enabled) : sessions.mark(id, data.mark, data.clearTags === true);
            if (chat.mark !== before) issues.chatMark(id, chat.mark, before);
            // A chat no issue was sent to still goes on the list, as done, so deleting it later loses no record.
            if (chat.mark === 'green' && before !== 'green') {
              const session = sessions.items.get(id);
              const projectId = await projectFor(session.cwd).catch(() => '');
              issues.approvedChat(session, { projectId, text: await answerOf(session).catch(() => '') });
            }
            return json(response, 200, chat);
          }
          if (method === 'PATCH' && !action) return json(response, 200, typeof data.archived === 'boolean' ? await sessions.archive(id, data.archived) : typeof data.pinned === 'boolean' ? sessions.pin(id, data.pinned) : 'mark' in data ? sessions.mark(id, data.mark) : 'tabColor' in data ? sessions.color(id, data.tabColor) : sessions.rename(id, data.name));
          if (method === 'DELETE' && !action) return json(response, 200, await closeChat(id));
        }
        if (method === 'POST' && url.pathname === '/api/chats/show') {
          // The separate Chats window hands over to the Workshop panel when chats are docked.
          if (settings.chatsDocked && data.from === 'chats') {
            native({ type: 'window', action: 'hide', window: 'chats' });
            // The first run after the installer stays on Connections and setup (seen once it opens there).
            if (!(await readiness.seen()).seen) { show('workspace', { route: '#/hazirlik' }); return json(response, 200, { docked: true }); }
          }
          const newChat = data.newChat && typeof data.newChat === 'object' ? { cwd: typeof data.newChat.cwd === 'string' ? data.newChat.cwd : undefined, attach: Array.isArray(data.newChat.attach) ? data.newChat.attach.filter(item => typeof item === 'string').slice(0, 20) : undefined, ...(typeof data.newChat.folder === 'string' && data.newChat.folder.length <= 80 ? { folder: data.newChat.folder } : {}) } : undefined;
          showChats(newChat ? { newChat } : {}); return json(response, 200, { docked: !!settings.chatsDocked });
        }
        if (method === 'POST' && url.pathname === '/api/chats/window') {
          const id = String(data.id || '');
          if (data.open !== false) return json(response, 200, await openChatWindow(id, data.atCursor === true));
          sessions.get(id); closeChatWindow(id); focus(id);
          return json(response, 200, { chatWindows: chatWindows() });
        }
        if (method === 'POST' && url.pathname === '/api/window') {
          if ((!['chats', 'workspace'].includes(data.window) && !CHAT_WINDOW.test(data.window)) || !['show', 'hide', 'minimize', 'pin', 'zoom', 'title'].includes(data.action)) throw new Error(say('Unknown window action', "Bilinmeyen pencere işlemi"));
          const value = data.action === 'zoom' ? Math.min(2, Math.max(0.5, Number(data.value) || 1)) : data.action === 'title' ? String(data.value || '').slice(0, 200) : !!data.value;
          native({ type: 'window', action: data.action, window: data.window, value }); return json(response, 200, { requested: true });
        }
        // The Chats window asks the Workshop to open a screen (e.g. a chat's work net).
        if (method === 'POST' && url.pathname === '/api/workspace/show') {
          const route = typeof data.route === 'string' ? data.route.slice(0, 500) : '';
          if (!route.startsWith('#/')) throw new Error(say('Unknown Workshop screen', 'Bilinmeyen Atölye ekranı'));
          show('workspace', { route }); return json(response, 200, { shown: true, route });
        }
        if (method === 'POST' && url.pathname === '/api/phone-screenshot') return json(response, 200, await phone.take({ serial: typeof data.serial === 'string' ? data.serial.slice(0, 120) : undefined }));
        if (method === 'GET' && url.pathname === '/api/phone') return json(response, 200, { ...await phone.status(), hotkey: phoneHotkeyState() });
        if (method === 'POST' && url.pathname === '/api/capture-region') return json(response, 200, await captureRegion({ window: data.window, hide: data.hide !== false }));
        if (method === 'GET' && url.pathname === '/api/screen-keys') return json(response, 200, { ...screenKeysState(), clipboardImage, lastChatId });
        if (method === 'POST' && url.pathname === '/api/clipboard-image') {
          // The image the user copied (e.g. with Win+Shift+S), saved to inbox like any screenshot.
          if (!screenKeys) throw new Error(say('Clipboard images are available in the Windows desktop app.', 'Panodaki görüntü yalnızca Windows masaüstü uygulamasında alınabilir.'));
          const temporary = path.join(os.tmpdir(), `atolye-pano-${process.pid}-${Date.now()}.png`);
          try { return json(response, 200, await attachments.save(await readFile(await screenKeys.saveClipboard(temporary)), 'Pano')); }
          finally { await rm(temporary, { force: true }).catch(() => {}); }
        }
        if (method === 'POST' && url.pathname === '/api/reveal') {
          const file = await realpath(path.resolve(data.path));
          native({ type: 'reveal', path: file }); return json(response, 200, { requested: true });
        }
        if (method === 'POST' && url.pathname === '/api/coordinator') return json(response, 200, await askMak(data));
        if (method === 'POST' && url.pathname === '/api/coordinator/prepare') { await coordinator.start(); return json(response, 200, { ready: true, model: coordinator.model }); }
        if (method === 'POST' && url.pathname === '/api/live/transcript') {
          if (typeof data.id !== 'string' || data.id.length > 200 || !Array.isArray(data.captions)) throw new Error(say('A voice session and captions are required.', "Bir ses oturumu ve altyazılar gerekli."));
          const captions = data.captions.slice(-50).filter(item => ['user', 'assistant'].includes(item.role) && typeof item.text === 'string').map(item => ({ role: item.role, text: item.text.slice(0, 1000), start: Number(item.start) || 0, end: Number(item.end) || 0 }));
          const transcript = { id: data.id, at: new Date().toISOString(), captions };
          voiceHistory = [...voiceHistory.filter(item => item.id !== data.id), transcript].slice(-12);
          const snapshot = voiceHistory;
          transcriptSave = transcriptSave.catch(() => {}).then(() => saveJson(transcriptPath, snapshot)); await transcriptSave;
          return json(response, 200, { saved: true });
        }
        if (method === 'POST' && url.pathname === '/api/live/release') {
          if (voiceOwner?.clientId === data.clientId) { voiceOwner = null; broadcast('voice-owner', { owner: null }); }
          return json(response, 200, { released: true });
        }
        if (method === 'POST' && url.pathname === '/api/live/session') {
          if (voiceOwner && voiceOwner.clientId !== data.clientId) throw new Error(say(`Voice is already active in the ${voiceOwner.surface} window`, `Ses zaten ${voiceOwner.surface === 'chats' ? 'Sohbetler' : 'Atölye'} penceresinde etkin`));
          if (typeof data.sdp !== 'string' || !data.sdp.trim() || typeof data.clientId !== 'string') throw new Error(say('A microphone connection is required', "Mikrofon bağlantısı gerekli"));
          const keys = parseEnv(await readFile(path.join(repo, '.env'), 'utf8').catch(() => ''));
          const key = keys.OPENAI_API_KEY || keys.OPENAI_KEY || process.env.OPENAI_API_KEY;
          if (!key) throw new Error(say('Add OPENAI_API_KEY to the repository .env, then press the voice button again.', "Deponun .env dosyasına OPENAI_API_KEY ekleyin, ardından ses düğmesine yeniden basın."));
          voiceOwner = { clientId: data.clientId, surface: data.surface === 'chats' ? 'chats' : 'workspace' };
          broadcast('voice-owner', { owner: voiceOwner });
          try {
            const result = await fetch('https://api.openai.com/v1/live/sessions', {
              method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000),
                body: JSON.stringify({ session: voiceSession(settings), transport: { type: 'webrtc', sdp: data.sdp } }),
            });
            const value = await result.json().catch(() => ({}));
            if (!result.ok) throw new Error(`OpenAI Live (${result.status}): ${value.error?.message || say('Session could not be started', 'Oturum başlatılamadı')}`);
            return json(response, 201, value);
          } catch (error) { voiceOwner = null; broadcast('voice-owner', { owner: null }); throw error; }
        }
        throw Object.assign(new Error(say('Endpoint not found', "Uç nokta bulunamadı")), { status: 404 });
      }
      if (!['GET', 'HEAD'].includes(request.method)) throw Object.assign(new Error('Not allowed'), { status: 405 });
      const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
      const { file, info } = await realFile(uiDir, relative);
      if (!info.isFile()) throw new Error('File not found');
      await serveFile(request, response, file, info, {
        'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data: ${files.origin}; img-src 'self' data: blob: http: https:; media-src 'self' blob: ${files.origin}; connect-src 'self' blob: ws://127.0.0.1:* ${files.origin}; frame-src ${files.origin} http://localhost:* http://127.0.0.1:* http://[::1]:* https://localhost:* https://127.0.0.1:* https://[::1]:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`,
      });
    } catch (error) { if (!response.headersSent) json(response, error.status || 400, { error: publicError(error) }); }
  });
  const origin = await listen(server);
  files.uiOrigin = origin;
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, origin);
    if (request.headers.host !== new URL(origin).host || request.headers.origin !== origin || url.pathname !== '/events') { socket.destroy(); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws));
  });
  wss.on('connection', ws => {
    ws.authenticated = false; ws.sessionIds = new Set();
    const authTimer = setTimeout(() => ws.close(1008, 'Authentication required'), 5000);
    ws.on('message', async raw => {
      try {
        const message = JSON.parse(raw.toString());
        if (!ws.authenticated) {
          if (message.type !== 'auth' || !equalSecret(message.token, token)) return ws.close(1008, 'Authentication failed');
          ws.authenticated = true; ws.clientId = message.clientId; ws.surface = message.surface; clients.add(ws); clearTimeout(authTimer);
          send(ws, 'connected', { sessions: sessions.list(), selectedId, coordinator: coordinator.state }); return;
        }
        if (message.type === 'subscribe') {
          // A window can show a few chats at once (side-by-side view); each pane subscribes to its own.
          ws.sessionIds.delete(message.id); ws.sessionIds.add(message.id);
          while (ws.sessionIds.size > 4) ws.sessionIds.delete(ws.sessionIds.values().next().value);
          const snapshot = await sessions.snapshot(message.id);
          if (ws.sessionIds.has(message.id)) send(ws, 'snapshot', snapshot);
        } else if (message.type === 'unsubscribe') ws.sessionIds.delete(message.id); else if (message.type === 'input') sessions.input(message.id, message.data);
        else if (message.type === 'resize') sessions.resize(message.id, message.cols, message.rows);
        // A chat picked in one window is the picked chat in the others too (the Work net, the left bar, the Chats window).
        else if (message.type === 'selected') { sessions.get(message.id); const changed = selectedId !== message.id; selectedId = message.id; settings.selectedId = selectedId; scheduleSettings(); if (changed) for (const other of clients) if (other !== ws) send(other, 'selection', { selectedId }); }
        // Terminal panes subscribe to their chat; visual chats have no terminal stream, so being shown is enough.
        // Ultra Takip's small panel shows the result itself, whichever way the chat runs.
        else if (message.type === 'seen' && (ws.surface === 'chats' || ws.surface === 'chat' || message.docked === true) && (ws.sessionIds.has(message.id) || sessions.items.get(message.id)?.view === 'gui' || message.ultra === true) && (selectedId === message.id || message.split === true)) sessions.seen(message.id, message.completionVersion);
        else if (message.type === 'workspace-route') { workspaceRoute = String(message.route || '').slice(0, 500); settings.workspaceRoute = workspaceRoute; scheduleSettings(); }
        else if (message.type === 'chat-focus' && sessions.items.has(message.id)) lastChatId = message.id;
        else if (message.type === 'ping') send(ws, 'pong', {});
      } catch (error) { send(ws, 'service-error', { error: publicError(error) }); }
    });
    ws.on('close', () => { clearTimeout(authTimer); clients.delete(ws); if (voiceOwner?.clientId === ws.clientId) { voiceOwner = null; broadcast('voice-owner', { owner: null }); } });
    ws.on('error', () => {});
  });
  let watcher;
  try { watcher = watch(path.join(repo, 'workspace', 'workspace.json'), () => broadcast('workspace-changed', {})); watcher.on('error', () => {}); } catch { /* Registry may be created after first setup. */ }
  // Messages left for chats across a restart (.atolye-durum/resume-after-restart.json, written before the
  // Workshop is rebuilt): each listed visual chat gets its message once the service is up, so work the
  // restart stopped carries on. The file goes first, so a crash during sending never repeats them.
  const resumeFile = path.join(stateDir, 'resume-after-restart.json');
  const resumeChats = async delivered => {
    const notes = await readJson(resumeFile, null);
    if (closing || !Array.isArray(notes)) return;
    await rm(resumeFile, { force: true });
    for (const note of notes) {
      const session = sessions.items.get(note?.sessionId);
      if (closing || !session || delivered.has(session.id) || session.view !== 'gui' || typeof note.text !== 'string' || !note.text.trim()) continue;
      try { if (!session.open) await sessions.resume(session.id); await gui.send(session, note.text.trim()); }
      catch (error) { process.stderr.write(`Resume note for ${session.name}: ${error.message}
`); }
    }
  };
  const restoreChats = async () => {
    const report = error => sessions.emit('service-error', error);
    const restored = sessions.restore().catch(report);
    const delivered = await restartChats.deliver(async (session, message) => {
      if (session.view === 'gui') return (await gui.send(session, message, { resumeInterrupted: true })).sent === true;
      const lastInputAt = session.lastInputAt;
      await restored;
      await terminalSettled(session);
      if (closing || settings.resumeInterruptedChats === false || !session.open || session.archived || !session.process || !session.nativeId || session.activity !== 'idle' || session.lastInputAt !== lastInputAt) return false;
      return sessions.input(session.id, message, { coordinator: true, submit: true, manual: true }).delivered === true;
    }, () => closing).catch(error => { report(error); return new Set(); });
    await resumeChats(delivered);
  };
  const restoreTimer = restoreSessions ? setTimeout(() => void restoreChats().catch(error => sessions.emit('service-error', error)), 100) : null;
  const leftoverTitlesTimer = restoreSessions ? setTimeout(() => void sessions.retitleLeftovers().catch(() => {}), 8000) : null;
  // Once: the chats open as tabs when work nets arrived get a net each, so the screen starts with them.
  const netsTimer = restoreSessions && !settings.netsMigrated ? setTimeout(async () => {
    for (const session of sessions.items.values()) {
      if (closing || !session.open || session.netId || session.agent === 'shell') continue;
      if (!session.firstPrompt) await sessions.recoverPrompt(session);
      await ownNet(session).catch(() => {});
    }
    if (!closing) { settings.netsMigrated = true; scheduleSettings(); }
  }, 2500) : null;
  return {
    origin, contentOrigin: files.origin, token, sessions, browser, coordinator, muslimo, journal, bitenler, quick, workspace, projects, files, radar, builds, assets, perf,
    urls: { workspace: `${origin}/?desktop=1&surface=workspace&token=${token}`, chats: `${origin}/?desktop=1&surface=chats&token=${token}` },
      nativeMessage: event => {
        // A clicked toast's link (toast.mjs), handed over by the shell: open its Workshop screen, or the chat it came from.
        if (event?.type === 'open-link') {
          const target = linkTarget(event.link);
          if (target?.route) show('workspace', { route: target.route });
          else if (target?.chat && sessions.active().some(item => item.id === target.chat)) focus(target.chat);
          return;
        }
        // Closing a chat's own window puts the chat back in the Workshop; the chat goes on.
        if (event?.type === 'chat-window-closed') { setChatWindows(chatWindows().filter(id => id !== event.id)); return; }
        nativeSettings.receive(event);
        browser.receive(event);
      },
      restoreChatWindows() {
        const kept = chatWindows().filter(id => sessions.items.get(id)?.open);
        if (kept.length !== chatWindows().length) setChatWindows(kept);
        for (const id of kept) showChatWindow(id);
      },
      async close() {
        emoji.close(); // Safe to repeat.
        plans.close();
        assetWatch.close();
        if (closing) return; closing = true;
        if (restoreSessions) await restartChats.capture().catch(error => sessions.emit('service-error', error));
        radar.close(); defter.close(); prototypes.close(); mockups.close(); screenshots.close(); issues.close(); issueQueue.close(); perf.close(); learning.close(); journal.close(); bitenler.close(); workReports.close(); clearInterval(handoffSweep); const screensClosed = screens.close(); await builds.close(); mcp.close(); nativeSettings.close(); screenKeys?.stop(); await files.writes.catch(() => {});
      watcher?.close(); clearTimeout(sweepTimer); clearTimeout(restoreTimer); clearTimeout(leftoverTitlesTimer); clearTimeout(netsTimer); coordinator.close(); clearTimeout(settingsTimer); await saveSettings(); await transcriptSave; await quick.saves; await workspace.writes.catch(() => {}); await chatLayouts.writes.catch(() => {});
      for (const ws of wss.clients) ws.terminate();
      wss.close(); await sessions.close(); await screensClosed;
      browser.close();
      server.closeAllConnections(); contentServer.closeAllConnections();
      await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => contentServer.close(resolve))]);
    },
  };
}
