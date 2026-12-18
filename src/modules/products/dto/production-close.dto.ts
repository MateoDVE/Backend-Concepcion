import { IsInt, IsOptional, IsString, MaxLength, Min, Max } from 'class-validator';

export class ProductionCloseDto {
  @IsInt() @Min(0) @Max(2147483647) producido: number;
  @IsInt() @Min(0) @Max(2147483647) perdidas: number;
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) conteoFisico?: number | null;
  @IsString() @MaxLength(500) motivo: string;
  @IsInt() @Min(0) version: number;
  @IsInt() @Min(0) ingresosPrevios: number;
}
