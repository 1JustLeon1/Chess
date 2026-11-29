import type {
  BotId,
  BotMoveResponse,
  ChessVariant,
  CustomBotConfig,
  EvalScore,
  GameModifierId,
} from '../types/chess';
import type { MoveAnalysisResult } from './botBrain';
import type { WorkerRequest, WorkerResponse } from './chessWorker';

type PendingResolver = (response: WorkerResponse) => void;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type WorkerPayload = DistributiveOmit<WorkerRequest, 'id'>;

class ChessEngineClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingResolver>();

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./chessWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        const resolver = this.pending.get(res.id);
        if (resolver) {
          this.pending.delete(res.id);
          resolver(res);
        }
      };
    }
    return this.worker;
  }

  private send<T extends WorkerResponse>(req: WorkerPayload): Promise<T> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise<T>((resolve) => {
      this.pending.set(id, (res) => resolve(res as T));
      worker.postMessage({ ...req, id } as WorkerRequest);
    });
  }

  public async reset(): Promise<void> {
    await this.send({ type: 'reset' });
  }

  public async getBotMove(
    fen: string,
    botId: BotId,
    historyFens?: string[],
    variant: ChessVariant = 'standard',
    modifiers: GameModifierId[] = [],
    subMovesLeft?: number,
    customBotConfig?: CustomBotConfig,
  ): Promise<BotMoveResponse | null> {
    const res = await this.send<Extract<WorkerResponse, { type: 'botMoveResult' }>>({
      type: 'botMove',
      fen,
      botId,
      variant,
      modifiers,
      subMovesLeft,
      historyFens,
      customBotConfig,
    });
    return res.result;
  }

  public async classifyMove(
    fenBefore: string,
    uci: string,
    san: string,
    fenAfter: string,
    ply: number,
    historyFens?: string[],
    variant: ChessVariant = 'standard',
    modifiers: GameModifierId[] = [],
    subMovesLeft?: number,
  ): Promise<MoveAnalysisResult> {
    const res = await this.send<Extract<WorkerResponse, { type: 'classifyMoveResult' }>>({
      type: 'classifyMove',
      fenBefore,
      uci,
      san,
      fenAfter,
      ply,
      variant,
      modifiers,
      subMovesLeft,
      historyFens,
    });
    return res.result;
  }

  public async evalPosition(
    fen: string,
    historyFens?: string[],
    variant: ChessVariant = 'standard',
    modifiers: GameModifierId[] = [],
    subMovesLeft?: number,
  ): Promise<EvalScore> {
    const res = await this.send<Extract<WorkerResponse, { type: 'evalPositionResult' }>>({
      type: 'evalPosition',
      fen,
      variant,
      modifiers,
      subMovesLeft,
      historyFens,
    });
    return res.evalScore;
  }
}

export const engineClient = new ChessEngineClient();
