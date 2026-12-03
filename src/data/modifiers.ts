import type { ChessVariant, GameModifierId } from '../types/chess.ts';
import { VARIANT_MAP } from './variants.ts';

export type ModifierCategory = 'win-condition' | 'turn-control' | 'piece-rules';

export interface ModifierProfile {
  id: GameModifierId;
  name: string;
  shortName: string;
  category: ModifierCategory;
  tagline: string;
  description: string;
  accent: string;
  incompatibleModifiers: GameModifierId[];
  incompatibleVariants: ChessVariant[];
}

export const GAME_MODIFIERS: ModifierProfile[] = [
  // Win Conditions (mutually exclusive)
  {
    id: 'capture-king',
    name: 'King Capture',
    shortName: 'Capture King',
    category: 'win-condition',
    tagline: 'Check isn’t enforced — take the King to win',
    description:
      'Players may move into or stay in check. The game is only won once the opposing King is physically captured on the board.',
    accent: '#E07A5F',
    incompatibleModifiers: ['extinction', 'queen-is-royal'],
    incompatibleVariants: [],
  },
  {
    id: 'extinction',
    name: 'Total Extinction',
    shortName: 'Extinction',
    category: 'win-condition',
    tagline: 'Wipe out every single enemy piece',
    description:
      'There are no check or checkmate rules — even Kings can be captured. The game only ends once every piece of one color is completely gone.',
    accent: '#D95D5D',
    incompatibleModifiers: ['capture-king', 'queen-is-royal'],
    incompatibleVariants: ['fourway'],
  },
  {
    id: 'queen-is-royal',
    name: 'Royal Queen',
    shortName: 'Royal Queen',
    category: 'win-condition',
    tagline: 'Only the Queen is royal — and she can castle too',
    description:
      'Your Queen is the sole royal piece while keeping full Queen captures and movement. Checks on the King don’t matter and the King can be captured like a piece slightly stronger than a pawn, while both your Queen and King can castle.',
    accent: '#C97BDB',
    incompatibleModifiers: ['capture-king', 'extinction'],
    incompatibleVariants: ['tinyhouse', 'echo', 'fourway'],
  },

  // Turn & Control
  {
    id: 'double-move',
    name: 'Double Turn',
    shortName: '2 Moves/Turn',
    category: 'turn-control',
    tagline: 'Play two moves in a row each turn',
    description:
      'Each player makes two consecutive moves on their turn (delivering check on move 1 ends the turn early unless King Capture or Extinction is active).',
    accent: '#E6A23C',
    incompatibleModifiers: ['coin-flip-turn'],
    incompatibleVariants: ['fourway'],
  },
  {
    id: 'coin-flip-turn',
    name: 'Coin Flip Turns',
    shortName: 'Coin Flip',
    category: 'turn-control',
    tagline: '50/50 coin flip decides who moves next',
    description:
      'After every single move, a coin flip decides whether White or Black moves next — making streaks of multiple turns in a row possible.',
    accent: '#54A7DE',
    incompatibleModifiers: ['double-move'],
    incompatibleVariants: ['fourway'],
  },
  {
    id: 'control-opponent',
    name: 'Puppet Master',
    shortName: 'Move Enemy',
    category: 'turn-control',
    tagline: 'Move your opponent’s pieces on your turn',
    description:
      'During your turn, you may legally move either one of your own pieces or one of your opponent’s pieces instead.',
    accent: '#A970E8',
    incompatibleModifiers: [],
    incompatibleVariants: ['fourway'],
  },

  // Piece Movement & Promotion
  {
    id: 'pawn-backward',
    name: 'Reverse Pawns',
    shortName: 'Back Pawns',
    category: 'piece-rules',
    tagline: 'Pawns can step 1 square backwards',
    description:
      'In addition to normal forward pushes and diagonal captures, pawns can retreat one square straight backwards onto any empty square.',
    accent: '#81B64C',
    incompatibleModifiers: [],
    incompatibleVariants: [],
  },
  {
    id: 'no-promotion',
    name: 'No Promotion',
    shortName: 'No Promo',
    category: 'piece-rules',
    tagline: 'Pawns never promote on the last rank',
    description:
      'Pawns that reach the far side of the board remain Pawns instead of promoting.',
    accent: '#9C968C',
    incompatibleModifiers: ['random-promotion'],
    incompatibleVariants: [],
  },
  {
    id: 'random-promotion',
    name: 'Chaos Promotion',
    shortName: 'Random Promo',
    category: 'piece-rules',
    tagline: 'Pawns promote into a random piece',
    description:
      'Whenever a pawn reaches the last rank, it automatically promotes into a randomly chosen piece (Queen, Rook, Bishop, or Knight — or Horse/Wazir/Fers in Tiny House).',
    accent: '#F09D51',
    incompatibleModifiers: ['no-promotion'],
    incompatibleVariants: [],
  },
  {
    id: 'adjacent-castle',
    name: 'Swap Castle',
    shortName: 'Swap Castle',
    category: 'piece-rules',
    tagline: 'Castle by swapping with an adjacent Rook',
    description:
      'Whenever your King sits horizontally right next to one of your Rooks, you can castle by clicking the King and then that Rook to swap their squares.',
    accent: '#C69C53',
    incompatibleModifiers: [],
    incompatibleVariants: ['tinyhouse', 'fourway'],
  },
  {
    id: 'max-range-3',
    name: 'Short Leash (Max 3)',
    shortName: 'Max 3 Squares',
    category: 'piece-rules',
    tagline: 'Sliding pieces move at most 3 squares',
    description:
      'Every piece is capped at a maximum travel distance of 3 squares per move, limiting Bishops, Rooks, and Queens to short-range strikes.',
    accent: '#4EB8B9',
    incompatibleModifiers: [],
    incompatibleVariants: ['tinyhouse'],
  },
  {
    id: 'bishop-promotion',
    name: 'Bishop Ascension',
    shortName: 'Bishop Promo',
    category: 'piece-rules',
    tagline: 'Bishops promote to Queen or Rook on back rank',
    description:
      'When a Bishop reaches the opponent’s back rank (rank 8 for White, rank 1 for Black), it can promote into a Queen or a Rook.',
    accent: '#63C288',
    incompatibleModifiers: [],
    incompatibleVariants: ['tinyhouse', 'fourway'],
  },
];

export const MODIFIER_MAP: Record<GameModifierId, ModifierProfile> = GAME_MODIFIERS.reduce(
  (acc, m) => {
    acc[m.id] = m;
    return acc;
  },
  {} as Record<GameModifierId, ModifierProfile>,
);

export const MODIFIER_CATEGORY_LABELS: Record<ModifierCategory, { title: string; subtitle: string }> = {
  'win-condition': {
    title: 'Win Conditions',
    subtitle: 'Alternate ways to end the match (choose at most one).',
  },
  'turn-control': {
    title: 'Turn Order & Control',
    subtitle: 'Change how turns flow and whose pieces you command.',
  },
  'piece-rules': {
    title: 'Piece Movement & Promotion',
    subtitle: 'Reshape how pawns, bishops, sliders, and castling behave.',
  },
};

/**
 * Returns a human-readable reason why `id` cannot currently be enabled,
 * or `null` if it is 100% compatible with the active variant and active modifiers.
 */
export function getModifierIncompatibility(
  id: GameModifierId,
  activeModifiers: GameModifierId[],
  variant: ChessVariant,
): string | null {
  const profile = MODIFIER_MAP[id];
  if (!profile) return 'Unknown modifier';

  if (profile.incompatibleVariants.includes(variant)) {
    return `Not compatible with ${VARIANT_MAP[variant].name}`;
  }

  for (const activeId of activeModifiers) {
    if (activeId === id) continue;
    const activeProfile = MODIFIER_MAP[activeId];
    if (
      profile.incompatibleModifiers.includes(activeId) ||
      activeProfile?.incompatibleModifiers.includes(id)
    ) {
      return `Incompatible with ${activeProfile.name}`;
    }
  }

  return null;
}

/** Filters out any modifiers that become incompatible when switching variants */
export function sanitizeModifiersForVariant(
  activeModifiers: GameModifierId[],
  variant: ChessVariant,
): GameModifierId[] {
  const valid: GameModifierId[] = [];
  for (const id of activeModifiers) {
    if (getModifierIncompatibility(id, valid, variant) === null) {
      valid.push(id);
    }
  }
  return valid;
}

/** Toggles a modifier cleanly while guaranteeing compatibility invariants */
export function toggleModifierSafely(
  activeModifiers: GameModifierId[],
  id: GameModifierId,
  variant: ChessVariant,
): GameModifierId[] {
  if (activeModifiers.includes(id)) {
    return activeModifiers.filter((m) => m !== id);
  }
  if (getModifierIncompatibility(id, activeModifiers, variant) !== null) {
    return activeModifiers;
  }
  return [...activeModifiers, id];
}

export function modifierKeySignature(modifiers?: GameModifierId[]): string {
  if (!modifiers || modifiers.length === 0) return '';
  return [...modifiers].sort().join(',');
}
