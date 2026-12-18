// Proyecto de Supabase de ProReich. La llave es la publicable: es pública y solo abre lo que la RLS permite.
window.CONFIG = {
  url: 'https://lerszozyqrinnwomvdrl.supabase.co',
  llave: 'sb_publishable_RgiwUQ_ePZGd71NDnHC6kg_hNPlNJu1'
};
// GitHub Pages no manda cabeceras propias (ni X-Frame-Options ni frame-ancestors): dentro de un marco de otro sitio
// la página no se pinta.
if (window.top !== window.self) document.documentElement.style.display = 'none';
