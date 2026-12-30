# Carpeta `public/` — archivos servidos en la raíz del sitio

Todo lo que pongas aquí se copia tal cual a `dist/` al hacer `vite build`,
por lo que queda accesible en `https://<tu-dominio>/<nombre-del-archivo>`.

## Verificación de dominio para Google OAuth

Search Console / Google Cloud pedirá verificar la propiedad del dominio
(`ig-analyzer-production.up.railway.app`). Elige el método **"HTML file"**:

1. Google te da un archivo `googleXXXXXXXXXXXXXXXX.html`.
2. Colócalo en esta carpeta (`frontend/public/`).
3. Commit + push — tras el deploy quedará en
   `https://ig-analyzer-production.up.railway.app/googleXXXXXXXXXXXXXXXX.html`.
4. Pulsa "Verificar" en Search Console.

Alternativa (meta tag): añade la etiqueta
`<meta name="google-site-verification" content="TOKEN">` dentro del `<head>`
de `frontend/index.html` y haz push.
