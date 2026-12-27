importScripts('engine.js', 'service.js');
const answer = createService();
onmessage = ({ data: q }) => postMessage({ id: q.id, result: answer(q, p => postMessage({ id: q.id, progress: p })) });
