import { createServer } from 'node:http';
import { route } from './routes.mjs';
import { createStore } from './store.mjs';

const store = createStore();

async function readJson(req) {
  let text = '';
  for await (const chunk of req) text += chunk;
  return text ? JSON.parse(text) : {};
}

export const server = createServer(async (req, res) => {
  let answer;
  try {
    answer = route(store, req.method, req.url, await readJson(req));
  } catch (err) {
    answer = { status: 400, body: { error: err.message } };
  }
  res.writeHead(answer.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(answer.body));
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, () => console.log(`parcel-tracker listening on ${port}`));
}
