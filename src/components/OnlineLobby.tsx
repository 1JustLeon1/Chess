import { useEffect, useMemo, useState } from 'react';
import type { Color } from 'chess.js';
import {
  ArrowLeftRight,
  Check,
  Copy,
  Crown,
  Eye,
  Globe,
  Link2,
  Lock,
  LogOut,
  Play,
  X,
} from 'lucide-react';
import { BOT_MAP, BOT_PROFILES } from '../data/bots';
import { FOURWAY_SEAT_MAP, getFourWayPiecePalette } from '../data/colors';
import {
  GAME_MODIFIERS,
  MODIFIER_MAP,
  getModifierIncompatibility,
  sanitizeModifiersForVariant,
  toggleModifierSafely,
} from '../data/modifiers';
import { CHESS_VARIANTS, VARIANT_MAP } from '../data/variants';
import {
  applyCustomEditorSquare,
  moveCustomEditorPiece,
  setCustomFenTurn,
  validateCustomBoard,
} from '../engine/customBoard';
import { getTurnFromFen } from '../engine/gameSession';
import { extractJoinCode, type UseMultiplayerResult } from '../hooks/useMultiplayer';
import type {
  BoardSquare,
  BotId,
  ChessVariant,
  CustomEditorTool,
  GameModifierId,
  GameSettings,
} from '../types/chess';
import type { MultiplayerSeat, MultiplayerSeatKey } from '../types/multiplayer';
import { BotAvatar } from './BotAvatar';
import { ChessBoard } from './ChessBoard';
import { ChessPiece } from './ChessPiece';
import { CustomBoardEditor } from './CustomBoardEditor';
import { LobbyHubView } from './online/LobbyHubView';

interface OnlineLobbyProps {
  mp: UseMultiplayerResult;
  settings: GameSettings;
  initialJoinCode?: string | null;
  onClearInitialJoinCode?: () => void;
}

const SEAT_LABELS_2P: Record<'w' | 'b', string> = {
  w: 'White',
  b: 'Black',
};

const BUILTIN_BOTS = BOT_PROFILES;

export function OnlineLobby({
  mp,
  settings,
  initialJoinCode,
  onClearInitialJoinCode,
}: OnlineLobbyProps) {
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [showRoomModifiers, setShowRoomModifiers] = useState(false);
  const [customEditorTool, setCustomEditorTool] = useState<CustomEditorTool>({
    kind: 'place',
    color: 'w',
    piece: 'q',
  });

  // Auto-join when arriving via an invite link (?join=XXXXXX)
  useEffect(() => {
    if (!initialJoinCode) return;
    const cleaned = extractJoinCode(initialJoinCode);
    setJoinCodeInput(cleaned);
    if (cleaned.length === 6 && !mp.room) {
      mp.joinRoom(cleaned);
    }
    onClearInitialJoinCode?.();
  }, [initialJoinCode, mp, onClearInitialJoinCode]);

  // Fetch public lobbies via HTTP immediately when entering the multiplayer hub
  useEffect(() => {
    if (!mp.room) {
      void mp.refreshRooms();
    }
  }, [mp.room, mp.refreshRooms]);

  const handleCopy = (kind: 'code' | 'link', text: string) => {
    if (!navigator.clipboard) return;
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedType(kind);
        window.setTimeout(() => setCopiedType((prev) => (prev === kind ? null : prev)), 1800);
      })
      .catch(() => {});
  };

  const room = mp.room;

  const customValidation = useMemo(() => {
    if (!room || room.variant !== 'custom') return null;
    return validateCustomBoard(room.customEditorFen, room.modifiers);
  }, [room]);

  const activeSeatKeys: MultiplayerSeatKey[] = useMemo(() => {
    if (!room) return ['w', 'b'];
    return room.variant === 'fourway' ? ['w', 'l', 'b', 'd'] : ['w', 'b'];
  }, [room]);

  const startReadiness = useMemo(() => {
    if (!room) return { ready: false, reason: '' };
    const openCount = activeSeatKeys.filter((k) => room.seats[k].kind === 'open').length;
    if (openCount > 0) {
      return {
        ready: false,
        reason: `Fill ${openCount} open seat${openCount > 1 ? 's' : ''} with a player or bot to start.`,
      };
    }
    if (room.variant === 'custom' && customValidation && !customValidation.valid) {
      return {
        ready: false,
        reason: customValidation.error || 'Place a valid Custom Chess setup before starting.',
      };
    }
    return { ready: true, reason: '' };
  }, [room, activeSeatKeys, customValidation]);

  // ---------------------------------------------------------------------------
  // VIEW 1: ROOM WAITING LOBBY
  // ---------------------------------------------------------------------------
  if (room) {
    const inviteUrl = `${window.location.origin}${window.location.pathname}?join=${room.code}`;
    const variantMeta = VARIANT_MAP[room.variant];
    const isFourWay = room.variant === 'fourway';
    const isCustom = room.variant === 'custom';
    const customTurn: Color = isCustom ? getTurnFromFen(room.customEditorFen) : 'w';

    const handleRoomVariantChange = (nextVariant: ChessVariant) => {
      if (!mp.isHost) return;
      const cleaned = sanitizeModifiersForVariant(room.modifiers, nextVariant);
      mp.updateRoomSettings({ variant: nextVariant, modifiers: cleaned });
    };

    const handleRoomToggleModifier = (id: GameModifierId) => {
      if (!mp.isHost) return;
      const next = toggleModifierSafely(room.modifiers, id, room.variant);
      mp.updateRoomSettings({ modifiers: next });
    };

    const handleCustomSquareAction = (sq: BoardSquare, mode: 'click' | 'paint' | 'erase') => {
      if (!mp.isHost || !isCustom) return;
      const nextFen = applyCustomEditorSquare(
        room.customEditorFen,
        sq,
        customEditorTool,
        room.modifiers,
        mode,
      );
      if (nextFen !== room.customEditorFen) {
        mp.setCustomFen(nextFen);
      }
    };

    const handleCustomMovePiece = (from: BoardSquare, to: BoardSquare | null) => {
      if (!mp.isHost || !isCustom) return;
      const nextFen = moveCustomEditorPiece(room.customEditorFen, from, to);
      if (nextFen !== room.customEditorFen) {
        mp.setCustomFen(nextFen);
      }
    };

    const renderSeatCard = (seatKey: MultiplayerSeatKey) => {
      const seat: MultiplayerSeat = room.seats[seatKey];
      const isMe = seat.kind === 'human' && seat.playerId === mp.playerId;
      const isSeatHost = seat.kind === 'human' && seat.playerId === room.hostId;
      const seatLabel = isFourWay
        ? FOURWAY_SEAT_MAP[seatKey].label
        : SEAT_LABELS_2P[seatKey as 'w' | 'b'];
      const fwPal = isFourWay
        ? getFourWayPiecePalette(seatKey, settings.colorBrightness)
        : null;
      const botProfile = seat.kind === 'bot' && seat.botId ? BOT_MAP[seat.botId] : null;

      return (
        <div
          key={seatKey}
          className={`rounded-xl border p-3.5 transition-colors flex flex-col justify-between gap-3 ${
            isMe
              ? 'bg-[#25221C] border-[#C69C53]/70'
              : 'bg-[#1D1B18] border-[#E8E4DC]/12'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {seat.kind === 'bot' && botProfile ? (
                <BotAvatar bot={botProfile} size="sm" />
              ) : (
                <div className="w-9 h-9 rounded-lg bg-[#272420] border border-[#E8E4DC]/14 flex items-center justify-center shrink-0">
                  <div className="w-6 h-6">
                    <ChessPiece
                      type="k"
                      color={seatKey === 'w' || seatKey === 'l' ? 'w' : 'b'}
                      fourWayColor={isFourWay ? seatKey : undefined}
                      colorId={
                        !isFourWay
                          ? seatKey === 'w'
                            ? settings.whitePieceColor
                            : settings.blackPieceColor
                          : undefined
                      }
                      brightness={settings.colorBrightness}
                    />
                  </div>
                </div>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {fwPal && (
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-black/45 shrink-0"
                      style={{ backgroundColor: fwPal.pieceFill }}
                    />
                  )}
                  <span className="text-xs font-medium text-[#9C968C]">{seatLabel}</span>
                  {isSeatHost && (
                    <Crown
                      className="w-3.5 h-3.5 text-[#C69C53] shrink-0"
                      aria-label="Room host"
                    />
                  )}
                </div>

                <div className="text-sm font-semibold text-[#F4F0E8] truncate mt-0.5">
                  {seat.kind === 'human'
                    ? `${seat.playerName || 'Player'}${isMe ? ' (You)' : ''}`
                    : seat.kind === 'bot' && botProfile
                      ? botProfile.name
                      : 'Open Seat'}
                </div>

                {seat.kind === 'human' && seat.connected === false && (
                  <div className="text-[11px] text-[#E6A23C] mt-0.5">Reconnecting…</div>
                )}
                {seat.kind === 'bot' && botProfile && (
                  <div className="text-[11px] text-[#9C968C] truncate">
                    {botProfile.eloLabel} · {botProfile.role}
                  </div>
                )}
                {seat.kind === 'open' && (
                  <div className="text-[11px] text-[#7D776E]">Waiting for player or bot</div>
                )}
              </div>
            </div>
          </div>

          {/* Seat Controls */}
          <div className="flex items-center gap-2">
            {seat.kind === 'open' && (
              <button
                type="button"
                onClick={() => mp.selectSeat(seatKey)}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#2B2823] hover:bg-[#35312B] border border-[#E8E4DC]/14 text-xs font-medium text-[#F4F0E8] transition-colors whitespace-nowrap"
              >
                Sit Here
              </button>
            )}

            {isMe && (
              <button
                type="button"
                onClick={() => mp.selectSeat('spectator')}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#25221E] hover:bg-[#302C27] border border-[#E8E4DC]/12 text-xs font-medium text-[#B8B1A6] hover:text-[#F4F0E8] transition-colors whitespace-nowrap"
              >
                Step to Spectate
              </button>
            )}

            {mp.isHost && seat.kind !== 'human' && (
              <div className="flex-1 min-w-0">
                <select
                  aria-label={`Assign bot to ${seatLabel}`}
                  value={seat.kind === 'bot' && seat.botId ? seat.botId : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    mp.setSeatBot(seatKey, val ? (val as BotId) : null);
                  }}
                  className="w-full py-1.5 px-2.5 rounded-lg bg-[#181613] border border-[#E8E4DC]/15 text-xs text-[#E8E4DC] focus:outline-none focus:border-[#C69C53]"
                >
                  <option value="">Open (Human)</option>
                  <optgroup label="Grandmasters & Creators">
                    {BUILTIN_BOTS.filter((b) => b.category === 'masters').map((b) => (
                      <option key={b.id} value={b.id}>
                        Bot: {b.name} ({b.eloLabel})
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Standard Bots">
                    {BUILTIN_BOTS.filter((b) => b.category === 'standard').map((b) => (
                      <option key={b.id} value={b.id}>
                        Bot: {b.name} ({b.eloLabel})
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Special Personalities">
                    {BUILTIN_BOTS.filter((b) => b.category === 'special').map((b) => (
                      <option key={b.id} value={b.id}>
                        Bot: {b.name} — {b.role}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            )}
          </div>
        </div>
      );
    };

    return (
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Room Header Bar */}
        <div className="rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#9C968C] font-medium">
                Room Join Code
              </div>
              <div className="font-mono-tabular text-2xl sm:text-3xl font-bold tracking-[0.18em] text-[#F4F0E8] mt-0.5">
                {room.code}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy('code', room.code)}
                className="px-3 py-1.5 rounded-lg bg-[#292622] hover:bg-[#34302A] border border-[#E8E4DC]/14 text-xs font-medium text-[#E8E4DC] inline-flex items-center gap-1.5 transition-colors"
              >
                {copiedType === 'code' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#81B64C]" />
                    <span>Copied Code</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#C69C53]" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => handleCopy('link', inviteUrl)}
                className="px-3 py-1.5 rounded-lg bg-[#292622] hover:bg-[#34302A] border border-[#E8E4DC]/14 text-xs font-medium text-[#E8E4DC] inline-flex items-center gap-1.5 transition-colors"
              >
                {copiedType === 'link' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#81B64C]" />
                    <span>Copied Link</span>
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5 text-[#C69C53]" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>

              {mp.isHost ? (
                <button
                  type="button"
                  onClick={() => mp.updateRoomSettings({ isPrivate: !room.isPrivate })}
                  className="px-3 py-1.5 rounded-lg bg-[#23201C] hover:bg-[#2E2A25] border border-[#E8E4DC]/12 text-xs font-medium text-[#D8D2C5] inline-flex items-center gap-1.5 transition-colors"
                  title="Toggle whether this room appears in the public lobby list"
                >
                  {room.isPrivate ? (
                    <>
                      <Lock className="w-3.5 h-3.5 text-[#C69C53]" />
                      <span>Private Code Only</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-3.5 h-3.5 text-[#81B64C]" />
                      <span>Public Lobby</span>
                    </>
                  )}
                </button>
              ) : (
                <span className="px-2.5 py-1.5 text-xs text-[#9C968C] inline-flex items-center gap-1.5">
                  {room.isPrivate ? (
                    <>
                      <Lock className="w-3.5 h-3.5 text-[#C69C53]" />
                      <span>Private Room</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-3.5 h-3.5 text-[#81B64C]" />
                      <span>Public Lobby</span>
                    </>
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={mp.leaveRoom}
              className="px-3.5 py-2 rounded-lg bg-[#292522] hover:bg-[#3A2826] border border-[#E8E4DC]/12 text-xs font-medium text-[#D8D2C5] hover:text-[#F4E6E4] inline-flex items-center gap-1.5 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Leave Lobby</span>
            </button>
          </div>
        </div>

        {/* Error banner */}
        {mp.error && (
          <div className="rounded-xl bg-[#321E1D] border border-[#D95D5D]/50 px-4 py-2.5 flex items-center justify-between gap-3 text-sm text-[#F4D0CE]">
            <span>{mp.error}</span>
            <button
              type="button"
              onClick={mp.clearError}
              aria-label="Dismiss error"
              className="text-[#F4D0CE]/70 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-6 items-start">
          {/* Left Column: Seats & Optional Custom Chess Live Editor */}
          <div className="space-y-5">
            <section className="rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">
                    {isFourWay ? '4-Way Match Seats' : 'Player Seats'}
                  </h2>
                  <p className="text-xs text-[#9C968C] mt-0.5">
                    {mp.isHost
                      ? 'Invite friends with the join code or fill any open seat with a bot.'
                      : 'Claim an open seat or spectate while the host configures the match.'}
                  </p>
                </div>

                {mp.isHost && !isFourWay && (
                  <button
                    type="button"
                    onClick={mp.swapSeats}
                    className="px-3 py-1.5 rounded-lg bg-[#292622] hover:bg-[#34302A] border border-[#E8E4DC]/14 text-xs font-medium text-[#E8E4DC] inline-flex items-center gap-1.5 transition-colors shrink-0"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5 text-[#C69C53]" />
                    <span>Swap Sides</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeSeatKeys.map((k) => renderSeatCard(k))}
              </div>

              {/* Spectators Row */}
              <div className="pt-3 border-t border-[#E8E4DC]/10 flex items-center justify-between gap-3 text-xs text-[#9C968C]">
                <div className="flex items-center gap-2 min-w-0">
                  <Eye className="w-3.5 h-3.5 shrink-0 text-[#8A847A]" />
                  <span className="truncate">
                    Spectators ({room.spectators.length}):{' '}
                    {room.spectators.length > 0
                      ? room.spectators
                          .map((s) => (s.id === mp.playerId ? `${s.name} (You)` : s.name))
                          .join(', ')
                      : 'None'}
                  </span>
                </div>
                {mp.mySeat && (
                  <span className="font-mono-tabular text-[11px] text-[#C69C53] shrink-0">
                    Seated as{' '}
                    {isFourWay
                      ? FOURWAY_SEAT_MAP[mp.mySeat].label
                      : SEAT_LABELS_2P[mp.mySeat as 'w' | 'b']}
                  </span>
                )}
              </div>
            </section>

            {/* Live Custom Chess Editor inside the Lobby */}
            {isCustom && (
              <section className="rounded-2xl bg-[#1F1D1A] border border-[#C69C53]/35 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#F4F0E8]">
                      Custom Chess Board Setup
                    </h3>
                    <p className="text-xs text-[#9C968C] mt-0.5">
                      {mp.isHost
                        ? 'Design the starting position — everyone in the lobby sees your board update live.'
                        : 'Watching the host design the starting board in real time.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-[minmax(0,320px)_1fr] gap-4 items-start">
                  <div className="w-full max-w-[340px] mx-auto">
                    <ChessBoard
                      fen={room.customEditorFen}
                      variant="custom"
                      modifiers={room.modifiers}
                      orientation="w"
                      playerColor="w"
                      isPlayerTurn={false}
                      isLiveView={true}
                      isGameOver={false}
                      whitePieceColor={settings.whitePieceColor}
                      blackPieceColor={settings.blackPieceColor}
                      whiteSquareColor={settings.whiteSquareColor}
                      blackSquareColor={settings.blackSquareColor}
                      colorBrightness={settings.colorBrightness}
                      showLegalMoves={false}
                      allowPremoves={false}
                      showMoveRatings={false}
                      lastMove={null}
                      premove={null}
                      editorMode={mp.isHost}
                      editorTool={customEditorTool}
                      onEditorSquareAction={handleCustomSquareAction}
                      onEditorMovePiece={handleCustomMovePiece}
                      onPlayerMove={() => {}}
                      onSetPremove={() => {}}
                    />
                  </div>

                  {mp.isHost && customValidation ? (
                    <div className="rounded-xl bg-[#1A1815] border border-[#E8E4DC]/10 overflow-hidden max-h-[420px] flex flex-col">
                      <CustomBoardEditor
                        tool={customEditorTool}
                        turn={customTurn}
                        matchMode="human-vs-bot"
                        validation={customValidation}
                        whitePieceColor={settings.whitePieceColor}
                        blackPieceColor={settings.blackPieceColor}
                        colorBrightness={settings.colorBrightness}
                        onSelectTool={setCustomEditorTool}
                        onChangeTurn={(t) =>
                          mp.setCustomFen(setCustomFenTurn(room.customEditorFen, t))
                        }
                        onLoadPresetFen={(fen) => mp.setCustomFen(fen)}
                        onStartMatch={mp.startMatch}
                      />
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[#1A1815] border border-[#E8E4DC]/10 p-4 text-xs text-[#B8B1A6] space-y-2">
                      <div className="font-semibold text-[#F4F0E8]">Live Preview</div>
                      <p>
                        Side to move first:{' '}
                        <span className="text-[#F4F0E8] font-medium">
                          {customTurn === 'w' ? 'White' : 'Black'}
                        </span>
                      </p>
                      {customValidation && (
                        <p className="font-mono-tabular">
                          Pieces: {customValidation.wPieces} White vs {customValidation.bPieces}{' '}
                          Black
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>

          {/* Right Column: Match Rules & Start CTA */}
          <aside className="rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 p-4 sm:p-5 space-y-5">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">Match Rules</h2>
              <p className="text-xs text-[#9C968C] mt-0.5">
                {mp.isHost
                  ? 'Pick any chess variant and compatible modifiers before launch.'
                  : 'Configured by the room host.'}
              </p>
            </div>

            {/* Variant Picker */}
            <div className="space-y-2">
              <label
                htmlFor="lobby-variant-select"
                className="text-xs font-medium text-[#B8B1A6] block"
              >
                Chess Variant
              </label>
              {mp.isHost ? (
                <select
                  id="lobby-variant-select"
                  value={room.variant}
                  onChange={(e) => handleRoomVariantChange(e.target.value as ChessVariant)}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#171512] border border-[#E8E4DC]/15 text-sm font-medium text-[#F4F0E8] focus:outline-none focus:border-[#C69C53]"
                >
                  {CHESS_VARIANTS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {v.tagline}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="py-2.5 px-3 rounded-xl bg-[#171512] border border-[#E8E4DC]/12">
                  <div className="text-sm font-semibold text-[#F4F0E8]">{variantMeta.name}</div>
                  <div className="text-xs text-[#9C968C] mt-0.5">{variantMeta.tagline}</div>
                </div>
              )}
              {mp.isHost && (
                <p className="text-xs text-[#9C968C] leading-relaxed">{variantMeta.tagline}</p>
              )}
            </div>

            {/* Modifiers Section */}
            <div className="space-y-2.5 pt-3 border-t border-[#E8E4DC]/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#B8B1A6]">
                  Rule Modifiers ({room.modifiers.length})
                </span>
                {mp.isHost && (
                  <button
                    type="button"
                    onClick={() => setShowRoomModifiers((v) => !v)}
                    className="text-xs font-medium text-[#C69C53] hover:text-[#DFB970]"
                  >
                    {showRoomModifiers ? 'Hide List' : 'Configure'}
                  </button>
                )}
              </div>

              {room.modifiers.length > 0 && !showRoomModifiers && (
                <div className="text-xs text-[#E8E4DC] space-y-1">
                  {room.modifiers.map((m) => (
                    <div key={m} className="flex items-center justify-between gap-2">
                      <span>{MODIFIER_MAP[m]?.name ?? m}</span>
                      {mp.isHost && (
                        <button
                          type="button"
                          onClick={() => handleRoomToggleModifier(m)}
                          className="text-[11px] text-[#9C968C] hover:text-[#F4F0E8]"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {room.modifiers.length === 0 && !showRoomModifiers && (
                <p className="text-xs text-[#7D776E]">Standard rules for this variant.</p>
              )}

              {mp.isHost && showRoomModifiers && (
                <div className="space-y-1.5 max-h-[250px] overflow-y-auto arena-scroll pr-1">
                  {GAME_MODIFIERS.map((mod) => {
                    const active = room.modifiers.includes(mod.id);
                    const incompat = active
                      ? null
                      : getModifierIncompatibility(mod.id, room.modifiers, room.variant);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        disabled={Boolean(incompat)}
                        onClick={() => handleRoomToggleModifier(mod.id)}
                        className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${
                          active
                            ? 'bg-[#28241D] border-[#C69C53]/75 text-[#F4F0E8]'
                            : incompat
                              ? 'bg-[#181613] border-[#E8E4DC]/6 text-[#68635B] cursor-not-allowed'
                              : 'bg-[#1A1815] border-[#E8E4DC]/12 hover:border-[#E8E4DC]/25 text-[#D8D2C5]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                          <span>{mod.name}</span>
                          {active && <span className="text-[#C69C53]">Active</span>}
                        </div>
                        <div className="text-[11px] text-[#9C968C] mt-0.5">
                          {incompat ?? mod.tagline}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Start / Waiting Footer */}
            <div className="pt-4 border-t border-[#E8E4DC]/10 space-y-2.5">
              {mp.isHost ? (
                <>
                  {!startReadiness.ready && (
                    <p className="text-xs text-[#E6A23C] leading-relaxed">{startReadiness.reason}</p>
                  )}
                  <button
                    type="button"
                    disabled={!startReadiness.ready}
                    onClick={mp.startMatch}
                    className={`w-full py-3 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors ${
                      startReadiness.ready
                        ? 'bg-[#81B64C] hover:bg-[#91C75C] text-[#141A0E]'
                        : 'bg-[#2B2823] text-[#7D776E] cursor-not-allowed'
                    }`}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Start Online Match</span>
                  </button>
                </>
              ) : (
                <div className="rounded-xl bg-[#181613] border border-[#E8E4DC]/10 px-4 py-3 text-center text-xs text-[#B8B1A6]">
                  Waiting for the host to start the match…
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>
    );
  }

  return (
    <LobbyHubView
      mp={mp}
      joinCodeInput={joinCodeInput}
      onChangeJoinCodeInput={setJoinCodeInput}
    />
  );
}
