# Cumbia Tiles

Juego de ritmo tipo Piano Tiles 2, privado para ti y tus invitados. Tiene modo solo, batalla en un
celular, versus online de supervivencia y dúo cooperativo online por instrumentos.

## Qué hay en cada carpeta

| Carpeta | Qué es | Lenguaje |
| --- | --- | --- |
| `web/` | La app: juego, online, panel de administrador y editor de fichas | JavaScript (Vite) |
| `web/loader/` | Cargador de versiones, ícono y manifiesto para instalar | HTML |
| `web/dev/` | Banco de pruebas del online sin servidor (dos pestañas) | JavaScript |
| `supabase/schema.sql` | Base de datos, permisos, audio privado y salas | SQL |
| `tools/` | Programa del PC: separa instrumentos y arma fichas | Python 3.10 |
| `.github/workflows/publicar.yml` | Publica cada versión en GitHub Pages | YAML |
| `android/LEEME.md` | Cómo armar el APK para pasar por Bluetooth | — |

## Puesta en marcha (Windows)

### 1. Programas (una vez)
Abre PowerShell y ejecuta:
```
winget install Git.Git OpenJS.NodeJS.LTS Python.Python.3.10 Gyan.FFmpeg
```
Cierra y vuelve a abrir PowerShell.

### 2. Supabase
1. Crea una cuenta en supabase.com y un proyecto nuevo (región São Paulo, la más cercana).
2. **SQL Editor** → pega `supabase/schema.sql`, cambia `tu_correo@gmail.com` por tu correo (en minúsculas) → **Run**.
3. **Authentication → Sign In / Providers → Google**: actívalo con un Client ID y Secret de Google Cloud
   (console.cloud.google.com → APIs y servicios → Credenciales → ID de cliente OAuth → Aplicación web).
   En "URI de redireccionamiento autorizados" pon `https://TU-PROYECTO.supabase.co/auth/v1/callback`.
4. **Authentication → URL Configuration**:
   - Site URL: `https://TU_USUARIO.github.io/cumbia-tiles/`
   - Redirect URLs: `https://TU_USUARIO.github.io/cumbia-tiles/**` y `http://localhost:5173/**`
5. **Código por correo** (puede esperar: con Google ya se puede entrar). El correo que trae Supabase solo le escribe a
   tu equipo y en el plan gratis no deja editar el texto, así que primero configura un SMTP propio en
   **Authentication → Emails → SMTP Settings**. Después, en las plantillas **Magic Link** y **Confirm signup**, agrega
   `{{ .Token }}` al texto, y revisa que el largo del código (OTP length) sea 6.
6. **Realtime → Settings**: desactiva "Allow public access to channels" para que solo los invitados entren a las salas.
7. **Settings → API Keys**, pestaña "Publishable and secret API keys": copia la URL del proyecto, la llave
   `sb_publishable_...` (va donde dice `ANON_KEY`) y la `sb_secret_...` (va donde dice `SERVICE_ROLE_KEY`; es secreta).
   No uses las antiguas `anon` y `service_role`: Supabase las retira a comienzos de 2027.

### 3. Probar en tu PC
```
cd web
copy .env.example .env      (y pega la URL y la anon key)
npm install
npm run dev
```
Abre http://localhost:5173. Sin `.env` arranca en modo local: juegas un MP3 con fichas automáticas y usas el editor.

### 4. GitHub y la primera versión
1. Crea un repositorio público llamado `cumbia-tiles` y sube esta carpeta.
2. **Settings → Secrets and variables → Actions**: crea solo `SUPABASE_SERVICE_ROLE_KEY` con la llave
   `sb_secret_...`. La URL y la llave pública ya están escritas en `.github/workflows/publicar.yml`.
3. Publica la primera versión:
   ```
   git tag -a v1.0.0 -m "Primera versión"
   git push origin v1.0.0
   ```
4. Cuando termine (pestaña **Actions**), ve a **Settings → Pages** → Source: rama `gh-pages`, carpeta `/ (root)`.
5. El juego queda en `https://TU_USUARIO.github.io/cumbia-tiles/`.

### 5. Temas y fichas
```
cd tools
py -3.10 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python cumbia_pipeline.py procesar "C:\Musica\Mi tema.mp3" --titulo "Mi tema" --artista "Grupo"
```
En la app: **Administrar → Temas → Subir carpeta del PC** → elige `tools\out\mi-tema`.
Luego **Editar fichas** para corregir y **Publicar**. Por último, **Publicar** el tema para que lo vean tus amigos.

### 6. Versiones
Cada `git tag vX.Y.Z` + `git push origin vX.Y.Z` crea una versión nueva sin borrar las anteriores.
En **Administrar → Versiones** eliges cuál usan todos; si una sale mala, vuelves a la anterior con un clic.

## Pruebas
```
cd web && npm test                          (formato de fichas y fichas automáticas)
cd tools && python -m pytest tests          (reglas de fichas del programa del PC)
```
Online sin servidor: `npm run dev` y abre en dos pestañas
`/dev/online.html?role=host&mode=versus&debug&at=<hora>` y `...role=guest...` con la misma hora
(milisegundos, unos 10 segundos en el futuro).
