import { useEffect, useState } from 'react';
import type { BotProfile } from '../types/chess';
import { ChessPiece } from './ChessPiece';

interface BotAvatarProps {
  bot: BotProfile;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'w-9 h-9 rounded-lg',
  md: 'w-12 h-12 rounded-xl',
  lg: 'w-16 h-16 rounded-xl',
};

export function BotAvatar({ bot, size = 'md' }: BotAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const baseUrl = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`;
  const resolvedAvatarSrc = bot.avatarImage
    ? bot.avatarImage.startsWith('/')
      ? `${baseUrl}${bot.avatarImage.slice(1)}`
      : bot.avatarImage
    : undefined;

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedAvatarSrc]);

  if (resolvedAvatarSrc && !imgFailed) {
    return (
      <div
        className={`${SIZE_CLASSES[size]} relative overflow-hidden shrink-0 bg-[#25221E] border border-[#E8E4DC]/12`}
      >
        <img
          src={resolvedAvatarSrc}
          alt={`${bot.name} portrait`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${SIZE_CLASSES[size]} relative overflow-hidden shrink-0 flex items-center justify-center border border-[#E8E4DC]/12`}
      style={{
        background: `radial-gradient(circle at 30% 20%, ${bot.emblemAccent}33, #23201C 78%)`,
      }}
    >
      <div className="w-[74%] h-[74%]">
        <ChessPiece type={bot.emblemPiece ?? 'k'} color="w" />
      </div>
    </div>
  );
}
