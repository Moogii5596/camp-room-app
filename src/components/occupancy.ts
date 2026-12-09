/** Дүүргэлтийн өнгө (PRD §6.2 «өнгөт зураг»): сул / дүүрсэн / хэтэрсэн / засвартай. */
import type { OccupancyLevel } from '@/domain/types/api';

export const LEVEL_COLORS: Record<OccupancyLevel | 'хоосон', { bg: string; fg: string; label: string }> = {
  хоосон: { bg: '#F3F4F6', fg: '#4B5563', label: 'Хоосон' },
  сул: { bg: '#DCFCE7', fg: '#166534', label: 'Сул' },
  дүүрсэн: { bg: '#FEE2E2', fg: '#B91C1C', label: 'Дүүрсэн' },
  хэтэрсэн: { bg: '#F3E8FF', fg: '#6B21A8', label: 'Хэтэрсэн' },
  засвартай: { bg: '#E5E7EB', fg: '#374151', label: 'Засвартай' },
};

export function levelStyle(level: OccupancyLevel, occupied: number) {
  return level === 'сул' && occupied === 0 ? LEVEL_COLORS['хоосон'] : LEVEL_COLORS[level];
}
