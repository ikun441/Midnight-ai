import { ROLE_META, DEBATE_PHASES, createGame, validatePersonaCard, resolveNight, advanceDebate, resolveVote, resolveTieBreak, applyRatings, getAliveSeats, getRoleForViewer } from './game-engine.js';
import { translate } from './translations.js';

const $ = (selector) => document.querySelector(selector);
const app = { locale: 'zh', seats: 7, state: null, humanId: 'human', providers: [], provider: null, privateFacts: {}, busy: false, token: 0 };
const caps = { opening:800, cross:500, rebuttal1:500, rebuttal2:500, closing:300 };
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
const alive = () => getAliveSeats(app.state);
const humanAlive = () => alive().some((seat) => seat.id === app.humanId);
const role = () => app.state.roles[app.humanId];
const roleName = (name) => ROLE_META[name]?.[app.locale] || name;
const phaseName = (phase) => tr(({night:'nightLabel',opening:'openingLabel',cross:'crossLabel',rebuttal1:'rebuttal1Label',rebuttal2:'rebuttal2Label',closing:'closingLabel',voting:'votingLabel',tie_break:'tieLabel',finished:'winTitle'})[phase] || 'nightLabel');
const promptKey = (phase) => ({opening:'phasePrompt',cross:'crossPrompt',rebuttal1:'rebuttalPrompt',rebuttal2:'rebuttalPrompt',closing:'closingPrompt'})[phase];
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = String(text); return node; }
function toast(text) { const node = element('div','toast',text); $('#toastRegion').append(node); setTimeout(() => node.remove(),4200); }
function sampleCard(profile,index) { return {schema_version:1,locale:'bilingual',name:profile[0] + (index >= profiles.length ? ' ' + (index + 1) : ''),age:profile[1],zodiac:profile[2],mbti:profile[3],occupation:profile[4],background:app.locale === 'zh' ? '每晚 11:47，镇上的灯都会闪一下。' : 'At 11:47 each night, the town lights flicker.',motive:profile[5],values:['evidence','loyalty'],voice:profile[6]}; }
function ownCard() { const data = Object.fromEntries(new FormData($('#personaForm')).entries()); return {schema_version:1,locale:'bilingual',name:data.name.trim(),age:Number(data.age),zodiac:data.zodiac,mbti:data.mbti.trim().toUpperCase(),occupation:data.occupation.trim(),background:data.background.trim(),motive:data.motive.trim(),values:['evidence','loyalty'],voice:data.voice.trim()}; }

function lang(locale) {
  app.locale = locale; document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'; document.title = locale === 'zh' ? 'Midnight-ai · 最后两席' : 'Midnight-ai · Last Two Standing';
  document.querySelectorAll('[data-i18n]').forEach((node) => { node.textContent = tr(node.dataset.i18n); });
  $('.lang-current').textContent = locale === 'zh' ? '中' : 'EN'; $('.lang-other').textContent = locale === 'zh' ? 'EN' : '中';
  $('#languageToggle').setAttribute('aria-label',locale === 'zh' ? 'Switch to English' : '切换至中文');
  if (!app.state) fillAiSeats();
  if (app.state) render();
}
async function generate(kind,context,locale = app.locale) {
  if (!app.provider) throw new Error('offline_mode');
  const response = await fetch('/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({providerId:app.provider.id,model:app.provider.model,kind,locale,context}),signal:AbortSignal.timeout(25000)});
  if (!response.ok) throw new Error('provider_unavailable'); const payload = await response.json();
  if (typeof payload.text !== 'string' || !payload.text.trim()) throw new Error('empty_reply'); return payload.text.trim();
}
function parseJson(text) { const first = text.indexOf('{'), last = text.lastIndexOf('}'); return JSON.parse(first >= 0 && last > first ? text.slice(first,last + 1) : text); }
function publicContext(extra = {}) {
  return {round:app.state.round,phase:app.state.phase,players:app.state.seats.map(({id,card,alive}) => ({id,card,alive})),publicEvents:app.state.feed.filter((item) => item.type !== 'notice').slice(-15).map(({type,seatId,text,event,phase,round}) => ({type,seatId,text,event,phase,round})),...extra};
}
async function moderator(fallback) { if (!app.provider) return tr(fallback); try { return (await generate('moderator',publicContext())).slice(0,700); } catch { return tr(fallback); } }
function selectedProvider() { const option = $('#providerSelect').selectedOptions[0]; const provider = app.providers.find((item) => item.id === option.value); return provider ? {...provider,model:option.dataset.model} : null; }
async function start() {
  if (!$('#personaForm').reportValidity()) return;
  const card = ownCard(); if (!validatePersonaCard(card).valid) return toast(tr('invalidSpeech')); $('#startGameButton').disabled = true;
  try {
    const seats = [{id:'human',card,controller:'human',provider:'local',model:'player'}];
    for (let i = 0; i < app.seats; i += 1) seats.push({id:'bot-' + (i + 1),card:sampleCard(profiles[i % profiles.length],i),controller:'ai',provider:'offline',model:'simulated'});
    const aiRole = $('#aiRole').value, target = $('#aiRoleTarget').value, assignments = {};
    if (aiRole !== 'random') { if (target === 'random') throw new Error(tr('roleSelectError')); assignments[target] = aiRole; }
    const options = {seats,humanSeatId:'human',rolePreference:$('#humanRole').value,roleAssignments:assignments,seed:'midnight-' + Date.now() + '-' + Math.random()};
    createGame(options); // Validate role quotas before making model requests.
    app.provider = selectedProvider();
    if (app.provider) {
      $('#providerStatus').textContent = tr('startingGame');
      const results = await Promise.all(seats.slice(1).map(async (seat) => {
        try { const draft = parseJson(await generate('persona',{task:'Submit your own fictional public persona using this common schema.',schema:seat.card})); if (!validatePersonaCard(draft).valid) return false; seat.card = {...draft,schema_version:1,locale:'bilingual'}; seat.provider = app.provider.id; seat.model = app.provider.model; return true; } catch { return false; }
      }));
      if (results.some((ok) => !ok)) toast(tr('providerSetupFailed'));
    }
    app.state = createGame(options); app.token += 1; app.privateFacts = {}; app.busy = false; $('#lobbyView').hidden = true; $('#gameView').hidden = false;
    app.state.feed.push({type:'notice',seatId:'human',text:tr('yourIdentity') + ' · ' + roleName(role()),round:1}); render(); schedule(night,250);
  } catch (error) { toast(error.message || tr('roleSelectError')); } finally { $('#startGameButton').disabled = false; }
}
function schedule(callback,delay = 180) { const token = app.token; setTimeout(() => { if (token === app.token && app.state?.status === 'in_progress') callback(); },delay); }
function render() {
  if (!app.state) return; $('#aliveCount').textContent = alive().length; $('#totalCount').textContent = app.state.seats.length;
  $('#phaseLabel').textContent = phaseName(app.state.phase); $('#roundLabel').textContent = (app.locale === 'zh' ? '第 ' : 'ROUND ') + String(app.state.round).padStart(2,'0') + (app.locale === 'zh' ? ' 轮' : '');
  $('#phaseIcon').textContent = app.state.phase === 'night' ? '☾' : '◷'; $('#stageTag').textContent = app.state.phase.toUpperCase().replaceAll('_',' ') + ' · ' + String(app.state.round).padStart(2,'0');
  renderPlayers(); renderRole(); renderFeed(); renderDock(); renderBrief();
}
function renderPlayers() {
  const list = $('#playerList'); list.replaceChildren();
  app.state.seats.forEach((seat,index) => {
    const button = element('button','player-row' + (seat.alive ? '' : ' dead')); button.type = 'button';
    const token = element('span','player-token ' + (seat.controller === 'human' ? 'human' : 'bot') + (getRoleForViewer(app.state,seat.id,app.humanId) === 'wolf' ? ' wolf' : ''),seat.controller === 'human' ? 'L' : String(index).padStart(2,'0'));
    const info = element('span','player-info'); info.append(element('span','player-name',seat.card.name),element('span','player-sub',seat.controller === 'human' ? tr('you') : seat.provider === 'offline' ? 'AI · SIMULATED' : seat.provider.toUpperCase() + ' · ' + seat.model));
    button.append(token,info,element('span','player-state',seat.alive ? String(app.state.scores[seat.id] || 0) : '×')); button.onclick = () => persona(seat.id); list.append(button);
  });
}
function renderRole() { const node = $('#roleCard'); node.replaceChildren(); node.append(element('div','role-top',tr('yourIdentity')),element('div','role-title',roleName(role())),element('div','role-desc',tr(role() + 'Desc'))); }
function systemText(item) { return item.text || (item.event === 'night_safe' ? tr('noElimination') : item.event === 'night_death' ? tr('nightDeath',{name:app.state.seats.find((seat) => seat.id === item.seatId)?.card.name || '?'}) : ''); }
function renderFeed() {
  const box = $('#timeline'); box.replaceChildren(); let lastPhase = null;
  for (const item of app.state.feed) {
    if (item.type === 'system') { const row = element('article','event-row is-system'); row.append(element('div','event-bubble',systemText(item))); box.append(row); continue; }
    const seat = app.state.seats.find((entry) => entry.id === item.seatId); if (!seat) continue;
    if (item.type === 'speech' && item.phase !== lastPhase) { box.append(element('div','phase-divider',phaseName(item.phase) + ' · ' + String(item.round).padStart(2,'0'))); lastPhase = item.phase; }
    const row = element('article','event-row' + (seat.controller === 'human' ? ' is-human' : ''));
    row.append(element('div','event-avatar' + (getRoleForViewer(app.state,seat.id,app.humanId) === 'wolf' ? ' wolf' : ''),seat.controller === 'human' ? 'L' : String(app.state.seats.indexOf(seat)).padStart(2,'0')));
    const content = element('div','event-content'), heading = element('div','event-heading');
    heading.append(element('span','event-name',item.type === 'notice' ? tr('yourIdentity') : seat.card.name),element('span','event-meta',item.type === 'notice' ? 'PRIVATE' : phaseName(item.phase) + ' · ' + (seat.controller === 'human' ? 'HUMAN' : item.source === 'model' ? seat.provider.toUpperCase() + ' · ' + seat.model : 'AI · SIMULATED')));
    content.append(heading,element('div','event-bubble',item.text)); row.append(content); box.append(row);
  }
  box.scrollTop = box.scrollHeight;
}
function renderBrief() { const node = $('#caseFile'); node.replaceChildren(); node.append(element('div','case-date','ROUND ' + app.state.round + ' / PUBLIC RECORD')); app.state.feed.filter((item) => item.type === 'system').slice(-3).reverse().forEach((item) => node.append(element('p','case-text',systemText(item)))); }
function system(text) { app.state.feed.push({type:'system',text,round:app.state.round}); render(); }
async function choose(seat,skipWolves = false,action = 'attack') {
  if (!seat) return null;
  let options = alive().filter((item) => item.id !== seat.id); if (skipWolves) options = options.filter((item) => app.state.roles[item.id] !== 'wolf');
  if (!options.length) return null;
  if (seat.provider !== 'offline' && app.provider) {
    try {
      const raw = await generate('decision',publicContext({participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],wolfAllies:app.state.roles[seat.id] === 'wolf' ? alive().filter((item) => app.state.roles[item.id] === 'wolf').map((item) => item.id) : []},privateFacts:app.privateFacts[seat.id] || null,action,allowedTargets:options.map((item) => ({id:item.id,card:item.card}))}));
      const choice = parseJson(raw).targetSeatId;
      if (options.some((item) => item.id === choice)) return choice;
    } catch { /* Invalid model actions are rejected and use deterministic fallback. */ }
  }
  return options[(app.state.round * 7 + app.state.seats.indexOf(seat) * 3) % options.length].id;
}
function night() { if (app.state.phase !== 'night') return; system(phaseName('night')); if (humanAlive() && ['wolf','seer','guardian'].includes(role())) renderNight(); else schedule(() => resolveNightAction()); }
function renderNight() {
  const dock = $('#actionDock'); dock.replaceChildren(); const currentRole = role(); dock.append(element('p','vote-instruction',tr(({wolf:'wolfPrompt',seer:'seerPrompt',guardian:'guardPrompt'})[currentRole])));
  const row = element('div','role-action-row'), select = element('select'); select.setAttribute('aria-label',tr('submitAction'));
  alive().filter((seat) => currentRole !== 'wolf' || app.state.roles[seat.id] !== 'wolf').forEach((seat) => { const option = element('option',null,seat.card.name); option.value = seat.id; select.append(option); });
  const button = element('button',null,tr('submitAction')); button.onclick = () => resolveNightAction(currentRole,select.value); row.append(select,button); dock.append(row);
}
async function resolveNightAction(currentRole = null,target = null) {
  if (app.state.phase !== 'night' || app.busy) return;
  const wolf = alive().find((seat) => app.state.roles[seat.id] === 'wolf'), guardian = alive().find((seat) => app.state.roles[seat.id] === 'guardian');
  app.busy = true; renderDock();
  const token = app.token;
  const wolfSeats = alive().filter((seat) => app.state.roles[seat.id] === 'wolf');
  const attackChoices = await Promise.all(wolfSeats.map((seat) => seat.id === app.humanId && currentRole === 'wolf' ? target : choose(seat,true,'attack')));
  const counts = new Map(); attackChoices.filter(Boolean).forEach((id) => counts.set(id,(counts.get(id) || 0) + 1));
  const top = Math.max(0,...counts.values()), leaders = [...counts].filter(([,count]) => count === top).map(([id]) => id);
  const attack = leaders.length === 1 ? leaders[0] : null;
  const protection = currentRole === 'guardian' ? target : await choose(guardian,false,'guard');
  const seer = alive().find((seat) => app.state.roles[seat.id] === 'seer');
  const inspected = currentRole === 'seer' ? target : seer && seer.provider !== 'offline' ? await choose(seer,false,'inspect') : null;
  if (token !== app.token || app.state.phase !== 'night') return;
  try {
    app.state = resolveNight(app.state,{attackSeatId:attack,guardSeatId:protection});
    if (currentRole === 'seer' && target) app.privateFacts[app.humanId] = {inspected:target,isWolf:app.state.roles[target] === 'wolf'};
    if (currentRole !== 'seer' && inspected) app.privateFacts[seer.id] = {inspected,isWolf:app.state.roles[inspected] === 'wolf'};
    if (currentRole === 'seer' && target) toast(tr(app.state.roles[target] === 'wolf' ? 'seerResultWolf' : 'seerResultTown',{name:app.state.seats.find((seat) => seat.id === target).card.name}));
    render(); if (app.state.status === 'finished') return winner(); const token = app.token; const text = await moderator('morning'); if (token !== app.token) return; system(text);
  } catch (error) { toast(error.message); } finally { app.busy = false; }
  if (!humanAlive()) schedule(() => debate(null)); else render();
}
function botLine(phase,index,seat) { const list = ({opening:['botOpening1','botOpening2','botOpening3','botOpening4'],cross:['botCross'],rebuttal1:['botRebuttal'],rebuttal2:['botRebuttal2'],closing:['botClosing']})[phase]; return tr(list[(app.state.round + index + app.state.seats.indexOf(seat)) % list.length]); }
async function botSpeech(phase,index,seat,humanText) {
  const fallback = () => ({seatId:seat.id,text:botLine(phase,index,seat),source:'simulation'});
  if (!app.provider || seat.provider === 'offline') return fallback();
  try { const text = await generate('speech',publicContext({participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],wolfAllies:app.state.roles[seat.id] === 'wolf' ? alive().filter((item) => app.state.roles[item.id] === 'wolf').map((item) => item.id) : [],privateFacts:app.privateFacts[seat.id] || null},currentHumanSpeech:humanText,characterLimit:caps[phase],prompt:tr(promptKey(phase))})); return {seatId:seat.id,text:text.slice(0,caps[phase]),source:'model'}; } catch { return fallback(); }
}
async function debate(humanText) {
  if (app.busy || !DEBATE_PHASES.includes(app.state.phase)) return; app.busy = true; const token = app.token, phase = app.state.phase; renderDock();
  try {
    const speeches = await Promise.all(alive().filter((seat) => seat.controller === 'ai').map((seat,index) => botSpeech(phase,index,seat,humanText)));
    if (token !== app.token || phase !== app.state.phase) return;
    app.state = advanceDebate(app.state,{humanText:humanAlive() ? humanText : null,botSpeeches:speeches});
    if (app.state.phase === 'voting') {
      app.state = applyRatings(app.state,{});
      system(tr('scoreNotice'));
      system(await moderator('voteTally'));
    }
  } catch (error) { toast(error.message); } finally { app.busy = false; render(); }
  if (!humanAlive()) schedule(() => DEBATE_PHASES.includes(app.state.phase) ? debate(null) : vote());
}
function renderDock() {
  const dock = $('#actionDock'), phase = app.state.phase; dock.replaceChildren();
  if (phase === 'finished') return;
  if (app.busy) { dock.append(element('p','vote-instruction',tr('aiTurn'))); return; }
  if (phase === 'night') { if (humanAlive() && ['wolf','seer','guardian'].includes(role())) renderNight(); return; }
  if (!humanAlive()) { dock.append(element('p','vote-instruction',tr('spectator'))); return; }
  if (phase === 'voting' || phase === 'tie_break') return renderVote();
  if (!DEBATE_PHASES.includes(phase)) return;
  const header = element('div','dock-head'); header.append(element('span','dock-phase',phaseName(phase)),element('span','dock-limit',tr(promptKey(phase)) + ' · ' + caps[phase])); dock.append(header);
  const form = element('form','speech-form'), input = element('textarea','speech-input'), button = element('button','send-button','↗'); input.maxLength = caps[phase]; input.placeholder = tr('speechPrompt'); input.setAttribute('aria-label',tr('speechPrompt')); input.required = true; button.type = 'submit'; button.setAttribute('aria-label',tr('sendSpeech')); form.append(input,button);
  form.onsubmit = (event) => { event.preventDefault(); const text = input.value.trim(); if (!text || text.length > caps[phase]) return toast(tr('invalidSpeech')); debate(text); }; dock.append(form);
}
function renderVote() {
  const dock = $('#actionDock'), isTie = app.state.phase === 'tie_break'; dock.append(element('p','vote-instruction',tr(isTie ? 'tiePrompt' : 'votePrompt'))); const grid = element('div','vote-grid');
  alive().filter((seat) => seat.id !== app.humanId && (!isTie || app.state.tiedSeatIds.includes(seat.id))).forEach((seat) => { const label = element('label','vote-choice'), radio = element('input'); radio.type = 'radio'; radio.name = 'target'; radio.value = seat.id; label.append(radio,element('span',null,seat.card.name)); grid.append(label); });
  const button = element('button','submit-vote',tr('submitVote')); button.disabled = true; grid.onchange = () => { button.disabled = false; }; button.onclick = () => vote(grid.querySelector(':checked')?.value); dock.append(grid,button);
}
async function vote(humanTarget = null) {
  if (!['voting','tie_break'].includes(app.state.phase) || app.busy) return;
  const tied = app.state.phase === 'tie_break', targets = tied ? [...app.state.tiedSeatIds] : alive().map((seat) => seat.id), phase = app.state.phase, token = app.token, voters = alive(); app.busy = true; renderDock();
  const votes = {};
  await Promise.all(voters.map(async (seat) => {
    const eligible = targets.filter((id) => id !== seat.id);
    if (seat.id === app.humanId && humanTarget) { votes[seat.id] = humanTarget; return; }
    let choice;
    if (seat.controller === 'ai' && seat.provider !== 'offline' && app.provider) {
      try {
        const answer = parseJson(await generate('decision',publicContext({action:tied ? 'tie_break_vote' : 'vote',participant:{id:seat.id,card:seat.card,role:app.state.roles[seat.id],wolfAllies:app.state.roles[seat.id] === 'wolf' ? alive().filter((item) => app.state.roles[item.id] === 'wolf').map((item) => item.id) : [],privateFacts:app.privateFacts[seat.id] || null},allowedTargets:eligible.map((id) => ({id,card:app.state.seats.find((item) => item.id === id).card}))})));
        if (eligible.includes(answer.targetSeatId)) choice = answer.targetSeatId;
      } catch { /* Invalid model votes fall back to a legal deterministic choice. */ }
    }
    if (!choice && eligible.length) choice = eligible[(app.state.round * 11 + app.state.seats.indexOf(seat) * 7) % eligible.length];
    if (choice) votes[seat.id] = choice;
  }));
  if (token !== app.token || app.state.phase !== phase) { app.busy = false; return; }
  try { app.state = tied ? resolveTieBreak(app.state,votes) : resolveVote(app.state,votes); } catch (error) { app.busy = false; render(); return toast(error.message); }
  app.busy = false;
  render(); if (app.state.status === 'finished') return winner();
  if (app.state.phase === 'tie_break') { system(tr('tiePrompt')); if (!humanAlive()) schedule(() => vote()); return; }
  const event = app.state.events.findLast((item) => item.type === 'player_eliminated'); system(tr('voteResult',{name:app.state.seats.find((seat) => seat.id === event.seatId).card.name})); schedule(night,300);
}
function persona(id) {
  const seat = app.state.seats.find((item) => item.id === id); if (!seat) return;
  $('#dialogAvatar').textContent = seat.controller === 'human' ? 'L' : 'AI'; $('#personaDialogTitle').textContent = seat.card.name; $('#personaMeta').textContent = seat.card.age + ' · ' + seat.card.zodiac + ' · ' + seat.card.mbti;
  $('#personaOccupation').textContent = seat.card.occupation; $('#personaBackground').textContent = seat.card.background; $('#personaMotive').textContent = seat.card.motive; $('#personaVoice').textContent = seat.card.voice;
  $('#personaController').textContent = (seat.controller === 'human' ? 'HUMAN' : seat.provider === 'offline' ? 'AI · SIMULATED' : seat.provider.toUpperCase() + ' · ' + seat.model) + ' · SCORE ' + (app.state.scores[seat.id] || 0); $('#personaDialog').showModal();
}
function winner() {
  if ($('.winner-overlay')) return; app.busy = false; render(); const overlay = element('section','winner-overlay'); overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true'); overlay.setAttribute('aria-label',tr('winTitle')); const card = element('div','winner-card');
  card.append(element('div','winner-mark','✳'),element('p','winner-kicker',tr('winKicker')),element('h1','winner-title',tr('winTitle')),element('p','winner-subtitle',tr('winSubtitle')));
  const names = element('div','winner-names'); app.state.winners.forEach((id) => names.append(element('span','winner-name',app.state.seats.find((seat) => seat.id === id).card.name))); card.append(names);
  const actions = element('div','winner-actions'), reveal = element('button','secondary-button',tr('revealRoles')), again = element('button','secondary-button',tr('playAgain')); reveal.id = 'revealRoles'; again.id = 'playAgain';
  reveal.onclick = () => { let list = card.querySelector('.role-reveal-list'); if (!list) { list = element('div','role-reveal-list'); app.state.seats.forEach((seat) => list.append(element('p',null,seat.card.name + ' — ' + roleName(app.state.roles[seat.id])))); card.append(list); } };
  again.onclick = () => { overlay.remove(); app.token += 1; app.state = null; $('#gameView').hidden = true; $('#lobbyView').hidden = false; $('#roomSettings').hidden = false; lang(app.locale); };
  actions.append(reveal,again); card.append(actions); overlay.append(card); document.body.append(overlay); again.focus();
}
async function discover() {
  try { const response = await fetch('/api/providers'); if (!response.ok) return; const payload = await response.json(); const list = Array.isArray(payload) ? payload : payload.providers; if (!Array.isArray(list) || !list.length) return; app.providers = list;
    const select = $('#providerSelect'); select.replaceChildren(); const offline = element('option',null,tr('offlineModeShort')); offline.value = 'offline'; select.append(offline);
    list.forEach((provider) => { for (const model of provider.models || []) { const option = element('option',null,provider.name + ' · ' + model); option.value = provider.id; option.dataset.model = model; select.append(option); } }); $('#providerStatus').textContent = tr('providerReady',{name:list.map((provider) => provider.name).join(', ')});
  } catch { /* The offline demo can run without any configured provider. */ }
}
function fillAiSeats() { const select = $('#aiRoleTarget'); select.replaceChildren(); const random = element('option',null,tr('randomRole')); random.value = 'random'; select.append(random); for (let i = 1; i <= app.seats; i += 1) { const option = element('option',null,tr('bot') + ' ' + String(i).padStart(2,'0')); option.value = 'bot-' + i; select.append(option); } }
function init() {
  $('#languageToggle').onclick = () => lang(app.locale === 'zh' ? 'en' : 'zh'); $('#createRoomButton').onclick = () => { $('#roomSettings').hidden = false; $('#personaForm').scrollIntoView({behavior:'smooth',block:'nearest'}); }; $('#cancelRoomButton').onclick = () => { $('#roomSettings').hidden = true; }; $('#startGameButton').onclick = start;
  document.querySelectorAll('[data-step]').forEach((button) => { button.onclick = () => { app.seats = Math.max(4,Math.min(11,app.seats + Number(button.dataset.step))); $('#opponentCountValue').textContent = app.seats; for (const selectId of ['humanRole','aiRole']) { const select = $('#' + selectId), option = select.querySelector('option[value="guardian"]'); option.hidden = app.seats + 1 <= 6; if (option.hidden && select.value === 'guardian') select.value = 'random'; } fillAiSeats(); }; });
  $('#providerSelect').onchange = () => { app.provider = selectedProvider(); $('#providerStatus').textContent = app.provider ? tr('providerReady',{name:app.provider.name + ' · ' + app.provider.model}) : tr('offlineMode'); };
  $('#closePersona').onclick = () => $('#personaDialog').close(); $('#personaDialog').onclick = (event) => { if (event.target === $('#personaDialog')) $('#personaDialog').close(); };
  $('.sound-toggle').remove(); fillAiSeats(); lang('zh'); discover();
}
init();
