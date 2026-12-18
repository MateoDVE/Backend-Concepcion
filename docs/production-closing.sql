BEGIN;
-- El saldo contable puede quedar pendiente hasta el cierre.
ALTER TABLE public.productos DROP CONSTRAINT IF EXISTS productos_stock_check;
CREATE TABLE IF NOT EXISTS public.cierres_produccion (
  producto_id uuid NOT NULL REFERENCES public.productos(id),
  fecha date NOT NULL,
  ajuste_produccion integer NOT NULL,
  perdidas integer NOT NULL CHECK (perdidas >= 0),
  motivo text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  usuario_id uuid NOT NULL REFERENCES public.usuarios(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (producto_id, fecha)
);
CREATE INDEX IF NOT EXISTS cierres_produccion_fecha_idx ON public.cierres_produccion(fecha);
ALTER TABLE public.cierres_produccion ENABLE ROW LEVEL SECURITY;
COMMIT;
