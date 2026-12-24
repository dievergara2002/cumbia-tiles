# APK de Android (para pasar por Bluetooth)

El APK es una "Trusted Web Activity": abre la app web dentro de Chrome, a pantalla completa.
Como carga el cargador de versiones, **nunca hay que volver a instalar el APK**: cuando
activas una versión nueva en el panel, el APK la abre sola.

## Armarlo solo con GitHub (lo que se usa hoy)

- El workflow `Armar APK` compila el APK sin firmar y lo deja en la rama `apk-sin-firmar`.
- Se firma con `android/cumbia-tiles.keystore` y la contraseña de `android/clave-apk.txt`, que están solo en el PC de Diego.
  **Guarda una copia de los dos**: sin ellos no se puede actualizar el APK ya instalado.

## Armarlo a mano en Windows (alternativa)

1. Instala Node.js LTS (https://nodejs.org) si no lo tienes.
2. En una terminal:

   ```
   npm install -g @bubblewrap/cli
   cd android
   bubblewrap init --manifest https://TU_USUARIO.github.io/cumbia-tiles/manifest.webmanifest
   ```

   - La primera vez Bubblewrap ofrece descargar Java (JDK) y el Android SDK: dile que sí.
   - Package ID: `cl.diego.cumbiatiles` (o el que quieras, pero usa el mismo en assetlinks.json).
   - Cuando pida crear una llave (keystore), créala y **guarda la contraseña**: sin ella no
     podrás hacer versiones nuevas del APK. No la subas a GitHub.

3. `bubblewrap build` → genera `app-release-signed.apk`.

## Quitar la barra de dirección (opcional)

Sin este paso el APK funciona igual, pero muestra una barra con la dirección arriba.

1. `bubblewrap fingerprint list` → copia la huella SHA256.
2. Pégala en `web/loader/.well-known/assetlinks.json`.
3. Ese archivo tiene que quedar en `https://TU_USUARIO.github.io/.well-known/assetlinks.json`
   (la raíz del dominio, no la carpeta del juego). Para eso crea un segundo repositorio
   llamado exactamente `TU_USUARIO.github.io`, sube ahí la carpeta `.well-known` y activa
   GitHub Pages en ese repositorio.

## Pasarlo por Bluetooth

- Envía `app-release-signed.apk` por Bluetooth o Quick Share.
- Quien lo recibe: abre el archivo y acepta "Permitir instalar apps de esta fuente".
- La primera vez crea su cuenta con un nombre y una contraseña, y espera a que el administrador la acepte.
