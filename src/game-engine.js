export const ROLE_META = {
  wolf: { zh: '狼人', en: 'Werewolf', side: 'moon' },
  seer: { zh: '预言家', en: 'Seer', side: 'town' },
  guardian: { zh: '守卫', en: 'Guardian', side: 'town' },
  villager: { zh: '村民', en: 'Villager', side: 'town' }
};

export const DEBATE_PHASES = ['opening', 'cross', 'rebuttal1', 'rebuttal2', 'closing'];

const CARD_FIELDS = ['name', 'age', 'zodiac', 'mbti', 'occupation', 'motive', 'voice'];
const MAX_TEXT = { opening: 800, cross: 500, rebuttal1: 500, rebuttal2: 500, closing: 300 };

export function validatePersonaCard(card) {
  const errors = {};
  if (!card || typeof card !== 'object') return { valid: false, errors: { card: 'required' } };
  for (const field of CARD_FIELDS) {
    const value = card[field];
    if (value === undefined || value === null || String(value).trim() === '') errors[field] = 'required';
  }
  if (card.name && String(card.name).trim().length > 32) errors.name = 'too_long';
  if (card.age !== undefined && (!Number.isInteger(Number(card.age)) || Number(card.age) < 0 || Number(card.age) > 120)) errors.age = 'out_of_range';
  if (card.occupation && String(card.occupation).length > 60) errors.occupation = 'too_long';
  if (card.motive && String(card.motive).length > 240) errors.motive = 'too_long';
  if (card.voice && String(card.voice).length > 240) errors.voice = 'too_long';
  if (card.background && String(card.background).length > 500) errors.background = 'too_long';
  if (card.values && (!Array.isArray(card.values) || card.values.length > 5)) errors.values = 'invalid';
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

export function createGame({ seats, humanSeatId, rolePreference = 'random', roleAssignments = {}, seed = 'midnight-demo' }) {
  if (!Array.isArray(seats) || seats.length < 5 || seats.length > 12) throw new Error('A game needs 5 to 12 seats.');
  const ids = new Set(seats.map((seat) => seat.id));
  if (ids.size !== seats.length) throw new Error('Seat ids must be unique.');
  if (!ids.has(humanSeatId)) throw new Error('The human seat must exist.');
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
  if (rolePreference !== 'random') requestedRoles[humanSeatId] = rolePreference;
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
    humanSeatId,
    seed: String(seed),
    randomState: hashSeed(seed),
    winners: [],
    tiedSeatIds: [],
    tally: {},
    events: [],
    feed: [],
    scores: Object.fromEntries(seats.map((seat) => [seat.id, 0])),
    roundActivity: {},
    roundRatings: {}
  };
  addEvent(state, 'game_started', { seatCount: seats.length });
  return state;
}

export function getRoleForViewer(state, seatId, viewerSeatId) {
  if (seatId === viewerSeatId) return state.roles[seatId] || null;
  if (state.roles[viewerSeatId] === 'wolf' && state.roles[seatId] === 'wolf') return 'wolf';
  return null;
}

export function resolveNight(state, { attackSeatId = null, guardSeatId = null } = {}) {
  if (state.status !== 'in_progress' || state.phase !== 'night') throw new Error('Night actions are closed.');
  const next = structuredClone(state);
  const alive = aliveSeats(next);
  const wolvesAlive = alive.some((seat) => next.roles[seat.id] === 'wolf');
  if (attackSeatId !== null) {
    const target = alive.find((seat) => seat.id === attackSeatId);
    if (!target || next.roles[attackSeatId] === 'wolf' || !wolvesAlive) throw new Error('The night target is not eligible.');
  }
  if (guardSeatId !== null && !alive.some((seat) => seat.id === guardSeatId)) throw new Error('The guard target is not alive.');
  addEvent(next, 'night_resolved', { protected: Boolean(attackSeatId && attackSeatId === guardSeatId) });
  if (attackSeatId && attackSeatId !== guardSeatId) {
    const target = next.seats.find((seat) => seat.id === attackSeatId);
    target.alive = false;
    addEvent(next, 'player_eliminated', { seatId: target.id, source: 'night' });
    next.feed.push({ type: 'system', event: 'night_death', seatId: target.id, round: next.round });
  } else {
    next.feed.push({ type: 'system', event: 'night_safe', round: next.round });
  }
  if (!finishIfTwo(next)) next.phase = 'opening';
  return next;
}

export function advanceDebate(state, { humanText, botSpeeches = [] }) {
  if (state.status !== 'in_progress' || !DEBATE_PHASES.includes(state.phase)) throw new Error('Debate is not accepting speeches.');
  const next = structuredClone(state);
  const phase = next.phase;
  const maximum = MAX_TEXT[phase];
  const human = next.seats.find((seat) => seat.id === next.humanSeatId);
  const speakers = [];
  if (human?.alive && humanText !== null && humanText !== undefined) {
    const text = String(humanText).trim();
    if (!text || text.length > maximum) throw new Error('The speech is empty or too long.');
    speakers.push({ seatId: human.id, text });
  }
  const seen = new Set(speakers.map((speaker) => speaker.seatId));
  for (const speech of botSpeeches) {
    const seat = next.seats.find((item) => item.id === speech.seatId);
    if (!seat || !seat.alive || seen.has(seat.id) || seat.controller !== 'ai') throw new Error('The AI speaker is not eligible.');
    const text = String(speech.text || '').trim();
    if (!text || text.length > maximum) throw new Error('An AI speech is empty or too long.');
    seen.add(seat.id);
    speakers.push({ seatId: seat.id, text, source: speech.source === 'model' ? 'model' : 'simulation' });
  }
  if (human?.alive && !seen.has(human.id)) throw new Error('The active human must submit a speech.');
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
  const alive = aliveSeats(state);
  const aliveIds = new Set(alive.map((seat) => seat.id));
  const allowed = eligibleTargets ? new Set(eligibleTargets) : aliveIds;
  for (const seat of alive) {
    const target = votes[seat.id];
    if (!target || !aliveIds.has(target) || !allowed.has(target) || target === seat.id) throw new Error('A vote contains an ineligible target.');
  }
  for (const voter of Object.keys(votes)) if (!aliveIds.has(voter)) throw new Error('A dead player cannot vote.');
}

function eliminateByVote(state, targetId, source = 'vote') {
  const target = state.seats.find((seat) => seat.id === targetId);
  if (!target || !target.alive || aliveSeats(state).length <= 2) throw new Error('The target cannot be eliminated.');
  target.alive = false;
  addEvent(state, 'player_eliminated', { seatId: targetId, source });
  nextRoundOrFinish(state);
}

function nextRoundOrFinish(state) {
  if (!finishIfTwo(state)) {
    state.round += 1;
    state.phase = 'night';
    state.roundActivity = {};
    state.roundRatings = {};
  }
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

export function applyRatings(state, ratings = {}) {
  if (state.status !== 'in_progress') throw new Error('This game is already finished.');
  if (state.phase !== 'voting') throw new Error('Ratings can only be resolved before voting.');
  if (Object.keys(state.roundRatings || {}).length > 0) throw new Error('Ratings for this round have already been resolved.');
  const next = structuredClone(state);
  const alive = aliveSeats(next);
  const weight = { clarity: 20, relevance: 20, evidence: 20, interaction: 15, persona: 10 };
  const metrics = Object.keys(weight);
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
    const completed = Object.values(next.roundActivity[target.id] || {}).filter(Boolean).length;
    const objective = Math.min(15, completed * 3);
    bucket.participation = objective;
    bucket.total = Math.round((subjective + objective) * 10) / 10;
    next.roundRatings[target.id] = bucket;
    next.scores[target.id] = Math.round(((next.scores[target.id] || 0) + bucket.total) * 10) / 10;
  }
  addEvent(next, 'ratings_resolved', { seatCount: alive.length });
  return next;
}
