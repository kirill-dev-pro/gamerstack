// An endless loop in one tick stops every room, the health check and signal
// handling. Nothing on the main thread can notice, so another thread does: it
// says where the game was and kills the process, and its supervisor starts a
// new one.
//
// The thread is given as text, because a bundled or installed package has no
// file it could reliably be loaded from.
const THREAD = `
const { cells, types, limit } = workerData;
let last = -1, missed = 0;
setInterval(() => {
  const beat = Atomics.load(cells, 0);
  missed = beat === last ? missed + 1 : 0;
  last = beat;
  if (missed < limit) return;
  const type = types[Atomics.load(cells, 1)] ?? 'unknown';
  writeSync(2, '[gamerstack] the game has not responded for ' + limit +
    ' seconds, last in room "' + type + '"; stopping the process\\n');
  process.kill(process.pid, 'SIGKILL');
}, 1000);
`

export type Watchdog = { enter(roomType: string): void; stop(): void }

export async function startWatchdog(
  roomTypes: string[],
  seconds = 10,
): Promise<Watchdog> {
  const { Worker } = await import('node:worker_threads')
  const cells = new Int32Array(new SharedArrayBuffer(8))
  Atomics.store(cells, 1, -1)
  const worker = new Worker(
    `const { workerData } = require('node:worker_threads');
     const { writeSync } = require('node:fs');${THREAD}`,
    { eval: true, workerData: { cells, types: roomTypes, limit: seconds } },
  )
  worker.unref()
  const beat = setInterval(() => Atomics.add(cells, 0, 1), 500)
  beat.unref()
  const index = new Map(roomTypes.map((type, i) => [type, i]))
  return {
    enter: (type) => void Atomics.store(cells, 1, index.get(type) ?? -1),
    stop() {
      clearInterval(beat)
      void worker.terminate()
    },
  }
}
