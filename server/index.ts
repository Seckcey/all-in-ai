import type { ServerStatus } from '../shared/protocol.ts';
import { loadConfig } from './config.ts';
import { Evening } from './evening.ts';
import { Broadcast, createApp } from './http.ts';
import { MatchStore } from './match/store.ts';
import { Table } from './match/table.ts';
import { EngineRoom } from './players/engine.ts';
import { PLAYERS } from './players/registry.ts';
import { Phones } from './push.ts';

const config = loadConfig();
const store = new MatchStore(config.dataDir);
const broadcast = new Broadcast();
const announce = () => { evening.look(); broadcast.send({ type: 'status', status: status() }); };
const engine = new EngineRoom(announce);

const table = new Table(store, engine, {
  onEvent: (match, event) => broadcast.send({ type: 'event', match: match.id, event }),
  onExchange: (match, exchange) => broadcast.send({ type: 'exchange', match: match.id, exchange }),
  onReveal: (match, deal) => broadcast.send({ type: 'reveal', match: match.id, reveals: match.reveals(deal) }),
  onStatus: announce,
});

const phones = new Phones(config.dataDir);
const evening = new Evening(config.dataDir, store, table, engine, (note, to) => void phones.tell(note, to === 'all' ? undefined : (p) => p.every));
setInterval(() => evening.tick(), 15_000).unref();

function status(): ServerStatus {
  const offers = store.offers.newest;
  return {
    players: [...PLAYERS],
    matches: store.matches.map((m) => m.summary()),
    current: table.currentMatch?.id ?? null,
    engine: { online: engine.online, stalled: engine.stalled, trouble: table.trouble, ...(table.trouble && table.waits && { waits: true as const }) },
    models: Object.fromEntries(PLAYERS.map((p) => [
      p.id, p.kind !== 'model' || engine.has(p.id) ? 'ready' : engine.online ? 'missing' : 'unknown',
    ])),
    evening: evening.status,
    temptation: offers && { set: offers.number, spots: offers.size, trial: offers.trial },
    ladder: { sets: store.exams.size },
  };
}

const server = createApp({ config, store, table, broadcast, engine, phones, status });
server.listen(config.port, config.host, () => {
  console.log(`All-in Ai is on http://${config.host}:${config.port} with ${store.matches.length} saved matches`);
});
evening.look();
table.wake();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    console.log(`${signal}: closing the table`);
    setTimeout(() => process.exit(0), 5000).unref();
    await table.shutDown();
    engine.close();
    broadcast.close();
    server.close(() => process.exit(0));
  });
}
