export const ROLE_META = {
  wolf: { zh: '狼人', en: 'Werewolf', side: 'moon' },
  seer: { zh: '预言家', en: 'Seer', side: 'town' },
  guardian: { zh: '守卫', en: 'Guardian', side: 'town' },
  villager: { zh: '村民', en: 'Villager', side: 'town' }
};

export const DEBATE_PHASES = ['chat', 'chat_followup'];

const CARD_FIELDS = ['name', 'age', 'zodiac', 'mbti', 'occupation', 'motive', 'voice'];
const MAX_TEXT = { chat: 800, chat_followup: 800 };
const VALID_CONTROLLERS = new Set(['human', 'ai']);
const VALID_FAREWELL_SOURCES = new Set(['human', 'model', 'simulation']);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string';
}

export function validatePersonaCard(card) {
  const errors = {};
  if (!isPlainObject(card)) return { valid: false, errors: { card: 'required' } };
  for (const field of CARD_FIELDS) {
    const value = card[field];
    if (value === undefined || value === null) errors[field] = 'required';
    else if (field === 'age' ? !isText(value) && typeof value !== 'number' : !isText(value)) errors[field] = 'invalid_type';
    else if (String(value).trim() === '') errors[field] = 'required';
  }
  if (card.name && isText(card.name) && card.name.trim().length > 32) errors.name = 'too_long';
  if (card.age !== undefined && (isPlainObject(card.age) || Array.isArray(card.age) || !Number.isInteger(Number(card.age)) || Number(card.age) < 0 || Number(card.age) > 120)) errors.age = 'out_of_range';
  if (card.occupation && isText(card.occupation) && card.occupation.length > 60) errors.occupation = 'too_long';
  if (card.motive && isText(card.motive) && card.motive.length > 240) errors.motive = 'too_long';
  if (card.voice && isText(card.voice) && card.voice.length > 240) errors.voice = 'too_long';
  if (card.background !== undefined && (!isText(card.background) || card.background.length > 500)) errors.background = 'invalid';
  if (card.values !== undefined && (!Array.isArray(card.values) || card.values.length > 5 || card.values.some((value) => !isText(value) || !value.trim()))) errors.values = 'invalid';
  return { valid: Object.keys(errors).length === 0, errors };
}

function hashSeed(seed) {
  let value = 2166136261;
  for (const character of String(seed)) {
    value ^= character.codePointAt(0);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function randomFor(seed) {
  let state = hashSeed(seed) || 1;
  return function next() {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function addEvent(state, type, data = {}) {
  state.events.push({ id: state.events.length + 1, type, round: state.round, ...data });
}

function aliveSeats(state) {
  return state.seats.filter((seat) => seat.alive);
}

function finishIfTwo(state) {
  const alive = aliveSeats(state);
  if (alive.length < 2) throw new Error('The game cannot have fewer than two survivors.');
  if (alive.length === 2) {
    state.status = 'finished';
    state.phase = 'finished';
    state.winners = alive.map((seat) => seat.id);
    addEvent(state, 'game_finished', { winners: [...state.winners] });
    return true;
  }
  return false;
}

export function createGame({
  seats,
  humanSeatId,
  humanSeatIds = null,
  rolePreference = 'random',
  roleAssignments = {},
  seed = 'midnight-demo'
}) {
  if (!Array.isArray(seats) || seats.length < 5 || seats.length > 12) throw new Error('A game needs 5 to 12 seats.');
  if (!isPlainObject(roleAssignments)) throw new Error('roleAssignments must be an object.');
  if (humanSeatId !== undefined && humanSeatId !== null && !isText(humanSeatId)) throw new Error('humanSeatId must be a string.');
  if (!seats.every((seat) => isPlainObject(seat) && isText(seat.id) && seat.id.trim() && VALID_CONTROLLERS.has(seat.controller))) {
    throw new Error('Every seat must have a non-empty id and a valid controller.');
  }
  const ids = new Set(seats.map((seat) => seat.id));
  if (ids.size !== seats.length) throw new Error('Seat ids must be unique.');
  if (humanSeatIds !== null && !Array.isArray(humanSeatIds)) throw new Error('humanSeatIds must be an array.');
  if (Array.isArray(humanSeatIds) && (!humanSeatIds.every((seatId) => isText(seatId) && seatId.trim()) || new Set(humanSeatIds).size !== humanSeatIds.length)) {
    throw new Error('humanSeatIds must contain unique non-empty strings.');
  }
  if (rolePreference !== 'random' && !ROLE_META[rolePreference]) throw new Error('The selected role assignment is invalid.');
  const inferredHumanSeatIds = seats.filter((seat) => seat.controller !== 'ai').map((seat) => seat.id);
  const activeHumanSeatIds = humanSeatIds === null
    ? (humanSeatId ? [humanSeatId] : inferredHumanSeatIds)
    : [...new Set(humanSeatIds)];
  if (activeHumanSeatIds.length === 0) throw new Error('At least one human seat is required.');
  if (activeHumanSeatIds.some((seatId) => !ids.has(seatId))) throw new Error('Every human seat must exist.');
  if (activeHumanSeatIds.some((seatId) => seats.find((seat) => seat.id === seatId)?.controller === 'ai')) {
    throw new Error('Every human seat must be controlled by a human.');
  }
  if (humanSeatId !== undefined && humanSeatId !== null && !activeHumanSeatIds.includes(humanSeatId)) {
    throw new Error('The primary human seat must be included in humanSeatIds.');
  }
  const primaryHumanSeatId = humanSeatId || activeHumanSeatIds[0];
  for (const seat of seats) {
    const validation = validatePersonaCard(seat.card);
    if (!validation.valid) throw new Error('Every seat must submit a valid persona card.');
  }
  const random = randomFor(seed);
  const rolePool = seats.length <= 6
    ? ['wolf', 'seer', ...Array(seats.length - 2).fill('villager')]
    : ['wolf', 'wolf', 'seer', 'guardian', ...Array(seats.length - 4).fill('villager')];
  const assigned = Array(seats.length).fill(null);
  const remainingRoles = [...rolePool];
  const requestedRoles = { ...roleAssignments };
  if (rolePreference !== 'random') requestedRoles[primaryHumanSeatId] = rolePreference;
  for (const [seatId, desiredRole] of Object.entries(requestedRoles)) {
    const seatIndex = seats.findIndex((seat) => seat.id === seatId);
    if (seatIndex < 0 || !ROLE_META[desiredRole]) throw new Error('The selected role assignment is invalid.');
    const roleIndex = remainingRoles.indexOf(desiredRole);
    if (roleIndex < 0) throw new Error('The selected role is not available for this room size.');
    remainingRoles.splice(roleIndex, 1);
    assigned[seatIndex] = desiredRole;
  }
  const shuffledRoles = shuffle(remainingRoles, random);
  assigned.forEach((value, index) => { if (value === null) assigned[index] = shuffledRoles.shift(); });
  const state = {
    status: 'in_progress',
    phase: 'night',
    round: 1,
    seats: seats.map((seat) => ({ ...seat, alive: true })),
    roles: Object.fromEntries(seats.map((seat, index) => [seat.id, assigned[index]])),
    humanSeatId: primaryHumanSeatId,
    humanSeatIds: [...activeHumanSeatIds],
    seed: String(seed),
    randomState: hashSeed(seed),
    winners: [],
    tiedSeatIds: [],
    tally: {},
    events: [],
    feed: [],
    scores: Object.fromEntries(seats.map((seat) => [seat.id, 0])),
    proofScores: Object.fromEntries(seats.map((seat) => [seat.id, 0])),
    roundActivity: {},
    roundRatings: {},
    pendingFarewell: null
  };
  addEvent(state, 'game_started', { seatCount: seats.length });
  return state;
}

export function getRoleForViewer(state, seatId, viewerSeatId) {
  if (seatId === viewerSeatId) return state.roles[seatId] || null;
  if (state.roles[viewerSeatId] === 'wolf' && state.roles[seatId] === 'wolf') return 'wolf';
  return null;
}

export function resolveNight(state, options = {}) {
  if (state.status !== 'in_progress' || state.phase !== 'night') throw new Error('Night actions are closed.');
  if (!isPlainObject(options)) throw new Error('Night actions must be an object.');
  const { attackSeatId = null, guardSeatId = null, guardianSeatId = null } = options;
  for (const [label, seatId] of Object.entries({ attackSeatId, guardSeatId, guardianSeatId })) {
    if (seatId !== null && (!isText(seatId) || !seatId.trim())) throw new Error(`${label} must be a seat id or null.`);
  }
  const next = structuredClone(state);
  const alive = aliveSeats(next);
  const wolvesAlive = alive.some((seat) => next.roles[seat.id] === 'wolf');
  if (attackSeatId !== null) {
    const target = alive.find((seat) => seat.id === attackSeatId);
    if (!target || next.roles[attackSeatId] === 'wolf' || !wolvesAlive) throw new Error('The night target is not eligible.');
  }
  let activeGuardianId = guardianSeatId;
  const aliveGuardians = alive.filter((seat) => next.roles[seat.id] === 'guardian');
  if (activeGuardianId !== null) {
    const guardian = alive.find((seat) => seat.id === activeGuardianId);
    if (!guardian || next.roles[activeGuardianId] !== 'guardian') throw new Error('The guardian is not eligible.');
  } else if (guardSeatId !== null && aliveGuardians.length === 1) {
    activeGuardianId = aliveGuardians[0].id;
  }
  if (guardSeatId !== null) {
    if (!alive.some((seat) => seat.id === guardSeatId)) throw new Error('The guard target is not alive.');
    if (activeGuardianId === null) throw new Error('The guardian is not eligible.');
    const lastGuardTargetByGuardian = next.lastGuardTargetByGuardian || {};
    if (lastGuardTargetByGuardian[activeGuardianId] === guardSeatId) {
      throw new Error('The guardian cannot protect the same target on consecutive nights.');
    }
    lastGuardTargetByGuardian[activeGuardianId] = guardSeatId;
    next.lastGuardTargetByGuardian = lastGuardTargetByGuardian;
    next.lastGuardSeatId = guardSeatId;
  }
  const protectedTarget = Boolean(attackSeatId && attackSeatId === guardSeatId);
  addEvent(next, 'night_resolved', { protected: protectedTarget, guardianSeatId: activeGuardianId });
  if (attackSeatId && !protectedTarget) {
    const target = next.seats.find((seat) => seat.id === attackSeatId);
    target.alive = false;
    addEvent(next, 'player_eliminated', { seatId: target.id, source: 'night' });
    next.feed.push({ type: 'system', event: 'night_death', seatId: target.id, round: next.round });
  } else {
    next.feed.push({ type: 'system', event: 'night_safe', round: next.round });
  }
  if (!finishIfTwo(next)) next.phase = 'chat';
  return next;
}

export function advanceDebate(state, options = {}) {
  if (state.status !== 'in_progress' || !DEBATE_PHASES.includes(state.phase)) throw new Error('Debate is not accepting speeches.');
  if (!isPlainObject(options)) throw new Error('Debate submissions must be an object.');
  const { humanText, humanSpeeches = {}, speeches = null, botSpeeches = [] } = options;
  const next = structuredClone(state);
  const phase = next.phase;
  const maximum = MAX_TEXT[phase];
  const humanSeatIds = Array.isArray(next.humanSeatIds) && next.humanSeatIds.length
    ? next.humanSeatIds
    : [next.humanSeatId];
  const humanSubmissions = new Map();
  if (Array.isArray(humanSpeeches)) {
    for (const speech of humanSpeeches) {
      if (!isPlainObject(speech) || !isText(speech.seatId) || !speech.seatId.trim() || humanSubmissions.has(speech.seatId)) {
        throw new Error('A human speech submission is invalid.');
      }
      humanSubmissions.set(speech.seatId, speech.text);
    }
  } else if (isPlainObject(humanSpeeches)) {
    for (const [seatId, text] of Object.entries(humanSpeeches)) {
      if (!seatId.trim() || humanSubmissions.has(seatId)) throw new Error('A human speech submission is invalid.');
      humanSubmissions.set(seatId, text);
    }
  } else {
    throw new Error('humanSpeeches must be an object or array.');
  }
  if (humanText !== null && humanText !== undefined && !humanSubmissions.has(next.humanSeatId)) {
    humanSubmissions.set(next.humanSeatId, humanText);
  }
  if (humanText !== null && humanText !== undefined && !isText(humanText)) throw new Error('humanText must be a string.');
  if (speeches !== null && !Array.isArray(speeches)) throw new Error('speeches must be an array.');
  if (!Array.isArray(botSpeeches)) throw new Error('botSpeeches must be an array.');
  const allSpeeches = speeches ?? botSpeeches;
  const speakers = [];
  const knownSeats = new Map(next.seats.map((seat) => [seat.id, seat]));
  for (const [seatId, text] of humanSubmissions) {
    const seat = knownSeats.get(seatId);
    if (!seat || seat.controller !== 'human' || !seat.alive || !next.humanSeatIds.includes(seatId)) {
      throw new Error('A human speaker is not eligible.');
    }
    if (!isText(text)) throw new Error('A human speech must be a string.');
  }
  for (const humanSeatId of humanSeatIds) {
    const human = knownSeats.get(humanSeatId);
    if (!human?.alive) continue;
    if (!humanSubmissions.has(humanSeatId)) throw new Error('Every active human must submit a speech.');
    const text = humanSubmissions.get(humanSeatId).trim();
    if (!text || text.length > maximum) throw new Error('The speech is empty or too long.');
    speakers.push({ seatId: human.id, text });
  }
  const seen = new Set(speakers.map((speaker) => speaker.seatId));
  for (const speech of allSpeeches) {
    if (!isPlainObject(speech) || !isText(speech.seatId) || !speech.seatId.trim() || !isText(speech.text)) throw new Error('An AI speech submission is invalid.');
    const seat = knownSeats.get(speech.seatId);
    if (!seat || !seat.alive || seen.has(seat.id) || seat.controller !== 'ai') throw new Error('The AI speaker is not eligible.');
    const text = speech.text.trim();
    if (!text || text.length > maximum) throw new Error('An AI speech is empty or too long.');
    seen.add(seat.id);
    speakers.push({ seatId: seat.id, text, source: speech.source === 'model' ? 'model' : 'simulation' });
  }
  const requiredAiIds = next.seats.filter((seat) => seat.alive && seat.controller === 'ai').map((seat) => seat.id);
  if (requiredAiIds.some((seatId) => !seen.has(seatId))) throw new Error('Every active AI must submit a speech.');
  if (speakers.length === 0) throw new Error('At least one participant must speak.');
  for (const speaker of speakers) {
    next.feed.push({ type: 'speech', seatId: speaker.seatId, phase, text: speaker.text, source: speaker.source || 'human', round: next.round });
    next.roundActivity[speaker.seatId] = next.roundActivity[speaker.seatId] || {};
    next.roundActivity[speaker.seatId][phase] = true;
    addEvent(next, 'speech_submitted', { seatId: speaker.seatId, phase });
  }
  const phaseIndex = DEBATE_PHASES.indexOf(phase);
  next.phase = phaseIndex === DEBATE_PHASES.length - 1 ? 'voting' : DEBATE_PHASES[phaseIndex + 1];
  return next;
}

function tallyVotes(votes) {
  const tally = {};
  for (const targetId of Object.values(votes)) tally[targetId] = (tally[targetId] || 0) + 1;
  return tally;
}

function validateVotes(state, votes, eligibleTargets = null) {
  if (!isPlainObject(votes)) throw new Error('Votes must be an object.');
  const alive = aliveSeats(state);
  const aliveIds = new Set(alive.map((seat) => seat.id));
  const allowed = eligibleTargets ? new Set(eligibleTargets) : aliveIds;
  for (const seat of alive) {
    const target = votes[seat.id];
    if (!isText(target) || !target.trim() || !aliveIds.has(target) || !allowed.has(target) || target === seat.id) throw new Error('A vote contains an ineligible target.');
  }
  for (const voter of Object.keys(votes)) if (!aliveIds.has(voter)) throw new Error('A dead player cannot vote.');
}

function eliminateByVote(state, targetId, source = 'vote') {
  const target = state.seats.find((seat) => seat.id === targetId);
  if (!target || !target.alive || aliveSeats(state).length <= 2) throw new Error('The target cannot be eliminated.');
  target.alive = false;
  addEvent(state, 'player_eliminated', { seatId: targetId, source });
  state.pendingFarewell = { seatId: targetId, source };
  state.phase = 'farewell';
}

export function submitFarewell(state, options = {}) {
  if (state.status !== 'in_progress' || state.phase !== 'farewell') throw new Error('Farewell is not open.');
  if (!isPlainObject(options)) throw new Error('Farewell submission must be an object.');
  const { seatId, text, source = 'human' } = options;
  if (!isText(seatId) || !seatId.trim() || !isText(text) || !VALID_FAREWELL_SOURCES.has(source)) throw new Error('Farewell submission is invalid.');
  const next = structuredClone(state);
  const target = next.seats.find((seat) => seat.id === seatId);
  if (!target || target.alive || next.pendingFarewell?.seatId !== seatId) throw new Error('Only the eliminated player may give a farewell.');
  const value = text.trim();
  if (!value || value.length > 500) throw new Error('The farewell must contain 1 to 500 characters.');
  next.feed.push({ type: 'farewell', seatId, phase: 'farewell', text: value, source: source === 'model' ? 'model' : source === 'simulation' ? 'simulation' : 'human', round: next.round });
  addEvent(next, 'farewell_submitted', { seatId });
  next.pendingFarewell = null;
  if (!finishIfTwo(next)) {
    next.round += 1;
    next.phase = 'night';
    next.roundActivity = {};
    next.roundRatings = {};
  }
  return next;
}

function seedNext(state) {
  let value = state.randomState || 1;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  state.randomState = value >>> 0;
  return state.randomState / 4294967296;
}

export function resolveVote(state, votes) {
  if (state.status !== 'in_progress' || state.phase !== 'voting') throw new Error('Voting is closed.');
  validateVotes(state, votes);
  const next = structuredClone(state);
  next.tally = tallyVotes(votes);
  const highest = Math.max(...Object.values(next.tally));
  const leaders = Object.keys(next.tally).filter((id) => next.tally[id] === highest);
  if (leaders.length > 1) {
    next.phase = 'tie_break';
    next.tiedSeatIds = leaders;
    addEvent(next, 'vote_tie', { tiedSeatIds: [...leaders] });
    return next;
  }
  const targetId = leaders[0];
  addEvent(next, 'vote_resolved', { targetSeatId: targetId, tally: { ...next.tally } });
  eliminateByVote(next, targetId);
  return next;
}

export function resolveTieBreak(state, votes) {
  if (state.status !== 'in_progress' || state.phase !== 'tie_break' || state.tiedSeatIds.length < 2) throw new Error('There is no active tie-break.');
  validateVotes(state, votes, state.tiedSeatIds);
  const next = structuredClone(state);
  next.tally = tallyVotes(votes);
  const highest = Math.max(...Object.values(next.tally));
  const finalists = Object.keys(next.tally).filter((id) => next.tally[id] === highest);
  const targetId = finalists[Math.floor(seedNext(next) * finalists.length)];
  addEvent(next, 'tie_break_resolved', { targetSeatId: targetId, finalistSeatIds: finalists, tally: { ...next.tally } });
  eliminateByVote(next, targetId, 'tie_break');
  return next;
}

export function getAliveSeats(state) {
  return aliveSeats(state);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 3;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const PROOF_MARKERS = {
  evidence: /(?:evidence|record|timeline|fact|because|source|round|night|vote|event|log|证据|记录|时间线|事实|因为|来源|轮|昨夜|投票|事件)/giu,
  questions: /(?:\?|？|why|how|what|who|which|为何|为什么|如何|谁|哪一条)/giu,
  revisions: /(?:correct|revise|change|admit|retract|wrong|update|纠正|修正|承认|改变|收回|我错了|补充)/giu
};

function countMarkers(text, pattern) {
  return [...String(text || '').matchAll(pattern)].length;
}

/**
 * Score only observable in-game debate behavior. It never estimates a player's
 * real identity, model origin, latency, accent, or writing style.
 */
export function scorePublicProof(state, seatId) {
  const speeches = state.feed.filter((item) => item.type === 'speech' && item.round === state.round && item.seatId === seatId);
  const text = speeches.map((item) => item.text).join(' ');
  const evidence = Math.min(25, countMarkers(text, PROOF_MARKERS.evidence) * 5);
  const questions = Math.min(15, countMarkers(text, PROOF_MARKERS.questions) * 5);
  const revisions = Math.min(15, countMarkers(text, PROOF_MARKERS.revisions) * 7);
  const otherNames = state.seats
    .filter((seat) => seat.id !== seatId)
    .flatMap((seat) => [seat.id, seat.card?.name])
    .filter(Boolean);
  const interaction = Math.min(15, otherNames.reduce((count, name) => count + (text.includes(String(name)) ? 1 : 0), 0) * 5);
  const phaseCoverage = Math.min(DEBATE_PHASES.length, new Set(speeches.map((item) => item.phase)).size);
  const consistency = Math.round((phaseCoverage / DEBATE_PHASES.length) * 20);
  const total = evidence + questions + revisions + interaction + consistency;
  return { evidence, questions, revisions, interaction, consistency, total };
}

export function applyRatings(state, ratings = {}) {
  if (state.status !== 'in_progress') throw new Error('This game is already finished.');
  if (state.phase !== 'voting') throw new Error('Ratings can only be resolved before voting.');
  if (Object.keys(state.roundRatings || {}).length > 0) throw new Error('Ratings for this round have already been resolved.');
  if (!isPlainObject(ratings)) throw new Error('Ratings must be an object.');
  const next = structuredClone(state);
  const alive = aliveSeats(next);
  const weight = { clarity: 20, relevance: 20, evidence: 20, interaction: 15, persona: 10 };
  const metrics = Object.keys(weight);
  const aliveIds = new Set(alive.map((seat) => seat.id));
  for (const [targetId, targetRatings] of Object.entries(ratings)) {
    if (!aliveIds.has(targetId) || !isPlainObject(targetRatings)) throw new Error('A rating target is invalid.');
    for (const dimension of Object.keys(targetRatings)) {
      if (!metrics.includes(dimension)) throw new Error('A rating dimension is invalid.');
    }
  }
  for (const target of alive) {
    for (const dimension of metrics) {
      const value = ratings[target.id]?.[dimension];
      if (value === undefined || value === null) continue;
      if (!Array.isArray(value)) throw new Error('Ratings must be submitted as an array.');
      const seenRaters = new Set();
      for (const rating of value) {
        const raterId = rating?.raterId;
        const score = rating?.score;
        if (!alive.some((seat) => seat.id === raterId) || raterId === target.id || seenRaters.has(raterId) || !Number.isInteger(score) || score < 0 || score > 5) throw new Error('A peer rating is invalid.');
        seenRaters.add(raterId);
      }
    }
  }
  for (const target of alive) {
    const bucket = {};
    let subjective = 0;
    for (const dimension of metrics) {
      const values = Array.isArray(ratings[target.id]?.[dimension]) ? ratings[target.id][dimension].map((rating) => rating.score) : [];
      const value = values.length < 2 ? 3 : median(values);
      bucket[dimension] = value;
      subjective += (value / 5) * weight[dimension];
    }
    const completed = Object.entries(next.roundActivity[target.id] || {}).filter(([phase, done]) => done && phase !== 'vote').length;
    const objective = Math.min(15, completed * 6 + (next.roundActivity[target.id]?.vote ? 3 : 0));
    bucket.participation = objective;
    const proof = scorePublicProof(next, target.id);
    bucket.proof = proof.total;
    bucket.proofBreakdown = proof;
    bucket.total = Math.round((subjective + objective) * 10) / 10;
    next.roundRatings[target.id] = bucket;
    next.proofScores[target.id] = Math.round(((next.proofScores[target.id] || 0) + proof.total) * 10) / 10;
    next.scores[target.id] = Math.round(((next.scores[target.id] || 0) + bucket.total) * 10) / 10;
  }
  addEvent(next, 'ratings_resolved', { seatCount: alive.length });
  return next;
}
