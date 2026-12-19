import { ROLE_META, DEBATE_PHASES, createGame, validatePersonaCard, resolveNight, advanceDebate, resolveVote, resolveTieBreak, applyRatings, submitFarewell, getAliveSeats, getRoleForViewer } from './game-engine.js';
import { translate } from './translations.js';

const $ = (selector) => document.querySelector(selector);
const app = { locale: 'zh', seats: 8, humanSeats: 1, state: null, humanId: 'human-1', activeHumanId: 'human-1', providers: [], provider: null, seatProviders: {}, privateFacts: {}, pendingHumanTexts: {}, speechDrafts: {}, pendingVotes: {}, pendingNight: {}, pendingFarewellText: '', pendingFarewellScheduled: null, errorPhase: null, busy: false, token: 0, usedBotLines: new Set() };
const caps = { chat:800, chat_followup:800 };
const profiles = [
  ['赵星野 / Zhao Xingye',34,'Aquarius','ENTP','纪录片导演 / Documentary director','拍下第一次相互怀疑的瞬间。 / Capture the first moment of doubt.','用问题代替判断。 / Ask before judging.'],
  ['沈弥 / Shen Mi',27,'Virgo','ISTJ','钟表修复师 / Clock restorer','找出谁动过午夜的钟。 / Find who changed the midnight clock.','按顺序列证据。 / Present evidence in sequence.'],
  ['周屿 / Zhou Yu',41,'Libra','INFP','海洋气象员 / Marine meteorologist','带每个人平安离开。 / Bring everyone home safely.','语气温和，留心细节。 / Be gentle and attentive.'],
  ['许知意 / Xu Zhiyi',23,'Gemini','INTP','自由记者 / Journalist','写下未经修改的版本。 / Record the unedited account.','短句追问，随时修正。 / Ask short questions and revise.'],
  ['顾闻 / Gu Wen',38,'Scorpio','ENTJ','法院书记员 / Court clerk','留下可靠的证据链。 / Establish a reliable chain of evidence.','先讲结论再补论据。 / Lead with the claim, then evidence.'],
  ['黎曼 / Li Man',31,'Pisces','ENFJ','夜校教师 / Night school teacher','确认是否还有愿意听的人。 / Find someone willing to listen.','先承接情绪，再梳理事实。 / Acknowledge feelings, then facts.'],
  ['程冬 / Cheng Dong',26,'Capricorn','ISTP','电台值班员 / Radio operator','查明断电时发生了什么。 / Discover what happened during the blackout.','不抢话，围绕观察。 / Wait, then describe observations.']
];
const tr = (key, vars = {}) => Object.entries(vars).reduce((text, [name, value]) => text.replaceAll('{' + name + '}', String(value)), translate(app.locale, key));
function errorCode(error) {
  const name = String(error?.name || '').toLowerCase();
  return name === 'aborterror' || name === 'timeouterror' ? name : String(error?.code || error?.message || name).trim().toLowerCase();
}
function errorText(error, fallback = 'errorGeneric') {
  const code = errorCode(error);
  if (code === 'aborterror' || code === 'timeouterror' || code === 'provider_timeout') return tr('providerTimeout');
  if (error?.name === 'SyntaxError' || ['invalid_provider_response', 'invalid_upstream_response', 'empty_reply', 'empty_upstream_response'].includes(code)) return tr('providerInvalidResponse');
  if (['offline_mode', 'provider_unavailable', 'upstream_rejected', 'provider_error', 'upstream_error'].includes(code)) return tr('providerCallFailed');
  if (error?.userMessage) return String(error.userMessage);
  return tr(fallback);
}
function reportError(error, fallback = 'errorGeneric') {
  console.error('[Midnight-ai]', error);
  toast(errorText(error, fallback));
}
let lastProviderFallbackCode = ''; let lastProviderFallbackAt = 0;
function notifyProviderFallback(error) {
  const code = errorCode(error);
  if (code === 'offline_mode') return;
  const now = Date.now();
  if (code === lastProviderFallbackCode && now - lastProviderFallbackAt < 5000) return;
  lastProviderFallbackCode = code; lastProviderFallbackAt = now;
  toast(errorText(error, 'providerCallFailed'));
}
function recoverFromError(error, fallback = 'errorGeneric') {
  app.busy = false;
  if (app.state?.status === 'in_progress') app.errorPhase = app.state.phase;
  try { reportError(error, fallback); } catch (reportingError) { console.error('[Midnight-ai] error reporter failed', reportingError); }
  try { if (app.state) render(); } catch (renderError) { console.error('[Midnight-ai] recovery render failed', renderError); }
}
function safeHandler(handler, fallback = 'errorGeneric') {
  return (...args) => {
    try {
      const result = handler(...args);
      if (result && typeof result.then === 'function') result.catch((error) => recoverFromError(error, fallback));
      return result;
    } catch (error) {
      recoverFromError(error, fallback);
      return undefined;
    }
  };
}
const alive = () => getAliveSeats(app.state);
const humanSeats = () => app.state ? app.state.seats.filter((seat) => seat.controller === 'human') : [];
const humanAliveSeats = () => humanSeats().filter((seat) => seat.alive);
const humanAlive = () => humanAliveSeats().length > 0;
const activeHuman = () => humanSeats().find((seat) => seat.id === app.activeHumanId) || humanAliveSeats()[0] || null;
const role = (seatId = app.activeHumanId) => app.state?.roles[seatId];
const roleName = (name) => ROLE_META[name]?.[app.locale] || name;
const phaseName = (phase) => tr(({night:'nightLabel',chat:'chatLabel',chat_followup:'chatFollowupLabel',voting:'votingLabel',tie_break:'tieLabel',farewell:'farewellLabel',finished:'winTitle'})[phase] || 'nightLabel');
const promptKey = (phase) => ({chat:'chatPrompt',chat_followup:'chatFollowupPrompt'})[phase];
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = String(text); return node; }
let lastToastText = ''; let lastToastAt = 0;
function toast(text) {
  const message = String(text || '').trim();
  if (!message) return;
  const now = Date.now();
  if (message === lastToastText && now - lastToastAt < 1600) return;
  lastToastText = message; lastToastAt = now;
  const region = $('#toastRegion'); if (!region) return;
  const node = element('div','toast',message); region.append(node);
  setTimeout(() => { try { node.remove(); } catch (error) { console.error('[Midnight-ai] toast cleanup failed', error); } },4200);
}
let loadingTimer = null;
function setLoading(step, status, progress) { const overlay = $('#gameLoadingOverlay'); if (!overlay) return; overlay.hidden = false; overlay.classList.remove('is-complete'); const statusNode = $('#loadingStatus'); if (statusNode && status) statusNode.textContent = status; const bar = $('#loadingProgressBar'); if (bar) bar.style.width = progress + '%'; const percent = $('#loadingPercent'); if (percent) percent.textContent = progress + '%'; if (bar) bar.parentElement?.setAttribute('aria-valuenow', String(progress)); document.querySelectorAll('[data-loading-step]').forEach((node) => { const index = Number(node.dataset.loadingStep); node.classList.toggle('is-active', index === step); node.classList.toggle('is-complete', index < step); }); }
function beginLoading() { clearInterval(loadingTimer); setLoading(0, tr('loadingPreparing'), 8); const stages = [[1, 'loadingCards', 27], [2, 'loadingRoles', 49], [3, 'loadingModerator', 71], [4, 'loadingDawn', 90]]; let index = 0; loadingTimer = setInterval(() => { try { if (index >= stages.length) return; const [step, key, progress] = stages[index++]; setLoading(step, tr(key), progress); } catch (error) { clearInterval(loadingTimer); recoverFromError(error); } }, 360); }
function finishLoading() { clearInterval(loadingTimer); loadingTimer = null; setLoading(5, tr('loadingDawn'), 100); const overlay = $('#gameLoadingOverlay'); if (!overlay) return; overlay.classList.add('is-complete'); setTimeout(() => { try { overlay.hidden = true; overlay.classList.remove('is-complete'); } catch (error) { recoverFromError(error); } }, 520); }
function pulsePhase() { const stage = $('.game-stage'); if (!stage) return; stage.classList.remove('phase-shift'); void stage.offsetWidth; stage.classList.add('phase-shift'); setTimeout(() => { try { stage.classList.remove('phase-shift'); } catch (error) { console.error('[Midnight-ai] phase cleanup failed', error); } }, 760); }
function sampleCard(profile,index) { return {schema_version:1,locale:'bilingual',name:profile[0] + (index >= profiles.length ? ' ' + (index + 1) : ''),age:profile[1],zodiac:profile[2],mbti:profile[3],occupation:profile[4],background:app.locale === 'zh' ? '每晚 11:47，镇上的灯都会闪一下。' : 'At 11:47 each night, the town lights flicker.',motive:profile[5],values:['evidence','loyalty'],voice:profile[6]}; }
function cardFromForm(form) { const data = Object.fromEntries(new FormData(form).entries()); return {schema_version:1,locale:'bilingual',name:String(data.name || '').trim(),age:Number(data.age),zodiac:String(data.zodiac || '').trim(),mbti:String(data.mbti || '').trim().toUpperCase(),occupation:String(data.occupation || '').trim(),background:String(data.background || '').trim(),motive:String(data.motive || '').trim(),values:['evidence','loyalty'],voice:String(data.voice || '').trim()}; }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>\"']/g, (character) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[character])); }
function cardFields(index, card = null) {
  const source = card || {name:index === 1 ? '林雾 / Lin Wu' : '', age:index === 1 ? 29 : 25 + index, zodiac:'scorpio', mbti:'INTJ', occupation:index === 1 ? '夜班档案管理员 / Night archivist' : '', background:index === 1 ? '习惯记录每次停电前后的细节。 / Keeps notes on what happens before and after every blackout.' : '', motive:index === 1 ? '找出是谁改写了城镇的历史。 / Find who rewrote the town’s history.' : '', voice:index === 1 ? '先复述事实，再提出一个尖锐问题。 / Restate facts, then ask one pointed question.' : ''};
  return '<div class="card-grid"><div class="card-field"><label>' + tr('name') + '</label><input class="card-input" name="name" maxlength="32" required value="' + escapeHtml(source.name) + '"></div><div class="card-field"><label>' + tr('age') + '</label><input class="card-input" name="age" type="number" min="0" max="120" required value="' + escapeHtml(source.age) + '"></div><div class="card-field"><label>' + tr('zodiac') + '</label><select class="card-input" name="zodiac"><option value="scorpio" ' + (source.zodiac === 'scorpio' ? 'selected' : '') + '>天蝎座 / Scorpio</option><option value="aries" ' + (source.zodiac === 'aries' ? 'selected' : '') + '>白羊座 / Aries</option><option value="taurus" ' + (source.zodiac === 'taurus' ? 'selected' : '') + '>金牛座 / Taurus</option><option value="gemini" ' + (source.zodiac === 'gemini' ? 'selected' : '') + '>双子座 / Gemini</option><option value="cancer" ' + (source.zodiac === 'cancer' ? 'selected' : '') + '>巨蟹座 / Cancer</option><option value="leo" ' + (source.zodiac === 'leo' ? 'selected' : '') + '>狮子座 / Leo</option><option value="virgo" ' + (source.zodiac === 'virgo' ? 'selected' : '') + '>处女座 / Virgo</option><option value="libra" ' + (source.zodiac === 'libra' ? 'selected' : '') + '>天秤座 / Libra</option><option value="sagittarius" ' + (source.zodiac === 'sagittarius' ? 'selected' : '') + '>射手座 / Sagittarius</option><option value="capricorn" ' + (source.zodiac === 'capricorn' ? 'selected' : '') + '>摩羯座 / Capricorn</option><option value="aquarius" ' + (source.zodiac === 'aquarius' ? 'selected' : '') + '>水瓶座 / Aquarius</option><option value="pisces" ' + (source.zodiac === 'pisces' ? 'selected' : '') + '>双鱼座 / Pisces</option></select></div><div class="card-field"><label>' + tr('mbti') + '</label><input class="card-input" name="mbti" maxlength="16" required value="' + escapeHtml(source.mbti) + '"></div><div class="card-field wide"><label>' + tr('occupation') + '</label><input class="card-input" name="occupation" maxlength="60" required value="' + escapeHtml(source.occupation) + '"></div><div class="card-field wide"><label>' + tr('background') + '</label><textarea class="card-input" name="background" maxlength="500">' + escapeHtml(source.background) + '</textarea></div><div class="card-field wide"><label>' + tr('motive') + '</label><input class="card-input" name="motive" maxlength="240" required value="' + escapeHtml(source.motive) + '"></div><div class="card-field wide"><label>' + tr('voice') + '</label><input class="card-input" name="voice" maxlength="240" required value="' + escapeHtml(source.voice) + '"></div></div>';
}

function lang(locale) {
  app.locale = locale; document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'; document.title = locale === 'zh' ? 'Midnight-ai · 最后两席' : 'Midnight-ai · Last Two Standing';
  document.querySelectorAll('[data-i18n]').forEach((node) => { node.textContent = tr(node.dataset.i18n); });
  document.querySelectorAll('[data-step]').forEach((button) => { button.setAttribute('aria-label', tr(Number(button.dataset.step) < 0 ? 'decreaseSeats' : 'increaseSeats')); });
  document.querySelectorAll('[data-human-step]').forEach((button) => { button.setAttribute('aria-label', tr(Number(button.dataset.humanStep) < 0 ? 'decreaseHumanSeats' : 'increaseHumanSeats')); });
  $('.lang-current').textContent = locale === 'zh' ? '中' : 'EN'; $('.lang-other').textContent = locale === 'zh' ? 'EN' : '中';
  $('#languageToggle').setAttribute('aria-label',locale === 'zh' ? 'Switch to English' : '切换至中文');
  window.MidnightGuide?.renderGuide?.(locale);
  if (!app.state) fillAiSeats();
  if (app.state) render();
}
async function generate(kind,context,locale = app.locale) {
  if (!app.provider) throw new Error('offline_mode');
  return generateForProvider(app.provider,kind,context,locale);
}
async function generateForProvider(provider,kind,context,locale = app.locale) {
  if (!provider || provider.id === 'offline') throw new Error('offline_mode');
  let response;
  try { response = await fetch('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({providerId:provider.id,model:provider.model,kind,locale,context}),signal:AbortSignal.timeout(25000)}); }
  catch (error) { if (['aborterror','timeouterror','provider_timeout'].includes(errorCode(error))) throw error; throw new Error('provider_unavailable'); }
  if (!response.ok) { const error = new Error(response.status === 504 ? 'provider_timeout' : response.status >= 500 ? 'provider_unavailable' : 'upstream_rejected'); error.code = error.message; throw error; }
  let payload;
  try { payload = await response.json(); } catch { throw new Error('invalid_provider_response'); }
  if (!payload || typeof payload.text !== 'string' || !payload.text.trim()) throw new Error('empty_reply');
  return payload.text.trim();
}
function parseJson(text) { const first = text.indexOf('{'), last = text.lastIndexOf('}'); return JSON.parse(first >= 0 && last > first ? text.slice(first,last + 1) : text); }
function publicContext(extra = {}) {
  return {round:app.state.round,phase:app.state.phase,players:app.state.seats.map(({id,card,alive}) => ({id,card,alive})),publicEvents:app.state.feed.filter((item) => item.type !== 'notice').slice(-15).map(({type,seatId,text,event,phase,round}) => ({type,seatId,text,event,phase,round})),...extra};
}
async function moderator(fallback) { if (!app.provider) return tr(fallback); try { return (await generate('moderator',publicContext())).slice(0,700); } catch (error) { notifyProviderFallback(error); return tr(fallback); } }
function selectedProvider() { const option = $('#providerSelect').selectedOptions[0]; const provider = app.providers.find((item) => item.id === option.value); return provider ? {...provider,model:option.dataset.model} : null; }
function providerForSeat(seat) {
  if (seat?.controller !== 'ai') return null;
  const provider = app.seatProviders[seat.id] || (seat.provider && seat.provider !== 'offline' ? {id:seat.provider,model:seat.model} : null);
  return provider?.id === 'offline' ? null : provider;
}
async function generateForSeat(seat,kind,context) { const provider = providerForSeat(seat); if (!provider) throw new Error('offline_mode'); return generateForProvider(provider,kind,context); }
async function start() {
  if ($('#startGameButton').disabled) return;
  const forms = [...document.querySelectorAll('#humanCardForms form')]; if (forms.some((form) => !form.reportValidity())) return;
  const humanCards = forms.map((form) => ({id:form.dataset.seatId,card:cardFromForm(form)})); const invalid = humanCards.find(({card}) => !validatePersonaCard(card).valid); if (invalid) return toast(tr('invalidSpeech')); $('#startGameButton').disabled = true; beginLoading();
  try {
    const seats = humanCards.map(({id,card}) => ({id,card,controller:'human',provider:'local',model:'player'})); const aiCount = app.seats - app.humanSeats; for (let i = 0; i < aiCount; i += 1) seats.push({id:'bot-' + (i + 1),card:sampleCard(profiles[i % profiles.length],i),controller:'ai',provider:'offline',model:'simulated'});
    const aiRole = $('#aiRole').value, target = $('#aiRoleTarget').value, assignments = {};
    if (aiRole !== 'random') { if (target === 'random') throw new Error(tr('roleSelectError')); assignments[target] = aiRole; }
    const options = {seats,humanSeatId:'human-1',humanSeatIds:humanCards.map(({id}) => id),rolePreference:$('#humanRole').value,roleAssignments:assignments,seed:'midnight-' + Date.now() + '-' + Math.random()};
    createGame(options); // Validate role quotas before making model requests.
    app.seatProviders = {}; document.querySelectorAll('.ai-provider-select').forEach((select) => { const option = select.selectedOptions[0]; app.seatProviders[select.closest('.ai-seat-config').dataset.seatId] = option ? {id:option.value,model:option.dataset.model || 'simulated'} : null; }); app.provider = selectedProvider();
    const configuredProviders = Object.values(app.seatProviders).filter((provider) => provider && provider.id !== 'offline');
    if (configuredProviders.length) {
      $('#providerStatus').textContent = tr('startingGame');
      const results = await Promise.all(seats.filter((seat) => seat.controller === 'ai').map(async (seat) => {
        const provider = app.seatProviders[seat.id]; if (!provider || provider.id === 'offline') return true; seat.provider = provider.id; seat.model = provider.model; try { const draft = parseJson(await generateForProvider(provider,'persona',{task:'Submit your own fictional public persona using this common schema.',schema:seat.card})); if (!validatePersonaCard(draft).valid) return false; seat.card = {...draft,schema_version:1,locale:'bilingual'}; seat.provider = provider.id; seat.model = provider.model; return true; } catch { return false; }
      }));
      if (results.some((ok) => !ok)) toast(tr('providerSetupFailed'));
    }
    app.state = createGame({...options,seats}); app.humanId = 'human-1'; app.activeHumanId = app.humanId; app.token += 1; app.privateFacts = {}; app.pendingHumanTexts = {}; app.speechDrafts = {}; app.pendingVotes = {}; app.pendingNight = {}; app.pendingFarewellText = ''; app.pendingFarewellScheduled = null; app.errorPhase = null; app.usedBotLines = new Set(); app.busy = false; $('#lobbyView').hidden = true; $('#gameView').hidden = false;
    app.state.feed.push({type:'notice',seatId:app.humanId,text:tr('yourIdentity') + ' · ' + roleName(role()),round:1}); render(); finishLoading(); schedule(night,520);
  } catch (error) { clearInterval(loadingTimer); const overlay = $('#gameLoadingOverlay'); if (overlay) overlay.hidden = true; reportError(error, 'roleSelectError'); } finally { $('#startGameButton').disabled = false; }
}
function schedule(callback,delay = 180) {
  const token = app.token;
  setTimeout(() => {
    if (token !== app.token || app.state?.status !== 'in_progress') return;
    Promise.resolve().then(callback).catch((error) => recoverFromError(error));
  },delay);
}
function humanActorsForNight() { return humanAliveSeats().filter((seat) => ['wolf','seer','guardian'].includes(app.state.roles[seat.id])); }
function resetHumanTurn(kind) {
  if (kind === 'speech') { app.pendingHumanTexts = {}; app.speechDrafts = {}; }
  if (kind === 'vote') app.pendingVotes = {};
  if (kind === 'night') app.pendingNight = {};
  const actors = kind === 'night' ? humanActorsForNight() : humanAliveSeats();
  app.activeHumanId = actors[0]?.id || app.humanId;
}
function nextPendingHuman(kind, pending) {
  const actors = kind === 'night' ? humanActorsForNight() : humanAliveSeats();
  return actors.find((seat) => pending[seat.id] === undefined) || null;
}
function advanceHumanTurn(kind, pending) {
  const next = nextPendingHuman(kind, pending);
  if (next) { app.activeHumanId = next.id; return true; }
  return false;
}
function render() {
  if (!app.state) return; $('#aliveCount').textContent = alive().length; $('#totalCount').textContent = app.state.seats.length;
  if (app.errorPhase && app.errorPhase !== app.state.phase) app.errorPhase = null;
  $('#phaseLabel').textContent = phaseName(app.state.phase); $('#roundLabel').textContent = (app.locale === 'zh' ? '第 ' : 'ROUND ') + String(app.state.round).padStart(2,'0') + (app.locale === 'zh' ? ' 轮' : '');
  $('#phaseIcon').textContent = app.state.phase === 'night' ? '☾' : '◷'; $('#stageTag').textContent = app.state.phase.toUpperCase().replaceAll('_',' ') + ' · ' + String(app.state.round).padStart(2,'0');
  renderPlayers(); renderRole(); renderFeed(); renderDock(); renderBrief(); pulsePhase();
}
function renderPlayers() {
  const list = $('#playerList'); list.replaceChildren();
  app.state.seats.forEach((seat,index) => {
    const button = element('button','player-row' + (seat.alive ? '' : ' dead')); button.type = 'button';
    const token = element('span','player-token ' + (seat.controller === 'human' ? 'human' : 'bot') + (getRoleForViewer(app.state,seat.id,app.activeHumanId) === 'wolf' ? ' wolf' : ''),seat.controller === 'human' ? 'H' : String(index).padStart(2,'0'));
    const info = element('span','player-info'); info.append(element('span','player-name',seat.card.name),element('span','player-sub',seat.controller === 'human' ? (seat.id === app.activeHumanId ? tr('turnFor',{name:tr('you')}) : tr('human')) : seat.provider === 'offline' ? 'AI · SIMULATED' : seat.provider.toUpperCase() + ' · ' + seat.model));
    button.append(token,info,element('span','player-state',seat.alive ? String(app.state.scores[seat.id] || 0) : '×')); button.onclick = safeHandler(() => persona(seat.id)); list.append(button);
  });
}
function renderRole() { const node = $('#roleCard'); node.replaceChildren(); const seat = activeHuman(); if (!seat) return; node.append(element('div','role-top',tr('yourIdentity') + ' · ' + seat.card.name),element('div','role-title',roleName(role(seat.id))),element('div','role-desc',tr(role(seat.id) + 'Desc'))); }
function systemText(item) { return item.text || (item.event === 'night_safe' ? tr('noElimination') : item.event === 'night_death' ? tr('nightDeath',{name:app.state.seats.find((seat) => seat.id === item.seatId)?.card.name || '?'}) : ''); }
function renderFeed() {
  const box = $('#timeline'); box.replaceChildren(); let lastPhase = null;
  for (const item of app.state.feed) {
    if (item.type === 'system') { const row = element('article','event-row is-system'); row.append(element('div','event-bubble',systemText(item))); box.append(row); continue; }
    const seat = app.state.seats.find((entry) => entry.id === item.seatId); if (!seat) continue;
    if ((item.type === 'speech' || item.type === 'farewell') && item.phase !== lastPhase) { box.append(element('div','phase-divider',phaseName(item.phase || 'farewell') + ' · ' + String(item.round).padStart(2,'0'))); lastPhase = item.phase; }
    const eventClass = item.event === 'night_death' || item.type === 'player_eliminated' ? ' is-elimination' : '';
    const row = element('article','event-row' + (seat.controller === 'human' ? ' is-human' : '') + eventClass); row.style.setProperty('--event-index', String(box.children.length));
    row.append(element('div','event-avatar' + (getRoleForViewer(app.state,seat.id,app.activeHumanId) === 'wolf' ? ' wolf' : ''),seat.controller === 'human' ? 'L' : String(app.state.seats.indexOf(seat)).padStart(2,'0')));
    const content = element('div','event-content'), heading = element('div','event-heading');
    heading.append(element('span','event-name',item.type === 'notice' ? tr('yourIdentity') : seat.card.name),element('span','event-meta',item.type === 'notice' ? 'PRIVATE' : phaseName(item.phase || 'farewell') + ' · ' + (seat.controller === 'human' ? 'HUMAN' : item.source === 'model' ? seat.provider.toUpperCase() + ' · ' + seat.model : 'AI · SIMULATED')));
    content.append(heading,element('div','event-bubble',item.text)); row.append(content); box.append(row);
  }
  box.scrollTop = box.scrollHeight;
}
function renderBrief() { const node = $('#caseFile'); node.replaceChildren(); node.append(element('div','case-date','ROUND ' + app.state.round + ' / PUBLIC RECORD')); app.state.feed.filter((item) => item.type === 'system').slice(-3).reverse().forEach((item) => node.append(element('p','case-text',systemText(item)))); }
function system(text) { app.state.feed.push({type:'system',text,round:app.state.round}); render(); }
async function choose(seat,skipWolves = false,action = 'attack') {
  if (!seat) return null;
  let options = alive().filter((item) => item.id !== seat.id); if (skipWolves) options = options.filter((item) => app.state.roles[item.id] !== 'wolf');
  if (action === 'guard') options = options.filter((item) => item.id !== app.state.lastGuardTargetByGuardian?.[seat.id]);
  if (!options.length) return null;
  if (providerForSeat(seat)) {
    try {
      const raw = await generateForSeat(seat,'decision',publicContext({participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],wolfAllies:app.state.roles[seat.id] === 'wolf' ? alive().filter((item) => app.state.roles[item.id] === 'wolf').map((item) => item.id) : []},privateFacts:app.privateFacts[seat.id] || null,action,allowedTargets:options.map((item) => ({id:item.id,card:item.card}))}));
      const choice = parseJson(raw).targetSeatId;
      if (options.some((item) => item.id === choice)) return choice;
    } catch (error) { notifyProviderFallback(error); }
  }
  return options[(app.state.round * 7 + app.state.seats.indexOf(seat) * 3) % options.length].id;
}
function night() { if (app.state.phase !== 'night') return; system(phaseName('night')); const actor = humanActorsForNight()[0]; if (actor) { app.activeHumanId = actor.id; render(); return renderNight(); } schedule(() => resolveNightAction()); }
function nightActionTargetIds(currentRole, actorId) {
  const lastGuardTarget = currentRole === 'guardian' ? app.state.lastGuardTargetByGuardian?.[actorId] : null;
  return alive().filter((seat) => seat.id !== actorId && (currentRole !== 'wolf' || app.state.roles[seat.id] !== 'wolf') && seat.id !== lastGuardTarget).map((seat) => seat.id);
}
function renderNight() {
  const dock = $('#actionDock'), actor = nextPendingHuman('night', app.pendingNight), currentRole = actor ? role(actor.id) : null; if (!actor || !currentRole) return resolveNightAction(); app.activeHumanId = actor.id; dock.replaceChildren(); dock.append(element('p','vote-instruction',tr('turnFor',{name:actor.card.name}) + ' · ' + tr(({wolf:'wolfPrompt',seer:'seerPrompt',guardian:'guardPrompt'})[currentRole])));
  const row = element('div','role-action-row'), select = element('select'); select.setAttribute('aria-label',tr('submitAction')); nightActionTargetIds(currentRole, actor.id).forEach((id) => { const seat = app.state.seats.find((item) => item.id === id); const option = element('option',null,seat.card.name); option.value = id; select.append(option); });
  const button = element('button',null,tr('submitAction')); button.onclick = safeHandler(() => { app.pendingNight[actor.id] = select.value; if (advanceHumanTurn('night', app.pendingNight)) { render(); renderNight(); } else return resolveNightAction(); }); row.append(select,button); dock.append(row);
}
async function resolveNightAction() {
  if (!app.state || app.state.phase !== 'night' || app.busy) return;
  app.busy = true; renderDock(); const token = app.token;
  try {
    const wolfSeats = alive().filter((seat) => app.state.roles[seat.id] === 'wolf');
    const attackChoices = await Promise.all(wolfSeats.map((seat) => app.pendingNight[seat.id] || choose(seat,true,'attack')));
    const counts = new Map(); attackChoices.filter(Boolean).forEach((id) => counts.set(id,(counts.get(id) || 0) + 1));
    const top = Math.max(0,...counts.values()); const leaders = [...counts].filter(([,count]) => count === top).map(([id]) => id); const attack = leaders.length === 1 ? leaders[0] : null;
    const guardian = alive().find((seat) => app.state.roles[seat.id] === 'guardian'); const protection = guardian ? (app.pendingNight[guardian.id] || await choose(guardian,false,'guard')) : null;
    const seer = alive().find((seat) => app.state.roles[seat.id] === 'seer'); const inspected = seer ? (app.pendingNight[seer.id] || await choose(seer,false,'inspect')) : null;
    if (token !== app.token || app.state.phase !== 'night') return;
    app.state = resolveNight(app.state,{attackSeatId:attack,guardSeatId:protection,guardianSeatId:guardian?.id || null});
    if (seer && inspected) {
      app.privateFacts[seer.id] = {inspected,isWolf:app.state.roles[inspected] === 'wolf'};
      if (seer.controller === 'human') toast(tr(app.state.roles[inspected] === 'wolf' ? 'seerResultWolf' : 'seerResultTown',{name:app.state.seats.find((seat) => seat.id === inspected).card.name}));
    }
    app.errorPhase = null;
    render();
    if (app.state.status === 'finished') { winner(); return; }
    system(await moderator('morning'));
    resetHumanTurn('speech');
    if (!humanAlive()) schedule(debate); else render();
  } catch (error) {
    app.errorPhase = app.state?.phase || 'night';
    reportError(error);
  } finally {
    app.busy = false;
    if (app.state?.status === 'in_progress') render();
  }
}
function botLine(phase,index,seat,history = []) {
  const last = history.at(-1);
  const previous = [...history].reverse().find((item) => item.name && item.name !== last?.name);
  const localField = (value) => { const parts = value.split('/'); return (app.locale === 'en' && parts.length > 1 ? parts.slice(1).join('/') : parts[0]).trim(); };
  const name = localField(seat.card.name);
  const occupation = localField(seat.card.occupation);
  const motive = localField(seat.card.motive).replace(/[。.!！]+$/u, '');
  const publicEvents = app.state.feed.filter((item) => item.type === 'system' && item.event).map(systemText).filter(Boolean);
  const event = (publicEvents.at(-1) || (app.locale === 'zh' ? '本轮尚无新的公开事件' : 'no new public event this round')).slice(0, 80);
  const eventHint = app.locale === 'zh' ? '公开记录「' + event + '」' : 'the public record “' + event + '”';
  const anchor = last?.name || (app.locale === 'zh' ? '全体' : 'the room');
  const comparison = previous?.name && previous.name !== anchor ? previous.name : (app.locale === 'zh' ? '上一条记录' : 'the previous record');
  const windowLabel = phase === 'chat_followup' ? (app.locale === 'zh' ? '追问窗口' : 'the follow-up window') : (app.locale === 'zh' ? '第一窗口' : 'the first window');
  const zh = [
    name + ' 把证据拆成两层：先看「' + anchor + '」说了什么，再看' + eventHint + '是否支持它。作为' + occupation + '，我只接受别人能复核的顺序。',
    '我想把一个具体问题交给「' + anchor + '」：你说的判断对应哪一段记录？如果找不到时间点，这仍然只是线索，不足以成为投票理由。',
    '这轮我先修正自己的表达：' + (previous ? '「' + previous.name + '」的补充让我重新看待' : '新的公开记录让我重新看待') + '「' + anchor + '」。我愿意把修改原因留在群里。',
    '“像不像真人”不能替代证据。对我更有用的是' + eventHint + '，以及「' + anchor + '」和「' + comparison + '」之间是否存在可解释的差异。',
    '我暂时不抢结论，只留下三个可核对点：谁先发言、谁改变了说法、谁没有回应问题。' + windowLabel + '结束前，请「' + anchor + '」补上缺口。',
    '如果现在必须投票，我会先把票放在「' + anchor + '」身上，因为' + eventHint + '和他的说法还没有对齐；出现新事实，我会公开改票。',
    '我的动机是' + motive + '，但动机本身不能证明阵营。请大家把注意力放回行动、时间线和投票，而不是说话风格。',
    '我听见「' + anchor + '」的结论了，不过它和「' + comparison + '」的版本不能同时成立。请两位先回应同一条记录，再让群里判断。'
  ];
  const en = [
    name + ' is separating the evidence: first what “' + anchor + '” said, then whether ' + eventHint + ' supports it. As a ' + occupation + ', I trust an order other players can check.',
    'I have one concrete question for “' + anchor + '”: which public record supports that read? Without a time point, it is a clue, not a voting reason.',
    'I am revising my read in public. ' + (previous ? '“' + previous.name + '” added context' : 'The latest record added context') + ', so I am looking at “' + anchor + '” differently now.',
    '“Seems human” is not evidence. I care more about ' + eventHint + ' and the gap between “' + anchor + '” and “' + comparison + '”.',
    'I am leaving three checks on the table: who spoke first, who changed their story, and who dodged a question. Before ' + windowLabel + ' closes, “' + anchor + '” should fill the gap.',
    'If I had to vote now, I would place it on “' + anchor + '” because ' + eventHint + ' still conflicts with that account. I will change it in public if a new fact appears.',
    'My motive is “' + motive + '”, but a motive does not prove a faction. Track actions, timing, and votes instead of speaking style.',
    'I heard “' + anchor + '”, but it cannot sit beside “' + comparison + '” without an explanation. Answer the same record first, then let the room judge.'
  ];
  const styles = app.locale === 'zh' ? zh : en;
  const start = (app.state.round * 5 + index + phase.length) % styles.length;
  let text = '';
  for (let offset = 0; offset < styles.length; offset += 1) {
    const candidate = styles[(start + offset) % styles.length];
    if (!app.usedBotLines.has(candidate)) { text = candidate; break; }
  }
  if (!text) {
    const naturalVariants = app.locale === 'zh'
      ? ['我先把这条放进时间线，等下一条公开信息再更新判断。', '这条记录我会和刚才的发言一起核对，再决定是否改票。', '我暂时保留判断，先听完群里对同一事件的回应。']
      : ['I am placing this in the timeline and will update my read when the next public fact arrives.', 'I will check this record against the earlier messages before deciding whether to change my vote.', 'I am holding the read for now and want the room to answer the same event first.'];
    const variantStart = (app.state.round + index + app.state.seats.indexOf(seat)) % naturalVariants.length;
    for (let offset = 0; offset < naturalVariants.length; offset += 1) {
      const candidate = naturalVariants[(variantStart + offset) % naturalVariants.length];
      if (!app.usedBotLines.has(candidate)) { text = candidate; break; }
    }
  }
  if (!text) {
    const earlier = styles[start];
    app.usedBotLines.delete(earlier);
    text = earlier;
  }
  app.usedBotLines.add(text);
  return text.slice(0, caps[phase]);
}
async function botSpeech(phase,index,seat,history) {
  const fallback = () => ({seatId:seat.id,text:botLine(phase,index,seat,history),source:'simulation'});
  if (!providerForSeat(seat)) return fallback();
  try {
    const text = await generateForSeat(seat,'speech',publicContext({participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],wolfAllies:app.state.roles[seat.id] === 'wolf' ? alive().filter((item) => app.state.roles[item.id] === 'wolf').map((item) => item.id) : [],privateFacts:app.privateFacts[seat.id] || null},conversation:history.slice(-10),characterLimit:caps[phase],prompt:tr(promptKey(phase)) + ' Do not repeat another participant. Reply to at least one named participant or public event.'}));
    const clean = text.slice(0,caps[phase]);
    if (history.some((item) => item.text === clean)) return fallback();
    return {seatId:seat.id,text:clean,source:'model'};
  } catch (error) { notifyProviderFallback(error); return fallback(); }
}
async function debate() {
  if (app.busy || !DEBATE_PHASES.includes(app.state.phase)) return; app.busy = true; const token = app.token, phase = app.state.phase; renderDock();
  try {
    const humanSpeeches = {...app.pendingHumanTexts};
    const history = app.state.feed.filter((item) => item.type === 'speech' || item.type === 'farewell').slice(-10).map((item) => ({name:app.state.seats.find((seat) => seat.id === item.seatId)?.card.name || item.seatId,seatId:item.seatId,text:item.text}));
    Object.entries(humanSpeeches).forEach(([seatId,text]) => history.push({name:app.state.seats.find((seat) => seat.id === seatId)?.card.name || seatId,seatId,text}));
    const speeches = [];
    let index = 0;
    for (const seat of alive().filter((item) => item.controller === 'ai')) { const speech = await botSpeech(phase,index++,seat,history); speeches.push(speech); history.push({name:seat.card.name,seatId:seat.id,text:speech.text}); }
    if (token !== app.token || phase !== app.state.phase) return;
    app.state = advanceDebate(app.state,{humanSpeeches,botSpeeches:speeches}); resetHumanTurn('speech');
    if (app.state.phase === 'voting') system(await moderator('voteTally'));
  } catch (error) { app.errorPhase = app.state?.phase; reportError(error); } finally { app.busy = false; render(); }
  if (!app.errorPhase && !humanAlive()) schedule(() => DEBATE_PHASES.includes(app.state.phase) ? debate() : vote());
}
function renderDock() {
  const dock = $('#actionDock'), phase = app.state.phase; dock.replaceChildren();
  if (phase === 'finished') return;
  if (app.busy) { dock.append(element('p','vote-instruction',tr('aiTurn'))); return; }
  if (app.errorPhase === phase) {
    dock.append(element('p','vote-instruction',tr('retryTurnHint')));
    const retry = element('button','submit-vote',tr('retryTurn'));
    retry.onclick = safeHandler(() => { app.errorPhase = null; dock.replaceChildren(); return continueCurrentTurn(); });
    dock.append(retry);
    return;
  }
  if (phase === 'night') { if (humanActorsForNight().length) renderNight(); return; }
  if (phase === 'farewell') return renderFarewell();
  if (!humanAlive()) { dock.append(element('p','vote-instruction',tr('spectator'))); return; }
  if (phase === 'voting' || phase === 'tie_break') return renderVote();
  if (!DEBATE_PHASES.includes(phase)) return;
  const actor = nextPendingHuman('speech',app.pendingHumanTexts); if (!actor) return debate(); app.activeHumanId = actor.id;
  const header = element('div','dock-head'); header.append(element('span','dock-phase',phaseName(phase)),element('span','dock-limit',tr('turnFor',{name:actor.card.name}) + ' · ' + caps[phase])); dock.append(header);
  const form = element('form','speech-form'), input = element('textarea','speech-input'), button = element('button','send-button','↗'); input.maxLength = caps[phase]; input.placeholder = tr('speechPrompt'); input.value = app.speechDrafts[actor.id] || ''; input.oninput = () => { app.speechDrafts[actor.id] = input.value; }; input.setAttribute('aria-label',tr('speechPrompt')); input.required = true; button.type = 'submit'; button.setAttribute('aria-label',tr('sendSpeech')); form.append(input,button);
  form.onsubmit = safeHandler((event) => { event.preventDefault(); const text = input.value.trim(); if (!text || text.length > caps[phase]) return toast(tr('invalidSpeech')); app.pendingHumanTexts[actor.id] = text; if (advanceHumanTurn('speech',app.pendingHumanTexts)) renderDock(); else return debate(); }); dock.append(form);
}
function continueCurrentTurn() {
  if (!app.state || app.busy) return;
  if (app.state.phase === 'night') return renderNight();
  if (app.state.phase === 'farewell') return renderFarewell();
  if (app.state.phase === 'voting' || app.state.phase === 'tie_break') return renderVote();
  if (DEBATE_PHASES.includes(app.state.phase)) {
    if (nextPendingHuman('speech', app.pendingHumanTexts)) return renderDock();
    return debate();
  }
}

function farewellText(seat, history = []) {
  const name = seat.card.name.split('/')[0].trim();
  const last = history.at(-1)?.name;
  const options = app.locale === 'zh'
    ? [name + ' 留下最后一句：我不要求你们相信我，只希望你们把昨夜的记录再看一遍。', name + ' 说：我会退出，但这条时间线还没有闭合。' + (last ? ' 请回应「' + last + '」留下的疑点。' : ''), name + ' 的退场感言：别把表达方式当成证据，去核对行动和投票。']
    : [name + ' leaves one last note: you do not have to trust me, but reread last night’s record.', name + ' says: I am leaving, but this timeline is still open.' + (last ? ' Answer the gap “' + last + '” left behind.' : ''), name + '’s farewell: do not treat style as evidence; check actions and votes.'];
  const base = options[(app.state.round + app.state.seats.indexOf(seat)) % options.length];
  return base;
}

async function submitEliminatedFarewell() {
  if (!app.state || app.state.phase !== 'farewell' || app.busy) return;
  const targetId = app.state.pendingFarewell?.seatId;
  const seat = app.state.seats.find((item) => item.id === targetId);
  if (!seat) return toast(tr('errorGeneric'));
  if (seat.controller === 'human' && (!String(app.pendingFarewellText || '').trim() || String(app.pendingFarewellText).trim().length > 500)) {
    app.pendingFarewellText = '';
    renderDock();
    toast(tr('invalidFarewell'));
    return;
  }
  app.busy = true; renderDock();
  const history = app.state.feed.filter((item) => item.type === 'speech').slice(-5).map((item) => ({name:app.state.seats.find((entry) => entry.id === item.seatId)?.card.name,text:item.text}));
  let result;
  let source = seat.controller === 'human' ? 'human' : 'simulation';
  if (seat.controller === 'human') {
    result = String(app.pendingFarewellText).trim();
  } else {
    try {
      const text = await generateForSeat(seat,'farewell',publicContext({participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],privateFacts:app.privateFacts[seat.id] || null},conversation:history,prompt:tr('farewellPrompt'),characterLimit:500}));
      result = text.slice(0,500);
      source = 'model';
    } catch (error) { notifyProviderFallback(error); result = farewellText(seat,history); }
  }
  try {
    app.state = submitFarewell(app.state,{seatId:seat.id,text:result,source});
    app.pendingFarewellText = ''; app.pendingFarewellScheduled = null; app.pendingNight = {};
    render();
    if (app.state.status === 'finished') return winner();
    schedule(night,420);
  } catch (error) { app.errorPhase = app.state?.phase; reportError(error); }
  finally { app.busy = false; render(); }
}

function renderFarewell() {
  const dock = $('#actionDock'), targetId = app.state.pendingFarewell?.seatId, seat = app.state.seats.find((item) => item.id === targetId);
  if (!seat) return toast(tr('errorGeneric'));
  if (seat.controller !== 'human') {
    dock.append(element('p','vote-instruction',tr('farewellAiWaiting')));
    if (app.pendingFarewellScheduled !== targetId) {
      app.pendingFarewellScheduled = targetId;
      return schedule(() => { app.pendingFarewellScheduled = null; return submitEliminatedFarewell(); },260);
    }
    return;
  }
  dock.append(element('p','vote-instruction',tr('farewellPrompt')));
  const form = element('form','speech-form'), input = element('textarea','speech-input'), button = element('button','send-button','↗'); input.maxLength = 500; input.placeholder = tr('farewellPrompt'); input.value = app.pendingFarewellText; input.oninput = () => { app.pendingFarewellText = input.value; }; input.setAttribute('aria-label',tr('farewellPrompt')); input.required = true; button.type = 'submit'; button.setAttribute('aria-label',tr('sendFarewell')); form.append(input,button);
  form.onsubmit = safeHandler((event) => { event.preventDefault(); const text = input.value.trim(); if (!text || text.length > 500) return toast(tr('invalidFarewell')); app.pendingFarewellText = text; return submitEliminatedFarewell(); });
  dock.append(form);
}
function renderVote() {
  const dock = $('#actionDock'), isTie = app.state.phase === 'tie_break', actor = nextPendingHuman('vote',app.pendingVotes); if (!actor) return vote(); app.activeHumanId = actor.id; dock.append(element('p','vote-instruction',tr('turnFor',{name:actor.card.name}) + ' · ' + tr(isTie ? 'tiePrompt' : 'votePrompt'))); const grid = element('div','vote-grid');
  alive().filter((seat) => seat.id !== actor.id && (!isTie || app.state.tiedSeatIds.includes(seat.id))).forEach((seat) => { const label = element('label','vote-choice'), radio = element('input'); radio.type = 'radio'; radio.name = 'target'; radio.value = seat.id; label.append(radio,element('span',null,seat.card.name)); grid.append(label); });
  const button = element('button','submit-vote',tr('submitVote')); button.disabled = true; grid.onchange = safeHandler(() => { button.disabled = false; }); button.onclick = safeHandler(() => { const target = grid.querySelector(':checked')?.value; if (!target) return toast(tr('invalidVote')); app.pendingVotes[actor.id] = target; if (advanceHumanTurn('vote',app.pendingVotes)) renderDock(); else return vote(); }); dock.append(grid,button);
}
async function vote() {
  if (!['voting','tie_break'].includes(app.state.phase) || app.busy) return;
  const tied = app.state.phase === 'tie_break', targets = tied ? [...app.state.tiedSeatIds] : alive().map((seat) => seat.id), phase = app.state.phase, token = app.token, voters = alive(); app.busy = true; renderDock();
  const votes = {...app.pendingVotes};
  try { await Promise.all(voters.filter((seat) => !votes[seat.id]).map(async (seat) => {
    const eligible = targets.filter((id) => id !== seat.id);
    let choice;
    if (seat.controller === 'ai' && providerForSeat(seat)) {
      try {
        const answer = parseJson(await generateForSeat(seat,'decision',publicContext({action:tied ? 'tie_break_vote' : 'vote',participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],wolfAllies:app.state.roles[seat.id] === 'wolf' ? alive().filter((item) => app.state.roles[item.id] === 'wolf').map((item) => item.id) : [],privateFacts:app.privateFacts[seat.id] || null},allowedTargets:eligible.map((id) => ({id,card:app.state.seats.find((item) => item.id === id).card}))})));
        if (eligible.includes(answer.targetSeatId)) choice = answer.targetSeatId;
      } catch (error) { notifyProviderFallback(error); }
    }
    if (!choice && eligible.length) choice = eligible[(app.state.round * 11 + app.state.seats.indexOf(seat) * 7) % eligible.length];
    if (choice) votes[seat.id] = choice;
  })); } catch (error) { return recoverFromError(error); }
  if (token !== app.token || app.state.phase !== phase) { app.busy = false; return; }
  try {
    const votingState = structuredClone(app.state);
    for (const voterId of Object.keys(votes)) { votingState.roundActivity[voterId] = votingState.roundActivity[voterId] || {}; votingState.roundActivity[voterId].vote = true; }
    const ratedState = !tied ? applyRatings(votingState,{}) : votingState;
    app.state = tied ? resolveTieBreak(ratedState,votes) : resolveVote(ratedState,votes);
    if (!tied) system(tr('scoreNotice'));
  } catch (error) { return recoverFromError(error); }
  app.pendingVotes = {}; app.busy = false;
  $('#actionDock')?.classList.add('is-vote-reveal'); setTimeout(safeHandler(() => $('#actionDock')?.classList.remove('is-vote-reveal')), 820);
  render(); if (app.state.status === 'finished') return winner();
  if (app.state.phase === 'tie_break') { system(tr('tiePrompt')); resetHumanTurn('vote'); if (!humanAlive()) schedule(() => vote()); else render(); return; }
  const event = app.state.events.findLast((item) => item.type === 'player_eliminated'); system(tr('voteResult',{name:app.state.seats.find((seat) => seat.id === event.seatId)?.card.name || '?'})); render();
}
function persona(id) {
  const seat = app.state.seats.find((item) => item.id === id); if (!seat) return;
  $('#dialogAvatar').textContent = seat.controller === 'human' ? 'L' : 'AI'; $('#personaDialogTitle').textContent = seat.card.name; $('#personaMeta').textContent = seat.card.age + ' · ' + seat.card.zodiac + ' · ' + seat.card.mbti;
  $('#personaOccupation').textContent = seat.card.occupation; $('#personaBackground').textContent = seat.card.background; $('#personaMotive').textContent = seat.card.motive; $('#personaVoice').textContent = seat.card.voice;
  $('#personaController').textContent = (seat.controller === 'human' ? 'HUMAN' : seat.provider === 'offline' ? 'AI · SIMULATED' : seat.provider.toUpperCase() + ' · ' + seat.model) + ' · SCORE ' + (app.state.scores[seat.id] || 0) + ' · ' + tr('proofScore') + ' ' + (app.state.proofScores?.[seat.id] || 0); $('#personaDialog').showModal();
}
function winner() {
  if ($('.winner-overlay')) return; app.busy = false; render(); const overlay = element('section','winner-overlay'); overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-label',tr('winTitle')); const card = element('div','winner-card');
  card.append(element('div','winner-mark','✳'),element('p','winner-kicker',tr('winKicker')),element('h1','winner-title',tr('winTitle')),element('p','winner-subtitle',tr('winSubtitle')));
  const names = element('div','winner-names'); app.state.winners.forEach((id) => names.append(element('span','winner-name',app.state.seats.find((seat) => seat.id === id).card.name))); card.append(names);
  const actions = element('div','winner-actions'), reveal = element('button','secondary-button',tr('revealRoles')), again = element('button','secondary-button',tr('playAgain')); reveal.id = 'revealRoles'; again.id = 'playAgain';
  reveal.onclick = safeHandler(() => { let list = card.querySelector('.role-reveal-list'); if (!list) { list = element('div','role-reveal-list'); app.state.seats.forEach((seat) => list.append(element('p',null,seat.card.name + ' — ' + roleName(app.state.roles[seat.id])))); card.append(list); } });
  again.onclick = safeHandler(() => { overlay.remove(); app.token += 1; app.state = null; app.errorPhase = null; app.pendingFarewellScheduled = null; $('#gameView').hidden = true; $('#lobbyView').hidden = false; $('#roomSettings').hidden = false; lang(app.locale); });
  actions.append(reveal,again); card.append(actions); overlay.append(card); document.body.append(overlay); again.focus();
}
async function discover() {
  try { const response = await fetch('/api/providers', { signal: AbortSignal.timeout(10000) }); if (!response.ok) return; const payload = await response.json(); const list = (Array.isArray(payload) ? payload : payload?.providers)?.filter((provider) => provider && typeof provider.id === 'string' && provider.id !== 'offline' && typeof provider.name === 'string' && Array.isArray(provider.models) && provider.models.every((model) => typeof model === 'string' && model.trim())); if (!list?.length || app.state) return; app.providers = list;
    const select = $('#providerSelect'); select.replaceChildren(); const offline = element('option',null,tr('offlineModeShort')); offline.value = 'offline'; select.append(offline);
    list.forEach((provider) => { for (const model of provider.models || []) { const option = element('option',null,provider.name + ' · ' + model); option.value = provider.id; option.dataset.model = model; select.append(option); } });
    const firstProvider = list.find((provider) => (provider.models || []).length);
    if (firstProvider) { select.value = firstProvider.id; app.provider = selectedProvider(); }
    $('#providerStatus').textContent = firstProvider ? tr('providerReady',{name:firstProvider.name + ' · ' + firstProvider.models[0]}) : tr('offlineMode'); fillAiSeats();
  } catch { /* The offline demo can run without any configured provider. */ }
}
function providerChoices(selected = null, model = null) {
  const options = [{id:'offline',name:tr('offlineModeShort'),models:['simulated']}];
  for (const provider of app.providers) options.push({id:provider.id,name:provider.name,models:provider.models || []});
  const defaultProvider = app.providers.find((provider) => (provider.models || []).length);
  const selectedId = selected || defaultProvider?.id || 'offline';
  const selectedModel = model || defaultProvider?.models?.[0] || 'simulated';
  return options.map((provider) => provider.models.map((candidate) => '<option value="' + escapeHtml(provider.id) + '" data-model="' + escapeHtml(candidate) + '" ' + (provider.id === selectedId && candidate === selectedModel ? 'selected' : '') + '>' + escapeHtml(provider.name + ' · ' + candidate) + '</option>').join('')).join('');
}
function renderLobbySeats() {
  const humans = $('#humanCardForms'); if (humans) { const primary = $('#personaForm'); if (primary && primary.parentElement !== humans) humans.append(primary); if (primary) { primary.dataset.seatId = 'human-1'; const heading = primary.querySelector('.card-editor-heading strong'); if (heading) heading.textContent = tr('humanSeat',{index:1}); } humans.querySelectorAll('.seat-card-editor').forEach((node) => node.remove()); for (let index = 2; index <= app.humanSeats; index += 1) { const form = document.createElement('form'); form.className = 'card-editor seat-card-editor'; form.dataset.seatId = 'human-' + index; form.id = 'personaForm-' + index; form.innerHTML = '<div class="card-editor-heading"><strong>' + tr('humanSeat',{index}) + '</strong><span>PLAYER SUBMITTED</span></div>' + cardFields(index) + '<p class="card-hint">' + tr('personaHint') + '</p>'; humans.append(form); } }
  const ai = $('#aiSeatConfigs'); if (ai) { ai.replaceChildren(); for (let index = 1; index <= app.seats - app.humanSeats; index += 1) { const row = element('div','ai-seat-config'); row.dataset.seatId = 'bot-' + index; const label = element('label','ai-seat-label',tr('aiSeat',{index})); const select = document.createElement('select'); select.className = 'card-input ai-provider-select'; select.name = 'provider'; select.innerHTML = providerChoices(); row.append(label,select); ai.append(row); } }
  const target = $('#aiRoleTarget'); if (target) { target.replaceChildren(); const random = element('option',null,tr('randomRole')); random.value = 'random'; target.append(random); for (let index = 1; index <= app.seats - app.humanSeats; index += 1) { const option = element('option',null,tr('bot') + ' ' + String(index).padStart(2,'0')); option.value = 'bot-' + index; target.append(option); } }
}
function fillAiSeats() { renderLobbySeats(); }
function init() {
  $('#languageToggle').onclick = safeHandler(() => lang(app.locale === 'zh' ? 'en' : 'zh')); $('#createRoomButton').onclick = safeHandler(() => { $('#roomSettings').hidden = false; $('#personaForm').scrollIntoView({behavior:'smooth',block:'nearest'}); }); $('#cancelRoomButton').onclick = safeHandler(() => { $('#roomSettings').hidden = true; }); $('#startGameButton').onclick = safeHandler(start);
  $('#closeTutorial').onclick = safeHandler(() => $('#tutorialDialog').close()); $('#closeTutorialButton').onclick = safeHandler(() => $('#tutorialDialog').close());
  document.querySelectorAll('[data-step]').forEach((button) => { button.onclick = safeHandler(() => { app.seats = Math.max(5,Math.min(12,app.seats + Number(button.dataset.step))); $('#opponentCountValue').textContent = app.seats; app.humanSeats = Math.min(app.humanSeats,app.seats - 4); for (const selectId of ['humanRole','aiRole']) { const select = $('#' + selectId), option = select.querySelector('option[value="guardian"]'); option.hidden = app.seats <= 6; if (option.hidden && select.value === 'guardian') select.value = 'random'; } fillAiSeats(); }); });
  document.querySelectorAll('[data-human-step]').forEach((button) => { button.onclick = safeHandler(() => { app.humanSeats = Math.max(1,Math.min(app.seats - 4,app.humanSeats + Number(button.dataset.humanStep))); $('#humanSeatCountValue').textContent = app.humanSeats; fillAiSeats(); }); });
  $('#providerSelect').onchange = safeHandler(() => { app.provider = selectedProvider(); $('#providerStatus').textContent = app.provider ? tr('providerReady',{name:app.provider.name + ' · ' + app.provider.model}) : tr('offlineMode'); });
  $('#closePersona').onclick = safeHandler(() => $('#personaDialog').close()); $('#personaDialog').onclick = safeHandler((event) => { if (event.target === $('#personaDialog')) $('#personaDialog').close(); });
  $('.sound-toggle').remove(); fillAiSeats(); lang('zh'); discover();
}
let lastGlobalError = ''; let lastGlobalErrorAt = 0;
function reportGlobalError(error) {
  const signature = String(error?.stack || error?.message || error || 'unknown'); const now = Date.now();
  if (signature === lastGlobalError && now - lastGlobalErrorAt < 1500) return;
  lastGlobalError = signature; lastGlobalErrorAt = now; recoverFromError(error);
}
window.addEventListener('error', (event) => {
  try { event.preventDefault(); reportGlobalError(event.error || new Error(event.message || 'window_error')); }
  catch (error) { console.error('[Midnight-ai] global error handler failed', error); }
});
window.addEventListener('unhandledrejection', (event) => {
  try { event.preventDefault(); reportGlobalError(event.reason || new Error('unhandled_rejection')); }
  catch (error) { console.error('[Midnight-ai] rejection handler failed', error); }
});
try { init(); } catch (error) { reportGlobalError(error); }
