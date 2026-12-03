import { useMemo, useState } from 'react';
import { Pencil, RotateCcw, Users, X } from 'lucide-react';
import type { Color } from 'chess.js';
import { CLASSIFICATION_META } from '../data/bots';
import { FOURWAY_SEATS, FOURWAY_SEAT_MAP, getEvalBarColors, getFourWayPiecePalette } from '../data/colors';
import type {
  BotProfile,
  ChessColorId,
  ChessVariant,
  EvalScore,
  FourWayColor,
  GameOverState,
  MatchMode,
  MoveClassification,
  MoveRecord,
} from '../types/chess';
import { BotAvatar } from './BotAvatar';
import { MoveBadge } from './MoveBadge';

interface GameOverModalProps {
  gameOver: GameOverState | null;
  dismissed: boolean;
  matchMode: MatchMode;
  variant?: ChessVariant;
  bot: BotProfile;
  whiteBot: BotProfile;
  blackBot: BotProfile;
  fourWayBots?: Record<FourWayColor, BotProfile>;
  playerColor: Color;
  fourWayPlayerColor?: FourWayColor;
  moves: MoveRecord[];
  showMoveRatings: boolean;
  whitePieceColor?: ChessColorId;
  blackPieceColor?: ChessColorId;
  whiteSquareColor?: ChessColorId;
  blackSquareColor?: ChessColorId;
  colorBrightness?: number;
  onDismiss: () => void;
  onJumpToPly?: (ply: number) => void;
  onRematch: () => void;
  onEditCustomBoard?: () => void;
  onChooseOpponent: () => void;
}

const CORE_RATING_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

function evalToWhiteGraphPct(ev: EvalScore): number {
  if (ev.mate !== null) {
    if (ev.mate > 0 || (ev.mate === 0 && ev.cp > 0)) return 100;
    return 0;
  }
  const pawns = ev.cp / 100;
  const clamped = Math.max(-14, Math.min(14, pawns));
  return Math.max(4, Math.min(96, 50 + 50 * (2 / (1 + Math.exp(-0.42 * clamped)) - 1)));
}

function evalToWinPct(ev: EvalScore): number {
  if (ev.mate !== null) {
    if (ev.mate > 0 || (ev.mate === 0 && ev.cp > 0)) return 100;
    return 0;
  }
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * ev.cp)) - 1);
}

function formatEvalShort(ev: EvalScore): string {
  if (ev.mate !== null) {
    if (ev.mate === 0) return ev.cp >= 0 ? '1-0' : '0-1';
    return `${ev.mate > 0 ? '+' : '-'}M${Math.abs(ev.mate)}`;
  }
  const pawns = ev.cp / 100;
  if (Math.abs(pawns) < 0.05) return '0.0';
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

function computeSideAccuracy(moves: MoveRecord[], side: Color): number | null {
  const sideMoves = moves.filter((m) => m.color === side);
  if (sideMoves.length === 0) return null;

  let total = 0;
  for (let i = 0; i < sideMoves.length; i++) {
    const m = sideMoves[i];
    const cls = m.classification;

    if (cls === 'book') {
      total += 100;
      continue;
    }
    if (cls === 'cheat') {
      total += 45;
      continue;
    }

    const prevMove = m.ply > 1 ? moves[m.ply - 2] : undefined;
    const beforeEv: EvalScore = m.evalBefore ?? prevMove?.evalAfter ?? { cp: 0, mate: null };
    const afterEv: EvalScore = m.evalAfter;

    const wpBeforeWhite = evalToWinPct(beforeEv);
    const wpAfterWhite = evalToWinPct(afterEv);
    const wpBefore = side === 'w' ? wpBeforeWhite : 100 - wpBeforeWhite;
    const wpAfter = side === 'w' ? wpAfterWhite : 100 - wpAfterWhite;
    const wpLoss = Math.max(0, wpBefore - wpAfter);

    let acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * wpLoss) - 3.1669));

    if (cls === 'brilliant' || cls === 'great' || cls === 'best') {
      acc = Math.max(96, acc);
    } else if (cls === 'excellent') {
      acc = Math.max(88, Math.min(97, acc));
    } else if (cls === 'good') {
      acc = Math.min(92, Math.max(75, acc));
    } else if (cls === 'inaccuracy') {
      acc = Math.min(82, acc);
    } else if (cls === 'mistake') {
      acc = Math.min(64, acc);
    } else if (cls === 'miss') {
      acc = Math.min(54, acc);
    } else if (cls === 'blunder') {
      acc = Math.min(34, acc);
    }

    total += acc;
  }

  return Math.max(0, Math.min(100, total / sideMoves.length));
}

function PlayerPawnAvatar({ isWhite }: { isWhite: boolean }) {
  return (
    <div
      className={`w-14 h-14 rounded-xl flex items-center justify-center shrink-0 border ${
        isWhite
          ? 'bg-[#E9E5DC] border-[#D5CFC2]'
          : 'bg-[#2C2926] border-[#E8E4DC]/15'
      }`}
    >
      <svg
        viewBox="0 0 48 48"
        className="w-10 h-10"
        aria-hidden="true"
      >
        <circle
          cx="24"
          cy="14.5"
          r="6.2"
          fill={isWhite ? '#9A9690' : '#B8B3AA'}
        />
        <path
          d="M17.5 24.5c0-2.6 2.8-4.5 6.5-4.5s6.5 1.9 6.5 4.5c0 1.4-.9 2.4-2.1 3l2.6 8.5c1.9.7 3.2 2.1 3.2 3.8v1.2H13.8v-1.2c0-1.7 1.3-3.1 3.2-3.8l2.6-8.5c-1.2-.6-2.1-1.6-2.1-3z"
          fill={isWhite ? '#7A7670' : '#969188'}
        />
        <path
          d="M24 8.3a6.2 6.2 0 0 1 0 12.4V8.3zm0 11.7c3.7 0 6.5 1.9 6.5 4.5 0 1.4-.9 2.4-2.1 3l2.6 8.5c1.9.7 3.2 2.1 3.2 3.8v1.2H24V20z"
          fill={isWhite ? '#66625C' : '#7E7970'}
          opacity="0.45"
        />
      </svg>
    </div>
  );
}

interface GraphPoint {
  ply: number;
  whitePct: number;
  evalScore: EvalScore;
  san?: string;
  color?: Color;
  classification?: MoveClassification;
}

export function GameOverModal({
  gameOver,
  dismissed,
  matchMode,
  variant = 'standard',
  bot,
  whiteBot,
  blackBot,
  fourWayBots,
  playerColor,
  fourWayPlayerColor = 'w',
  moves,
  whitePieceColor = 'white',
  blackPieceColor = 'black',
  whiteSquareColor = 'white',
  blackSquareColor = 'black',
  colorBrightness = 100,
  onDismiss,
  onJumpToPly,
  onRematch,
  onEditCustomBoard,
  onChooseOpponent,
}: GameOverModalProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const palette = useMemo(
    () =>
      getEvalBarColors({
        whitePieceColor,
        blackPieceColor,
        whiteSquareColor,
        blackSquareColor,
        colorBrightness,
      }),
    [whitePieceColor, blackPieceColor, whiteSquareColor, blackSquareColor, colorBrightness],
  );

  const graphPoints = useMemo<GraphPoint[]>(() => {
    const startEval = moves[0]?.evalBefore ?? { cp: 0, mate: null };
    const pts: GraphPoint[] = [
      { ply: 0, whitePct: evalToWhiteGraphPct(startEval), evalScore: startEval },
    ];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const isLast = i === moves.length - 1;
      let pct = evalToWhiteGraphPct(m.evalAfter);
      if (isLast && gameOver) {
        if (gameOver.winner === 'w') pct = 100;
        else if (gameOver.winner === 'b') pct = 0;
        else if (gameOver.winner === 'draw') pct = 50;
      }
      pts.push({
        ply: m.ply,
        whitePct: pct,
        evalScore: m.evalAfter,
        san: m.san,
        color: m.color,
        classification: m.classification,
      });
    }
    return pts;
  }, [moves, gameOver]);

  const whiteAccuracy = useMemo(() => computeSideAccuracy(moves, 'w'), [moves]);
  const blackAccuracy = useMemo(() => computeSideAccuracy(moves, 'b'), [moves]);

  const ratingRows = useMemo(() => {
    const hasCheat = moves.some((m) => m.classification === 'cheat');
    const order: MoveClassification[] = hasCheat
      ? [...CORE_RATING_ORDER, 'cheat']
      : CORE_RATING_ORDER;

    return order.map((cls) => {
      let whiteCount = 0;
      let blackCount = 0;
      for (const m of moves) {
        if (m.classification === cls) {
          if (m.color === 'w') whiteCount++;
          else blackCount++;
        }
      }
      return { cls, whiteCount, blackCount };
    });
  }, [moves]);

  if (!gameOver || dismissed) return null;

  const isBotVsBot = matchMode === 'bot-vs-bot';
  const whiteName = isBotVsBot ? whiteBot.name : playerColor === 'w' ? 'You' : bot.name;
  const blackName = isBotVsBot ? blackBot.name : playerColor === 'b' ? 'You' : bot.name;
  const whiteBotProfile = isBotVsBot ? whiteBot : playerColor === 'w' ? null : bot;
  const blackBotProfile = isBotVsBot ? blackBot : playerColor === 'b' ? null : bot;

  const whiteWon = gameOver.winner === 'w';
  const blackWon = gameOver.winner === 'b';
  const isDraw = gameOver.winner === 'draw';

  // SVG chart geometry
  const W = 380;
  const H = 82;
  const maxIdx = Math.max(1, graphPoints.length - 1);
  const coords = graphPoints.map((pt, idx) => ({
    x: graphPoints.length === 1 ? W : (idx / maxIdx) * W,
    y: ((100 - pt.whitePct) / 100) * H,
    pt,
  }));

  const whiteAreaPath =
    coords.length === 1
      ? `M 0 ${H / 2} L ${W} ${H / 2} L ${W} ${H} L 0 ${H} Z`
      : `M ${coords[0].x.toFixed(1)} ${H} ` +
        coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ') +
        ` L ${coords[coords.length - 1].x.toFixed(1)} ${H} Z`;

  const evalLinePath =
    coords.length === 1
      ? `M 0 ${H / 2} L ${W} ${H / 2}`
      : `M ` + coords.map((c) => `${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' L ');

  const activeCoord =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < coords.length
      ? coords[hoveredIdx]
      : null;

  const handleChartPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (coords.length <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (coords.length - 1));
    setHoveredIdx(idx);
  };

  const handleChartClick = () => {
    if (!activeCoord || !onJumpToPly) return;
    onJumpToPly(activeCoord.pt.ply);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-review-title"
    >
      <div className="w-full max-w-[430px] max-h-[92vh] flex flex-col rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 shadow-2xl overflow-hidden">
        {/* Compact Result Header */}
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            <h2
              id="game-review-title"
              className="font-display text-lg font-semibold text-[#F4F0E8] truncate leading-tight"
            >
              {gameOver.headline}
            </h2>
            <div className="text-xs text-[#9C968C] mt-0.5 flex items-center gap-1.5 truncate">
              <span className="truncate">{gameOver.detail}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular shrink-0">{moves.length} plies</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Inspect board"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#9C968C] hover:text-[#F4F0E8] hover:bg-[#2C2925] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Review Body */}
        <div className="overflow-y-auto px-5 pb-4 space-y-4">
          {variant === 'fourway' || gameOver.fourWayStandings ? (
            (() => {
              const standings =
                gameOver.fourWayStandings && gameOver.fourWayStandings.length > 0
                  ? gameOver.fourWayStandings
                  : FOURWAY_SEATS.map((s, i) => ({
                      color: s.id,
                      score: 0,
                      alive: gameOver.fourWayWinner === s.id || gameOver.fourWayWinner === 'draw',
                      rank: i + 1,
                    }));

              const seatHighlights = (seat: FourWayColor) => {
                let played = 0;
                let brilliant = 0;
                let bestOrGreat = 0;
                let blunders = 0;
                for (const m of moves) {
                  if (m.fourWayColor !== seat) continue;
                  played++;
                  if (m.classification === 'brilliant') brilliant++;
                  else if (m.classification === 'great' || m.classification === 'best') bestOrGreat++;
                  else if (m.classification === 'blunder') blunders++;
                }
                return { played, brilliant, bestOrGreat, blunders };
              };

              return (
                <div className="space-y-3">
                  <div className="text-xs font-medium text-[#9C968C] flex items-center justify-between">
                    <span>4-Way Standings</span>
                    <span className="font-mono-tabular">
                      {gameOver.fourWayWinner && gameOver.fourWayWinner !== 'draw'
                        ? `${FOURWAY_SEAT_MAP[gameOver.fourWayWinner].label} Wins`
                        : 'Draw'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {standings.map((entry, idx) => {
                      const seatMeta = FOURWAY_SEAT_MAP[entry.color];
                      const pal = getFourWayPiecePalette(entry.color, colorBrightness);
                      const isHuman = !isBotVsBot && entry.color === fourWayPlayerColor;
                      const seatBot = fourWayBots?.[entry.color] ?? bot;
                      const isWinner =
                        gameOver.fourWayWinner &&
                        gameOver.fourWayWinner !== 'draw' &&
                        gameOver.fourWayWinner === entry.color;
                      const isEliminated = !entry.alive;
                      const stats = seatHighlights(entry.color);

                      return (
                        <div
                          key={entry.color}
                          className={`flex items-center gap-3 p-2.5 rounded-xl border ${
                            isWinner
                              ? 'bg-[#262B1F] border-[#81B64C]/70'
                              : isEliminated
                                ? 'bg-[#191714] border-[#E8E4DC]/8 opacity-75'
                                : 'bg-[#23201C] border-[#E8E4DC]/12'
                          }`}
                        >
                          <span
                            className={`font-mono-tabular text-xs font-bold w-5 text-center shrink-0 ${
                              idx === 0 ? 'text-[#C69C53]' : 'text-[#8A847A]'
                            }`}
                          >
                            #{entry.rank ?? idx + 1}
                          </span>

                          {isHuman ? (
                            <div
                              className="w-9 h-9 rounded-lg border border-black/35 flex items-center justify-center shrink-0 font-mono-tabular text-[11px] font-bold"
                              style={{
                                backgroundColor: pal.pieceFill,
                                color: entry.color === 'w' || entry.color === 'l' ? '#181613' : '#FAF8F2',
                              }}
                            >
                              YOU
                            </div>
                          ) : (
                            <BotAvatar bot={seatBot} size="sm" />
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-black/40 shrink-0"
                                style={{ backgroundColor: pal.pieceFill }}
                              />
                              <span className="text-sm font-semibold text-[#F4F0E8] truncate">
                                {isHuman ? 'You' : seatBot.name}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#9C968C] flex items-center gap-1.5 mt-0.5">
                              <span>{seatMeta.label}</span>
                              <span aria-hidden="true">·</span>
                              <span className={isWinner ? 'text-[#81B64C] font-medium' : isEliminated ? 'text-[#D98A7C]' : ''}>
                                {isWinner ? 'Winner' : isEliminated ? 'Eliminated' : 'Standing'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">{stats.played} mv</span>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="font-mono-tabular text-sm font-bold text-[#F4F0E8]">
                              {entry.score} <span className="text-[11px] font-normal text-[#9C968C]">pts</span>
                            </div>
                            {(stats.brilliant > 0 || stats.blunders > 0) && (
                              <div className="font-mono-tabular text-[10px] mt-0.5 flex items-center justify-end gap-1.5">
                                {stats.brilliant > 0 && (
                                  <span style={{ color: CLASSIFICATION_META.brilliant.color }}>
                                    {stats.brilliant}!!
                                  </span>
                                )}
                                {stats.blunders > 0 && (
                                  <span style={{ color: CLASSIFICATION_META.blunder.color }}>
                                    {stats.blunders}??
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()
          ) : (
          <>
          {/* Evaluation Graph Throughout the Game */}
          <div>
            <div className="rounded-xl overflow-hidden border border-[#E8E4DC]/14 bg-[#26231F] select-none">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                className="w-full h-[80px] block cursor-crosshair"
                role="img"
                aria-label="Game evaluation timeline"
                onPointerMove={handleChartPointer}
                onPointerLeave={() => setHoveredIdx(null)}
                onClick={handleChartClick}
              >
                {/* Black advantage background */}
                <rect x={0} y={0} width={W} height={H} fill={palette.blackFill} />

                {/* White advantage area fill */}
                <path d={whiteAreaPath} fill={palette.whiteFill} />

                {/* Subtle contour stroke along evaluation edge */}
                <path
                  d={evalLinePath}
                  fill="none"
                  stroke="rgba(130, 124, 114, 0.35)"
                  strokeWidth="1"
                />

                {/* Center equilibrium line (0.0) */}
                <line
                  x1={0}
                  y1={H / 2}
                  x2={W}
                  y2={H / 2}
                  stroke="rgba(160, 152, 138, 0.55)"
                  strokeWidth="1"
                />

                {/* Hover scrubber hairline & marker */}
                {activeCoord && (
                  <>
                    <line
                      x1={activeCoord.x}
                      y1={0}
                      x2={activeCoord.x}
                      y2={H}
                      stroke="#C69C53"
                      strokeWidth="1.5"
                    />
                    <circle
                      cx={activeCoord.x}
                      cy={Math.max(4, Math.min(H - 4, activeCoord.y))}
                      r="3.5"
                      fill="#C69C53"
                      stroke="#1F1D1A"
                      strokeWidth="1.5"
                    />
                  </>
                )}
              </svg>
            </div>

            {/* Quiet interactive scrub readout */}
            <div className="mt-1.5 h-4 flex items-center justify-between text-[11px] text-[#9C968C]">
              {activeCoord ? (
                <>
                  <span className="truncate text-[#E8E4DC]">
                    {activeCoord.pt.ply === 0
                      ? 'Starting position'
                      : `Move ${Math.ceil(activeCoord.pt.ply / 2)}${activeCoord.pt.color === 'b' ? '...' : '.'} ${activeCoord.pt.san}`}
                    {activeCoord.pt.classification && (
                      <span
                        className="ml-1.5 font-semibold"
                        style={{ color: CLASSIFICATION_META[activeCoord.pt.classification].color }}
                      >
                        {CLASSIFICATION_META[activeCoord.pt.classification].label}
                      </span>
                    )}
                  </span>
                  <span className="font-mono-tabular font-semibold text-[#F4F0E8] shrink-0 ml-2">
                    {formatEvalShort(activeCoord.pt.evalScore)}
                  </span>
                </>
              ) : (
                <>
                  <span>Evaluation throughout game</span>
                  <span className="font-mono-tabular">
                    {isDraw ? '½-½' : whiteWon ? '1-0' : '0-1'}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Players & Accuracy Comparison Grid */}
          <div className="space-y-3">
            {/* Player Names Row */}
            <div className="grid grid-cols-[1fr_88px_28px_88px] items-end gap-1">
              <div />
              <div
                title={whiteName}
                className="text-center text-xs font-semibold text-[#F4F0E8] truncate px-0.5"
              >
                {whiteName}
              </div>
              <div />
              <div
                title={blackName}
                className="text-center text-xs font-semibold text-[#F4F0E8] truncate px-0.5"
              >
                {blackName}
              </div>
            </div>

            {/* Players Avatars Row */}
            <div className="grid grid-cols-[1fr_88px_28px_88px] items-center gap-1">
              <div className="text-xs font-medium text-[#C8C1B4]">Players</div>

              <div className="flex justify-center">
                <div
                  className={`rounded-[14px] p-0.5 transition-shadow ${
                    whiteWon
                      ? 'ring-[3px] ring-[#81B64C]'
                      : isDraw
                        ? 'ring-2 ring-[#C69C53]/70'
                        : ''
                  }`}
                >
                  {whiteBotProfile ? (
                    <div className="w-14 h-14 rounded-xl overflow-hidden [&>div]:w-14 [&>div]:h-14">
                      <BotAvatar bot={whiteBotProfile} size="lg" />
                    </div>
                  ) : (
                    <PlayerPawnAvatar isWhite={true} />
                  )}
                </div>
              </div>

              <div className="text-center text-[11px] font-mono-tabular text-[#7D776E]">vs</div>

              <div className="flex justify-center">
                <div
                  className={`rounded-[14px] p-0.5 transition-shadow ${
                    blackWon
                      ? 'ring-[3px] ring-[#81B64C]'
                      : isDraw
                        ? 'ring-2 ring-[#C69C53]/70'
                        : ''
                  }`}
                >
                  {blackBotProfile ? (
                    <div className="w-14 h-14 rounded-xl overflow-hidden [&>div]:w-14 [&>div]:h-14">
                      <BotAvatar bot={blackBotProfile} size="lg" />
                    </div>
                  ) : (
                    <PlayerPawnAvatar isWhite={false} />
                  )}
                </div>
              </div>
            </div>

            {/* Accuracy Row */}
            <div className="grid grid-cols-[1fr_88px_28px_88px] items-center gap-1">
              <div className="text-xs font-medium text-[#C8C1B4]">Accuracy</div>

              <div
                className="rounded-lg py-1.5 px-2 text-center font-mono-tabular text-[15px] font-bold tracking-tight"
                style={{
                  backgroundColor: palette.whiteFill,
                  color: palette.whiteText,
                }}
              >
                {whiteAccuracy !== null ? whiteAccuracy.toFixed(1) : '—'}
              </div>

              <div />

              <div
                className="rounded-lg py-1.5 px-2 text-center font-mono-tabular text-[15px] font-bold tracking-tight border border-[#E8E4DC]/14"
                style={{
                  backgroundColor: palette.blackFill,
                  color: palette.blackText,
                }}
              >
                {blackAccuracy !== null ? blackAccuracy.toFixed(1) : '—'}
              </div>
            </div>
          </div>

          {/* Hairline Divider */}
          <div className="border-t border-[#E8E4DC]/10" />

          {/* Per-Side Move Rating Breakdown */}
          <div className="space-y-1.5">
            {ratingRows.map(({ cls, whiteCount, blackCount }) => {
              const meta = CLASSIFICATION_META[cls];
              return (
                <div
                  key={cls}
                  className="grid grid-cols-[1fr_88px_28px_88px] items-center gap-1 py-0.5"
                >
                  <span className="text-xs font-medium text-[#E5E0D6]">{meta.label}</span>

                  <span
                    className={`text-center font-mono-tabular text-sm font-bold ${
                      whiteCount === 0 ? 'opacity-55' : 'opacity-100'
                    }`}
                    style={{ color: meta.color }}
                  >
                    {whiteCount}
                  </span>

                  <div className="flex items-center justify-center">
                    <MoveBadge classification={cls} size="board" />
                  </div>

                  <span
                    className={`text-center font-mono-tabular text-sm font-bold ${
                      blackCount === 0 ? 'opacity-55' : 'opacity-100'
                    }`}
                    style={{ color: meta.color }}
                  >
                    {blackCount}
                  </span>
                </div>
              );
            })}
          </div>
          </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-[#E8E4DC]/10 bg-[#1B1916] space-y-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onRematch}
              className="flex-1 py-2.5 px-4 rounded-lg bg-[#81B64C] hover:bg-[#90C55B] text-[#141A0E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              {isBotVsBot ? 'Run Rematch' : 'Play Again'}
            </button>
            <button
              type="button"
              onClick={onChooseOpponent}
              className="flex-1 py-2.5 px-4 rounded-lg bg-[#2C2925] hover:bg-[#38342F] text-[#EFECE4] font-medium text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Users className="w-4 h-4" />
              {isBotVsBot ? 'Change Bots' : 'Change Bot'}
            </button>
          </div>
          {variant === 'custom' && onEditCustomBoard && (
            <button
              type="button"
              onClick={onEditCustomBoard}
              className="w-full py-2 px-4 rounded-lg bg-[#25221E] hover:bg-[#302C26] border border-[#C69C53]/35 text-[#E8D5AE] font-medium text-xs flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5 text-[#C69C53]" />
              <span>Edit Custom Board</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
