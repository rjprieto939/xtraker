import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { DATA_MODE_LABEL, useAppInfo } from "../lib/appInfo";
import { useStore } from "../store/project";
import Logo from "./Logo";

/** In-app user manual (F1). Plain language, one topic per section. */

const K = ({ children }: { children: React.ReactNode }) => (
  <kbd className="rounded border border-line bg-bg px-1.5 py-0.5 font-mono text-[11px] text-text">{children}</kbd>
);
const H = ({ children }: { children: React.ReactNode }) => <h3 className="mt-5 mb-2 text-[13px] font-semibold text-text">{children}</h3>;
const P = ({ children }: { children: React.ReactNode }) => <p className="mb-2 leading-relaxed">{children}</p>;
const Steps = ({ items }: { items: React.ReactNode[] }) => (
  <ol className="mb-3 list-decimal space-y-1.5 pl-5">{items.map((it, i) => <li key={i} className="leading-relaxed">{it}</li>)}</ol>
);
const List = ({ items }: { items: React.ReactNode[] }) => (
  <ul className="mb-3 list-disc space-y-1.5 pl-5">{items.map((it, i) => <li key={i} className="leading-relaxed">{it}</li>)}</ul>
);
const Tip = ({ children }: { children: React.ReactNode }) => (
  <div className="my-3 rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 text-[12px] text-[#BDEFFC]">💡 {children}</div>
);

interface Section {
  id: string;
  title: string;
  body: () => React.ReactNode;
}

const SECTIONS: Section[] = [
  {
    id: "inicio",
    title: "1. Primeros pasos",
    body: () => (
      <>
        <P>Xtraker separa una canción en sus instrumentos (stems) y convierte cada uno en notas que puedes editar una por una: afinación, duración, volumen y timbre. Todo ocurre en tu computadora; no se sube nada a internet.</P>
        <H>La primera vez</H>
        <Steps
          items={[
            <>Abre Xtraker con el icono del escritorio.</>,
            <>Pulsa <b>Abrir canción</b> y elige un archivo de audio (WAV, MP3, FLAC, AIFF, OGG o M4A).</>,
            <>Elige una calidad (ver sección 2) y pulsa <b>Separar</b>.</>,
            <>La primera vez Xtraker descarga solo, sin que hagas nada, el motor de IA y el modelo básico (~200 MB). Después descarga en segundo plano los modelos de calidad Equilibrado (~340 MB) mientras ya puedes trabajar. Luego funciona sin internet.</>,
          ]}
        />
        <Tip>Si tienes una tarjeta gráfica NVIDIA puedes activar la aceleración CUDA en el gestor de modelos (icono del cubo). En Mac con chip Apple la aceleración Metal ya viene activada.</Tip>
        <H>Instalar y usar en un disco externo</H>
        <Steps
          items={[
            <>Al instalar con <b>Xtraker-Setup.exe</b>, en la pantalla «Carpeta de instalación» elige tu disco externo, por ejemplo <span className="font-mono">E:\Xtraker</span>.</>,
            <>O bien descomprime <b>Xtraker-Windows.zip</b> en el disco externo y abre <span className="font-mono">Xtraker.exe</span> (no necesita instalación).</>,
            <>Cuando Xtraker se abre desde un disco externo guarda modelos, motor y sesiones en la carpeta <span className="font-mono">XtrakerData</span> junto a la app. El disco principal queda libre.</>,
          ]}
        />
        <P>Puedes ver o cambiar esta ubicación en <b>Almacenamiento</b> (icono del disco en la barra superior). Ver sección 14.</P>
      </>
    ),
  },
  {
    id: "separar",
    title: "2. Abrir y separar una canción",
    body: () => (
      <>
        <P>Al separar, Xtraker crea una capa por instrumento. Hay tres niveles de calidad:</P>
        <List
          items={[
            <><b>Rápido</b> (recomendado sin tarjeta gráfica): voz, batería, bajo, guitarra, piano y otros. Alrededor de 1 minuto por canción.</>,
            <><b>Equilibrado</b>: voz, batería y bajo más limpios. Unas 5–6 veces más lento que Rápido.</>,
            <><b>Estudio</b>: la máxima calidad (voz principal y coros, batería por piezas). Solo recomendable con tarjeta gráfica NVIDIA o Mac con chip Apple; sin ella puede tardar horas. La primera vez descarga ~2 GB de modelos extra.</>,
          ]}
        />
        <H>Limpieza de voz (opcional)</H>
        <List
          items={[
            <><b>De-reverb</b> quita la reverberación de la voz.</>,
            <><b>De-noise</b> quita el ruido de fondo de la voz.</>,
          ]}
        />
        <P>Lo que se quita no se pierde: queda en su propia capa por si lo necesitas.</P>
        <Tip>La canción se abre al instante y puedes escucharla mientras se separa. Arriba del editor verás el porcentaje y el tiempo que falta; puedes cancelar cuando quieras. La ventana de separación te muestra cuánto tardará cada calidad en tu equipo.</Tip>
      </>
    ),
  },
  {
    id: "pantalla",
    title: "3. La pantalla",
    body: () => (
      <>
        <List
          items={[
            <><b>Barra superior</b>: abrir, guardar, exportar, herramientas, deshacer, reproducir, BPM, tonalidad y rejilla.</>,
            <><b>Izquierda – Capas</b>: un instrumento por fila, con mute, solo, volumen, paneo y efectos.</>,
            <><b>Centro – Editor</b>: cada nota es una figura con su forma de onda; la línea blanca es su afinación. Arriba está la regla con compases y los acordes detectados.</>,
            <><b>Teclado vertical</b>: indica qué nota es cada altura. Con «Snap to Scale» se iluminan las notas de la escala.</>,
            <><b>Derecha – Inspector</b>: los controles de las notas seleccionadas.</>,
            <><b>Barra inferior</b>: estado del motor, versión y tareas en curso.</>,
          ]}
        />
        <P>La capa activa (con borde azul) se ve más brillante y es donde se dibujan notas nuevas.</P>
      </>
    ),
  },
  {
    id: "navegar",
    title: "4. Reproducir y moverse",
    body: () => (
      <>
        <List
          items={[
            <><K>Espacio</K> reproduce o pausa.</>,
            <>Clic en la <b>regla</b> o en un espacio vacío del editor mueve el cursor de reproducción.</>,
            <><K>Shift</K> + arrastrar en la regla crea un <b>bucle</b>; doble clic en la regla lo quita.</>,
            <><K>Ctrl</K> + rueda del ratón: zoom horizontal (tiempo). <K>Alt</K> + rueda: zoom vertical (tono).</>,
            <>Rueda: desplaza arriba/abajo. <K>Shift</K> + rueda: desplaza en el tiempo.</>,
            <><K>F</K> ajusta la vista a las notas seleccionadas (o a toda la canción).</>,
            <>Clic sobre una nota la reproduce sola, para escucharla.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "herramientas",
    title: "5. Herramientas de edición",
    body: () => (
      <>
        <P>Elige una herramienta en la barra superior o con su tecla:</P>
        <table className="mb-3 w-full text-left text-[12px]">
          <tbody>
            {[
              ["V", "Seleccionar", "Clic en una nota para seleccionarla; arrastra para moverla de tono (vertical) o de tiempo (horizontal). Arrastra en vacío para seleccionar con un marco. Arrastra el borde derecho de una nota para alargarla."],
              ["L", "Lazo", "Dibuja una forma libre alrededor de las notas que quieras seleccionar."],
              ["C", "Dividir", "Clic sobre una nota para cortarla en ese punto exacto."],
              ["B", "Dibujar nota", "Arrastra en un espacio vacío para crear una nota nueva con el sonido de la capa activa."],
              ["P", "Lápiz de afinación", "Arrastra sobre una nota para redibujar su curva de tono (vibratos, deslizamientos)."],
              ["G", "Curva de volumen", "Arrastra arriba/abajo sobre una nota para subir o bajar su volumen en partes."],
              ["E", "Borrador espectral", "Dibuja un rectángulo sobre un ruido, clic o respiración para borrarlo."],
            ].map(([k, n, d]) => (
              <tr key={k} className="border-b border-line align-top">
                <td className="py-1.5 pr-2"><K>{k}</K></td>
                <td className="py-1.5 pr-3 font-semibold whitespace-nowrap text-text">{n}</td>
                <td className="py-1.5">{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <H>Selección rápida</H>
        <List
          items={[
            <><K>Shift</K> + clic añade notas; <K>Ctrl</K> + clic quita o añade una.</>,
            <><K>Ctrl</K> + <K>A</K> selecciona todas las notas de la capa activa.</>,
            <>Arrastra sobre el <b>teclado vertical</b> para seleccionar todas las notas en ese rango de tonos.</>,
            <>En el Inspector, <b>Mismo tono</b> selecciona todas las notas iguales (por ejemplo, todos los Do4); <b>Misma clase</b>, todos los Do de cualquier octava.</>,
          ]}
        />
        <H>Dividir y unir</H>
        <P><K>S</K> corta las notas seleccionadas justo donde está el cursor de reproducción. <K>J</K> une las notas seleccionadas en una sola. Los cortes y uniones se suavizan solos, sin clics.</P>
        <P><K>Supr</K> silencia las notas seleccionadas. Con <K>Ctrl</K> + <K>Z</K> deshaces cualquier cambio, sin límite; <K>Ctrl</K> + <K>Y</K> rehace.</P>
      </>
    ),
  },
  {
    id: "afinacion",
    title: "6. Afinación, vibrato y timbre",
    body: () => (
      <>
        <H>Corregir la afinación automáticamente (Auto-Pitch)</H>
        <Steps
          items={[
            <>Selecciona las notas (o toda la frase).</>,
            <>En el Inspector ajusta <b>Fuerza</b> (cuánto se corrige) y <b>Velocidad</b> (qué tan rápido llega a la nota; muy rápido suena robótico).</>,
            <>Deja marcado <b>Conservar vibrato</b> para que suene natural.</>,
            <>Pulsa <b>Corregir afinación</b>. <b>Quitar</b> deshace la corrección.</>,
          ]}
        />
        <Tip>Con la rejilla de tono en «Snap to Scale», las notas se corrigen hacia la escala de la canción (la tonalidad aparece arriba).</Tip>
        <H>Mover notas de tono</H>
        <List
          items={[
            <>Flechas <K>↑</K> <K>↓</K>: un semitono (o un grado de la escala con «Snap to Scale»). Con <K>Shift</K>: una octava.</>,
            <>El deslizador <b>Fino</b> ajusta en cents (centésimas de semitono).</>,
            <>Mantén <K>Ctrl</K> al arrastrar una nota para moverla libremente, sin ajustarse.</>,
          ]}
        />
        <H>Vibrato, formantes y duración</H>
        <List
          items={[
            <><b>Vibr.</b>: 0 % elimina el vibrato, 100 % lo deja igual, más de 100 % lo exagera.</>,
            <><b>Form.</b>: cambia el carácter de la voz (más grave/oscura o más aguda/infantil) sin cambiar la nota.</>,
            <><b>Durac.</b>: alarga o acorta la nota sin cambiar su tono.</>,
          ]}
        />
        <P>La línea punteada muestra la afinación original para que compares.</P>
      </>
    ),
  },
  {
    id: "volumen",
    title: "7. Volumen y tiempo",
    body: () => (
      <>
        <List
          items={[
            <><b>Gan.</b>: sube o baja el volumen de las notas seleccionadas.</>,
            <><b>Fade-in / Fade-out</b>: entrada o salida suave.</>,
            <><b>Nivelar</b>: iguala el volumen de varias sílabas o notas.</>,
            <>Herramienta <K>G</K>: dibuja una curva de volumen dentro de una nota.</>,
            <>Flechas <K>←</K> <K>→</K> mueven las notas 10 ms en el tiempo (con <K>Shift</K>, 100 ms). Al arrastrar, se ajustan a la rejilla elegida arriba (1/16, tresillos…).</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "capas",
    title: "8. Capas (stems)",
    body: () => (
      <>
        <List
          items={[
            <><b>M</b> silencia la capa; <b>S</b> la deja sonando sola.</>,
            <>Clic en el punto de color para cambiar el color. Clic en el nombre para renombrarla.</>,
            <>Ojo: mostrar/ocultar. Candado: bloquea la edición para no tocarla por error.</>,
            <>Copo de nieve (<b>Congelar</b>): aplica los efectos de la capa una sola vez para ahorrar procesador.</>,
            <>Deslizadores (al seleccionar la capa): <b>Vol</b> y <b>Pan</b> (izquierda/derecha). Doble clic los devuelve al centro.</>,
            <><b>Grupo</b>: escribe el mismo nombre en varias capas para silenciarlas o dejarlas solas juntas.</>,
            <>Icono de capas (arriba del panel): crea una <b>sub-capa</b> con las notas seleccionadas para tratarlas por separado.</>,
            <>Flecha circular: vuelve a detectar las notas de la capa.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "efectos",
    title: "9. Efectos",
    body: () => (
      <>
        <P>Pulsa el icono de deslizadores en una capa (o en <b>Master</b>, abajo a la izquierda) y elige <b>Añadir efecto</b>:</P>
        <List
          items={[
            "EQ paramétrico de 8 bandas, filtro resonante",
            "Compresor, compresor multibanda, limitador, puerta de ruido",
            "De-Esser (suaviza las «s» fuertes)",
            "Reverb, delay estéreo, saturación analógica, ganancia",
          ]}
        />
        <P>El botón de encendido activa o desactiva cada efecto; las flechas cambian el orden. Lo que oyes mientras editas es una vista previa en tiempo real; al exportar se usa el procesado de máxima calidad.</P>
      </>
    ),
  },
  {
    id: "armonias",
    title: "10. Armonías y clones",
    body: () => (
      <>
        <Steps
          items={[
            <>Selecciona una frase de la voz.</>,
            <>En el Inspector, en <b>Armonías y clones</b>, elige el intervalo (terceras, quintas…).</>,
            <>Pulsa <b>↑</b> para una armonía encima o <b>↓</b> para una debajo.</>,
          ]}
        />
        <P>Xtraker crea una capa nueva «Armonía» con las notas ajustadas a la tonalidad de la canción. Puedes editarlas como cualquier otra nota.</P>
        <P><K>Ctrl</K> + <K>D</K> (<b>Clonar notas</b>) duplica las notas seleccionadas para moverlas a otro tono o momento.</P>
      </>
    ),
  },
  {
    id: "limpieza",
    title: "11. Limpieza espectral",
    body: () => (
      <>
        <P>Sirve para quitar respiraciones, clics, ruidos o restos de otros instrumentos.</P>
        <Steps
          items={[
            <>Selecciona la capa que quieres limpiar.</>,
            <>Opcional: activa el <b>espectrograma</b> (icono de medidor, arriba a la derecha) para ver el ruido.</>,
            <>Elige el borrador <K>E</K> y dibuja un rectángulo sobre el ruido.</>,
          ]}
        />
        <List
          items={[
            <>Normal: <b>borra</b> todo dentro del rectángulo.</>,
            <>Con <K>Alt</K>: <b>sana</b> — rellena la zona con el sonido de alrededor (lo mejor para clics).</>,
            <>Con <K>Shift</K>: <b>atenúa</b> 12 dB en vez de borrar.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "grabar",
    title: "12. Grabar voz o instrumento",
    body: () => (
      <Steps
        items={[
          <>Pulsa el micrófono en la barra superior.</>,
          <>Elige la entrada de audio y si es voz/instrumento de una nota (monofónico) o piano/guitarra (polifónico).</>,
          <>Pulsa <b>Grabar</b> y luego <b>Detener</b>. La grabación aparece como una capa nueva ya convertida en notas editables.</>,
        ]}
      />
    ),
  },
  {
    id: "lotes",
    title: "13. Procesar muchas canciones",
    body: () => (
      <Steps
        items={[
          <>Abre <b>Cola por lotes</b> (icono de lista).</>,
          <>Añade archivos o una carpeta completa y elige la calidad.</>,
          <>Elige la carpeta de salida y pulsa <b>Iniciar</b>. Cada canción se guarda en su propia carpeta con sus stems. Puedes cerrar la ventana de la cola; sigue trabajando.</>,
        ]}
      />
    ),
  },
  {
    id: "almacenamiento",
    title: "14. Almacenamiento y disco externo",
    body: () => (
      <>
        <P>Abre <b>Almacenamiento</b> (icono del disco en la barra superior). Ahí verás dónde están los datos y cuánto ocupan.</P>
        <List
          items={[
            <><b>Mover datos a otro disco</b>: copia modelos, motor y sesiones a la carpeta que elijas (por ejemplo en un disco externo), libera el espacio anterior y reinicia Xtraker.</>,
            <><b>Borrar sesiones temporales</b>: libera el espacio de stems y renders de trabajos anteriores. Tus proyectos .xtrk guardados no se tocan.</>,
            <><b>Crear icono en el escritorio</b>: útil si usas la versión ZIP o portátil.</>,
          ]}
        />
        <Tip>Si el disco externo no está conectado, Xtraker no podrá encontrar sus modelos. Conéctalo antes de abrir la app.</Tip>
      </>
    ),
  },
  {
    id: "exportar",
    title: "15. Guardar y exportar",
    body: () => (
      <>
        <List
          items={[
            <><K>Ctrl</K> + <K>S</K> guarda el proyecto como archivo <b>.xtrk</b> (incluye el audio y todas tus ediciones).</>,
            <><b>Exportar</b> (icono de compartir): mezcla final en WAV 16/24/32 bits, FLAC o MP3 320 kbps.</>,
            <><b>Stems</b>: un archivo por capa, con o sin efectos.</>,
            <><b>MIDI</b>: todas las notas en pistas MIDI, con las curvas de afinación como pitch-bend.</>,
          ]}
        />
      </>
    ),
  },
  {
    id: "atajos",
    title: "16. Atajos de teclado",
    body: () => (
      <table className="w-full text-left text-[12px]">
        <tbody>
          {[
            ["Espacio", "Reproducir / pausa"],
            ["Inicio", "Volver al principio"],
            ["V L C B P G E", "Herramientas: seleccionar, lazo, dividir, dibujar, lápiz de tono, volumen, borrador"],
            ["S / J", "Dividir en el cursor / unir"],
            ["↑ ↓ (Shift)", "Semitono (octava)"],
            ["← → (Shift)", "Mover 10 ms (100 ms)"],
            ["Supr", "Silenciar notas seleccionadas"],
            ["Esc", "Quitar selección"],
            ["F", "Ajustar la vista"],
            ["Ctrl+A", "Seleccionar todo en la capa"],
            ["Ctrl+D", "Clonar notas"],
            ["Ctrl+Z / Ctrl+Y", "Deshacer / rehacer"],
            ["Ctrl+S", "Guardar proyecto"],
            ["F1", "Abrir este manual"],
          ].map(([k, d]) => (
            <tr key={k} className="border-b border-line">
              <td className="py-1.5 pr-4 font-mono whitespace-nowrap text-text">{k}</td>
              <td className="py-1.5">{d}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ),
  },
  {
    id: "problemas",
    title: "17. Problemas comunes",
    body: () => (
      <List
        items={[
          <><b>Algo no funciona</b>: pulsa el botón de <b>Diagnóstico</b> (estetoscopio, arriba a la derecha). Comprueba cada parte y explica el problema; con «Copiar informe» puedes enviarlo para pedir ayuda.</>,
          <><b>«Motor desconectado»</b> (punto rojo abajo): cierra y vuelve a abrir Xtraker. Si sigue, revisa que el antivirus no bloquee <span className="font-mono">xtraker-engine.exe</span>.</>,
          <><b>Windows muestra «Windows protegió su PC»</b>: pulsa «Más información» → «Ejecutar de todas formas». La app es libre pero no está firmada comercialmente.</>,
          <><b>Mac dice que la app está dañada</b>: abre Terminal y ejecuta <span className="font-mono">xattr -cr /Applications/Xtraker.app</span> una vez.</>,
          <><b>La separación es lenta</b>: usa «Rápido» o «Equilibrado», o una computadora con tarjeta NVIDIA.</>,
          <><b>No hay espacio en el disco</b>: Almacenamiento → «Borrar sesiones temporales» o «Mover datos a otro disco».</>,
          <><b>Una nota suena rara después de editarla</b>: selecciónala y pulsa <b>Restablecer</b> en el Inspector.</>,
        ]}
      />
    ),
  },
];

export default function Manual() {
  const open = useStore((s) => s.dialogs.help);
  const setDialog = useStore((s) => s.setDialog);
  const [active, setActive] = useState("inicio");
  useEffect(() => {
    if (typeof open === "string") setActive(open);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && setDialog("help", false);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, setDialog]);
  if (!open) return null;
  const sec = active === "acerca" ? null : SECTIONS.find((s) => s.id === active) ?? SECTIONS[0];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onPointerDown={() => setDialog("help", false)}>
      <div
        role="dialog"
        aria-label="Manual de Xtraker"
        className="flex h-[84vh] w-[980px] max-w-[94vw] overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <nav className="w-[250px] shrink-0 overflow-y-auto border-r border-line bg-bg/40 p-2">
          <div className="flex items-center gap-2 px-2 py-2">
            <Logo size={22} />
            <div className="text-[13px] font-bold">Manual de Xtraker</div>
          </div>
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              onClick={() => setActive(s.id)}
              className={`block w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${active === s.id ? "bg-accent/15 text-accent" : "text-muted hover:bg-panel2 hover:text-text"}`}
            >
              {s.title}
            </button>
          ))}
          <button
            onClick={() => setActive("acerca")}
            className={`mt-2 block w-full rounded-md px-2.5 py-1.5 text-left text-[12px] ${active === "acerca" ? "bg-accent/15 text-accent" : "text-muted hover:bg-panel2 hover:text-text"}`}
          >
            Acerca de Xtraker
          </button>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <div className="text-[15px] font-semibold">{sec ? sec.title : "Acerca de Xtraker"}</div>
            <button className="btn-ghost" onClick={() => setDialog("help", false)} aria-label="Cerrar">
              <X size={16} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-4 text-[13px] text-[#C9CDD8]">{sec ? sec.body() : <About />}</div>
          <div className="flex justify-between border-t border-line px-5 py-2.5">
            <PrevNext active={active} setActive={setActive} />
          </div>
        </div>
      </div>
    </div>
  );
}

function PrevNext({ active, setActive }: { active: string; setActive: (s: string) => void }) {
  const ids = [...SECTIONS.map((s) => s.id), "acerca"];
  const i = ids.indexOf(active);
  return (
    <>
      <button className="btn" disabled={i <= 0} onClick={() => setActive(ids[i - 1])}>← Anterior</button>
      <button className="btn" disabled={i >= ids.length - 1} onClick={() => setActive(ids[i + 1])}>Siguiente →</button>
    </>
  );
}

function About() {
  const info = useAppInfo();
  const [engine, setEngine] = useState<{ version: string; device: string; name: string } | null>(null);
  useEffect(() => {
    api.engine.call("info").then(setEngine).catch(() => {});
  }, []);
  const rows: [string, string][] = [
    ["Versión de la app", info ? `v${info.version}` : "…"],
    ["Motor de audio", engine ? `v${engine.version} · ${engine.device.toUpperCase()} · ${engine.name}` : "…"],
    ["Sistema", info ? `${info.platform} ${info.arch} · ${info.cpus} núcleos · Electron ${info.electron}` : "…"],
    ["Carpeta de la app", info?.appDir ?? "…"],
    ["Carpeta de datos", info ? `${info.dataDir} (${DATA_MODE_LABEL[info.dataMode]})` : "…"],
  ];
  return (
    <div>
      <div className="mb-5 flex items-center gap-4">
        <Logo size={64} />
        <div>
          <div className="text-[22px] font-bold text-text">Xtraker {info ? `v${info.version}` : ""}</div>
          <div className="text-muted">Separación de stems con IA y edición espectral por notas · 100% local y gratuita</div>
        </div>
      </div>
      <table className="w-full text-left text-[12px]">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-line align-top">
              <td className="w-44 py-1.5 pr-4 text-muted">{k}</td>
              <td className="py-1.5 font-mono break-all text-text">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <P>
        <span className="mt-4 block text-[12px] text-muted">
          Modelos de IA de código abierto: BS-RoFormer, Mel-Band RoFormer, HTDemucs, MDX23C DrumSep, Basic Pitch (Spotify). Procesado de audio: Rubber Band,
          WORLD, Pedalboard (Spotify). Licencia MIT.
        </span>
      </P>
    </div>
  );
}
