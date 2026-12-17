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
  assert.equal(rescued.phase, 'opening');
  assert.equal(rescued.feed.at(-1).event, 'night_safe');
  assert.ok(wolfId);

  const emptyAttack = resolveNight(game(5), {});
  assert.equal(getAliveSeats(emptyAttack).length, 5);
  assert.equal(emptyAttack.phase, 'opening');
});

test('five debate rounds require an eligible human and eligible AI speeches', () => {
  const state = resolveNight(game(5), {});
  assert.throws(() => advanceDebate(state, { humanText: '  ', botSpeeches: [] }), /empty or too long/);
  assert.throws(
    () => advanceDebate(state, { humanText: 'I have evidence.', botSpeeches: [{ seatId: 'p0', text: 'Duplicate speaker.' }] }),
    /not eligible/
  );

  const afterDebate = advanceAllDebate(state);
  assert.equal(afterDebate.phase, 'voting');
  assert.equal(afterDebate.feed.filter((event) => event.type === 'speech').length, 5 * 5);
  assert.throws(() => advanceDebate(afterDebate, { humanText: 'Too late.' }), /not accepting/);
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
  assert.equal(resolved.phase, 'night');
  assert.equal(getAliveSeats(resolved).length, 4);
  assert.ok(tied.tiedSeatIds.includes(resolved.events.find((event) => event.type === 'tie_break_resolved').targetSeatId));
});

test('night resolution ends a three-player game with exactly two shared winners', () => {
  let state = game(5, 'wolf');
  const firstVictim = nonWolfTarget(state);
  state = resolveNight(state, { attackSeatId: firstVictim });

  state = advanceAllDebate(state);
  state = resolveVote(state, votesToEliminate(state, nonWolfTarget(state)));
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
  assert.equal(getAliveSeats(state).length, 3);

  state = resolveNight(state, {});
  state = advanceAllDebate(state);
  const targetId = nonWolfTarget(state);
  state = resolveVote(state, votesToEliminate(state, targetId));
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
  assert.equal(rated.roundRatings[targetId].total, 64);
  assert.equal(state.roundRatings[targetId], undefined);
  assert.equal(state.scores[targetId], 0, 'rating must leave the input state unchanged');
  assert.throws(() => applyRatings(rated, {}), /already been resolved/);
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
    completedRounds += 1;
    assert.ok(getAliveSeats(state).length >= 2, 'a round must never leave fewer than two survivors');
  }

  assert.ok(completedRounds >= 2, 'the full game should exercise multiple rounds');
  assert.equal(state.status, 'finished');
  assert.equal(getAliveSeats(state).length, 2);
  assert.deepEqual(new Set(state.winners), new Set(getAliveSeats(state).map((seat) => seat.id)));
  assert.equal(state.events.filter((event) => event.type === 'game_finished').length, 1);
});
