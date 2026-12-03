import type { Color } from 'chess.js';
import { createInitialFenForVariant } from './src/data/variants.ts';
import { chooseBotMove } from './src/engine/botBrain.ts';
import { validateCustomBoard } from './src/engine/customBoard.ts';
import {
  applyVariantMoveByUci,
  evaluateVariantGameOver,
  findMatchingLegalUci,
  getFourWayTurnFromFen,
  getTurnFromFen,
} from './src/engine/gameSession.ts';
import { getOpeningNameForFen } from './src/engine/openings.ts';
import { chooseBotMoveWithStockfish19 } from './src/engine/stockfish19Brain.ts';
import { stockfish19Server } from './src/engine/stockfish19Server.ts';
import { canUseStockfish19 } from './src/engine/stockfish19Types.ts';
import type { BotMoveResponse, EvalScore, FourWayColor, MoveRecord } from './src/types/chess.ts';
import {
  activeSeatsForVariant,
  broadcastPublicRoomList,
  broadcastRoomState,
  clearRoomBotTimer,
  findPlayerSeat,
  getCurrentTurnSeat,
  initialEvalFor,
  removePlayerFromSeats,
  rooms,
  srvBig,
  srvFast,
  srvFw,
  srvTh,
  type ServerRoom,
  type SocketSession,
} from './server.1.ts';

export function scheduleServerBotTurnIfNeeded(room: ServerRoom): void {
  clearRoomBotTimer(room);
  const s = room.state;
  if (s.status !== 'playing' || s.gameOver) return;

  const turnSeat = getCurrentTurnSeat(s);
  const seatObj = s.seats[turnSeat];
  if (!seatObj || seatObj.kind !== 'bot' || !seatObj.botId) return;

  const botId = seatObj.botId;

  // Check if this bot queued a predicted premove (e.g. Hikaru Nakamura 0.1s premove!)
  const queuedPremove = room.botPremoves[turnSeat];
  if (queuedPremove) {
    delete room.botPremoves[turnSeat];
    const legalUci = findMatchingLegalUci(
      s.liveFen,
      s.variant,
      queuedPremove.from,
      queuedPremove.to,
      queuedPremove.promotion,
      s.modifiers,
      s.subMovesLeft,
    );
    if (legalUci) {
      const lastOppUci = s.moves[s.moves.length - 1]?.uci;
      const predictionHit =
        Boolean(lastOppUci) && lastOppUci === queuedPremove.predictedOpponentUci;
      room.botTimer = setTimeout(() => {
        room.botTimer = null;
        if (room.state.status !== 'playing' || room.state.gameOver) return;
        if (getCurrentTurnSeat(room.state) !== turnSeat) return;
        commitServerMove(room, legalUci.uci, undefined, {
          isBotPremove: true,
          premovePredictionHit: predictionHit,
        });
      }, 100);
      return;
    }
  }

  const thinkDelayMs = botId === 'hikaru-nakamura' ? 420 : 650;
  room.botTimer = setTimeout(async () => {
    room.botTimer = null;
    if (room.state.status !== 'playing' || room.state.gameOver) return;
    if (getCurrentTurnSeat(room.state) !== turnSeat) return;
    const currentSeat = room.state.seats[turnSeat];
    if (!currentSeat || currentSeat.kind !== 'bot' || !currentSeat.botId) return;

    const fenSnapshot = room.state.liveFen;
    const historyFens = [room.state.initialFen, ...room.state.moves.map((m) => m.fenAfter)];
    let res: BotMoveResponse | null = null;

    if (canUseStockfish19(room.state.variant, room.state.modifiers, fenSnapshot)) {
      try {
        res = await chooseBotMoveWithStockfish19(
          stockfish19Server,
          srvFast,
          fenSnapshot,
          botId,
          historyFens,
          room.state.variant,
          room.state.modifiers,
        );
      } catch {
        res = null;
      }

      // Re-verify room state did not change while Stockfish 19 was searching
      if (
        room.state.status !== 'playing' ||
        room.state.gameOver ||
        room.state.liveFen !== fenSnapshot ||
        getCurrentTurnSeat(room.state) !== turnSeat
      ) {
        return;
      }
    }

    if (!res) {
      res = chooseBotMove(
        srvFast,
        fenSnapshot,
        botId,
        historyFens,
        room.state.variant,
        srvTh,
        room.state.modifiers,
        room.state.subMovesLeft,
        srvBig,
        srvFw,
      );
    }
    if (!res) return;

    if (res.kind === 'cheat') {
      const fenBefore = room.state.liveFen;
      const isFourWay = room.state.variant === 'fourway';
      const moverFwColor: FourWayColor | undefined = isFourWay ? turnSeat : undefined;
      const moverColor: Color = isFourWay
        ? moverFwColor === 'w' || moverFwColor === 'l'
          ? 'w'
          : 'b'
        : (turnSeat as Color);
      const ply = room.state.moves.length + 1;
      const visitedFens = [...historyFens, res.fenAfter];
      const overState = evaluateVariantGameOver(
        res.fenAfter,
        room.state.variant,
        visitedFens,
        room.state.modifiers,
      );
      const nextSubMoves = room.state.modifiers.includes('double-move') ? 2 : 1;

      const record: MoveRecord = {
        ply,
        san: res.san,
        uci: `${res.from}${res.to}`,
        from: res.from,
        to: res.to,
        color: moverColor,
        fourWayColor: moverFwColor,
        piece: res.piece,
        fenBefore,
        fenAfter: res.fenAfter,
        evalBefore: room.state.evalScore,
        evalAfter: res.evalAfter,
        classification: 'cheat',
        comment: res.comment,
        detailedExplanation: res.detailedExplanation,
        isCheatMove: true,
        subMovesLeftAfter: nextSubMoves,
      };

      room.state.liveFen = res.fenAfter;
      room.state.subMovesLeft = nextSubMoves;
      room.state.moves.push(record);
      room.state.evalScore = res.evalAfter;
      room.state.drawOfferFrom = null;
      room.state.coinFlipNotice = null;
      if (overState) {
        room.state.gameOver = overState;
        room.state.status = 'finished';
      }
      broadcastRoomState(room);
      broadcastPublicRoomList();
      if (!overState) scheduleServerBotTurnIfNeeded(room);
      return;
    }

    if (res.predictedPremove) {
      room.botPremoves[turnSeat] = res.predictedPremove;
    }
    commitServerMove(room, res.uci, res.evalAfter);
  }, thinkDelayMs);
}

export function commitServerMove(
  room: ServerRoom,
  uci: string,
  evalOverride?: EvalScore,
  premoveMeta?: { isBotPremove?: boolean; premovePredictionHit?: boolean },
): boolean {
  const s = room.state;
  if (s.status !== 'playing' || s.gameOver) return false;

  const fenBefore = s.liveFen;
  const isFourWay = s.variant === 'fourway';
  const moverFwColor: FourWayColor | undefined = isFourWay
    ? getFourWayTurnFromFen(fenBefore)
    : undefined;
  const moverColor: Color = isFourWay
    ? moverFwColor === 'w' || moverFwColor === 'l'
      ? 'w'
      : 'b'
    : getTurnFromFen(fenBefore);

  const applied = applyVariantMoveByUci(fenBefore, s.variant, uci, s.modifiers, s.subMovesLeft);
  if (!applied) return false;

  const { fenAfter, move, nextSubMovesLeft, coinFlipExtraTurn, eliminatedPlayers } = applied;
  const historyFens = [s.initialFen, ...s.moves.map((m) => m.fenAfter)];
  const visitedFens = [...historyFens, fenAfter];
  const overState = evaluateVariantGameOver(fenAfter, s.variant, visitedFens, s.modifiers);

  const ply = s.moves.length + 1;
  const openingName =
    s.variant === 'standard' && s.modifiers.length === 0
      ? getOpeningNameForFen(fenAfter) ?? undefined
      : undefined;

  let nextEval: EvalScore = evalOverride ?? s.evalScore;
  if (!evalOverride && isFourWay) {
    srvFw.loadFen(fenAfter, s.modifiers);
    nextEval = srvFw.computeEvalScore();
  }

  const record: MoveRecord = {
    ply,
    san: move.san,
    uci: move.uci,
    from: move.isDrop ? move.to : move.from,
    to: move.to,
    color: moverColor,
    fourWayColor: moverFwColor,
    eliminatedPlayers,
    piece: move.piece,
    captured: move.captured,
    promotion: move.promotion,
    isDrop: move.isDrop,
    movedOpponentPiece: move.movedOpponentPiece,
    coinFlipExtraTurn,
    subMovesLeftAfter: nextSubMovesLeft,
    fenBefore,
    fenAfter,
    evalBefore: s.evalScore,
    evalAfter: nextEval,
    openingName,
    isBotPremove: premoveMeta?.isBotPremove,
    premovePredictionHit: premoveMeta?.premovePredictionHit,
  };

  s.liveFen = fenAfter;
  s.subMovesLeft = nextSubMovesLeft;
  s.moves.push(record);
  s.evalScore = nextEval;
  s.drawOfferFrom = null;

  if (overState) {
    s.gameOver = overState;
    s.status = 'finished';
    s.coinFlipNotice = null;
  } else if (s.modifiers.includes('coin-flip-turn')) {
    const nextSideLabel = getTurnFromFen(fenAfter) === 'w' ? 'White' : 'Black';
    s.coinFlipNotice = coinFlipExtraTurn
      ? `Coin Flip: ${nextSideLabel} keeps the turn!`
      : `Coin Flip: Turn passes to ${nextSideLabel}`;
  } else {
    s.coinFlipNotice = null;
  }

  broadcastRoomState(room);
  if (overState) {
    clearRoomBotTimer(room);
    room.botPremoves = {};
    broadcastPublicRoomList();
  } else {
    scheduleServerBotTurnIfNeeded(room);
  }
  return true;
}

export function startRoomMatch(room: ServerRoom): string | null {
  const s = room.state;
  const seatKeys = activeSeatsForVariant(s.variant);

  const seatedHumans = seatKeys.filter((k) => s.seats[k].kind === 'human').length;
  if (seatedHumans === 0) {
    return 'At least one player must sit in a seat before starting.';
  }

  if (s.variant === 'custom') {
    const check = validateCustomBoard(s.customEditorFen, s.modifiers);
    if (!check.valid) {
      return check.error ?? 'Custom board position is not valid yet.';
    }
  }

  const openSeats = seatKeys.filter((k) => s.seats[k].kind === 'open');
  if (openSeats.length > 0) {
    return s.variant === 'fourway'
      ? `Fill all 4 seats before starting (${openSeats.length} open — invite players or add bots).`
      : 'Wait for an opponent to join or assign a bot to the open seat.';
  }

  clearRoomBotTimer(room);
  room.botPremoves = {};
  const startFen =
    s.variant === 'custom' ? s.customEditorFen : createInitialFenForVariant(s.variant);
  const startSubMoves = s.modifiers.includes('double-move') ? 2 : 1;

  s.initialFen = startFen;
  s.liveFen = startFen;
  s.subMovesLeft = startSubMoves;
  s.moves = [];
  s.evalScore = initialEvalFor(s.variant);
  s.gameOver = null;
  s.coinFlipNotice = null;
  s.drawOfferFrom = null;
  s.status = 'playing';

  broadcastRoomState(room);
  broadcastPublicRoomList();
  scheduleServerBotTurnIfNeeded(room);
  return null;
}

export function handlePlayerDisconnect(sess: SocketSession, voluntaryLeave: boolean): void {
  const { roomCode, playerId } = sess;
  sess.roomCode = null;
  sess.playerId = null;

  if (!roomCode || !playerId) return;
  const room = rooms.get(roomCode);
  if (!room) return;

  const player = room.players.get(playerId);
  if (!player) return;

  if (voluntaryLeave) {
    if (room.state.status === 'lobby') {
      removePlayerFromSeats(room, playerId);
      room.players.delete(playerId);
    } else {
      player.connected = false;
      player.ws = null;
      if (!findPlayerSeat(room, playerId)) {
        room.players.delete(playerId);
      }
    }

    if (room.state.hostId === playerId) {
      const nextHost =
        [...room.players.values()].find((p) => p.connected) ?? [...room.players.values()][0];
      if (nextHost) {
        room.state.hostId = nextHost.id;
      }
    }

    if (room.players.size === 0) {
      clearRoomBotTimer(room);
      rooms.delete(roomCode);
    } else {
      broadcastRoomState(room);
    }
    broadcastPublicRoomList();
    return;
  }

  if (player.ws === sess.ws) {
    player.connected = false;
    player.ws = null;
    player.lastSeen = Date.now();
    broadcastRoomState(room);
    broadcastPublicRoomList();
  }
}
