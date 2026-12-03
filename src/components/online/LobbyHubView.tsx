import { useState } from 'react';
import { Bot, Eye, Globe, Lock, RefreshCw, UserPlus, Users, X } from 'lucide-react';
import {
  GAME_MODIFIERS,
  MODIFIER_MAP,
  getModifierIncompatibility,
  sanitizeModifiersForVariant,
  toggleModifierSafely,
} from '../../data/modifiers';
import { CHESS_VARIANTS, VARIANT_MAP } from '../../data/variants';
import { extractJoinCode, type UseMultiplayerResult } from '../../hooks/useMultiplayer';
import type { ChessVariant, GameModifierId } from '../../types/chess';

function formatRoomAge(ts: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return 'Just now';
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins}m ago`;
  return `${Math.floor(mins / 60)}h ago`;
}

interface LobbyHubViewProps {
  mp: UseMultiplayerResult;
  joinCodeInput: string;
  onChangeJoinCodeInput: (code: string) => void;
}

export function LobbyHubView({ mp, joinCodeInput, onChangeJoinCodeInput }: LobbyHubViewProps) {
  const [createVariant, setCreateVariant] = useState<ChessVariant>('standard');
  const [createModifiers, setCreateModifiers] = useState<GameModifierId[]>([]);
  const [createPrivate, setCreatePrivate] = useState(false);
  const [showCreateModifiers, setShowCreateModifiers] = useState(false);

  const handleCreateVariantChange = (nextVariant: ChessVariant) => {
    setCreateVariant(nextVariant);
    setCreateModifiers((prev) => sanitizeModifiersForVariant(prev, nextVariant));
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    mp.joinRoom(joinCodeInput);
  };

  return (
    <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E8E4DC]/10 pb-5">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F0E8] tracking-tight">
            Online Multiplayer
          </h1>
          <p className="text-sm text-[#9C968C] mt-1">
            Create a room for any variant, share the 6-character join code, or jump into an open
            lobby.
          </p>
        </div>

        <div className="w-full sm:w-[230px]">
          <label
            htmlFor="mp-nickname"
            className="block text-[11px] font-medium text-[#9C968C] mb-1"
          >
            Display Name
          </label>
          <input
            id="mp-nickname"
            type="text"
            maxLength={20}
            value={mp.playerName}
            onChange={(e) => mp.setPlayerName(e.target.value)}
            placeholder="Your nickname"
            className="w-full px-3 py-2 rounded-xl bg-[#1D1B18] border border-[#E8E4DC]/15 text-sm text-[#F4F0E8] placeholder:text-[#6E6961] focus:outline-none focus:border-[#C69C53]"
          />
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

      <div className="grid grid-cols-1 lg:grid-cols-[0.95fr_1.05fr] gap-6 items-start">
        {/* Left: Join by Code + Create Lobby */}
        <div className="space-y-5">
          <form
            onSubmit={handleJoinSubmit}
            className="rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 p-5 space-y-3.5"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">Join with Code</h2>
              <p className="text-xs text-[#9C968C] mt-0.5">
                Enter a friend’s 6-character room code to join immediately.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <input
                type="text"
                inputMode="text"
                autoComplete="off"
                spellCheck={false}
                value={joinCodeInput}
                onChange={(e) => {
                  const cleaned = extractJoinCode(e.target.value);
                  onChangeJoinCodeInput(cleaned);
                  if (mp.error) mp.clearError();
                }}
                placeholder="ABCDEF"
                aria-label="6-character join code"
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#161411] border border-[#E8E4DC]/15 font-mono-tabular text-base font-semibold tracking-[0.22em] text-[#F4F0E8] placeholder:text-[#5C5750] placeholder:tracking-[0.22em] focus:outline-none focus:border-[#C69C53] uppercase"
              />
              <button
                type="submit"
                disabled={mp.joining || joinCodeInput.length === 0}
                className={`px-5 py-2.5 rounded-xl text-sm font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                  !mp.joining && joinCodeInput.length > 0
                    ? 'bg-[#C69C53] hover:bg-[#D5AC65] text-[#161512]'
                    : 'bg-[#2B2823] text-[#7D776E] cursor-not-allowed'
                }`}
              >
                {mp.joining ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <UserPlus className="w-4 h-4" />
                )}
                <span>{mp.joining ? 'Joining…' : 'Join'}</span>
              </button>
            </div>
            {mp.error && <p className="text-xs text-[#F2A6A2] leading-snug">{mp.error}</p>}
          </form>

          <section className="rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 p-5 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">Create Lobby</h2>
              <p className="text-xs text-[#9C968C] mt-0.5">
                Host 2-player matches, 4-Way Chess with friends & bots, or Custom Chess setups.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="create-variant"
                  className="block text-xs font-medium text-[#B8B1A6] mb-1.5"
                >
                  Variant
                </label>
                <select
                  id="create-variant"
                  value={createVariant}
                  onChange={(e) => handleCreateVariantChange(e.target.value as ChessVariant)}
                  className="w-full py-2.5 px-3 rounded-xl bg-[#161411] border border-[#E8E4DC]/15 text-sm text-[#F4F0E8] focus:outline-none focus:border-[#C69C53]"
                >
                  {CHESS_VARIANTS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {v.tagline}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-xs font-medium text-[#B8B1A6] mb-1.5">
                  Room Visibility
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setCreatePrivate(false)}
                    className={`py-2 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                      !createPrivate
                        ? 'bg-[#27241E] border-[#C69C53]/80 text-[#F4F0E8]'
                        : 'bg-[#171512] border-[#E8E4DC]/12 text-[#9C968C] hover:text-[#E8E4DC]'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>Public Lobby</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatePrivate(true)}
                    className={`py-2 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                      createPrivate
                        ? 'bg-[#27241E] border-[#C69C53]/80 text-[#F4F0E8]'
                        : 'bg-[#171512] border-[#E8E4DC]/12 text-[#9C968C] hover:text-[#E8E4DC]'
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Private Code</span>
                  </button>
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowCreateModifiers((v) => !v)}
                  className="text-xs font-medium text-[#C69C53] hover:text-[#E0BA74] transition-colors"
                >
                  {showCreateModifiers
                    ? 'Hide Rule Modifiers'
                    : `Rule Modifiers${createModifiers.length > 0 ? ` (${createModifiers.length} active)` : ' (Optional)'}`}
                </button>

                {showCreateModifiers && (
                  <div className="mt-2 space-y-1.5 max-h-[200px] overflow-y-auto arena-scroll pr-1">
                    {GAME_MODIFIERS.map((mod) => {
                      const active = createModifiers.includes(mod.id);
                      const incompat = active
                        ? null
                        : getModifierIncompatibility(mod.id, createModifiers, createVariant);
                      return (
                        <button
                          key={mod.id}
                          type="button"
                          disabled={Boolean(incompat)}
                          onClick={() =>
                            setCreateModifiers((prev) =>
                              toggleModifierSafely(prev, mod.id, createVariant),
                            )
                          }
                          className={`w-full text-left px-3 py-2 rounded-lg border text-xs transition-colors ${
                            active
                              ? 'bg-[#28241D] border-[#C69C53]/75 text-[#F4F0E8]'
                              : incompat
                                ? 'bg-[#161411] border-[#E8E4DC]/6 text-[#68635B] cursor-not-allowed'
                                : 'bg-[#171512] border-[#E8E4DC]/12 hover:border-[#E8E4DC]/25 text-[#D8D2C5]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 font-semibold">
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
            </div>

            <button
              type="button"
              disabled={mp.creating}
              onClick={() => mp.createRoom(createVariant, createModifiers, createPrivate)}
              className="w-full py-3 px-4 rounded-xl bg-[#81B64C] hover:bg-[#91C75C] disabled:opacity-60 text-[#141A0E] font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              {mp.creating ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Users className="w-4 h-4" />
              )}
              <span>{mp.creating ? 'Creating Lobby…' : 'Create Lobby'}</span>
            </button>
          </section>
        </div>

        {/* Right: Public Open Lobbies Browser */}
        <section className="rounded-2xl bg-[#1F1D1A] border border-[#E8E4DC]/12 p-5 flex flex-col min-h-[380px]">
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#E8E4DC]/10">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F4F0E8]">
                Open Lobbies{mp.publicRooms.length > 0 ? ` (${mp.publicRooms.length})` : ''}
              </h2>
              <p className="text-xs text-[#9C968C] mt-0.5">
                Public rooms available to join or spectate right now.
              </p>
            </div>
            <button
              type="button"
              disabled={mp.refreshing}
              onClick={() => void mp.refreshRooms()}
              className="px-3 py-1.5 rounded-lg bg-[#282521] hover:bg-[#332F2A] disabled:opacity-70 border border-[#E8E4DC]/12 text-xs font-medium text-[#D8D2C5] inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${mp.refreshing ? 'animate-spin text-[#C69C53]' : ''}`}
              />
              <span>{mp.refreshing ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>

          {mp.publicRooms.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-12 px-4">
              <div className="w-11 h-11 rounded-xl bg-[#26231F] border border-[#E8E4DC]/10 flex items-center justify-center text-[#8A847A] mb-3">
                <Users className="w-5 h-5" />
              </div>
              <div className="text-sm font-medium text-[#E8E4DC]">No public lobbies open yet</div>
              <p className="text-xs text-[#9C968C] mt-1 max-w-[280px]">
                Create a public lobby on the left or share a private join code with a friend.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#E8E4DC]/10 mt-1">
              {mp.publicRooms.map((item) => {
                const vName = VARIANT_MAP[item.variant]?.name ?? item.variant;
                const hasOpenSeats = item.status === 'lobby' && item.filledSeats < item.maxSeats;
                return (
                  <div key={item.code} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#F4F0E8] truncate">
                          {item.hostName}’s Room
                        </span>
                        <span className="font-mono-tabular text-xs text-[#C69C53]">{item.code}</span>
                      </div>
                      <div className="text-xs text-[#9C968C] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-[#D8D2C5]">{vName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular">
                          {item.filledSeats}/{item.maxSeats} seats
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {item.status === 'lobby'
                            ? 'In Lobby'
                            : item.status === 'playing'
                              ? 'In Game'
                              : 'Finished'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRoomAge(item.createdAt)}</span>
                      </div>
                      {item.modifiers.length > 0 && (
                        <div className="text-[11px] text-[#8A847A] mt-0.5 truncate">
                          Modifiers:{' '}
                          {item.modifiers.map((m) => MODIFIER_MAP[m]?.shortName ?? m).join(', ')}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => mp.joinRoom(item.code)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors shrink-0 inline-flex items-center gap-1.5 ${
                        hasOpenSeats
                          ? 'bg-[#81B64C] hover:bg-[#91C75C] text-[#141A0E]'
                          : 'bg-[#292622] hover:bg-[#35312B] border border-[#E8E4DC]/12 text-[#E8E4DC]'
                      }`}
                    >
                      {hasOpenSeats ? (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Join</span>
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Watch</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-auto pt-3 border-t border-[#E8E4DC]/10 flex items-center gap-2 text-[11px] text-[#8A847A]">
            <Bot className="w-3.5 h-3.5 shrink-0 text-[#C69C53]" />
            <span>
              Tip: In 4-Way Chess lobbies, you can mix human friends with bots like Hikaru, Magnus,
              or Stockfish.
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
