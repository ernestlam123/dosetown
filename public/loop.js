// The agent loop: test, decide, rewrite, test again. It runs in the browser, and the
// recorder runs the same file in Node. `call` reaches the server or the agent directly.
export const MAX_ROUNDS = 4;
export const passed = (r) => !r.failures.length;

export async function runLoop({ original, plan, call, onStep = () => {} }) {
  const rounds = [];
  const finish = (outcome, extra = {}) => {
    const best = rounds.reduce((a, b) => (b.correct > a.correct ? b : a));
    return { outcome, rounds, best: best.n, ...extra };
  };

  let text = original;
  for (let n = 1; n <= MAX_ROUNDS; n++) {
    onStep({ type: 'testing', n });
    const { results } = await call('test', { original, text, plan });
    const round = { n, text, results, correct: results.filter(passed).length, decision: null };
    rounds.push(round);
    onStep({ type: 'tested', round });

    if (round.correct === results.length) return finish('passed');
    if (n === MAX_ROUNDS) return finish('gave_up');

    onStep({ type: 'deciding', n });
    const history = rounds.slice(0, -1).map((r) => ({ text: r.text, correct: r.correct }));
    round.decision = await call('rewrite', { original, text, plan, results, history });
    onStep({ type: 'decided', round });
    if (round.decision.action === 'ask_human') return finish('needs_human');
    text = round.decision.text;
  }
}
