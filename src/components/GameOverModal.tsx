import { RotateCcw, Users, X } from 'lucide-react';
import type { Color } from 'chess.js';
import { CLASSIFICATION_META } from '../data/bots';
import type { BotProfile, GameOverState, MatchMode, MoveClassification, MoveRecord } from '../types/chess';
import { BotAvatar } from './BotAvatar';
import { MoveBadge } from './MoveBadge';

interface GameOverModalProps {
  gameOver: GameOverState | null;
  dismissed: boolean;
  matchMode: MatchMode;
  bot: BotProfile;
  whiteBot: BotProfile;
  blackBot: BotProfile;
  playerColor: Color;
  moves: MoveRecord[];
  showMoveRatings: boolean;
  onDismiss: () => void;
  onRematch: () => void;
  onChooseOpponent: () => void;
}

const SUMMARY_ORDER: MoveClassification[] = [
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
  'cheat',
];

export function GameOverModal({
  gameOver,
  dismissed,
  matchMode,
  bot,
  whiteBot,
  blackBot,
  playerColor,
  moves,
  showMoveRatings,
  onDismiss,
  onRematch,
  onChooseOpponent,
}: GameOverModalProps) {
  if (!gameOver || dismissed) return null;

  const isBotVsBot = matchMode === 'bot-vs-bot';
  const summaryMoves = isBotVsBot
    ? moves.filter((m) => m.classification)
    : moves.filter((m) => m.color === playerColor && m.classification);

  const counts = SUMMARY_ORDER.map((cls) => ({
    cls,
    count: summaryMoves.filter((m) => m.classification === cls).length,
  })).filter((x) => x.count > 0);

  const playerWon = !isBotVsBot && gameOver.winner === playerColor;
  const isDraw = gameOver.winner === 'draw';

  const kicker = isBotVsBot
    ? isDraw
      ? `${whiteBot.name} vs ${blackBot.name} · Draw`
      : `${gameOver.winner === 'w' ? whiteBot.name : blackBot.name} wins · Bot Match`
    : `${playerWon ? 'Victory' : isDraw ? 'Draw' : 'Defeat'} · ${bot.name} (${bot.eloLabel})`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-over-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#201E1B] border border-[#E8E4DC]/12 shadow-2xl overflow-hidden">
        <div className="relative px-6 pt-6 pb-5 text-center border-b border-[#E8E4DC]/10">
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Inspect board"
            className="absolute right-4 top-4 w-8 h-8 rounded-lg flex items-center justify-center text-[#9C968C] hover:text-[#F4F0E8] hover:bg-[#2C2925] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex justify-center items-center gap-3 mb-3">
            {isBotVsBot ? (
              <>
                <BotAvatar bot={whiteBot} size="md" />
                <span className="text-xs font-mono-tabular text-[#9C968C]">vs</span>
                <BotAvatar bot={blackBot} size="md" />
              </>
            ) : (
              <BotAvatar bot={bot} size="lg" />
            )}
          </div>

          <div
            className={`text-xs font-semibold tracking-wide ${
              isBotVsBot
                ? 'text-[#C69C53]'
                : playerWon
                  ? 'text-[#81B64C]'
                  : isDraw
                    ? 'text-[#C69C53]'
                    : 'text-[#E07A5F]'
            }`}
          >
            {kicker}
          </div>

          <h2 id="game-over-title" className="font-display text-2xl font-semibold text-[#F4F0E8] mt-1">
            {gameOver.headline}
          </h2>
          <p className="text-xs text-[#9C968C] mt-1">{gameOver.detail}</p>
        </div>

        {showMoveRatings && counts.length > 0 && (
          <div className="px-6 py-4 border-b border-[#E8E4DC]/10 bg-[#1B1916]">
            <div className="text-xs font-medium text-[#9C968C] mb-3">
              {isBotVsBot
                ? `Match Move Ratings (${summaryMoves.length} total moves)`
                : `Your Move Ratings (${summaryMoves.length} moves)`}
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {counts.map(({ cls, count }) => (
                <div key={cls} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <MoveBadge classification={cls} size="inline" />
                    <span className="text-[#D8D2C5]">{CLASSIFICATION_META[cls].label}</span>
                  </div>
                  <span className="font-mono-tabular font-semibold text-[#F4F0E8]">{count}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="px-6 py-4 flex items-center gap-2.5">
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
      </div>
    </div>
  );
}
