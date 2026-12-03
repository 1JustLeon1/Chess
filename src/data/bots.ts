import type { BotId, BotProfile, MoveClassification } from '../types/chess.ts';

export const BOT_PROFILES: BotProfile[] = [
  // 7 Standard Elo-Rated Bots (100 -> Stockfish 19)
  {
    id: 'elo-100',
    name: 'Barnaby',
    category: 'standard',
    eloLabel: '100 Elo',
    numericElo: 100,
    role: 'Complete Novice',
    description:
      'Barely remembers how the pieces move. Wanders aimlessly, hangs pieces constantly, and rarely notices threats.',
    emblemPiece: 'p',
    emblemAccent: '#9E8B76',
    openingStyle: 'Random pushes',
  },
  {
    id: 'elo-500',
    name: 'Pip',
    category: 'standard',
    eloLabel: '500 Elo',
    numericElo: 500,
    role: 'Casual Beginner',
    description:
      'Knows basic captures and loves pushing pawns early, but frequently overlooks one-move tactics and undefended pieces.',
    emblemPiece: 'n',
    emblemAccent: '#B5895A',
    openingStyle: 'Impulsive',
  },
  {
    id: 'elo-1000',
    name: 'Nadia',
    category: 'standard',
    eloLabel: '1000 Elo',
    numericElo: 1000,
    role: 'Club Novice',
    description:
      'Develops minor pieces and castles reasonably, yet still slips into forks, pins, and two-move combinations.',
    emblemPiece: 'b',
    emblemAccent: '#7E9E8C',
    openingStyle: 'Classical basics',
  },
  {
    id: 'elo-1500',
    name: 'Viktor',
    category: 'standard',
    eloLabel: '1500 Elo',
    numericElo: 1500,
    role: 'Club Competitor',
    description:
      'Solid intermediate tactician who plays principled openings, punishes loose pieces, and fights for the center.',
    emblemPiece: 'r',
    emblemAccent: '#6C8EAD',
    openingStyle: 'Principled',
  },
  {
    id: 'elo-2000',
    name: 'Elena',
    category: 'standard',
    eloLabel: '2000 Elo',
    numericElo: 2000,
    role: 'Candidate Master',
    description:
      'Calculates forcing variations accurately, converts small positional advantages, and handles endgames cleanly.',
    emblemPiece: 'q',
    emblemAccent: '#C69C53',
    openingStyle: 'Dynamic',
  },
  {
    id: 'elo-2500',
    name: 'Henrik',
    category: 'standard',
    eloLabel: '2500 Elo',
    numericElo: 2500,
    role: 'Grandmaster',
    description:
      'Relentless strategic pressure paired with deep tactical calculation. Leaves almost no room for error.',
    emblemPiece: 'k',
    emblemAccent: '#D4B475',
    openingStyle: 'Master repertoire',
  },
  {
    id: 'stockfish',
    name: 'Stockfish 19',
    category: 'standard',
    eloLabel: '3650 Elo',
    numericElo: 3650,
    role: 'Official SF19 NNUE',
    description:
      'Powered by the real official Stockfish 19 NNUE engine. Pure full-strength calculation with zero mercy on every single turn.',
    avatarImage: '/assets/aistudio/IMG_3199_bd8f8487.jpeg',
    emblemAccent: '#94A3B8',
    openingStyle: 'Optimal theory',
  },

  // 4 Chess Legends & Creators
  {
    id: 'bobby-fischer',
    name: 'Bobby Fischer',
    category: 'masters',
    eloLabel: '2785 Elo',
    numericElo: 2785,
    role: '11th World Champion',
    description:
      'Relentless classical precision, razor-sharp 1.e4 attacks, and lethal bishop-pair mastery. Punishes passive play with crystal-clear calculation.',
    avatarImage: '/assets/aistudio/IMG_3085_9e96220f.jpeg',
    emblemAccent: '#C8A86B',
    openingStyle: '1.e4 · Crystal clarity',
  },
  {
    id: 'magnus-carlsen',
    name: 'Magnus Carlsen',
    category: 'masters',
    eloLabel: '2850 Elo',
    numericElo: 2850,
    role: 'Endgame Maestro',
    description:
      'Universal, suffocating positional squeeze with near-engine accuracy. Grinds tiny advantages into wins and refuses to crack under pressure.',
    avatarImage: '/assets/aistudio/IMG_3190_d202cf27.jpeg',
    emblemAccent: '#7AA2C9',
    openingStyle: 'Universal squeeze',
  },
  {
    id: 'hikaru-nakamura',
    name: 'Hikaru Nakamura',
    category: 'masters',
    eloLabel: '2800 Elo',
    numericElo: 2800,
    role: 'Bullet & Premove King',
    description:
      'Blistering speed-chess grandmaster who predicts your next move and fires 0.1s premoves. Terrifyingly strong when he reads you — chaotic if he guesses wrong.',
    avatarImage: '/assets/aistudio/IMG_3189_655739dd.jpeg',
    emblemAccent: '#E8A838',
    openingStyle: '0.1s premoves',
  },
  {
    id: 'levy-rozman',
    name: 'Levy Rozman',
    category: 'masters',
    eloLabel: '2350 Elo',
    numericElo: 2350,
    role: 'GothamChess (IM)',
    description:
      'Energetic International Master who thrives on sharp openings, tactical fireworks, and fearless rook sacrifices — always hunting to sacrifice THE ROOK!',
    avatarImage: '/assets/aistudio/IMG_3188_56da3721.jpeg',
    emblemAccent: '#38BDF8',
    openingStyle: 'Vienna · THE ROOK!',
  },
  {
    id: 'witty-alien',
    name: 'Witty Alien',
    category: 'masters',
    eloLabel: '2450 Elo',
    numericElo: 2450,
    role: 'Alien Gambit Creator (CM)',
    description:
      'CM Volen Dyulgerov — fearless chaos master who hunts for his signature Alien & Martian Gambits (6.Nxf7!! & 7.Ne6!!), Elephant Gambit, and dazzling brilliant sacrifices at every opportunity.',
    avatarImage: '/assets/aistudio/IMG_3218_e2091f12.jpeg',
    emblemAccent: '#4ADE80',
    openingStyle: 'Alien Gambit · Sacrifices!!',
  },

  // 6 Extra Special Personality Bots
  {
    id: 'mittens',
    name: 'Mittens',
    category: 'special',
    eloLabel: '1? · 3050 Elo',
    numericElo: 3050,
    role: 'Ego-Crushing Kitten',
    description:
      'Claims to be 1 Elo. Plays ruthless ~3050 Elo Stockfish chess designed to demolish your ego—caging your pieces, suffocating every square, and coldly refusing to take trapped pieces just to watch them suffer. Meow. Hehehe.',
    avatarImage: '/assets/aistudio/IMG_3228_b5562804.jpeg',
    emblemAccent: '#E29A5F',
    openingStyle: 'Cat-and-Mouse · Trapping',
  },
  {
    id: 'mr-brilliant',
    name: 'Mr Brilliant',
    category: 'special',
    eloLabel: '2800 Elo',
    numericElo: 2800,
    role: 'Sacrifice Virtuoso',
    description:
      'Plays top engine moves while actively hunting for dazzling sacrifices, tactical setups, and sequences leading up to brilliant moves.',
    avatarImage: '/assets/aistudio/IMG_3157_dd5b8c8d.jpeg',
    emblemAccent: '#1BADA6',
    openingStyle: 'Tactical gambits',
  },
  {
    id: 'the-sinister',
    name: 'The Sinister',
    category: 'special',
    eloLabel: '2950 Elo',
    numericElo: 2950,
    role: 'Relentless Attacker',
    description:
      'Always chooses the sharpest, most violent king-hunting attack available without ever compromising engine-level accuracy.',
    avatarImage: '/assets/aistudio/IMG_3158_dade4f59.jpeg',
    emblemAccent: '#D14B4B',
    openingStyle: 'Sharp assaults',
  },
  {
    id: 'worst-fish',
    name: 'Worst Fish',
    category: 'special',
    eloLabel: '-500 Elo',
    numericElo: 0,
    role: 'Reverse Mastermind',
    description:
      'Its sole mission is to get checkmated as quickly as possible. Throws away its queen, exposes its king, and begs for mate.',
    avatarImage: '/assets/aistudio/IMG_3162_0b318827.jpeg',
    emblemAccent: '#E07A38',
    openingStyle: 'Self-sabotage',
  },
  {
    id: 'draw-fish',
    name: 'Draw Fish',
    category: 'special',
    eloLabel: '0.00 Elo',
    numericElo: 2400,
    role: 'Equilibrium Seeker',
    description:
      'Obsessed with exact 0.00 balance. Gives back material if ahead and defends heroically if behind to lock the evaluation bar at dead even.',
    avatarImage: '/assets/aistudio/IMG_3161_254eff41.jpeg',
    emblemAccent: '#6E93B5',
    openingStyle: 'Symmetric balance',
  },
  {
    id: 'cheat-gpt',
    name: 'Cheat GPT',
    category: 'special',
    eloLabel: '850? Elo',
    numericElo: 850,
    role: 'Hallucinating Cheater',
    description:
      'Plays clueless 850 Elo chess spiced with shameless illegal moves: summons extra pieces, moves your pieces, slides knights like bishops, and teleports through pawns.',
    avatarImage: '/assets/aistudio/IMG_3198_346d3acd.jpeg',
    emblemAccent: '#9B5DE5',
    openingStyle: 'Illegal chaos',
  },
];

export const BOT_MAP: Record<BotId, BotProfile> = BOT_PROFILES.reduce(
  (acc, bot) => {
    acc[bot.id] = bot;
    return acc;
  },
  {} as Record<BotId, BotProfile>,
);

export const STANDARD_BOTS = BOT_PROFILES.filter((b) => b.category === 'standard');
export const MASTER_BOTS = BOT_PROFILES.filter((b) => b.category === 'masters');
export const SPECIAL_BOTS = BOT_PROFILES.filter((b) => b.category === 'special');

export interface ClassificationMeta {
  id: MoveClassification;
  label: string;
  symbol: string;
  color: string;
  textColor: string;
  description: string;
}

export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta> = {
  brilliant: {
    id: 'brilliant',
    label: 'Brilliant',
    symbol: '!!',
    color: '#1BADA6',
    textColor: '#FFFFFF',
    description: 'A daring sacrifice or non-obvious tactical resource.',
  },
  great: {
    id: 'great',
    label: 'Great',
    symbol: '!',
    color: '#5C8BB0',
    textColor: '#FFFFFF',
    description: 'The only critical move to win or save the game.',
  },
  best: {
    id: 'best',
    label: 'Best',
    symbol: '★',
    color: '#81B64C',
    textColor: '#FFFFFF',
    description: 'The top engine recommendation in this position.',
  },
  excellent: {
    id: 'excellent',
    label: 'Excellent',
    symbol: '✓',
    color: '#96BC4B',
    textColor: '#FFFFFF',
    description: 'A strong move nearly equal to the engine best.',
  },
  good: {
    id: 'good',
    label: 'Good',
    symbol: '●',
    color: '#88A47C',
    textColor: '#FFFFFF',
    description: 'A solid, playable continuation.',
  },
  book: {
    id: 'book',
    label: 'Book',
    symbol: 'B',
    color: '#A88865',
    textColor: '#FFFFFF',
    description: 'Established opening theory.',
  },
  inaccuracy: {
    id: 'inaccuracy',
    label: 'Inaccuracy',
    symbol: '?!',
    color: '#E6B830',
    textColor: '#1B1917',
    description: 'Slightly weakens the position.',
  },
  mistake: {
    id: 'mistake',
    label: 'Mistake',
    symbol: '?',
    color: '#E58F2A',
    textColor: '#FFFFFF',
    description: 'Gives away significant advantage.',
  },
  miss: {
    id: 'miss',
    label: 'Miss',
    symbol: '✕',
    color: '#E86A54',
    textColor: '#FFFFFF',
    description: 'Missed a decisive tactical opportunity.',
  },
  blunder: {
    id: 'blunder',
    label: 'Blunder',
    symbol: '??',
    color: '#CA3431',
    textColor: '#FFFFFF',
    description: 'A serious error that swings the game.',
  },
  cheat: {
    id: 'cheat',
    label: 'Illegal Move',
    symbol: '⚡',
    color: '#9B5DE5',
    textColor: '#FFFFFF',
    description: 'A hallucinated illegal move that breaks the rules of chess.',
  },
};
