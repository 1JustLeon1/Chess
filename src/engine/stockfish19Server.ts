import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  parseStockfishInfoLine,
  type Sf19Adapter,
  type Sf19Line,
  type Sf19SearchOptions,
  type Sf19SearchResult,
} from './stockfish19Types.ts';

interface QueuedTask {
  run: () => Promise<void>;
}

/**
 * Server-side Node.js Stockfish 19 engine process using the official Stockfish 19 Lite
 * Single-Threaded WASM binary (`public/stockfish/stockfish-19-lite-single.js`).
 */
class Stockfish19ServerEngine implements Sf19Adapter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<boolean> | null = null;
  private failed = false;
  private queue: QueuedTask[] = [];
  private processing = false;
  private activeListener: ((line: string) => void) | null = null;
  private stdoutBuf = '';
  private current960 = false;
  private currentMultiPv = 1;

  private ensureReady(): Promise<boolean> {
    if (this.failed) return Promise.resolve(false);
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<boolean>((resolve) => {
      try {
        const publicScript = path.resolve(
          process.cwd(),
          'public/stockfish/stockfish-19-lite-single.js',
        );
        const distScript = path.resolve(
          process.cwd(),
          'dist/stockfish/stockfish-19-lite-single.js',
        );
        const scriptPath = fs.existsSync(publicScript) ? publicScript : distScript;
        if (!fs.existsSync(scriptPath)) {
          this.failed = true;
          resolve(false);
          return;
        }
        const child = spawn(process.execPath, [scriptPath], { stdio: 'pipe' });
        this.child = child;

        const initTimeout = setTimeout(() => {
          this.failed = true;
          this.destroyChild();
          resolve(false);
        }, 8000);

        let uciOk = false;
        let initialized = false;

        child.on('error', () => {
          clearTimeout(initTimeout);
          this.failed = true;
          this.destroyChild();
          resolve(false);
        });

        child.on('exit', () => {
          this.child = null;
          this.readyPromise = null;
          this.activeListener = null;
        });

        child.stdout.on('data', (chunk: Buffer) => {
          this.stdoutBuf += chunk.toString('utf8');
          let nlIdx = this.stdoutBuf.indexOf('\n');
          while (nlIdx !== -1) {
            const line = this.stdoutBuf.slice(0, nlIdx).trim();
            this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
            nlIdx = this.stdoutBuf.indexOf('\n');
            if (!line) continue;

            if (!initialized) {
              if (!uciOk && line === 'uciok') {
                uciOk = true;
                child.stdin.write('setoption name Hash value 32\n');
                child.stdin.write('setoption name MultiPV value 1\n');
                child.stdin.write('setoption name UCI_Chess960 value false\n');
                child.stdin.write('isready\n');
              } else if (uciOk && line === 'readyok') {
                initialized = true;
                clearTimeout(initTimeout);
                resolve(true);
              }
            } else if (this.activeListener) {
              this.activeListener(line);
            }
          }
        });

        child.stdin.write('uci\n');
      } catch {
        this.failed = true;
        this.destroyChild();
        resolve(false);
      }
    });

    return this.readyPromise;
  }

  private destroyChild(): void {
    if (this.child) {
      try {
        this.child.kill();
      } catch {
        // Ignore
      }
      this.child = null;
    }
    this.activeListener = null;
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
      const timer = setTimeout(() => {
        this.activeListener = null;
        resolve(false);
      }, timeoutMs);

      this.activeListener = (line: string) => {
        if (line === token || line.startsWith(`${token} `)) {
          clearTimeout(timer);
          this.activeListener = null;
          resolve(true);
        }
      };
    });
  }

  public async reset(): Promise<void> {
    const ok = await this.ensureReady();
    if (!ok || !this.child) return;

    await this.enqueue(async () => {
      if (!this.child) return;
      const ready = this.waitForToken('readyok', 2000);
      this.child.stdin.write('ucinewgame\nisready\n');
      await ready;
    });
  }

  public async analyze(
    fen: string,
    opts: Sf19SearchOptions = {},
  ): Promise<Sf19SearchResult | null> {
    const ok = await this.ensureReady();
    if (!ok || !this.child) return null;

    const multiPv = Math.max(1, Math.min(64, opts.multiPv ?? 1));
    const depth = Math.max(1, Math.min(24, opts.depth ?? 14));
    const movetimeMs = Math.max(40, Math.min(3500, opts.movetimeMs ?? 300));
    const isChess960 = Boolean(opts.isChess960);
    const searchMoves = opts.searchMoves && opts.searchMoves.length > 0 ? opts.searchMoves : null;
    const moverSide: 1 | -1 = fen.trim().split(/\s+/)[1] === 'b' ? -1 : 1;

    return this.enqueue(async () => {
      const child = this.child;
      if (!child) return null;

      if (this.current960 !== isChess960) {
        this.current960 = isChess960;
        child.stdin.write(`setoption name UCI_Chess960 value ${isChess960 ? 'true' : 'false'}\n`);
      }
      if (this.currentMultiPv !== multiPv) {
        this.currentMultiPv = multiPv;
        child.stdin.write(`setoption name MultiPV value ${multiPv}\n`);
      }

      const readyWait = this.waitForToken('readyok', 1500);
      child.stdin.write('isready\n');
      const isReady = await readyWait;
      if (!isReady) return null;

      return new Promise<Sf19SearchResult | null>((resolve) => {
        const lineByPv = new Map<number, Sf19Line>();
        let maxDepthSeen = 0;
        let finished = false;

        const finish = (bestMove: string) => {
          if (finished) return;
          finished = true;
          clearTimeout(hardTimer);
          clearTimeout(stopTimer);
          this.activeListener = null;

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

        const stopTimer = setTimeout(() => {
          if (!finished && this.child) {
            this.child.stdin.write('stop\n');
          }
        }, movetimeMs + 60);

        const hardTimer = setTimeout(() => {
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

        child.stdin.write(`position fen ${fen}\n`);
        const smClause = searchMoves ? ` searchmoves ${searchMoves.join(' ')}` : '';
        child.stdin.write(`go depth ${depth} movetime ${movetimeMs}${smClause}\n`);
      });
    });
  }
}

export const stockfish19Server = new Stockfish19ServerEngine();
