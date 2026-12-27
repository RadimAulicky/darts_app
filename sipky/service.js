// Answers questions for the page. Runs in the workers, or on the page itself
// where workers aren't available. Keeps recent solved throws, so a new score is instant.
function createService() {
  const solvers = new Map();
  const solver = (model, doubleOut) => {
    const key = JSON.stringify([model, doubleOut]);
    let s = solvers.get(key);
    if (!s) s = Darts.createSolver(model, doubleOut);
    solvers.delete(key); solvers.set(key, s); // most recently used last
    if (solvers.size > 6) solvers.delete(solvers.keys().next().value);
    return s;
  };
  return (q, progress) => {
    const s = solver(q.model, q.doubleOut);
    if (q.type === 'average') return s.scoringAverage();
    s.solveTo(q.start, progress);
    if (q.type === 'standing') return s.standing(q.start);
    return s.advise(q.start, q.left, q.darts, q.mustFinish, progress, q.rival);
  };
}
