import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEBATE_PHASES,
  advanceDebate,
  applyRatings,
  createGame,
  getAliveSeats,
  getRoleForViewer,
  resolveNight,
  resolveTieBreak,
  resolveVote,
  submitFarewell,
  scorePublicProof,
  validatePersonaCard
} from '../src/game-engine.js';

function card(index) {
  return {
    schema_version: 1,
    locale: 'bilingual',
    name: `Player ${index}`,
    age: 25 + index,
    zodiac: 'Gemini',
    mbti: 'INTJ',
    occupation: 'Archivist',
    background: 'Keeps a careful record of the village.',
    motive: 'Find the truth before the last bell.',
    values: ['evidence', 'trust'],
    voice: 'Speaks calmly and asks precise questions.'
  };
}

function game(count = 5, rolePreference = 'wolf', seed = 'test-seed', roleAssignments = {}) {
  const seats = Array.from({ length: count }, (_, index) => ({
    id: `p${index}`,
    controller: index === 0 ? 'human' : 'ai',
    provider: 'offline',
    model: 'simulated',
    card: card(index)
  }));
  return createGame({ seats, humanSeatId: 'p0', rolePreference, roleAssignments, seed });
}

function advanceAllDebate(state) {
  let next = state;
  for (const phase of DEBATE_PHASES) {
    assert.equal(next.phase, phase);
    const botSpeeches = getAliveSeats(next)
      .filter((seat) => seat.controller === 'ai')
      .map((seat) => ({ seatId: seat.id, text: `Evidence for ${phase} from ${seat.id}.` }));
    next = advanceDebate(next, {
      humanText: `My ${phase} statement contains evidence.`,
      botSpeeches
    });
  }
  assert.equal(next.phase, 'voting');
  return next;
}

function nonWolfTarget(state, excluded = []) {
  return getAliveSeats(state).find((seat) => state.roles[seat.id] !== 'wolf' && !excluded.includes(seat.id))?.id;
}

function votesToEliminate(state, targetId) {
  const votes = {};
  for (const seat of getAliveSeats(state)) {
    if (seat.id !== targetId) {
      votes[seat.id] = targetId;
    } else {
      const alternative = getAliveSeats(state).find((candidate) => candidate.id !== targetId);
      votes[seat.id] = alternative.id;
    }
  }
  return votes;
}

test('persona cards are required and creation assigns a requested available role', () => {
  assert.equal(validatePersonaCard(card(0)).valid, true);
  assert.equal(validatePersonaCard({ ...card(0), age: 121 }).valid, false);
  assert.equal(validatePersonaCard([]).valid, false);
  assert.equal(validatePersonaCard({ ...card(0), name: { value: 'bad' } }).valid, false);
  assert.equal(validatePersonaCard({ ...card(0), age: '   ' }).valid, false);
  assert.equal(validatePersonaCard({ ...card(0), values: ['evidence', { value: 'bad' }] }).valid, false);
  assert.throws(() => game(4), /5 to 12/);

  const first = game(7, 'guardian', 'same-seed');
  const second = game(7, 'guardian', 'same-seed');
  assert.equal(first.roles.p0, 'guardian');
  assert.deepEqual(first.roles, second.roles);
  assert.equal(new Set(Object.values(first.roles)).size, 4);
  assert.equal(first.status, 'in_progress');
  assert.equal(first.phase, 'night');

  const fixedRoles = game(7, 'wolf', 'fixed', { p1: 'seer', p2: 'guardian' });
  assert.equal(fixedRoles.roles.p0, 'wolf');
  assert.equal(fixedRoles.roles.p1, 'seer');
  assert.equal(fixedRoles.roles.p2, 'guardian');
  assert.throws(() => game(7, 'wolf', 'role-conflict', { p1: 'seer', p2: 'seer' }), /available|conflict|quota/i);
  const seats = Array.from({ length: 5 }, (_, index) => ({
    id: `seat${index}`,
    controller: index === 0 ? 'ai' : 'human',
    card: card(index)
  }));
  assert.throws(() => createGame({ seats, humanSeatIds: ['seat0'], seed: 'controller-guard' }), /controlled by a human/);
  assert.throws(() => createGame({ seats: [null, ...seats.slice(1)], humanSeatIds: ['seat1'], seed: 'bad-seat' }), /seat|controller/i);
  assert.throws(() => createGame({ seats, humanSeatIds: ['seat1', 'seat1'], seed: 'duplicate-human' }), /unique/i);
});

test('hidden roles are visible only to the player and fellow wolves', () => {
  const state = game(7, 'wolf');
  const wolves = Object.entries(state.roles).filter(([, role]) => role === 'wolf').map(([id]) => id);
  const nonWolf = Object.keys(state.roles).find((id) => state.roles[id] !== 'wolf');

  assert.equal(getRoleForViewer(state, 'p0', 'p0'), 'wolf');
  assert.equal(getRoleForViewer(state, wolves[1], 'p0'), 'wolf');
  assert.equal(getRoleForViewer(state, nonWolf, 'p0'), null);
  assert.equal(getRoleForViewer(state, nonWolf, nonWolf), state.roles[nonWolf]);
  assert.equal(getRoleForViewer(state, wolves[0], nonWolf), null);
});

test('night actions allow a guardian rescue and an empty attack', () => {
  const guarded = game(7, 'guardian');
  const wolfId = Object.keys(guarded.roles).find((id) => guarded.roles[id] === 'wolf');
  const targetId = nonWolfTarget(guarded);
  assert.notEqual(guarded.roles[targetId], 'wolf');
  const rescued = resolveNight(guarded, { attackSeatId: targetId, guardSeatId: targetId });
  assert.equal(rescued.seats.find((seat) => seat.id === targetId).alive, true);
  assert.equal(rescued.phase, 'chat');
  assert.equal(rescued.feed.at(-1).event, 'night_safe');
  assert.ok(wolfId);

  const emptyAttack = resolveNight(game(5), {});
  assert.equal(getAliveSeats(emptyAttack).length, 5);
  assert.equal(emptyAttack.phase, 'chat');
});

test('two group chat windows require an eligible human and eligible AI speeches', () => {
  const state = resolveNight(game(5), {});
  assert.throws(() => advanceDebate(state, { humanText: '  ', botSpeeches: [] }), /empty or too long/);
  assert.throws(
    () => advanceDebate(state, { humanText: 'I have evidence.', botSpeeches: [{ seatId: 'p0', text: 'Duplicate speaker.' }] }),
    /not eligible/
  );

  const afterDebate = advanceAllDebate(state);
  assert.equal(afterDebate.phase, 'voting');
  assert.equal(afterDebate.feed.filter((event) => event.type === 'speech').length, 2 * 5);
  assert.throws(() => advanceDebate(afterDebate, { humanText: 'Too late.' }), /not accepting/);
});

test('debate rejects malformed, duplicate, unknown, and dead submissions without mutating state', () => {
  const initial = game(5);
  const deadSeatId = nonWolfTarget(initial);
  const state = resolveNight(initial, { attackSeatId: deadSeatId });
  const aiSpeeches = getAliveSeats(state).filter((seat) => seat.controller === 'ai').map((seat) => ({ seatId: seat.id, text: `Evidence from ${seat.id}.` }));
  assert.throws(() => advanceDebate(state, { humanText: 42, botSpeeches: aiSpeeches }), /string/);
  assert.throws(() => advanceDebate(state, { humanText: 'Valid human.', botSpeeches: null }), /array/);
  assert.throws(() => advanceDebate(state, { humanText: 'Valid human.', humanSpeeches: [{ seatId: 'p0', text: 'A' }, { seatId: 'p0', text: 'B' }], botSpeeches: aiSpeeches }), /invalid/);
  assert.throws(() => advanceDebate(state, { humanText: 'Valid human.', humanSpeeches: { ghost: 'Unknown speaker.' }, botSpeeches: aiSpeeches }), /not eligible/);
  assert.throws(() => advanceDebate(state, { humanText: 'Valid human.', botSpeeches: [{ seatId: deadSeatId, text: 'Dead player.' }, ...aiSpeeches] }), /not eligible/);
  assert.throws(() => advanceDebate(state, { humanText: 'Valid human.', botSpeeches: aiSpeeches.slice(1) }), /Every active AI/);
  assert.equal(state.phase, 'chat');
  assert.equal(state.feed.length, 1);
});

test('multiple human seats must each submit a speech while legacy humanText stays compatible', () => {
  const seats = Array.from({ length: 5 }, (_, index) => ({
    id: `p${index}`,
    controller: index < 2 ? 'human' : 'ai',
    provider: index < 2 ? 'local' : 'offline',
    model: index < 2 ? 'human' : 'simulated',
    card: card(index)
  }));
  const initial = createGame({ seats, humanSeatIds: ['p0', 'p1'], seed: 'multi-human' });
  assert.deepEqual(initial.humanSeatIds, ['p0', 'p1']);
  assert.equal(initial.humanSeatId, 'p0');
  const state = resolveNight(initial, {});
  const botSpeeches = getAliveSeats(state)
    .filter((seat) => seat.controller === 'ai')
    .map((seat) => ({ seatId: seat.id, text: `Statement from ${seat.id}.` }));
  assert.throws(() => advanceDebate(state, { humanText: 'Only one human spoke.', botSpeeches }), /Every active human/);
  const advanced = advanceDebate(state, {
    humanSpeeches: { p0: 'Human one evidence.', p1: 'Human two evidence.' },
    botSpeeches
  });
  assert.equal(advanced.phase, 'chat_followup');
  assert.equal(advanced.feed.filter((event) => event.type === 'speech').length, 5);
});

test('a guardian cannot protect the same target on consecutive nights', () => {
  const initial = game(7, 'guardian', 'guardian-repeat');
  const guardianSeatId = Object.keys(initial.roles).find((id) => initial.roles[id] === 'guardian');
  const targetId = nonWolfTarget(initial, [guardianSeatId]);
  const firstNight = resolveNight(initial, {
    attackSeatId: targetId,
    guardSeatId: targetId,
    guardianSeatId
  });
  assert.equal(firstNight.seats.find((seat) => seat.id === targetId).alive, true);
  const secondNightState = structuredClone(firstNight);
  secondNightState.phase = 'night';
  secondNightState.round += 1;
  assert.throws(
    () => resolveNight(secondNightState, { attackSeatId: targetId, guardSeatId: targetId, guardianSeatId }),
    /consecutive nights/
  );
  const nextTarget = nonWolfTarget(secondNightState, [guardianSeatId, targetId]);
  const thirdNight = resolveNight(secondNightState, { attackSeatId: nextTarget, guardSeatId: nextTarget, guardianSeatId });
  assert.equal(thirdNight.seats.find((seat) => seat.id === nextTarget).alive, true);
});

test('eliminated players cannot use night actions, chat, or vote', () => {
  const initial = game(7, 'wolf', 'dead-role', { p1: 'guardian' });
  const guardianSeatId = Object.keys(initial.roles).find((id) => initial.roles[id] === 'guardian');
  const firstNight = resolveNight(initial, { attackSeatId: guardianSeatId });
  const dead = firstNight.seats.find((seat) => seat.id === guardianSeatId);
  assert.equal(dead.alive, false);
  const nextNight = structuredClone(firstNight);
  nextNight.phase = 'night';
  assert.throws(() => resolveNight(nextNight, { guardianSeatId, guardSeatId: 'p0' }), /guardian is not eligible/);

  const chatState = { ...firstNight, phase: 'chat' };
  const bots = getAliveSeats(chatState).filter((seat) => seat.controller === 'ai').map((seat) => ({ seatId: seat.id, text: 'Living player evidence.' }));
  assert.throws(() => advanceDebate(chatState, { humanText: 'Living human evidence.', botSpeeches: [...bots, { seatId: guardianSeatId, text: 'Dead player speech.' }] }), /not eligible/);

  const votingState = advanceAllDebate(chatState);
  const votes = votesToEliminate(votingState, nonWolfTarget(votingState));
  votes[guardianSeatId] = 'p0';
  assert.throws(() => resolveVote(votingState, votes), /dead player/);
});

test('votes reject omissions and self-votes, and a tie-break can eliminate only a tied candidate', () => {
  const state = advanceAllDebate(resolveNight(game(5), {}));
  const invalidVotes = votesToEliminate(state, 'p1');
  delete invalidVotes.p4;
  assert.throws(() => resolveVote(state, invalidVotes), /ineligible/);

  const selfVote = votesToEliminate(state, 'p1');
  selfVote.p1 = 'p1';
  assert.throws(() => resolveVote(state, selfVote), /ineligible/);

  const tied = resolveVote(state, {
    p0: 'p1',
    p1: 'p0',
    p2: 'p0',
    p3: 'p1',
    p4: 'p3'
  });
  assert.equal(tied.phase, 'tie_break');
  assert.deepEqual(new Set(tied.tiedSeatIds), new Set(['p0', 'p1']));
  assert.throws(() => resolveTieBreak(tied, {
    p0: 'p1', p1: 'p0', p2: 'p3', p3: 'p1', p4: 'p0'
  }), /ineligible/);

  const resolved = resolveTieBreak(tied, {
    p0: 'p1', p1: 'p0', p2: 'p0', p3: 'p1', p4: 'p0'
  });
  assert.equal(resolved.status, 'in_progress');
  assert.equal(resolved.phase, 'farewell');
  const afterFarewell = submitFarewell(resolved, { seatId: resolved.pendingFarewell.seatId, text: 'Farewell.', source: 'simulation' });
  assert.equal(afterFarewell.phase, 'night');
  assert.equal(getAliveSeats(afterFarewell).length, 4);
  assert.ok(tied.tiedSeatIds.includes(resolved.events.find((event) => event.type === 'tie_break_resolved').targetSeatId));
});

test('night resolution ends a three-player game with exactly two shared winners', () => {
  let state = game(5, 'wolf');
  const firstVictim = nonWolfTarget(state);
  state = resolveNight(state, { attackSeatId: firstVictim });

  state = advanceAllDebate(state);
  state = resolveVote(state, votesToEliminate(state, nonWolfTarget(state)));
  assert.equal(state.phase, 'farewell');
  state = submitFarewell(state, { seatId: state.pendingFarewell.seatId, text: 'I leave one final public clue.', source: 'simulation' });
  assert.equal(getAliveSeats(state).length, 3);
  assert.equal(state.phase, 'night');

  state = resolveNight(state, { attackSeatId: nonWolfTarget(state) });
  assert.equal(state.status, 'finished');
  assert.equal(state.phase, 'finished');
  assert.equal(getAliveSeats(state).length, 2);
  assert.deepEqual(new Set(state.winners), new Set(getAliveSeats(state).map((seat) => seat.id)));
  assert.equal(state.events.filter((event) => event.type === 'game_finished').length, 1);
});

test('vote resolution ends a game at two players and blocks further voting', () => {
  let state = game(5, 'wolf');
  state = resolveNight(state, { attackSeatId: nonWolfTarget(state) });
  state = resolveVote(advanceAllDebate(state), votesToEliminate(state, nonWolfTarget(state)));
  state = submitFarewell(state, { seatId: state.pendingFarewell.seatId, text: 'Farewell.', source: 'simulation' });
  assert.equal(getAliveSeats(state).length, 3);

  state = resolveNight(state, {});
  state = advanceAllDebate(state);
  const targetId = nonWolfTarget(state);
  state = resolveVote(state, votesToEliminate(state, targetId));
  assert.equal(state.phase, 'farewell');
  state = submitFarewell(state, { seatId: state.pendingFarewell.seatId, text: 'I leave one final public clue.', source: 'simulation' });
  assert.equal(state.status, 'finished');
  assert.equal(getAliveSeats(state).length, 2);
  assert.deepEqual(new Set(state.winners), new Set(getAliveSeats(state).map((seat) => seat.id)));
  assert.throws(() => resolveVote(state, {}), /closed/);
});

test('ratings are bound to unique, living peer raters during voting and leave source state unchanged', () => {
  const initial = game(5, 'wolf');
  assert.throws(() => applyRatings(initial, {}), /before voting/);
  const deadSeatId = nonWolfTarget(initial);
  let state = resolveNight(initial, { attackSeatId: deadSeatId });
  state = advanceAllDebate(state);

  const survivorIds = getAliveSeats(state).map((seat) => seat.id);
  const targetId = survivorIds[0];
  const raterA = survivorIds[1];
  const raterB = survivorIds[2];
  assert.throws(() => applyRatings(state, { [targetId]: { clarity: [{ raterId: targetId, score: 3 }] } }), /invalid/);
  assert.throws(() => applyRatings(state, { [targetId]: { clarity: [{ raterId: raterA, score: 3 }, { raterId: raterA, score: 5 }] } }), /invalid/);
  assert.throws(() => applyRatings(state, { [targetId]: { clarity: [{ raterId: deadSeatId, score: 4 }] } }), /invalid/);
  assert.throws(() => applyRatings(state, { [targetId]: { clarity: [{ raterId: raterA, score: 6 }] } }), /invalid/);
  assert.throws(() => applyRatings(state, { [targetId]: { clarity: [{ raterId: raterA, score: -1 }] } }), /invalid/);

  const rated = applyRatings(state, {
    [targetId]: { clarity: [{ raterId: raterA, score: 0 }, { raterId: raterB, score: 5 }] }
  });
  assert.equal(rated.roundRatings[targetId].clarity, 2.5);
  assert.equal(rated.roundRatings[targetId].total, 61);
  assert.equal(state.roundRatings[targetId], undefined);
  assert.equal(state.scores[targetId], 0, 'rating must leave the input state unchanged');
  assert.throws(() => applyRatings(rated, {}), /already been resolved/);
  assert.throws(() => applyRatings(state, null), /object/);
  assert.throws(() => applyRatings(state, { ghost: {} }), /target/);
  assert.throws(() => applyRatings(state, { [targetId]: { unknown: [] } }), /dimension/);
  assert.throws(() => applyRatings(state, { [targetId]: { clarity: [{ raterId: raterA, score: '3' }] } }), /invalid/);
});

test('farewell accepts one typed submission and leaves failed attempts retryable', () => {
  const voting = advanceAllDebate(resolveNight(game(5), {}));
  const eliminated = resolveVote(voting, votesToEliminate(voting, 'p1'));
  assert.equal(eliminated.phase, 'farewell');
  assert.throws(() => submitFarewell(eliminated, { seatId: eliminated.pendingFarewell.seatId, text: 7, source: 'simulation' }), /invalid/);
  assert.throws(() => submitFarewell(eliminated, { seatId: 'p0', text: 'Wrong player.', source: 'simulation' }), /Only the eliminated/);
  assert.throws(() => submitFarewell(eliminated, { seatId: eliminated.pendingFarewell.seatId, text: 'Unknown source.', source: 'provider' }), /invalid/);
  assert.equal(eliminated.pendingFarewell.seatId, 'p1');
  const finishedRound = submitFarewell(eliminated, { seatId: 'p1', text: 'One final clue.', source: 'simulation' });
  assert.equal(finishedRound.pendingFarewell, null);
  assert.equal(finishedRound.feed.filter((item) => item.type === 'farewell').length, 1);
  assert.throws(() => submitFarewell(finishedRound, { seatId: 'p1', text: 'Duplicate farewell.', source: 'simulation' }), /not open|closed/);
});

test('proof scoring rewards public evidence, questions, revisions, interaction, and coverage', () => {
  let state = resolveNight(game(5), {});
  state = advanceDebate(state, {
    humanText: 'I correct my first read. The public timeline and Player 1 record raise a question: why?',
    botSpeeches: getAliveSeats(state).filter((seat) => seat.controller === 'ai').map((seat) => ({ seatId: seat.id, text: `Evidence from the record for ${seat.id}.` }))
  });
  const target = state.humanSeatId;
  const firstRoundProof = scorePublicProof(state, target);
  assert.ok(firstRoundProof.evidence > 0);
  assert.ok(firstRoundProof.questions > 0);
  assert.ok(firstRoundProof.revisions > 0);
  assert.ok(firstRoundProof.interaction > 0);
  assert.equal(firstRoundProof.consistency, 10);

  for (const phase of DEBATE_PHASES.slice(1)) {
    const botSpeeches = getAliveSeats(state).filter((seat) => seat.controller === 'ai').map((seat) => ({ seatId: seat.id, text: `Evidence for ${phase} from ${seat.id}.` }));
    state = advanceDebate(state, { humanText: `The record supports this ${phase} question.`, botSpeeches });
  }
  const rated = applyRatings(state, {});
  assert.ok(rated.roundRatings[target].proof > firstRoundProof.total);
  assert.deepEqual(rated.roundRatings[target].proofBreakdown, scorePublicProof(state, target));
  assert.equal(rated.proofScores[target], rated.roundRatings[target].proof);
});

test('an eight-seat game advances through successive rounds until only the final two remain', () => {
  let state = game(8, 'wolf', 'full-game');
  let completedRounds = 0;

  while (state.status === 'in_progress') {
    const attackTarget = nonWolfTarget(state);
    assert.ok(attackTarget, 'the test game should retain a non-wolf target before it finishes');
    state = resolveNight(state, { attackSeatId: attackTarget });
    if (state.status === 'finished') break;

    state = advanceAllDebate(state);
    const voteTarget = nonWolfTarget(state, [attackTarget]);
    assert.ok(voteTarget, 'a distinct vote target should remain before the final pair');
    state = resolveVote(state, votesToEliminate(state, voteTarget));
    assert.equal(state.phase, 'farewell');
    state = submitFarewell(state, { seatId: state.pendingFarewell.seatId, text: 'I leave one final public clue.', source: 'simulation' });
    completedRounds += 1;
    assert.ok(getAliveSeats(state).length >= 2, 'a round must never leave fewer than two survivors');
  }

  assert.ok(completedRounds >= 2, 'the full game should exercise multiple rounds');
  assert.equal(state.status, 'finished');
  assert.equal(getAliveSeats(state).length, 2);
  assert.deepEqual(new Set(state.winners), new Set(getAliveSeats(state).map((seat) => seat.id)));
  assert.equal(state.events.filter((event) => event.type === 'game_finished').length, 1);
});
