import { productionDay } from '../../domain/production-day';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { ProductionCloseDto } from './dto/production-close.dto';

@Injectable()
export class ProductionCloseService {
  constructor(private db: PrismaService) {}

  async list(day: string) {
    const { fecha, range } = productionDay(day);
    const [, products, sales, entries, closes, adjustments, later] = await this.db.$transaction([
      // The range already contains Bolivia midnight in UTC. Keep PostgreSQL
      // from applying the connection's timezone again to timestamp parameters.
      this.db.$executeRaw`SET LOCAL TIME ZONE 'UTC'`,
      this.db.producto.findMany({
        where: { OR: [{ created_at: null }, { created_at: { lt: range.lt } }] },
        orderBy: { nombre: 'asc' },
      }),
      this.db.detallePedido.groupBy({ by: ['producto_id'], orderBy: { producto_id: 'asc' }, where: { pedido: { estado: 'delivered', fecha_entrega: range } }, _sum: { cantidad: true } }),
      this.db.registroStock.groupBy({ by: ['producto_id'], orderBy: { producto_id: 'asc' }, where: { created_at: range }, _sum: { cantidad: true } }),
      this.db.cierreProduccion.findMany({ where: { fecha } }),
      this.db.ajusteInventario.findMany({ where: { fecha } }),
      // Reverse only movements after the selected Bolivia day. Corrections belong
      // to the business date of their closing, regardless of when it was edited.
      this.db.$queryRaw<{ producto_id: string; neto: bigint }[]>`
        SELECT producto_id, SUM(cantidad)::bigint AS neto
        FROM (
          SELECT producto_id, cantidad FROM registro_stock WHERE created_at >= ${range.lt}
          UNION ALL
          SELECT d.producto_id, -d.cantidad FROM detalle_pedidos d
          JOIN pedidos p ON p.id = d.pedido_id
          WHERE p.estado = 'delivered' AND p.fecha_entrega >= ${range.lt}
          UNION ALL
          SELECT producto_id, ajuste_produccion::bigint - perdidas
          FROM cierres_produccion WHERE fecha > ${day}::date
          UNION ALL
          SELECT producto_id, cantidad FROM ajustes_inventario WHERE fecha > ${day}::date
        ) movimientos GROUP BY producto_id
      `,
    ], { isolationLevel: 'RepeatableRead' });
    const sold = new Map(sales.map(r => [r.producto_id, r._sum?.cantidad]));
    const added = new Map(entries.map(r => [r.producto_id, r._sum?.cantidad]));
    const closed = new Map(closes.map(r => [r.producto_id, r]));
    const adjusted = new Map(adjustments.map(r => [r.producto_id, r.cantidad]));
    const subsequent = new Map(later.map(r => [r.producto_id, Number(r.neto)]));
    return products.map(({ id, nombre, unidad, stock }) => {
      const close = closed.get(id);
      const ingresosPrevios = added.get(id) ?? 0;
      const vendido = sold.get(id) ?? 0;
      const producido = ingresosPrevios + (close?.ajuste_produccion ?? 0);
      const perdidas = close?.perdidas ?? 0;
      const ajuste = adjusted.get(id) ?? 0;
      const stockFinal = stock - (subsequent.get(id) ?? 0);
      const stockInicial = stockFinal - producido + vendido + perdidas - ajuste;
      const conteoFisico = close?.conteo_fisico ?? null;
      return {
        id, nombre, unidad, stock, vendido, ingresosPrevios, producido, perdidas,
        stockInicial, stockFinal, ajuste, conteoFisico,
        diferencia: conteoFisico === null ? null : conteoFisico - stockFinal,
        motivo: close?.motivo ?? '', version: close?.version ?? 0,
      };
    });
  }

  async save(day: string, id: string, dto: ProductionCloseDto, userId: string) {
    const { fecha, range } = productionDay(day);
    if (+range.gte > Date.now()) throw new BadRequestException('Selecciona hoy o una fecha pasada.');
    const motivo = dto.perdidas ? dto.motivo.trim() : '';
    if (dto.perdidas && !motivo) throw new BadRequestException('Indica el motivo de la pérdida.');
    const conflict = () => new ConflictException('El registro cambió. Actualiza la vista antes de guardar.');
    try {
      return await this.db.$transaction(async tx => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'UTC'`;
        const product = await tx.producto.findUniqueOrThrow({ where: { id }, select: { created_at: true } });
        if (product.created_at && product.created_at >= range.lt) {
          throw new BadRequestException('El producto aún no existía en esa fecha.');
        }
        const where = { producto_id_fecha: { producto_id: id, fecha } };
        const old = await tx.cierreProduccion.findUnique({ where });
        const entries = await tx.registroStock.aggregate({ where: { producto_id: id, created_at: range }, _sum: { cantidad: true } });
        const legacy = entries._sum.cantidad ?? 0;
        const adjustment = dto.producido - legacy;
        if (legacy !== dto.ingresosPrevios) throw conflict();
        const count = dto.conteoFisico === undefined ? old?.conteo_fisico ?? null : dto.conteoFisico;
        if (old && adjustment === old.ajuste_produccion && dto.perdidas === old.perdidas &&
            motivo === old.motivo && count === old.conteo_fisico) return old;
        if ((old?.version ?? 0) !== dto.version) throw conflict();
        const increment = adjustment - (old?.ajuste_produccion ?? 0) - dto.perdidas + (old?.perdidas ?? 0);
        const data = {
          ajuste_produccion: adjustment, perdidas: dto.perdidas, motivo, conteo_fisico: count,
          usuario_id: userId, version: dto.version + 1,
        };
        if (increment) await tx.producto.update({ where: { id }, data: { stock: { increment } } });
        return tx.cierreProduccion.upsert({ where, update: data, create: { ...data, producto_id: id, fecha } });
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (['P2034', 'P2002'].includes(error?.code)) throw conflict();
      throw error;
    }
  }
}
