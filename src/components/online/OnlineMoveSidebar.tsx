import type { RefObject } from 'react';
import {
  Check,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Flag,
  FlipVertical2,
  Handshake,
  LogOut,
  RotateCcw,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { CLASSIFICATION_META } from '../../data/bots';
import { getFourWayPiecePalette } from '../../data/colors';
import { MODIFIER_MAP } from '../../data/modifiers';
import { VARIANT_MAP } from '../../data/variants';
import type { UseMultiplayerResult } from '../../hooks/useMultiplayer';
import type { GameSettings, MoveRecord } from '../../types/chess';
import type { MultiplayerRoomState, MultiplayerSeatKey } from '../../types/multiplayer';
import { MoveBadge } from '../MoveBadge';

interface OnlineMoveSidebarProps {
  room: MultiplayerRoomState;
  mp: UseMultiplayerResult;
  settings: GameSettings;
  isFourWay: boolean;
  isMyTurn: boolean;
  isLiveView: boolean;
  activePly: number;
  displayedMove: MoveRecord | null;
  enrichedMoves: MoveRecord[];
  moveRows: Array<{ num: number; white?: MoveRecord; black?: MoveRecord }>;
  formattedEvalText: string;
  copiedCode: boolean;
  explanationExpanded: boolean;
  canOfferDraw: boolean;
  incomingDrawOffer: boolean;
  moveListContainerRef: RefObject<HTMLDivElement | null>;
  seatDisplayName: (seatKey: MultiplayerSeatKey) => string;
  onCopyCode: () => void;
  onToggleExplanation: () => void;
  onSetViewPly: (ply: number | null) => void;
  onFlipOrRotate: () => void;
  onOpenSettings: () => void;
}

export function OnlineMoveSidebar({
  room,
  mp,
  settings,
  isFourWay,
  isMyTurn,
  isLiveView,
  activePly,
  displayedMove,
  enrichedMoves,
  moveRows,
  formattedEvalText,
  copiedCode,
  explanationExpanded,
  canOfferDraw,
  incomingDrawOffer,
  moveListContainerRef,
  seatDisplayName,
  onCopyCode,
  onToggleExplanation,
  onSetViewPly,
  onFlipOrRotate,
  onOpenSettings,
}: OnlineMoveSidebarProps) {
  const variantMeta = VARIANT_MAP[room.variant];

  return (
    <aside className="w-full max-w-[700px] lg:w-[390px] xl:w-[410px] shrink-0 rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 flex flex-col overflow-hidden lg:max-h-[calc(100vh-110px)]">
      {/* Room Header */}
      <div className="px-4 py-3 border-b border-[#E8E4DC]/10 bg-[#1B1916] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[#F4F0E8] truncate">{variantMeta.name}</span>
            <button
              type="button"
              onClick={onCopyCode}
              title="Copy join code"
              className="font-mono-tabular text-xs font-semibold text-[#C69C53] hover:text-[#DFBA72] inline-flex items-center gap-1"
            >
              <span>{room.code}</span>
              {copiedCode ? (
                <Check className="w-3 h-3 text-[#81B64C]" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
            </button>
          </div>
          <div className="text-[11px] text-[#9C968C] flex items-center gap-2 mt-0.5">
            <span>{mp.mySeat ? 'Playing Online' : 'Spectating'}</span>
            {room.spectators.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <Eye className="w-3 h-3" />
                  {room.spectators.length}
                </span>
              </>
            )}
            {room.modifiers.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">
                  {room.modifiers.map((m) => MODIFIER_MAP[m]?.shortName ?? m).join(', ')}
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={mp.leaveRoom}
          title="Leave room"
          className="px-2.5 py-1.5 rounded-lg bg-[#282420] hover:bg-[#3A2826] border border-[#E8E4DC]/10 text-[11px] font-medium text-[#D8D2C5] inline-flex items-center gap-1 transition-colors shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Leave</span>
        </button>
      </div>

      {/* Error Toast */}
      {mp.error && (
        <div className="px-4 py-2 bg-[#321E1D] border-b border-[#D95D5D]/40 flex items-center justify-between gap-2 text-xs text-[#F4D0CE]">
          <span>{mp.error}</span>
          <button type="button" onClick={mp.clearError} aria-label="Dismiss error">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Incoming Draw Offer Banner */}
      {incomingDrawOffer && (
        <div className="px-4 py-3 bg-[#26231B] border-b border-[#C69C53]/40 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#F4F0E8]">Opponent offered a draw.</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => mp.respondDraw(true)}
              className="px-2.5 py-1 rounded-lg bg-[#81B64C] hover:bg-[#91C75C] text-[#141A0E] text-xs font-semibold"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={() => mp.respondDraw(false)}
              className="px-2.5 py-1 rounded-lg bg-[#2E2B26] hover:bg-[#3B3731] text-[#E8E4DC] text-xs font-medium"
            >
              Decline
            </button>
          </div>
        </div>
      )}

      {/* Coin Flip Notice */}
      {room.coinFlipNotice && (
        <div className="px-4 py-2 bg-[#1D252B] border-b border-[#54A7DE]/30 text-xs text-[#BEE0F5]">
          {room.coinFlipNotice}
        </div>
      )}

      {/* Game Over Inline Banner */}
      {room.gameOver && (
        <div className="px-4 py-3.5 bg-[#23261D] border-b border-[#81B64C]/40 space-y-2.5">
          <div>
            <div className="font-display text-base font-semibold text-[#F4F0E8]">
              {room.gameOver.headline}
            </div>
            <div className="text-xs text-[#B8B1A6] mt-0.5">{room.gameOver.detail}</div>
          </div>

          {room.gameOver.fourWayStandings && (
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              {room.gameOver.fourWayStandings.map((st) => (
                <div
                  key={st.color}
                  className="px-2 py-1 rounded-lg bg-[#191B15] border border-[#E8E4DC]/10 flex items-center justify-between text-[11px]"
                >
                  <span className="truncate text-[#E8E4DC]">
                    #{st.rank} {seatDisplayName(st.color)}
                  </span>
                  <span className="font-mono-tabular text-[#C69C53] ml-1 shrink-0">{st.score}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            {mp.isHost ? (
              <>
                <button
                  type="button"
                  onClick={mp.requestRematch}
                  className="flex-1 py-2 px-3 rounded-lg bg-[#81B64C] hover:bg-[#91C75C] text-[#141A0E] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Rematch</span>
                </button>
                <button
                  type="button"
                  onClick={mp.returnToLobby}
                  className="flex-1 py-2 px-3 rounded-lg bg-[#2C2925] hover:bg-[#38342F] text-[#EFECE4] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Back to Lobby</span>
                </button>
              </>
            ) : (
              <div className="text-[11px] text-[#9C968C]">
                Waiting for host to start a rematch or return to lobby.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Active Move Feedback Strip */}
      {displayedMove && settings.showMoveRatings && displayedMove.classification && (
        <div className="px-4 py-2.5 border-b border-[#E8E4DC]/10 bg-[#1B1916]/60">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <MoveBadge classification={displayedMove.classification} size="inline" />
              <span className="text-xs font-semibold text-[#F4F0E8] truncate">
                {displayedMove.san} — {CLASSIFICATION_META[displayedMove.classification].label}
              </span>
            </div>
            <span className="font-mono-tabular text-xs font-semibold text-[#B8B1A6] shrink-0">
              {formattedEvalText}
            </span>
          </div>
          {displayedMove.isBotPremove && (
            <div className="text-[11px] font-medium text-[#E8A838] mt-1">
              0.1s Premove ·{' '}
              {displayedMove.premovePredictionHit
                ? 'Predicted your move!'
                : 'Guessed wrong — played anyway!'}
            </div>
          )}
          {(displayedMove.classification === 'best' || displayedMove.comment) && (
            <p className="text-xs text-[#B8B1A6] mt-1 leading-relaxed">
              {displayedMove.classification === 'best'
                ? `${displayedMove.san} is the best engine move`
                : displayedMove.comment}
            </p>
          )}
          {displayedMove.classification !== 'best' && displayedMove.detailedExplanation && (
            <button
              type="button"
              onClick={onToggleExplanation}
              className="text-[11px] text-[#C69C53] hover:text-[#E0BA74] mt-1"
            >
              {explanationExpanded ? 'Hide analysis' : 'Explain move'}
            </button>
          )}
          {displayedMove.classification !== 'best' && explanationExpanded && displayedMove.detailedExplanation && (
            <p className="text-xs text-[#9C968C] mt-1.5 leading-relaxed border-t border-[#E8E4DC]/8 pt-1.5">
              {displayedMove.detailedExplanation}
            </p>
          )}
        </div>
      )}

      {/* Move List (scrolls ONLY inside this container, never the page viewport) */}
      <div
        ref={moveListContainerRef}
        className="flex-1 min-h-[200px] max-h-[280px] lg:max-h-none overflow-y-auto arena-scroll px-3 py-2.5"
      >
        {enrichedMoves.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-10 text-xs text-[#8A847A]">
            <span>
              {isMyTurn
                ? 'Match live — make the opening move!'
                : 'Match live — waiting for the first move…'}
            </span>
          </div>
        ) : isFourWay ? (
          <div className="space-y-1">
            {enrichedMoves.map((m) => {
              const selected = activePly === m.ply;
              const fwColor = m.fourWayColor ?? 'w';
              const pal = getFourWayPiecePalette(fwColor, settings.colorBrightness);
              return (
                <button
                  key={m.ply}
                  type="button"
                  onClick={() => onSetViewPly(m.ply === enrichedMoves.length ? null : m.ply)}
                  className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                    selected
                      ? 'bg-[#2C2821] text-[#F4F0E8]'
                      : 'hover:bg-[#25221E] text-[#D8D2C5]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono-tabular text-[11px] text-[#7D776E] w-6 shrink-0">
                      {m.ply}.
                    </span>
                    <span
                      className="w-2 h-2 rounded-full border border-black/40 shrink-0"
                      style={{ backgroundColor: pal.pieceFill }}
                    />
                    <span className="font-mono-tabular font-semibold">{m.san}</span>
                    {m.isBotPremove && (
                      <span className="font-mono-tabular text-[10px] text-[#E8A838]">0.1s</span>
                    )}
                  </div>
                  {settings.showMoveRatings && m.classification && (
                    <MoveBadge classification={m.classification} size="inline" />
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-0.5">
            {moveRows.map((row) => (
              <div
                key={row.num}
                className="grid grid-cols-[32px_1fr_1fr] items-center gap-1 text-xs"
              >
                <span className="font-mono-tabular text-[11px] text-[#7D776E] text-right pr-1.5">
                  {row.num}.
                </span>
                {[row.white, row.black].map((m, i) =>
                  m ? (
                    <button
                      key={m.ply}
                      type="button"
                      onClick={() => onSetViewPly(m.ply === enrichedMoves.length ? null : m.ply)}
                      className={`px-2 py-1 rounded-md text-left flex items-center justify-between gap-1 font-mono-tabular transition-colors ${
                        activePly === m.ply
                          ? 'bg-[#2C2821] text-[#F4F0E8] font-semibold'
                          : 'hover:bg-[#25221E] text-[#D8D2C5]'
                      }`}
                    >
                      <span className="truncate flex items-center gap-1">
                        <span>{m.san}</span>
                        {m.isBotPremove && (
                          <span className="text-[10px] text-[#E8A838]">0.1s</span>
                        )}
                      </span>
                      {settings.showMoveRatings && m.classification && (
                        <MoveBadge classification={m.classification} size="inline" />
                      )}
                    </button>
                  ) : (
                    <div key={`empty-${row.num}-${i}`} />
                  ),
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* History Scrubber + Action Controls */}
      <div className="px-3.5 py-3 border-t border-[#E8E4DC]/10 bg-[#1B1916] space-y-2.5 shrink-0">
        <div className="grid grid-cols-4 gap-1.5">
          <button
            type="button"
            disabled={activePly === 0}
            onClick={() => onSetViewPly(0)}
            aria-label="First position"
            className="py-1.5 rounded-lg bg-[#25221E] hover:bg-[#302C26] disabled:opacity-35 flex items-center justify-center text-[#D8D2C5]"
          >
            <ChevronFirst className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={activePly === 0}
            onClick={() => onSetViewPly(Math.max(0, activePly - 1))}
            aria-label="Previous move"
            className="py-1.5 rounded-lg bg-[#25221E] hover:bg-[#302C26] disabled:opacity-35 flex items-center justify-center text-[#D8D2C5]"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={isLiveView}
            onClick={() => {
              const next = activePly + 1;
              onSetViewPly(next >= enrichedMoves.length ? null : next);
            }}
            aria-label="Next move"
            className="py-1.5 rounded-lg bg-[#25221E] hover:bg-[#302C26] disabled:opacity-35 flex items-center justify-center text-[#D8D2C5]"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={isLiveView}
            onClick={() => onSetViewPly(null)}
            aria-label="Jump to live position"
            className="py-1.5 rounded-lg bg-[#25221E] hover:bg-[#302C26] disabled:opacity-35 flex items-center justify-center text-[#D8D2C5]"
          >
            <ChevronLast className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onFlipOrRotate}
            className="flex-1 py-2 px-2.5 rounded-lg bg-[#26231F] hover:bg-[#322E28] text-xs font-medium text-[#E8E4DC] inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <FlipVertical2 className="w-3.5 h-3.5" />
            <span>{isFourWay ? 'Rotate' : 'Flip'}</span>
          </button>

          {canOfferDraw && (
            <button
              type="button"
              onClick={mp.offerDraw}
              className="flex-1 py-2 px-2.5 rounded-lg bg-[#26231F] hover:bg-[#322E28] text-xs font-medium text-[#E8E4DC] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Handshake className="w-3.5 h-3.5" />
              <span>Draw</span>
            </button>
          )}

          {mp.mySeat && room.status === 'playing' && !room.gameOver && (
            <button
              type="button"
              onClick={mp.resign}
              className="flex-1 py-2 px-2.5 rounded-lg bg-[#2F2120] hover:bg-[#412827] text-xs font-medium text-[#F0C8C5] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>Resign</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Board settings"
            className="py-2 px-2.5 rounded-lg bg-[#26231F] hover:bg-[#322E28] text-[#D8D2C5] inline-flex items-center justify-center transition-colors shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
