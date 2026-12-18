import { Module } from '@nestjs/common';
import { ProductsService } from './products.service';
import { ProductsController } from './products.controller';

import { ProductionCloseService } from './production-close.service';

@Module({
  controllers: [ProductsController],
  providers: [ProductsService, ProductionCloseService],
  exports: [ProductsService],
})
export class ProductsModule {}
