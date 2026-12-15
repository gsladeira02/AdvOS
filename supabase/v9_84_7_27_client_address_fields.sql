ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS state varchar(2),
  ADD COLUMN IF NOT EXISTS postal_code text,
  ADD COLUMN IF NOT EXISTS nationality text NOT NULL DEFAULT 'brasileiro(a)';
COMMENT ON COLUMN public.clients.city IS 'Cidade do endereço residencial do cliente.';
COMMENT ON COLUMN public.clients.state IS 'UF do endereço residencial do cliente.';
COMMENT ON COLUMN public.clients.postal_code IS 'CEP do endereço residencial do cliente.';
COMMENT ON COLUMN public.clients.nationality IS 'Nacionalidade declarada pelo cliente para qualificação jurídica.';
