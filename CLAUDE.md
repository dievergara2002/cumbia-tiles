# Cumbia Tiles: contexto para Claude Code

## Qué es
Juego de ritmo tipo Piano Tiles 2 con cumbia villera, privado para Diego y sus amigos invitados.
No es comercial; lo importante es que la jugabilidad se sienta tan bien como Piano Tiles 2.
Diego es el único administrador: sube los temas, arma las fichas y decide qué versión usan todos.

## Cómo trabajar con Diego
- Háblale en español chileno informal. Los textos de la app, los comentarios del código y los mensajes también van en español.
- Cambios mínimos y quirúrgicos. Nada de refactorizar ni reescribir archivos enteros: antes eso le rompió cosas.
- Cuando cambies lógica, comenta la versión vieja en vez de borrarla.
- Usa Windows (PowerShell). Explícale los pasos de herramientas que no conoce clic por clic.
- Precios siempre en pesos chilenos.

## Decisiones tomadas (diciembre 2026)
| Tema | Decisión |
| --- | --- |
| Instalación | Solo APK para Android (Trusted Web Activity con Bubblewrap), que Diego le pasa a sus amigos. Nada de iPhone por ahora (decidido el 23-12-2026; antes también iba como web app instalable en iPhone). |
| Música | Diego sube los temas; quedan en un bucket privado de Supabase, solo para correos invitados. |
| Servidor | GitHub Pages (app y versiones) + Supabase plan gratis (login, datos, audio, Realtime). |
| Login | Los amigos entran solo con un nombre de perfil, obligatorio y sin contraseña (desde v1.11.0, pedido de Diego; antes contraseña de 3 o de 74 caracteres, y antes Google + código por correo). La cuenta queda guardada en el celular con una clave al azar que nadie ve (`enterWithName` en `supa.js`). Quedan en `join_requests` hasta que Diego los acepta en Administrar > Invitados, y a él le llega un aviso al celular. Si alguien cambia de celular o borra la app, pide entrar de nuevo con el mismo nombre; al aceptarlo, `answer_request` le pasa sus puntos y borra la cuenta anterior (esa parte está en `schema.sql`, pero falta aplicarla en Supabase con el visto bueno de Diego: mientras, quedan las dos cuentas). Diego entra con Google. |
| Fichas | Automáticas en el PC (Demucs separa instrumentos, Basic Pitch transcribe, librosa saca pulsos) y corregidas en un editor de línea de tiempo dentro de la app (desde v1.2.0 también con los dedos en el celular; si un tema no tiene fichas, el editor parte con las automáticas). |
| Carriles | 4, como Piano Tiles. Acordes de máximo 2 fichas. Nunca más de 2 dedos a la vez, siempre (pedido de Diego): con una larga apretada cabe solo una ficha más (`extraFingers` en `chart.js` lo asegura al jugar y `two_fingers` en el programa del PC). |
| Sin cruzar los dedos | Regla fija de Diego: con una larga en el carril 3 no viene nada en el 4 mientras se mantiene ni justo al soltarla, y lo mismo con el 2 y el 1. `placeLanes` en `autochart.js` elige los carriles pensando en un dedo por lado; en el PC, `no_cross`. |
| Cantidad y ritmo | Tranqui pocas fichas, Movida entremedio, Ultra villera hartas (`DIFF` en `autochart.js`). Todas tienen que caer en un golpe que suene: la grilla sigue el swing de la cumbia (`swing`), no va pareja. |
| Duración de las fichas | Por figura musical: semicorchea y corchea = toque; negra = 1 pulso apretada, blanca = 2, redonda = 4. Los puntos de una larga suben mientras se aprieta y llegan al máximo justo al final; soltar antes deja lo juntado. El inicio de una larga mide siempre 1/4 de pantalla, dure lo que dure y venga lo que venga después; solo cambia la cola (`#tileH` en `engine.js`). |
| Reglas | Hay que tocar siempre la ficha más baja primero; tocar en vacío, fuera de orden o dejar pasar una ficha es error. |
| Tamaño y velocidad | Medidos en un video de Piano Tiles de Diego (v1.1.0): fichas de 1/4 de pantalla y pegadas; la velocidad sale del ritmo del tema, con mínimo y máximo por dificultad (`TILE_H` y `SPEED` en `config.js`). |
| Versus online | Supervivencia: el tema se repite (vuelta 1 Tranqui, 2 Movida, 3+ Ultra villera), cada 15 s sube 8 % la velocidad hasta 2,2×, pierde el primero en llegar a 10 errores. |
| Dúo online | Cooperativo. Cada uno elige un instrumento distinto (teclado, percusión, bajo, güiro). Si fallas, tu instrumento se apaga en los dos celulares hasta que aciertes. Si el tema no tiene instrumentos separados (hoy, ninguno), los dos tocan el tema completo y gana el que haga más puntos (v1.9.0). Desde v1.9.1 el dúo tiene las vidas que eligió el anfitrión en el inicio y, cuando uno se queda sin vidas, se acaba altiro para los dos y gana el otro, aunque tenga menos puntos. Igual en la batalla en un celu (`endOnDeath` en `engine.js`). |
| Registros | Inicio > Registros de dúos: lista de canciones y, al tocar una, sus partidas de dúo y versus con ganador y puntos. Tabla `duels`: cada jugador guarda su fila y `web/src/duels.js` las junta. |
| Quién está online | En Online sale quién tiene el juego abierto, con «Invitar a un dúo» (`web/src/online.js`, canal `en-linea`). Al que está jugando no se le interrumpe. |
| Versiones | Cada tag `vX.Y.Z` se publica en `v/<versión>/` sin borrar las anteriores; Diego activa cuál usan todos desde el panel y puede volver atrás. |
| Acortar tema | Con el botón «Acortar» de Administrar > Temas (no carga el editor), o en el editor, "Empieza aquí" y "Termina aquí" guardan qué pedazo se juega (`songs.cut`, en segundos). El MP3 y las fichas quedan completos (con los tiempos del audio original) y `cutChart` / `cutBuffer` recortan recién al jugar. Vale para todas las dificultades. |
| Vueltas | En solo, al terminar el tema con vidas parte otra vuelta (`LAPS` en `config.js`). En la vuelta 1 la música va normal y solo las fichas bajan cada vez más rápido, hasta 10 % más al final; desde la 2 aceleran de a poco la música y las fichas juntas, 10 % más por vuelta y sin saltos (v1.10.0), hasta quedarse sin vidas o terminar desde la pausa. En versus la música también sube 10 % por vuelta. Batalla en un celu, dúo y «Probar» del editor: una sola vuelta. |
| Sonidos | `web/src/sonidos/`: 3 s de aplausos al completar una vuelta y al terminar una partida; un segundo de uno de tres audios (al azar, sin repetir hasta que salgan los tres) al perder una vida. La música de un tema se apaga de a poco en el último medio segundo, en todos los modos y vueltas (`END_FADE` en `audio.js`). |
| Portada | La imagen de Diego, completa (sin recortar), al abrir el juego, en el login y en el inicio (`web/loader/portada.jpg`, la usan el cargador y todas las versiones desde v1.8.3). |
| Extras | Ranking por tema, salas privadas con código de 4 letras, reacciones en la batalla. Sin tema de prueba. |

## Estructura
| Carpeta | Qué es |
| --- | --- |
| `web/src/engine.js` | Motor del juego (canvas, toques, reglas, puntaje). No sabe de audio ni de red. |
| `web/src/chart.js` | Formato de fichas v1 (pulsos, carril, duración) y validación. |
| `web/src/autochart.js` | Fichas automáticas en el celular cuando un tema aún no tiene fichas hechas en el PC: caen en los golpes fuertes y en el patrón que se repite (con preferencia por el de cumbia), los sonidos largos salen como fichas largas, el carril sigue la melodía y las partes repetidas usan las mismas fichas. Sigue los cambios de velocidad de los enganchados. Se ajustó con un tema instrumental real (v1.6.0). |
| `web/src/audio.js` | Mezclador por pistas y caché de audio en el celular (Cache Storage). |
| `web/src/play.js` | Partidas: solo, batalla en un celu, versus online, dúo online. |
| `web/src/net.js` | Salas con Supabase Realtime (canales privados, presencia, sincronización de reloj). |
| `web/src/online.js` | Quién está online e invitaciones. |
| `web/src/duels.js` | Junta las filas de cada partida online para los registros. |
| `web/src/main.js` | Pantallas: login, inicio, ranking, registros, salas. |
| `web/src/admin/` | Panel de administrador (temas, invitados, versiones) y editor de fichas. |
| `web/src/config.js` | Ajustes del juego (velocidades, reglas del versus, reacciones). |
| `web/loader/` | Cargador que abre la versión activa, manifiesto, íconos, service worker. |
| `web/dev/online.html` | Banco de pruebas del online sin servidor (dos pestañas por BroadcastChannel). |
| `supabase/schema.sql` | Tablas, permisos por fila, bucket privado de audio, salas privadas. |
| `tools/cumbia_pipeline.py` | Programa del PC: separa, transcribe y arma 15 fichas por tema. Python 3.10. |
| `.github/workflows/publicar.yml` | Publica cada versión al subir un tag. |
| `supabase/functions/cuentas/` | Función del servidor: crea las cuentas con nombre y manda los avisos. Si la cambias, hay que volver a subirla a Supabase. |
| `android/LEEME.md` | Cómo armar el APK. |
| `README.md` | Puesta en marcha paso a paso. |

## Comandos
- App en local: `cd web`, `npm install`, `npm run dev` (sin `.env` arranca en modo local con un MP3 y el editor).
- Pruebas de la app: `cd web` y `npm test`.
- Pruebas del programa del PC: `cd tools` y `python -m pytest tests`.
- Procesar un tema: `python cumbia_pipeline.py procesar "C:\Musica\tema.mp3" --titulo "..." --artista "..."`.
- Publicar versión: `git tag -a v1.2.0 -m "qué cambió"` y `git push origin v1.2.0`.

## Estado
Probado sin servidor real:
- El esquema SQL y sus permisos se probaron en PostgreSQL 16 local: un invitado ve solo lo publicado y un extraño no ve nada.
- Fichas automáticas: detectan bien 100 BPM. Las fichas que genera Python pasan la validación de la app.
- Una partida completa con jugador automático salió sin errores falsos. En el editor funcionan poner fichas, las automáticas y deshacer.
- Versus y dúo funcionan entre dos pestañas: sale el ganador correcto y el instrumento se apaga al fallar.

Pendiente (lo primero que hay que hacer):
- Supabase y Google ya están configurados: proyecto `cumbia-tiles` (São Paulo, plan gratis) con `schema.sql` aplicado, Diego como admin, Realtime privado, login con Google y las URL de `localhost:5173` y GitHub Pages. El login de Google está en modo prueba: cada amigo se agrega como usuario de prueba en Google Cloud. El correo con `{{ .Token }}` queda para después (requiere SMTP propio en el plan gratis).
- El login con Google ya funciona. Falta probar el online real entre dos celulares.
- Procesar un tema de cumbia real en el PC (Demucs y Basic Pitch no se pudieron probar en la nube) y revisar la calidad de las fichas.
- `v1.11.0` está publicada en https://dievergara2002.github.io/cumbia-tiles/ y activa en Supabase. Falta el secreto `SUPABASE_SERVICE_ROLE_KEY` en GitHub: sin él, cada versión nueva se registra a mano en `app_versions`.
- El APK 1.1.0 (ícono nuevo) está armado y firmado (`android/LEEME.md`). Diego lo probó en su celular y corre bien. Falta quitar la barra de dirección (`assetlinks.json`).

## Cuidado
- Nunca subas `web/.env`, la `service_role` key de Supabase ni la llave del APK (`*.keystore`) ni su contraseña (`android/clave-apk.txt`).
- La música no va al repositorio (es público). Solo vive en el bucket privado de Supabase.
- El plan gratis de Supabase tiene 1 GB de archivos (unos 40 temas) y 5 GB de descarga al mes, y se pausa tras 7 días sin uso.
