import type {
  BotId,
  BotMoveResponse,
  ChessVariant,
  CustomBotConfig,
  EvalScore,
  GameModifierId,
} from '../types/chess';
import { isBigBoardVariant } from '../data/variants';
import { FastChessEngine, type Standard8x8Variant } from './fastEngine';
import { TinyhouseEngine } from './tinyhouseEngine';
import { BigBoardEngine } from './bigBoardEngine';
import { FourWayEngine } from './fourWayEngine';
import { analyzeAndClassifyMove, chooseBotMove, type MoveAnalysisResult } from './botBrain';

export type WorkerRequest =
  | {
      type: 'botMove';
      id: number;
      fen: string;
      botId: BotId;
      variant: ChessVariant;
      modifiers?: GameModifierId[];
      subMovesLeft?: number;
      historyFens?: string[];
      customBotConfig?: CustomBotConfig;
    }
  | {
      type: 'classifyMove';
      id: number;
      fenBefore: string;
      uci: string;
      san: string;
      fenAfter: string;
      ply: number;
      variant: ChessVariant;
      modifiers?: GameModifierId[];
      subMovesLeft?: number;
      historyFens?: string[];
    }
  | {
      type: 'evalPosition';
      id: number;
      fen: string;
      variant: ChessVariant;
      modifiers?: GameModifierId[];
      subMovesLeft?: number;
      historyFens?: string[];
    }
  | {
      type: 'reset';
      id: number;
    };

export type WorkerResponse =
  | {
      type: 'botMoveResult';
      id: number;
      result: BotMoveResponse | null;
    }
  | {
      type: 'classifyMoveResult';
      id: number;
      result: MoveAnalysisResult;
    }
  | {
      type: 'evalPositionResult';
      id: number;
      evalScore: EvalScore;
    }
  | {
      type: 'resetDone';
      id: number;
    };

const engine = new FastChessEngine();
const thEngine = new TinyhouseEngine();
const bigEngine = new BigBoardEngine();
const fwEngine = new FourWayEngine();

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;

  switch (msg.type) {
    case 'reset': {
      engine.clearTables();
      thEngine.clearTables();
      bigEngine.clearTables();
      const res: WorkerResponse = { type: 'resetDone', id: msg.id };
      self.postMessage(res);
      break;
    }
    case 'botMove': {
      const result = chooseBotMove(
        engine,
        msg.fen,
        msg.botId,
        msg.historyFens,
        msg.variant,
        thEngine,
        msg.modifiers ?? [],
        msg.subMovesLeft,
        bigEngine,
        msg.customBotConfig,
        fwEngine,
      );
      const res: WorkerResponse = { type: 'botMoveResult', id: msg.id, result };
      self.postMessage(res);
      break;
    }
    case 'classifyMove': {
      const result = analyzeAndClassifyMove(
        engine,
        msg.fenBefore,
        msg.uci,
        msg.san,
        msg.fenAfter,
        msg.ply,
        msg.historyFens,
        msg.variant,
        thEngine,
        msg.modifiers ?? [],
        msg.subMovesLeft,
        bigEngine,
        fwEngine,
      );
      const res: WorkerResponse = { type: 'classifyMoveResult', id: msg.id, result };
      self.postMessage(res);
      break;
    }
    case 'evalPosition': {
      const mods = msg.modifiers ?? [];
      if (msg.variant === 'fourway') {
        fwEngine.loadFen(msg.fen, mods, msg.historyFens);
        const evalScore = fwEngine.computeEvalScore();
        const res: WorkerResponse = { type: 'evalPositionResult', id: msg.id, evalScore };
        self.postMessage(res);
      } else if (msg.variant === 'tinyhouse') {
        thEngine.loadFen(msg.fen, msg.historyFens, mods, msg.subMovesLeft);
        const top = thEngine.searchBestMove(4, 150);
        const evalScore: EvalScore = top
          ? { cp: top.scoreWhite, mate: top.mate }
          : { cp: 0, mate: null };
        const res: WorkerResponse = { type: 'evalPositionResult', id: msg.id, evalScore };
        self.postMessage(res);
      } else if (isBigBoardVariant(msg.variant)) {
        bigEngine.loadFen(msg.fen, msg.variant, msg.historyFens, mods, msg.subMovesLeft);
        const top = bigEngine.searchBestMove(2, 160);
        const evalScore: EvalScore = top
          ? { cp: top.scoreWhite, mate: top.mate }
          : { cp: 0, mate: null };
        const res: WorkerResponse = { type: 'evalPositionResult', id: msg.id, evalScore };
        self.postMessage(res);
      } else {
        engine.loadFen(msg.fen, msg.historyFens, msg.variant as Standard8x8Variant, mods, msg.subMovesLeft);
        const top = engine.searchBestMove(4, 180);
        const evalScore: EvalScore = top
          ? { cp: top.scoreWhite, mate: top.mate }
          : { cp: 0, mate: null };
        const res: WorkerResponse = { type: 'evalPositionResult', id: msg.id, evalScore };
        self.postMessage(res);
      }
      break;
    }
  }
};
