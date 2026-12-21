-- Existing and new products inherit until an editor explicitly overrides the default.
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS gallery_autoplay boolean;
COMMENT ON COLUMN public.products.gallery_autoplay IS
  'Product hero autoplay. NULL inherits the product_gallery_autoplay site setting.';

-- Leave existing storefront policies intact. Only this boolean needs public read access.
DROP POLICY IF EXISTS "Read product gallery autoplay" ON public.site_settings;
CREATE POLICY "Read product gallery autoplay" ON public.site_settings
  FOR SELECT TO anon, authenticated
  USING (key = 'product_gallery_autoplay');

INSERT INTO public.site_settings (key, value)
VALUES ('product_gallery_autoplay', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;
