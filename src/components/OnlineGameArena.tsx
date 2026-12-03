import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Color } from 'chess.js';
import { BOT_MAP } from '../data/bots';
import { engineClient } from '../engine/engineClient';
import {
  computeVariantMaterial,
  findMatchingLegalUci,
  getFourWayTurnFromFen,
  getTurnFromFen,
  parseVariantBoard,
} from '../engine/gameSession';
import { getOpeningNameForFen } from '../engine/openings';
import type { UseMultiplayerResult } from '../hooks/useMultiplayer';
import type {
  AnyPieceSymbol,
  BoardSquare,
  FourWayColor,
  GameSettings,
  MoveRecord,
  Premove,
} from '../types/chess';
import type { MultiplayerSeatKey } from '../types/multiplayer';
import { soundEngine } from '../utils/sound';
import { ChessBoard } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { OnlineMoveSidebar } from './online/OnlineMoveSidebar';
import { OnlineFourWayStrip, OnlinePlayerStrip2P } from './online/OnlinePlayerStrips';

interface OnlineGameArenaProps {
  mp: UseMultiplayerResult;
  settings: GameSettings;
  onOpenSettings: () => void;
}

const FOURWAY_CW_ORDER: FourWayColor[] = ['w', 'l', 'b', 'd'];

function formatEvalShort(ev: { cp: number; mate: number | null }): string {
  if (ev.mate !== null) {
    if (ev.mate === 0) return ev.cp > 0 ? '1-0' : '0-1';
    return `${ev.mate > 0 ? '+' : '-'}M${Math.abs(ev.mate)}`;
  }
  const v = ev.cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
}

export function OnlineGameArena({ mp, settings, onOpenSettings }: OnlineGameArenaProps) {
  const room = mp.room;
  const isFourWay = room?.variant === 'fourway';

  const [orientation, setOrientation] = useState<Color>('w');
  const [fourWayOrientation, setFourWayOrientation] = useState<FourWayColor>('w');
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [premove, setPremove] = useState<Premove | null>(null);
  const [selectedDropPiece, setSelectedDropPiece] = useState<AnyPieceSymbol | null>(null);
  const [explanationExpanded, setExplanationExpanded] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [enrichments, setEnrichments] = useState<Record<number, Partial<MoveRecord>>>({});
  const classifiedPliesRef = useRef<Set<number>>(new Set());
  const gameKeyRef = useRef<string>('');
  const prevPlyCountRef = useRef<number>(0);
  const moveListContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!room) return;
    if (room.variant === 'fourway') {
      setFourWayOrientation(mp.mySeat ?? 'w');
    } else {
      setOrientation(mp.mySeat === 'b' ? 'b' : 'w');
    }
  }, [room?.code, room?.variant, mp.mySeat]);

  useEffect(() => {
    if (!room) return;
    const nextKey = `${room.code}:${room.initialFen}`;
    if (gameKeyRef.current !== nextKey || room.moves.length < prevPlyCountRef.current) {
      gameKeyRef.current = nextKey;
      classifiedPliesRef.current = new Set();
      setEnrichments({});
      setViewPly(null);
      setPremove(null);
      setSelectedDropPiece(null);
      setExplanationExpanded(false);
    }
  }, [room?.code, room?.initialFen, room?.moves.length]);

  useEffect(() => {
    if (!room) return;
    const count = room.moves.length;
    if (count > prevPlyCountRef.current) {
      const latest = room.moves[count - 1];
      if (room.gameOver) {
        soundEngine.play('gameOver');
      } else if (latest) {
        if (latest.isCheatMove) {
          soundEngine.play('illegal');
        } else if (latest.san.includes('+') || latest.san.includes('#')) {
          soundEngine.play('check');
        } else if (latest.captured) {
          soundEngine.play('capture');
        } else {
          soundEngine.play('move');
        }
      }
      setViewPly(null);
      const listEl = moveListContainerRef.current;
      if (listEl) {
        listEl.scrollTop = listEl.scrollHeight;
      }
    }
    prevPlyCountRef.current = count;
  }, [room?.moves.length, room?.gameOver]);

  useEffect(() => {
    if (!room || !settings.showMoveRatings) return;
    const currentKey = `${room.code}:${room.initialFen}`;
    const historyFens = [room.initialFen, ...room.moves.map((mv) => mv.fenAfter)];
    for (const m of room.moves) {
      if (m.isCheatMove || m.classification || classifiedPliesRef.current.has(m.ply)) continue;
      classifiedPliesRef.current.add(m.ply);
      const opening =
        room.variant === 'standard' && room.modifiers.length === 0
          ? (getOpeningNameForFen(m.fenAfter) ?? undefined)
          : undefined;
      engineClient
        .classifyMove(
          m.fenBefore,
          m.uci,
          m.san,
          m.fenAfter,
          m.ply,
          historyFens.slice(0, m.ply),
          room.variant,
          room.modifiers,
          m.subMovesLeftAfter ?? 1,
        )
        .then((res) => {
          if (gameKeyRef.current !== currentKey || !res) return;
          setEnrichments((prev) => ({
            ...prev,
            [m.ply]: {
              classification: res.classification,
              bestMoveSan: res.bestMoveSan,
              comment: res.comment,
              detailedExplanation: res.detailedExplanation,
              pvSan: res.pvSan,
              evalBefore: res.evalBefore,
              evalAfter: res.evalAfter,
              openingName: opening,
            },
          }));
        })
        .catch(() => {
          if (gameKeyRef.current === currentKey) {
            classifiedPliesRef.current.delete(m.ply);
          }
        });
    }
  }, [room, settings.showMoveRatings]);

  const enrichedMoves = useMemo<MoveRecord[]>(() => {
    if (!room) return [];
    return room.moves.map((m) => (enrichments[m.ply] ? { ...m, ...enrichments[m.ply] } : m));
  }, [room, enrichments]);

  const liveTurn: Color = room && !isFourWay ? getTurnFromFen(room.liveFen) : 'w';
  const liveFwTurn: FourWayColor = room && isFourWay ? getFourWayTurnFromFen(room.liveFen) : 'w';

  const isMyTurn = Boolean(
    room &&
      room.status === 'playing' &&
      !room.gameOver &&
      mp.mySeat &&
      (isFourWay ? liveFwTurn === mp.mySeat : liveTurn === mp.mySeat),
  );

  useEffect(() => {
    if (!room || !isMyTurn || !premove) return;
    const pm = premove;
    setPremove(null);
    const matched = findMatchingLegalUci(
      room.liveFen,
      room.variant,
      pm.from,
      pm.to,
      pm.promotion,
      room.modifiers,
    );
    if (matched) {
      mp.sendMove(matched.uci);
    } else {
      soundEngine.play('illegal');
    }
  }, [isMyTurn, premove, room, mp]);

  const isLiveView = viewPly === null || viewPly === enrichedMoves.length;
  const activePly = viewPly === null ? enrichedMoves.length : viewPly;
  const displayedMove = activePly > 0 ? (enrichedMoves[activePly - 1] ?? null) : null;
  const displayedFen = !room
    ? ''
    : activePly === 0
      ? room.initialFen
      : (displayedMove?.fenAfter ?? room.liveFen);
  const displayedEval = !room
    ? { cp: 0, mate: null }
    : isLiveView
      ? room.evalScore
      : (displayedMove?.evalAfter ?? { cp: 0, mate: null });

  const material = useMemo(() => {
    if (!room) {
      return {
        capturedByWhite: [] as AnyPieceSymbol[],
        capturedByBlack: [] as AnyPieceSymbol[],
        whiteDiff: 0,
        pockets: { w: [] as AnyPieceSymbol[], b: [] as AnyPieceSymbol[] },
      };
    }
    return computeVariantMaterial(displayedFen, room.variant);
  }, [displayedFen, room]);

  const fourWayBoardMeta = useMemo(() => {
    if (!room || room.variant !== 'fourway') return null;
    const parsed = parseVariantBoard(displayedFen, 'fourway', room.modifiers);
    return {
      eliminated: parsed.fourWayEliminated ?? { w: false, l: false, b: false, d: false },
      scores: parsed.fourWayScores ?? { w: 0, l: 0, b: 0, d: 0 },
    };
  }, [displayedFen, room]);

  const moveRows = useMemo(() => {
    const rows: Array<{ num: number; white?: MoveRecord; black?: MoveRecord }> = [];
    for (const m of enrichedMoves) {
      if (m.color === 'w') {
        rows.push({ num: rows.length + 1, white: m });
      } else {
        const last = rows[rows.length - 1];
        if (last && !last.black) {
          last.black = m;
        } else {
          rows.push({ num: rows.length + 1, black: m });
        }
      }
    }
    return rows;
  }, [enrichedMoves]);

  const handlePlayerMove = useCallback(
    (from: BoardSquare, to: BoardSquare, promotion?: AnyPieceSymbol) => {
      if (!room || !isMyTurn) return;
      const matched = findMatchingLegalUci(
        room.liveFen,
        room.variant,
        from,
        to,
        promotion,
        room.modifiers,
      );
      if (!matched) {
        soundEngine.play('illegal');
        return;
      }
      setSelectedDropPiece(null);
      setPremove(null);
      mp.sendMove(matched.uci);
    },
    [room, isMyTurn, mp],
  );

  const handleCopyCode = () => {
    if (!room || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(room.code)
      .then(() => {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 1600);
      })
      .catch(() => {});
  };

  if (!room) return null;

  const playerColor2P: Color = mp.mySeat === 'b' ? 'b' : 'w';
  const topSide: Color = orientation === 'w' ? 'b' : 'w';
  const bottomSide: Color = orientation;

  const fwOrientIdx = FOURWAY_CW_ORDER.indexOf(fourWayOrientation);
  const fwBottomSeat = FOURWAY_CW_ORDER[fwOrientIdx];
  const fwLeftSeat = FOURWAY_CW_ORDER[(fwOrientIdx + 1) % 4];
  const fwTopSeat = FOURWAY_CW_ORDER[(fwOrientIdx + 2) % 4];
  const fwRightSeat = FOURWAY_CW_ORDER[(fwOrientIdx + 3) % 4];

  const seatDisplayName = (seatKey: MultiplayerSeatKey): string => {
    const s = room.seats[seatKey];
    if (s.kind === 'bot' && s.botId) return BOT_MAP[s.botId]?.name ?? 'Bot';
    if (s.kind === 'human') {
      const base = s.playerName || 'Player';
      return s.playerId === mp.playerId ? `${base} (You)` : base;
    }
    return 'Open';
  };

  const canOfferDraw =
    !isFourWay &&
    room.status === 'playing' &&
    !room.gameOver &&
    Boolean(mp.mySeat) &&
    room.seats.w.kind === 'human' &&
    room.seats.b.kind === 'human' &&
    room.drawOfferFrom !== mp.mySeat;

  const incomingDrawOffer =
    !isFourWay &&
    room.status === 'playing' &&
    !room.gameOver &&
    Boolean(mp.mySeat) &&
    Boolean(room.drawOfferFrom) &&
    room.drawOfferFrom !== mp.mySeat;

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 sm:py-5 flex flex-col lg:flex-row items-center lg:items-stretch justify-center gap-6">
      {/* Left: Board + Eval Bar + Player Strips */}
      <div
        className={`w-full flex flex-col justify-center shrink-0 ${
          room.variant === 'chess128'
            ? 'max-w-[820px] lg:max-w-[780px]'
            : room.variant === 'fourway'
              ? 'max-w-[760px] lg:max-w-[740px]'
              : 'max-w-[700px] lg:max-w-[660px]'
        }`}
      >
        {isFourWay ? (
          <OnlineFourWayStrip
            room={room}
            leftCard={fwTopSeat}
            rightCard={fwLeftSeat}
            posLabels={['Top', 'Left']}
            playerId={mp.playerId}
            liveFwTurn={liveFwTurn}
            settings={settings}
            fourWayBoardMeta={fourWayBoardMeta}
            premove={premove}
            seatDisplayName={seatDisplayName}
            onClearPremove={() => setPremove(null)}
          />
        ) : (
          <OnlinePlayerStrip2P
            room={room}
            side={topSide}
            playerId={mp.playerId}
            liveTurn={liveTurn}
            isMyTurn={isMyTurn}
            isLiveView={isLiveView}
            settings={settings}
            material={material}
            selectedDropPiece={selectedDropPiece}
            premove={premove}
            seatDisplayName={seatDisplayName}
            onSelectDropPiece={setSelectedDropPiece}
            onClearPremove={() => setPremove(null)}
          />
        )}

        <div className="flex items-stretch gap-2.5 my-1">
          {settings.showEvalBar && (
            <div className="w-6 sm:w-7 shrink-0 self-stretch">
              <EvalBar
                evalScore={displayedEval}
                orientation={orientation}
                gameOverWinner={room.gameOver?.winner ?? null}
                whitePieceColor={settings.whitePieceColor}
                blackPieceColor={settings.blackPieceColor}
                whiteSquareColor={settings.whiteSquareColor}
                blackSquareColor={settings.blackSquareColor}
                colorBrightness={settings.colorBrightness}
              />
            </div>
          )}

          <div className="flex-1 min-w-0">
            <ChessBoard
              fen={displayedFen}
              variant={room.variant}
              modifiers={room.modifiers}
              subMovesLeft={room.subMovesLeft}
              orientation={orientation}
              fourWayOrientation={fourWayOrientation}
              playerColor={playerColor2P}
              fourWayPlayerColor={mp.mySeat ?? 'w'}
              isPlayerTurn={isMyTurn}
              isLiveView={isLiveView}
              isGameOver={Boolean(room.gameOver)}
              whitePieceColor={settings.whitePieceColor}
              blackPieceColor={settings.blackPieceColor}
              whiteSquareColor={settings.whiteSquareColor}
              blackSquareColor={settings.blackSquareColor}
              colorBrightness={settings.colorBrightness}
              showLegalMoves={settings.showLegalMoves}
              allowPremoves={Boolean(mp.mySeat) && settings.allowPremoves}
              showMoveRatings={settings.showMoveRatings}
              selectedDropPiece={selectedDropPiece}
              onClearDropPiece={() => setSelectedDropPiece(null)}
              lastMove={
                displayedMove
                  ? {
                      ply: displayedMove.ply,
                      from: displayedMove.from,
                      to: displayedMove.to,
                      classification: displayedMove.classification,
                    }
                  : null
              }
              premove={mp.mySeat ? premove : null}
              onPlayerMove={handlePlayerMove}
              onSetPremove={setPremove}
            />
          </div>
        </div>

        {isFourWay ? (
          <OnlineFourWayStrip
            room={room}
            leftCard={fwBottomSeat}
            rightCard={fwRightSeat}
            posLabels={['Bottom', 'Right']}
            playerId={mp.playerId}
            liveFwTurn={liveFwTurn}
            settings={settings}
            fourWayBoardMeta={fourWayBoardMeta}
            premove={premove}
            seatDisplayName={seatDisplayName}
            onClearPremove={() => setPremove(null)}
          />
        ) : (
          <OnlinePlayerStrip2P
            room={room}
            side={bottomSide}
            playerId={mp.playerId}
            liveTurn={liveTurn}
            isMyTurn={isMyTurn}
            isLiveView={isLiveView}
            settings={settings}
            material={material}
            selectedDropPiece={selectedDropPiece}
            premove={premove}
            seatDisplayName={seatDisplayName}
            onSelectDropPiece={setSelectedDropPiece}
            onClearPremove={() => setPremove(null)}
          />
        )}
      </div>

      {/* Right: Online Room & Move History Panel */}
      <OnlineMoveSidebar
        room={room}
        mp={mp}
        settings={settings}
        isFourWay={isFourWay}
        isMyTurn={isMyTurn}
        isLiveView={isLiveView}
        activePly={activePly}
        displayedMove={displayedMove}
        enrichedMoves={enrichedMoves}
        moveRows={moveRows}
        formattedEvalText={formatEvalShort(displayedEval)}
        copiedCode={copiedCode}
        explanationExpanded={explanationExpanded}
        canOfferDraw={canOfferDraw}
        incomingDrawOffer={incomingDrawOffer}
        moveListContainerRef={moveListContainerRef}
        seatDisplayName={seatDisplayName}
        onCopyCode={handleCopyCode}
        onToggleExplanation={() => setExplanationExpanded((v) => !v)}
        onSetViewPly={setViewPly}
        onFlipOrRotate={() => {
          if (isFourWay) {
            setFourWayOrientation(
              (prev) => FOURWAY_CW_ORDER[(FOURWAY_CW_ORDER.indexOf(prev) + 1) % 4],
            );
          } else {
            setOrientation((prev) => (prev === 'w' ? 'b' : 'w'));
          }
        }}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}
