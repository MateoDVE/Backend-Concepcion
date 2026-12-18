import { BadRequestException } from '@nestjs/common';

export function productionDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequestException('Fecha inválida.');
  const fecha = new Date(day + 'T00:00:00Z');
  if (Number.isNaN(+fecha) || fecha.toISOString().slice(0, 10) !== day) throw new BadRequestException('Fecha inválida.');
  const gte = new Date(day + 'T00:00:00-04:00');
  return { fecha, range: { gte, lt: new Date(+gte + 86400000) } };
}

