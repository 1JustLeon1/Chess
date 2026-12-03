import {
  parseStockfishInfoLine,
  type Sf19Adapter,
  type Sf19Line,
  type Sf19SearchOptions,
  type Sf19SearchResult,
} from './stockfish19Types';

interface QueuedTask {
  run: () => Promise<void>;
}

/**
 * Browser Web Worker client for official Stockfish 19 Lite Single-Threaded WASM
 * served from `/stockfish/stockfish-19-lite-single.js` (+ `.wasm`).
 * Runs asynchronously in its own dedicated WASM thread with zero UI blocking and
 * no COOP/COEP headers required.
 */
class Stockfish19BrowserClient implements Sf19Adapter {
  private worker: Worker | null = null;
  private readyPromise: Promise<boolean> | null = null;
  private failed = false;
  private restartCount = 0;
  private hashMb = 16;
  private queue: QueuedTask[] = [];
  private processing = false;
  private activeListener: ((line: string) => void) | null = null;
  private activeAbort: (() => void) | null = null;
  private current960 = false;
  private currentMultiPv = 1;

  private handleWorkerCrash(): void {
    const abort = this.activeAbort;
    this.activeAbort = null;
    this.activeListener = null;
    this.destroyWorker();
    this.readyPromise = null;
    this.current960 = false;
    this.currentMultiPv = 1;
    this.restartCount++;
    if (this.restartCount >= 3) {
      this.failed = true;
    } else {
      // Drop hash memory footprint on restart for mobile WebKit / constrained memory stability
      this.hashMb = 8;
    }
    if (abort) abort();
  }

  private ensureReady(): Promise<boolean> {
    if (this.failed) return Promise.resolve(false);
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<boolean>((resolve) => {
      if (typeof Worker === 'undefined') {
        this.failed = true;
        resolve(false);
        return;
      }

      let settled = false;
      const settle = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      try {
        const w = new Worker('/stockfish/stockfish-19-lite-single.js');
        this.worker = w;

        const initTimeout = window.setTimeout(() => {
          this.handleWorkerCrash();
          settle(false);
        }, 8000);

        let uciOk = false;

        w.onerror = (ev: ErrorEvent) => {
          // Cancel browser error propagation so Emscripten ExitStatus ("[object Object]")
          // never surfaces as an uncaught page error; fall back or restart cleanly instead.
          if (ev && typeof ev.preventDefault === 'function') {
            ev.preventDefault();
          }
          window.clearTimeout(initTimeout);
          this.handleWorkerCrash();
          settle(false);
          return true;
        };

        w.onmessageerror = (ev: MessageEvent) => {
          if (ev && typeof ev.preventDefault === 'function') {
            ev.preventDefault();
          }
          window.clearTimeout(initTimeout);
          this.handleWorkerCrash();
          settle(false);
        };

        w.onmessage = (ev: MessageEvent) => {
          const raw = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
          const lines = raw.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            if (!uciOk && line === 'uciok') {
              uciOk = true;
              w.postMessage(`setoption name Hash value ${this.hashMb}`);
              w.postMessage('setoption name MultiPV value 1');
              w.postMessage('setoption name UCI_Chess960 value false');
              w.postMessage('isready');
              continue;
            }
            if (uciOk && line === 'readyok' && !this.activeListener) {
              window.clearTimeout(initTimeout);
              w.onmessage = (e2: MessageEvent) => {
                const r2 = typeof e2.data === 'string' ? e2.data : String(e2.data ?? '');
                const ls = r2.split(/\r?\n/);
                for (let j = 0; j < ls.length; j++) {
                  const l2 = ls[j].trim();
                  if (l2 && this.activeListener) this.activeListener(l2);
                }
              };
              settle(true);
              return;
            }
          }
        };

        w.postMessage('uci');
      } catch {
        this.handleWorkerCrash();
        settle(false);
      }
    });

    return this.readyPromise;
  }

  private destroyWorker(): void {
    if (this.worker) {
      try {
        this.worker.onerror = null;
        this.worker.onmessage = null;
        this.worker.onmessageerror = null;
        this.worker.terminate();
      } catch {
        // Ignore terminate errors
      }
      this.worker = null;
    }
    this.activeListener = null;
    this.activeAbort = null;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        run: async () => {
          try {
            resolve(await fn());
          } catch (err) {
            reject(err);
          }
        },
      });
      if (!this.processing) {
        void this.drain();
      }
    });
  }

  private async drain(): Promise<void> {
    this.processing = true;
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      await next.run();
    }
    this.processing = false;
  }

  private waitForToken(token: string, timeoutMs: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        this.activeListener = null;
        this.activeAbort = null;
        resolve(ok);
      };

      const timer = window.setTimeout(() => finish(false), timeoutMs);
      this.activeAbort = () => finish(false);

      this.activeListener = (line: string) => {
        if (line === token || line.startsWith(`${token} `)) {
          finish(true);
        }
      };
    });
  }

  public async reset(): Promise<void> {
    const ok = await this.ensureReady();
    if (!ok || !this.worker) return;

    await this.enqueue(async () => {
      if (!this.worker) return;
      const ready = this.waitForToken('readyok', 2000);
      this.worker.postMessage('ucinewgame');
      this.worker.postMessage('isready');
      await ready;
    });
  }

  public async analyze(
    fen: string,
    opts: Sf19SearchOptions = {},
  ): Promise<Sf19SearchResult | null> {
    const ok = await this.ensureReady();
    if (!ok || !this.worker) return null;

    const multiPv = Math.max(1, Math.min(64, opts.multiPv ?? 1));
    const depth = Math.max(1, Math.min(24, opts.depth ?? 14));
    const movetimeMs = Math.max(40, Math.min(3500, opts.movetimeMs ?? 300));
    const isChess960 = Boolean(opts.isChess960);
    const searchMoves = opts.searchMoves && opts.searchMoves.length > 0 ? opts.searchMoves : null;
    const moverSide: 1 | -1 = fen.trim().split(/\s+/)[1] === 'b' ? -1 : 1;

    return this.enqueue(async () => {
      const w = this.worker;
      if (!w) return null;

      if (this.current960 !== isChess960) {
        this.current960 = isChess960;
        w.postMessage(`setoption name UCI_Chess960 value ${isChess960 ? 'true' : 'false'}`);
      }
      if (this.currentMultiPv !== multiPv) {
        this.currentMultiPv = multiPv;
        w.postMessage(`setoption name MultiPV value ${multiPv}`);
      }

      const readyWait = this.waitForToken('readyok', 1500);
      w.postMessage('isready');
      const isReady = await readyWait;
      if (!isReady || !this.worker) {
        if (this.worker) this.handleWorkerCrash();
        return null;
      }

      return new Promise<Sf19SearchResult | null>((resolve) => {
        const lineByPv = new Map<number, Sf19Line>();
        let maxDepthSeen = 0;
        let finished = false;

        const finish = (bestMove: string) => {
          if (finished) return;
          finished = true;
          window.clearTimeout(hardTimer);
          window.clearTimeout(stopTimer);
          this.activeListener = null;
          this.activeAbort = null;

          const sortedLines = Array.from(lineByPv.values()).sort((a, b) => a.multipv - b.multipv);
          if (!bestMove || bestMove === '(none)') {
            if (sortedLines.length === 0) {
              resolve(null);
              return;
            }
            resolve({
              bestMove: sortedLines[0].uci,
              depth: maxDepthSeen,
              lines: sortedLines,
            });
            return;
          }

          resolve({
            bestMove,
            depth: maxDepthSeen,
            lines: sortedLines,
          });
        };

        this.activeAbort = () => finish('');

        // Gently stop at movetimeMs (Stockfish supports `go depth D movetime T`, plus safety stop timer)
        const stopTimer = window.setTimeout(() => {
          if (!finished && this.worker) {
            this.worker.postMessage('stop');
          }
        }, movetimeMs + 60);

        const hardTimer = window.setTimeout(() => {
          finish(lineByPv.get(1)?.uci ?? '');
        }, movetimeMs + 900);

        this.activeListener = (line: string) => {
          if (line.startsWith('info ')) {
            const parsed = parseStockfishInfoLine(line, moverSide);
            if (parsed) {
              const prev = lineByPv.get(parsed.multipv);
              if (!prev || parsed.depth >= prev.depth) {
                lineByPv.set(parsed.multipv, parsed);
              }
              if (parsed.depth > maxDepthSeen) {
                maxDepthSeen = parsed.depth;
              }
            }
            return;
          }
          if (line.startsWith('bestmove ')) {
            const moveToken = line.split(/\s+/)[1] ?? '';
            finish(moveToken);
          }
        };

        w.postMessage(`position fen ${fen}`);
        const smClause = searchMoves ? ` searchmoves ${searchMoves.join(' ')}` : '';
        w.postMessage(`go depth ${depth} movetime ${movetimeMs}${smClause}`);
      });
    });
  }
}

export const stockfish19Client = new Stockfish19BrowserClient();
