ALTER TABLE public.cierres_produccion
  ADD COLUMN IF NOT EXISTS conteo_fisico integer CHECK (conteo_fisico >= 0);

CREATE TABLE IF NOT EXISTS public.ajustes_inventario (
  producto_id uuid NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  fecha date NOT NULL,
  cantidad integer NOT NULL,
  PRIMARY KEY (producto_id, fecha)
);
ALTER TABLE public.ajustes_inventario ENABLE ROW LEVEL SECURITY;
