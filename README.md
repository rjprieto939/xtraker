<p align="center"><img src="build/icon.png" width="128" alt="Xtraker"></p>

<h1 align="center">Xtraker</h1>
<p align="center"><b>Separación de stems con IA y edición espectral por notas · 100% local · 100% gratuita</b></p>

Xtraker es un DAW de escritorio (Windows y macOS) que separa una canción en stems con los modelos
open-source de mayor SDR disponibles y convierte cada stem en notas editables: afinación, vibrato,
formantes, duración, volumen y limpieza espectral, nota por nota.

## Descargas

Cada push a `main` compila automáticamente en GitHub Actions y publica en **Releases**:

| Sistema | Archivo |
|---|---|
| Windows 10/11 x64 — instalador | `Xtraker-Setup.exe` |
| Windows 10/11 x64 — portable (un archivo) | `Xtraker-Portable.exe` |
| Windows 10/11 x64 — carpeta ZIP (ideal para disco externo) | `Xtraker-Windows.zip` |
| macOS Apple Silicon | `Xtraker.dmg` |

En el primer arranque Xtraker descarga (una sola vez, verificado por SHA-256):

1. **Motor PyTorch** para tu equipo: CUDA si detecta una GPU NVIDIA, Metal (MPS) en Apple Silicon o CPU.
2. **Modelos de IA** del preset elegido, en `%APPDATA%\Xtraker\models` (Windows) o
   `~/Library/Application Support/Xtraker/models` (macOS).

### Instalar en un disco externo

Al instalar con `Xtraker-Setup.exe`, en «Carpeta de instalación» elige el disco externo (p. ej. `E:\Xtraker`),
o descomprime `Xtraker-Windows.zip` allí. Cuando Xtraker se ejecuta desde un disco que no es el del sistema,
guarda modelos, PyTorch, sesiones y caché en `XtrakerData` junto a la app, sin ocupar el disco principal.
En **Almacenamiento** (icono del disco) puedes ver el espacio usado, mover los datos a otro disco o crear el
icono del escritorio (el instalador ya lo crea). La versión aparece en la barra superior y en *Acerca de*;
el **manual de instrucciones** se abre con **F1** o con el botón «?».

> El `.exe` portable se descomprime temporalmente en el disco del sistema cada vez que se abre; para usar
> un disco externo sin tocar el principal, usa el instalador o el ZIP.

> macOS: la app no está firmada por Apple. Tras copiarla a *Aplicaciones* ejecuta una vez
> `xattr -cr /Applications/Xtraker.app`.

## Motor de separación (cascada multi-pasada)

| Etapa | Modelo | Resultado |
|---|---|---|
| 1 | **BS-RoFormer** (ep 317, SDR 12.97) + ensamble **Mel-Band RoFormer Kim FT** (preset Estudio) | Voz / instrumental |
| 1b | **Mel-Band RoFormer Karaoke** | Voz principal / coros |
| 2 | **HTDemucs FT** + **HTDemucs 6s** sobre el instrumental | Batería, bajo, guitarra, piano, otros |
| 2b | **MDX23C DrumSep** | Kick, snare, toms, hi-hats/platos |
| 3 | **Mel-Band RoFormer De-Reverb / De-Noise** (opcional) | Voz seca; lo eliminado queda en su propio stem |

Después de **cada** etapa se aplica una **reconciliación espectral** (`engine/xtraker_engine/reconcile.py`):
cada estimación se convierte en una máscara de Wiener suavizada que se aplica al STFT de la señal padre.
Así cada stem conserva la fase real de la mezcla y los stems suman exactamente la canción original, lo que
reduce el sangrado entre pistas y los artefactos "metálicos" de fase.

Presets: **Rápido** (HTDemucs FT) · **Equilibrado** (BS-RoFormer + HTDemucs) · **Estudio** (cascada completa).

## Motor de notas y síntesis

* **Transcripción**: WORLD Harvest (F0 cada 5 ms, resolución en cents) + segmentación con histéresis
  (el vibrato y los portamentos no parten la nota); **Basic Pitch** (Spotify, ONNX) para stems polifónicos;
  detección de golpes para batería.
* **Re-síntesis no destructiva**: solo se procesan las notas editadas; el resto queda bit a bit idéntico.
  Las notas de stems polifónicos se aíslan con una máscara armónica (peine) normalizada contra las demás
  notas que suenan a la vez.
* **Rubber Band R3** (vía Pedalboard) para cambio de tono variable que sigue la curva editada, con
  preservación de formantes, y time-stretch.
* **WORLD vocoder** para desplazar formantes (timbre) sin cambiar la afinación.
* **Pedalboard + SciPy** en 32-bit float: EQ paramétrico de 8 bandas, compresor, multibanda, de-esser,
  reverb, delay estéreo, saturación, filtro resonante, puerta de ruido, limitador.

## Editor

* Lienzo de notas a 60 FPS: cada nota es un bloque con su forma de onda real, su línea de entonación y su
  envolvente; rejilla musical (compás, beat, 1/8, 1/16, 1/32, tresillos), piano roll con escala iluminada,
  espectrograma opcional y carril de acordes en la regla.
* Herramientas: selección por marco y lazo, selección por rango de tono (arrastrando sobre el teclado),
  mismo tono / misma clase de tono, dividir (**S**) y unir (**J**) con crossfade, dibujar notas (**B**) con
  el timbre del stem, clonar (**Ctrl+D**), lápiz de afinación (**P**), curva de ganancia (**G**),
  borrador / sanador espectral (**E**, Alt = sanar, Shift = atenuar).
* Auto-Pitch con *Fuerza*, *Velocidad* y *Conservar vibrato*; profundidad de vibrato; formantes; duración;
  fades y nivelación de sílabas.
* Capas: mute, solo, volumen, paneo, color, bloqueo, grupos, sub-capas y congelado (Freeze).
* Inteligencia musical: BPM con tempo variable, tonalidad (Krumhansl), acordes, **Snap to Scale**.
* Generador de armonías (terceras, cuartas, quintas, sextas, octavas arriba/abajo, ajustadas a la escala).
* Cola por lotes, grabación directa a notas, deshacer ilimitado (**Ctrl+Z / Ctrl+Y**).
* Exportación: WAV 16/24/32-float, FLAC, MP3 320 kbps; stems con o sin efectos; MIDI multipista con
  pitch-bend de alta resolución; proyectos `.xtrk` autocontenidos.

## Desarrollo

```bash
# motor
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install torch -r engine/requirements.txt -r engine/requirements-dev.txt
pip install --no-deps basic-pitch==0.4.0
(cd engine && pytest -q)

# app
npm ci
npm test            # vitest
npm run dev         # Vite + Electron (usa .venv para el motor)
```

Estructura:

```
engine/     motor Python (separación, notas, síntesis, efectos, exportación, RPC JSON por stdio)
electron/   proceso principal + preload (IPC de baja latencia con el motor)
frontend/   React + TypeScript + Tailwind (editor)
shared/     vectores de referencia comunes a Python y TypeScript
scripts/    generación de íconos, utilidades
.github/    workflow de compilación y publicación
```

## Calidad: qué esperar

La separación usa los mejores modelos abiertos disponibles y la edición por notas sigue el mismo enfoque
que los editores espectrales comerciales, pero ningún sistema actual logra "cero sangrado" en todas las
canciones: las mezclas muy densas o con mucha reverb siempre dejan algo de residuo. El preset *Estudio*
y la limpieza de etapa 3 son la mejor opción cuando importa la calidad; en CPU son lentos
(minutos por canción), con GPU NVIDIA o Apple Silicon son varias veces más rápidos.

## Licencia

MIT. Los modelos de IA se descargan desde sus repositorios públicos y conservan sus propias licencias.
