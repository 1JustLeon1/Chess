import type { Color } from 'chess.js';
import { X } from 'lucide-react';
import { BOT_MAP } from '../../data/bots';
import { FOURWAY_SEAT_MAP, getFourWayPiecePalette } from '../../data/colors';
import type { AnyPieceSymbol, FourWayColor, GameSettings, Premove } from '../../types/chess';
import type { MultiplayerRoomState, MultiplayerSeatKey } from '../../types/multiplayer';
import { BotAvatar } from '../BotAvatar';
import { ChessPiece } from '../ChessPiece';

const DROP_PIECE_LABEL: Record<string, string> = {
  u: 'Horse',
  w: 'Wazir',
  f: 'Fers',
  p: 'Pawn',
};

function groupPocketPieces(
  pocket: AnyPieceSymbol[],
): Array<{ type: AnyPieceSymbol; count: number }> {
  const order: AnyPieceSymbol[] = ['u', 'w', 'f', 'p'];
  const counts = new Map<AnyPieceSymbol, number>();
  for (const p of pocket) {
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return order
    .filter((t) => (counts.get(t) ?? 0) > 0)
    .map((t) => ({ type: t, count: counts.get(t)! }));
}

interface OnlinePlayerStrip2PProps {
  room: MultiplayerRoomState;
  side: Color;
  playerId: string | null;
  liveTurn: Color;
  isMyTurn: boolean;
  isLiveView: boolean;
  settings: GameSettings;
  material: {
    capturedByWhite: AnyPieceSymbol[];
    capturedByBlack: AnyPieceSymbol[];
    whiteDiff: number;
    pockets: { w: AnyPieceSymbol[]; b: AnyPieceSymbol[] };
  };
  selectedDropPiece: AnyPieceSymbol | null;
  premove: Premove | null;
  seatDisplayName: (seatKey: MultiplayerSeatKey) => string;
  onSelectDropPiece: (piece: AnyPieceSymbol | null) => void;
  onClearPremove: () => void;
}

export function OnlinePlayerStrip2P({
  room,
  side,
  playerId,
  liveTurn,
  isMyTurn,
  isLiveView,
  settings,
  material,
  selectedDropPiece,
  premove,
  seatDisplayName,
  onSelectDropPiece,
  onClearPremove,
}: OnlinePlayerStrip2PProps) {
  const seat = room.seats[side];
  const isMe = seat.kind === 'human' && seat.playerId === playerId;
  const botProfile = seat.kind === 'bot' && seat.botId ? BOT_MAP[seat.botId] : null;
  const isTurnNow = room.status === 'playing' && !room.gameOver && liveTurn === side;
  const captured = side === 'w' ? material.capturedByWhite : material.capturedByBlack;
  const pocket = side === 'w' ? material.pockets.w : material.pockets.b;
  const groupedPocket = room.variant === 'tinyhouse' ? groupPocketPieces(pocket) : [];
  const canInteractDrop =
    room.variant === 'tinyhouse' &&
    isMe &&
    isLiveView &&
    !room.gameOver &&
    (isMyTurn || settings.allowPremoves);
  const matAdv = side === 'w' ? material.whiteDiff : -material.whiteDiff;

  return (
    <div className="flex items-center justify-between gap-3 px-1 py-1.5 min-h-[50px]">
      <div className="flex items-center gap-3 min-w-0">
        {botProfile ? (
          <BotAvatar bot={botProfile} size="sm" />
        ) : (
          <div className="w-9 h-9 rounded-lg shrink-0 bg-[#25221E] border border-[#E8E4DC]/12 flex items-center justify-center">
            <div className="w-6 h-6">
              <ChessPiece
                type="k"
                color={side}
                colorId={side === 'w' ? settings.whitePieceColor : settings.blackPieceColor}
                brightness={settings.colorBrightness}
                backrooms={room.variant === 'backrooms'}
              />
            </div>
          </div>
        )}

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-[#F4F0E8] truncate">
              {seatDisplayName(side)}
            </span>
            <span className="text-xs font-mono-tabular text-[#9C968C] whitespace-nowrap">
              {botProfile ? botProfile.eloLabel : side === 'w' ? 'White' : 'Black'}
            </span>
            {seat.kind === 'human' && seat.connected === false && (
              <span className="text-[11px] text-[#E6A23C]">Offline</span>
            )}
          </div>

          {room.variant === 'tinyhouse' ? (
            <div className="flex items-center gap-1.5 mt-1 flex-wrap">
              {groupedPocket.length > 0 ? (
                groupedPocket.map(({ type, count }) => {
                  const selected = isMe && selectedDropPiece === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      disabled={!canInteractDrop}
                      onClick={() =>
                        canInteractDrop &&
                        onSelectDropPiece(selectedDropPiece === type ? null : type)
                      }
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-mono-tabular transition-colors ${
                        selected
                          ? 'bg-[#C69C53]/25 border-[#C69C53] text-[#F9E79F]'
                          : canInteractDrop
                            ? 'bg-[#25221E] border-[#E8E4DC]/14 hover:border-[#C69C53]/60 text-[#E8E4DC]'
                            : 'bg-[#1D1B18] border-[#E8E4DC]/8 text-[#9C968C] cursor-default'
                      }`}
                    >
                      <span className="w-4 h-4 block">
                        <ChessPiece
                          type={type}
                          color={side}
                          colorId={side === 'w' ? settings.whitePieceColor : settings.blackPieceColor}
                          brightness={settings.colorBrightness}
                        />
                      </span>
                      <span>×{count}</span>
                    </button>
                  );
                })
              ) : (
                <span className="text-[11px] text-[#7D776E]">Reserve empty</span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-0.5 h-4 mt-0.5">
              {captured.slice(0, 12).map((p, idx) => (
                <span key={`${p}-${idx}`} className="w-3.5 h-3.5 block opacity-85">
                  <ChessPiece
                    type={p}
                    color={side === 'w' ? 'b' : 'w'}
                    colorId={side === 'w' ? settings.blackPieceColor : settings.whitePieceColor}
                    brightness={settings.colorBrightness}
                    backrooms={room.variant === 'backrooms'}
                  />
                </span>
              ))}
              {matAdv > 0 && (
                <span className="ml-1 font-mono-tabular text-[11px] text-[#9C968C]">+{matAdv}</span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 text-right">
        {isMe && selectedDropPiece ? (
          <button
            type="button"
            onClick={() => onSelectDropPiece(null)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#C69C53]"
          >
            <span>Drop {DROP_PIECE_LABEL[selectedDropPiece]}</span>
            <X className="w-3.5 h-3.5" />
          </button>
        ) : isMe && premove ? (
          <button
            type="button"
            onClick={onClearPremove}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#EB7373]"
          >
            <span>
              Premove {premove.from}→{premove.to}
            </span>
            <X className="w-3.5 h-3.5" />
          </button>
        ) : isTurnNow ? (
          <span className="text-xs font-medium text-[#C69C53] whitespace-nowrap">
            {seat.kind === 'bot'
              ? 'Thinking…'
              : room.modifiers.includes('double-move')
                ? `Move ${3 - room.subMovesLeft} of 2`
                : isMe
                  ? 'Your turn'
                  : 'To move'}
          </span>
        ) : null}
      </div>
    </div>
  );
}

interface OnlineFourWayStripProps {
  room: MultiplayerRoomState;
  leftCard: FourWayColor;
  rightCard: FourWayColor;
  posLabels: [string, string];
  playerId: string | null;
  liveFwTurn: FourWayColor;
  settings: GameSettings;
  fourWayBoardMeta: {
    eliminated: Record<FourWayColor, boolean>;
    scores: Record<FourWayColor, number>;
  } | null;
  premove: Premove | null;
  seatDisplayName: (seatKey: MultiplayerSeatKey) => string;
  onClearPremove: () => void;
}

export function OnlineFourWayStrip({
  room,
  leftCard,
  rightCard,
  posLabels,
  playerId,
  liveFwTurn,
  settings,
  fourWayBoardMeta,
  premove,
  seatDisplayName,
  onClearPremove,
}: OnlineFourWayStripProps) {
  const cards: Array<{ seat: FourWayColor; pos: string }> = [
    { seat: leftCard, pos: posLabels[0] },
    { seat: rightCard, pos: posLabels[1] },
  ];

  return (
    <div className="grid grid-cols-2 gap-2 px-0.5 py-1.5">
      {cards.map(({ seat, pos }) => {
        const seatInfo = room.seats[seat];
        const seatMeta = FOURWAY_SEAT_MAP[seat];
        const pal = getFourWayPiecePalette(seat, settings.colorBrightness);
        const isMe = seatInfo.kind === 'human' && seatInfo.playerId === playerId;
        const botProfile =
          seatInfo.kind === 'bot' && seatInfo.botId ? BOT_MAP[seatInfo.botId] : null;
        const isElim = Boolean(fourWayBoardMeta?.eliminated[seat]);
        const score = fourWayBoardMeta?.scores[seat] ?? 0;
        const isTurnNow = room.status === 'playing' && !room.gameOver && !isElim && liveFwTurn === seat;

        return (
          <div
            key={seat}
            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border transition-colors min-w-0 ${
              isTurnNow
                ? 'bg-[#26231D] border-[#C69C53]/80'
                : isElim
                  ? 'bg-[#191714] border-[#E8E4DC]/6 opacity-50'
                  : 'bg-[#1D1B18] border-[#E8E4DC]/10'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {botProfile ? (
                <BotAvatar bot={botProfile} size="sm" />
              ) : (
                <div className="w-8 h-8 rounded-lg shrink-0 bg-[#25221E] border border-[#E8E4DC]/14 flex items-center justify-center">
                  <div className="w-5 h-5">
                    <ChessPiece
                      type="k"
                      color={seat === 'w' || seat === 'l' ? 'w' : 'b'}
                      fourWayColor={seat}
                      brightness={settings.colorBrightness}
                    />
                  </div>
                </div>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-black/45 shrink-0"
                    style={{ backgroundColor: pal.pieceFill }}
                  />
                  <span className="text-xs font-semibold text-[#F4F0E8] truncate">
                    {seatDisplayName(seat)}
                  </span>
                </div>
                <div className="text-[10px] text-[#9C968C] flex items-center gap-1 truncate mt-0.5">
                  <span>{seatMeta.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>{pos}</span>
                  {isElim && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#D98A7C] font-medium">Eliminated</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="text-right shrink-0">
              <div className="font-mono-tabular text-xs font-semibold text-[#E8E4DC]">
                {score} <span className="text-[10px] font-normal text-[#8A847A]">pts</span>
              </div>
              {isMe && premove ? (
                <button
                  type="button"
                  onClick={onClearPremove}
                  className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#EB7373]"
                >
                  <span>
                    {premove.from}→{premove.to}
                  </span>
                  <X className="w-3 h-3" />
                </button>
              ) : isTurnNow ? (
                <div className="text-[10px] font-medium text-[#C69C53] whitespace-nowrap">
                  {seatInfo.kind === 'bot' ? 'Thinking…' : isMe ? 'Your turn' : 'To move'}
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
