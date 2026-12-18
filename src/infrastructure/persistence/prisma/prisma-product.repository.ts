import { productionDay } from '../../../domain/production-day';
import { Injectable } from '@nestjs/common';
import { IProductRepository } from '../../../domain/repositories/product.repository.interface';
import { Product } from '../../../domain/entities/product.entity';
import { PrismaService } from './prisma.service';
import { Prisma, Producto } from '@prisma/client';

@Injectable()
export class PrismaProductRepository implements IProductRepository {
  constructor(private readonly prisma: PrismaService) {}

  private mapToProduct(dbProduct: Producto): Product {
    return {
      id: dbProduct.id,
      nombre: dbProduct.nombre,
      precio_base: Number(dbProduct.precio_base),
      stock: dbProduct.stock,
      unidad: dbProduct.unidad,
      created_at: dbProduct.created_at ?? new Date(),
      updated_at: dbProduct.updated_at ?? new Date(),
    };
  }

  async findById(id: string): Promise<Product | null> {
    const product = await this.prisma.producto.findUnique({ where: { id } });
    return product ? this.mapToProduct(product) : null;
  }

  async findAll(): Promise<Product[]> {
    const products = await this.prisma.producto.findMany({
      orderBy: { nombre: 'asc' },
    });
    return products.map((p) => this.mapToProduct(p));
  }

  async create(product: Omit<Product, 'id' | 'created_at' | 'updated_at'>): Promise<Product> {
    const created = await this.prisma.producto.create({
      data: {
        nombre: product.nombre,
        precio_base: product.precio_base,
        stock: product.stock,
        unidad: product.unidad,
      },
    });
    return this.mapToProduct(created);
  }

  async update(
    id: string,
    product: Partial<Omit<Product, 'id' | 'created_at' | 'updated_at'>>
  ): Promise<Product> {
    const data = { nombre: product.nombre, precio_base: product.precio_base, stock: product.stock, unidad: product.unidad };
    if (product.stock === undefined) {
      return this.mapToProduct(await this.prisma.producto.update({ where: { id }, data }));
    }
    const updated = await this.prisma.$transaction(async tx => {
      const previous = await tx.producto.findUniqueOrThrow({ where: { id }, select: { stock: true } });
      const result = await tx.producto.update({ where: { id }, data });
      await this.recordAdjustment(tx, id, result.stock - previous.stock);
      return result;
    }, { isolationLevel: 'Serializable' });
    return this.mapToProduct(updated);
  }

  async delete(id: string): Promise<boolean> {
    try {
      await this.prisma.producto.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }

  private async recordAdjustment(tx: Prisma.TransactionClient, id: string, amount: number) {
    if (!amount) return;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
    const key = { producto_id: id, fecha: productionDay(day).fecha };
    await tx.ajusteInventario.upsert({
      where: { producto_id_fecha: key },
      create: { ...key, cantidad: amount },
      update: { cantidad: { increment: amount } },
    });
  }

  async updateStock(id: string, amount: number): Promise<Product> {
    const updated = await this.prisma.$transaction(async tx => {
      const result = await tx.producto.update({ where: { id }, data: { stock: { increment: amount } } });
      await this.recordAdjustment(tx, id, amount);
      return result;
    });
    return this.mapToProduct(updated);
  }

  async updateStockAndLog(id: string, amount: number, userId: string): Promise<Product> {
    if (amount <= 0) {
      return this.updateStock(id, amount);
    }
    
    // Positive addition: update stock and log it in transaction
    const [updatedProduct] = await this.prisma.$transaction([
      this.prisma.producto.update({
        where: { id },
        data: {
          stock: {
            increment: amount,
          },
        },
      }),
      this.prisma.registroStock.create({
        data: {
          producto_id: id,
          cantidad: amount,
          usuario_id: userId,
        },
      }),
    ]);
    return this.mapToProduct(updatedProduct);
  }

  async getProductionReport(dateStr?: string): Promise<any[]> {
    const day = dateStr ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date());
    const { fecha, range } = productionDay(day);
    const [, logs, closings] = await this.prisma.$transaction([
      this.prisma.$executeRaw`SET LOCAL TIME ZONE 'UTC'`,
      this.prisma.registroStock.findMany({
      where: { created_at: range },
      include: {
        producto: {
          select: {
            nombre: true,
            unidad: true,
          },
        },
        usuario: {
          select: {
            nombre: true,
          },
        },
      },
      orderBy: {
        created_at: 'desc',
      },
    }), this.prisma.cierreProduccion.findMany({
      where: { fecha }, include: { producto: { select: { nombre: true, unidad: true } }, usuario: { select: { nombre: true } } },
    })], { isolationLevel: 'RepeatableRead' });
    return [...logs, ...closings.map(c => ({
      id: c.producto_id + day, producto_id: c.producto_id, cantidad: c.ajuste_produccion, usuario_id: c.usuario_id,
      created_at: c.updated_at, producto: c.producto, usuario: c.usuario, cierre: true, perdidas: c.perdidas, motivo: c.motivo,
    }))].sort((a, b) => Number(b.created_at) - Number(a.created_at));
  }
}
