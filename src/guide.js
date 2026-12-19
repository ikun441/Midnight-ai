const GUIDE = {
  zh: {
    kicker: 'MIDNIGHT GUIDE · 新手教程', title: '先理解规则，再进入群聊', intro: 'Midnight-ai 是一场对话式狼人杀。所有人都填写公开人物卡，阵营身份保密；你要根据夜间事件、群聊上下文和投票判断谁在隐藏。', tabs: ['上手流程', '身份与胜负', '模型与故障'],
    flow: [
      ['01 · 配置', '选择 5–12 个席位，至少保留 1 个真人席位。填写姓名、年龄、星座、MBTI、职业、经历、动机与说话风格；人物卡会对全员公开。'],
      ['02 · 夜幕', '狼人选择袭击目标；预言家查验一位存活玩家；守卫保护一位存活玩家。只有存活且拥有对应身份的玩家可以行动。夜间淘汰不会获得退场感言。'],
      ['03 · 公共群聊', '白天有两个窗口：公共群聊和群聊追问。每位存活玩家在两个窗口各提交一条消息，加入同一个公开时间线；你可以回应具体玩家、补充证据、追问、承认错误或修正观点。每条消息最多 800 字。'],
      ['04 · 投票', '群聊结束后匿名投票。不能自票，也不能投给已经出局的玩家。最高票出局；平票会进入一次复投，只能在并列玩家中选择；再次平票由固定种子抽签。'],
      ['05 · 退场与结算', '白天投票出局的玩家可以发表一条不超过 500 字的公开退场感言，然后进入下一夜。只剩两名存活者时，两人共同获胜。'],
    ],
    rolesTitle: '席位与角色', roles: [
      ['5–6 人', '1 狼人 · 1 预言家 · 其余村民'], ['7–12 人', '2 狼人 · 1 预言家 · 1 守卫 · 其余村民'],
      ['狼人', '夜晚和狼人同伴选择目标；白天隐藏阵营。'], ['预言家', '每夜查验一位存活玩家的阵营。'], ['守卫', '每夜守护一位存活玩家，不能连续两夜守同一人。'], ['村民', '依靠公开信息、群聊和投票找出狼人。']
    ],
    visibility: '公开人物卡：所有人可查看。隐藏阵营：只有本人可见，狼人可以看到其他狼人。淘汰后：只能观战，不能投票、发言或使用夜间技能。',
    scoringTitle: '评分不会决定淘汰', scoring: '表现分只用于玩家档案和回合反馈，不会改写投票结果。没有同伴评分时，主观维度按 3/5 计入；每个群聊窗口 6 分，有效投票 3 分，每轮客观参与最多 15 分、表现分最多 100 分。总表现分按轮累加，因此整局可能超过 100。证明分每轮最多 90 分，只统计公开行为中的证据、提问、修正、互动和连续性，不能认证现实中的真人或 AI。',
    modelsTitle: '模型接入与错误恢复', models: ['每个 AI 席位可以单独选择 Provider/Model；默认配置支持 OpenAI Responses 兼容服务。', '模型响应超时、无效 JSON、空文本或服务返回错误时，当前回合会降级为角色化离线模拟，并在消息元信息中显示 AI · SIMULATED。', '模拟台词会读取人物卡、最近群聊和轮次，避免所有席位复用同一句模板；真实模型回复显示 Provider 与模型名。', '本地原型在单设备上运行，多真人席位共享同一个浏览器窗口；正式多人联机需要服务端房间与鉴权。'],
    close: '返回游戏', manual: '打开完整规则文档'
  },
  en: {
    kicker: 'MIDNIGHT GUIDE · TUTORIAL', title: 'Learn the rules before the chat begins', intro: 'Midnight-ai is a dialogue-first social deduction game. Everyone submits a public persona card while faction roles stay hidden; use night events, the shared chat, and votes to decide who is concealing a side.', tabs: ['Flow', 'Roles & win', 'Models & recovery'],
    flow: [
      ['01 · Configure', 'Choose 5–12 seats with at least one human seat. Submit a name, age, zodiac, MBTI, occupation, background, motive, and speaking style. Persona cards are public to everyone.'],
      ['02 · Night', 'Wolves choose a target; the seer inspects one living player; the guardian protects one living player. Only living players with the relevant role may act. A night elimination does not get a farewell.'],
      ['03 · Public group chat', 'Daylight has two windows: public chat and follow-up chat. Every living player submits one message in each window to the shared timeline. Reply to a specific player, add evidence, ask a question, or revise your read. Each message is limited to 800 characters.'],
      ['04 · Vote', 'The room votes anonymously after chat. Self-votes and votes for eliminated players are invalid. The highest vote leaves; a tie gets one revote among tied players, then a seeded draw resolves a second tie.'],
      ['05 · Farewell and finish', 'A player eliminated by the daytime vote may post one public farewell of up to 500 characters, then the next night begins. When exactly two players remain, both share the win.'],
    ],
    rolesTitle: 'Seats and roles', roles: [
      ['5–6 players', '1 werewolf · 1 seer · villagers'], ['7–12 players', '2 werewolves · 1 seer · 1 guardian · villagers'],
      ['Werewolf', 'Choose a target with the pack at night and conceal the faction during chat.'], ['Seer', 'Inspect one living player’s faction each night.'], ['Guardian', 'Protect one living player each night; the same target cannot be protected on consecutive nights.'], ['Villager', 'Use public information, chat, and voting to find the wolves.']
    ],
    visibility: 'Public persona cards: visible to everyone. Hidden factions: visible only to the player; wolves can see their fellow wolves. After elimination: spectate only; no voting, chat, or night action.',
    scoringTitle: 'Scoring does not decide elimination', scoring: 'Performance scores are profile feedback only and never override votes. With no peer ratings, subjective dimensions use 3/5; each chat window is worth 6 points and a valid vote is worth 3. Objective participation caps at 15 points and the performance score caps at 100 per round. Scores add across rounds, so a full-game total can exceed 100. Proof score caps at 90 per round and measures public evidence, questions, revisions, interaction, and coverage; it cannot authenticate a real human or AI.',
    modelsTitle: 'Model connections and recovery', models: ['Each AI seat can choose its own provider and model; the default setup supports an OpenAI Responses compatible service.', 'Timeouts, invalid JSON, empty text, or provider errors automatically fall back to a role-aware offline simulation for the current turn. The message metadata shows AI · SIMULATED.', 'Fallback lines use the persona card, recent chat, and round so seats do not repeat one fixed template. Real model replies show the provider and model name.', 'This local prototype supports multiple human seats in one browser window. Production multiplayer needs server-side rooms and authentication.'],
    close: 'Back to game', manual: 'Open the full rules document'
  }
};
function currentLocale() { return document.documentElement.lang?.toLowerCase().startsWith('en') ? 'en' : 'zh'; }
function el(tag, cls, text) { const node = document.createElement(tag); if (cls) node.className = cls; if (text !== undefined) node.textContent = text; return node; }
export function renderGuide(locale = currentLocale()) {
  const copy = GUIDE[locale] || GUIDE.zh; const root = document.querySelector('#guideContent'); if (!root) return; root.replaceChildren();
  root.append(el('div', 'guide-kicker', copy.kicker)); const title = el('h2', 'guide-title', copy.title); title.id = 'tutorialTitle'; root.append(title, el('p', 'guide-intro', copy.intro));
  const tabs = el('div', 'guide-tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', copy.title); copy.tabs.forEach((label, index) => { const button = el('button', 'guide-tab' + (index === 0 ? ' is-active' : ''), label); button.type = 'button'; button.id = `guideTab${index}`; button.setAttribute('role', 'tab'); button.setAttribute('aria-controls', `guidePanel${index}`); button.setAttribute('aria-selected', String(index === 0)); button.tabIndex = index === 0 ? 0 : -1; button.dataset.guideTab = String(index); tabs.append(button); }); root.append(tabs);
  const panels = el('div', 'guide-panels'); const flow = el('section', 'guide-panel is-active'); flow.id = 'guidePanel0'; flow.setAttribute('role', 'tabpanel'); flow.setAttribute('aria-labelledby', 'guideTab0'); flow.tabIndex = 0; flow.dataset.guidePanel = '0'; copy.flow.forEach(([heading, body]) => { const item = el('article', 'guide-step'); item.append(el('h3', null, heading), el('p', null, body)); flow.append(item); }); panels.append(flow);
  const roles = el('section', 'guide-panel'); roles.id = 'guidePanel1'; roles.setAttribute('role', 'tabpanel'); roles.setAttribute('aria-labelledby', 'guideTab1'); roles.tabIndex = 0; roles.dataset.guidePanel = '1'; roles.hidden = true; roles.append(el('h3', null, copy.rolesTitle)); copy.roles.forEach(([heading, body]) => { const item = el('article', 'guide-role'); item.append(el('strong', null, heading), el('span', null, body)); roles.append(item); }); roles.append(el('p', 'guide-note', copy.visibility), el('h3', null, copy.scoringTitle), el('p', null, copy.scoring)); panels.append(roles);
  const models = el('section', 'guide-panel'); models.id = 'guidePanel2'; models.setAttribute('role', 'tabpanel'); models.setAttribute('aria-labelledby', 'guideTab2'); models.tabIndex = 0; models.dataset.guidePanel = '2'; models.hidden = true; models.append(el('h3', null, copy.modelsTitle)); copy.models.forEach((body) => models.append(el('p', 'guide-bullet', body))); panels.append(models); root.append(panels);
  const footer = el('div', 'guide-footer'); const manual = el('a', 'guide-manual', copy.manual); manual.href = '/outputs/游戏指南.md'; manual.target = '_blank'; manual.rel = 'noopener'; const close = el('button', 'primary-button guide-close', copy.close); close.type = 'button'; close.addEventListener('click', () => document.querySelector('#tutorialDialog')?.close()); footer.append(manual, close); root.append(footer);
  const selectTab = (tab, focus = false) => { const selected = tab.dataset.guideTab; tabs.querySelectorAll('.guide-tab').forEach((item) => { const active = item === tab; item.classList.toggle('is-active', active); item.setAttribute('aria-selected', String(active)); item.tabIndex = active ? 0 : -1; }); panels.querySelectorAll('.guide-panel').forEach((panel) => { const active = panel.dataset.guidePanel === selected; panel.classList.toggle('is-active', active); panel.hidden = !active; }); if (focus) tab.focus(); };
  tabs.addEventListener('click', (event) => { const tab = event.target.closest('[data-guide-tab]'); if (tab) selectTab(tab); });
  tabs.addEventListener('keydown', (event) => { const current = event.target.closest('[data-guide-tab]'); if (!current) return; const list = [...tabs.querySelectorAll('[data-guide-tab]')]; let index = list.indexOf(current); if (event.key === 'ArrowRight') index = (index + 1) % list.length; else if (event.key === 'ArrowLeft') index = (index - 1 + list.length) % list.length; else if (event.key === 'Home') index = 0; else if (event.key === 'End') index = list.length - 1; else return; event.preventDefault(); selectTab(list[index], true); });
}
function bind() {
  const button = document.querySelector('#tutorialButton');
  const dialog = document.querySelector('#tutorialDialog');
  if (!button || !dialog) return;
  button.addEventListener('click', () => {
    renderGuide();
    if (!dialog.open) dialog.showModal();
  });
  renderGuide();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true }); else bind();
window.MidnightGuide = { renderGuide };
