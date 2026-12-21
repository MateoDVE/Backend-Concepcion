import { ProductionCloseService } from './production-close.service';
import { productionDay } from '../../domain/production-day';

describe('daily production closing', () => {
  const day = '2025-01-20';
  const dto = { producido: 100, perdidas: 4, motivo: 'Bolsas derretidas', version: 0, ingresosPrevios: 10 };

  function setup() {
    let closing: any = null;
    let stock = 20 + 10 - 85;
    const tx = {
      $executeRaw: jest.fn(),
      registroStock: { aggregate: async () => ({ _sum: { cantidad: 10 } }) },
      producto: { findUniqueOrThrow: async () => ({}), update: async ({ data }) => { stock += data.stock.increment; } },
      cierreProduccion: { findUnique: async () => closing, upsert: async ({ update }) => closing = update },
    };
    const service = new ProductionCloseService({ $transaction: fn => fn(tx) } as any);
    return { service, balance: () => stock };
  }

  it('reconciles interim production, sales and losses once and applies only corrections', async () => {
    const { service, balance } = setup();
    await service.save(day, 'p', dto, 'u');
    expect(balance()).toBe(31);
    await service.save(day, 'p', dto, 'u');
    expect(balance()).toBe(31);
    await service.save(day, 'p', { ...dto, version: 1, producido: 98, perdidas: 3 }, 'u');
    expect(balance()).toBe(30);
    await expect(service.save(day, 'p', dto, 'u')).rejects.toThrow('cambió');
  });

  it('shows a sale from zero stock before closing and counts it only once afterwards', async () => {
    const db = {
      $executeRaw: jest.fn(),
      producto: { findMany: jest.fn().mockReturnValueOnce([{ id: 'p', stock: -8 }]).mockReturnValueOnce([{ id: 'p', stock: 3 }]) },
      detallePedido: { groupBy: () => [{ producto_id: 'p', _sum: { cantidad: 8 } }] },
      registroStock: { groupBy: () => [] },
      cierreProduccion: { findMany: jest.fn().mockReturnValueOnce([]).mockReturnValueOnce([
        { producto_id: 'p', ajuste_produccion: 12, perdidas: 1 },
      ]) },
      ajusteInventario: { findMany: () => [] },
      $queryRaw: () => [],
      $transaction: async queries => queries,
    };
    const service = new ProductionCloseService(db as any);
    expect((await service.list(day))[0]).toMatchObject({ stockInicial: 0, vendido: 8, producido: 0, stockFinal: -8 });
    expect((await service.list(day))[0]).toMatchObject({ stockInicial: 0, vendido: 8, producido: 12, perdidas: 1, stockFinal: 3 });
  });

  it('rejects unexplained losses and stale interim entries', async () => {
    const { service, balance } = setup();
    await expect(service.save(day, 'p', { ...dto, motivo: ' ' }, 'u')).rejects.toThrow('motivo');
    await expect(service.save(day, 'p', { ...dto, ingresosPrevios: 0 }, 'u')).rejects.toThrow('cambió');
    expect(balance()).toBe(-55);
  });

  it('keeps physical counts separate from stock, including zero and edits by older clients', async () => {
    const { service, balance } = setup();
    await service.save(day, 'p', { ...dto, conteoFisico: 0 }, 'u');
    const corrected = await service.save(day, 'p', { ...dto, version: 1, producido: 99 }, 'u');
    expect(corrected.conteo_fisico).toBe(0);
    expect(balance()).toBe(30);
    const cleared = await service.save(day, 'p', {
      ...dto, producido: 99, version: 2, conteoFisico: null,
    }, 'u');
    expect(cleared.conteo_fisico).toBeNull();
    expect(balance()).toBe(30);
  });

  it('reconstructs both balances and includes idle products without inventing a count', async () => {
    const db = {
      $executeRaw: jest.fn(),
      producto: { findMany: () => [{ id: 'p', stock: 36 }, { id: 'other', stock: 6 }] },
      detallePedido: { groupBy: () => [{ producto_id: 'p', _sum: { cantidad: 85 } }] },
      registroStock: { groupBy: () => [{ producto_id: 'p', _sum: { cantidad: 10 } }] },
      cierreProduccion: { findMany: () => [
        { producto_id: 'p', ajuste_produccion: 90, perdidas: 4, conteo_fisico: 27 },
      ] },
      ajusteInventario: { findMany: () => [{ producto_id: 'p', cantidad: -2 }] },
      $queryRaw: () => [{ producto_id: 'p', neto: BigInt(7) }],
      $transaction: async queries => queries,
    };
    const [product, idle] = await new ProductionCloseService(db as any).list(day);
    expect(product).toMatchObject({ stockInicial: 20, stockFinal: 29, producido: 100, diferencia: -2 });
    expect(idle).toMatchObject({ stockInicial: 6, stockFinal: 6, diferencia: null, conteoFisico: null });
  });

  it('counts deliveries between consecutive Bolivia midnights', () => {
    expect(productionDay(day).range).toEqual({ gte: new Date('2025-01-20T04:00Z'), lt: new Date('2025-01-21T04:00Z') });
    expect(() => productionDay('2025-02-31')).toThrow();
  });
});
