import { useEffect } from "react";
import { player } from "./audio/player";
import * as actions from "./lib/actions";
import { startRenderScheduler } from "./lib/actions";
import * as editing from "./components/editing";
import { useStore } from "./store/project";
import { SeparationBanner, StatusBar, Toasts, Welcome } from "./components/Chrome";
import { BatchDialog, ExportDialog, ModelManager, RecordDialog, SeparateDialog } from "./components/Dialogs";
import FxRackDialog from "./components/FxRack";
import Inspector from "./components/Inspector";
import Manual from "./components/Manual";
import Diagnostics from "./components/Diagnostics";
import { runAutoSetup, useSetup } from "./lib/setup";
import StorageDialog from "./components/StorageDialog";
import LayersPanel from "./components/LayersPanel";
import NoteCanvas from "./components/NoteCanvas";
import PianoKeys from "./components/PianoKeys";
import Ruler from "./components/Ruler";
import TopBar from "./components/TopBar";
import { useShortcuts } from "./components/useShortcuts";

// handle for automation / debugging from the devtools console
(window as any).__xt = { useStore, player, actions, editing, useSetup };

export default function App() {
  const hasProject = useStore((s) => !!s.project);
  useShortcuts();

  useEffect(() => {
    const stop = startRenderScheduler();
    void runAutoSetup();
    // keep the Web Audio mixer in sync with layer state
    const unsub = useStore.subscribe((s, prev) => {
      if (s.project && (s.project.layers !== prev.project?.layers || s.project.masterFx !== prev.project?.masterFx || s.project.masterVolume !== prev.project?.masterVolume)) {
        player().applyMixer(s.project.layers, s.project.masterFx, s.project.masterVolume);
      }
      if (s.loop !== prev.loop) player().loop = s.loop;
    });
    player().onEnded = () => useStore.setState({ playing: false, position: 0 });
    // fit the song in view when a project opens
    const unsubFit = useStore.subscribe((s, prev) => {
      if (s.project && s.project !== prev.project && prev.project?.sessionDir !== s.project.sessionDir) {
        const w = window.innerWidth - 640;
        const voc = s.project.layers.flatMap((l) => l.notes);
        const top = voc.length ? Math.min(108, Math.max(...voc.map((n) => n.pitch)) + 4) : 84;
        s.setView({ pxPerSec: Math.max(20, Math.min(160, w / Math.max(1, s.project.duration / 3))), scrollT: 0, topMidi: top });
      }
    });
    return () => {
      stop();
      unsub();
      unsubFit();
    };
  }, []);

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      {hasProject ? (
        <div className="flex min-h-0 flex-1">
          <aside className="w-[270px] shrink-0 border-r border-line bg-panel">
            <LayersPanel />
          </aside>
          <main className="flex min-w-0 flex-1 flex-col">
            <SeparationBanner />
            <div className="flex h-12 shrink-0 border-b border-line">
              <div className="w-14 shrink-0 border-r border-line bg-panel" />
              <div className="min-w-0 flex-1">
                <Ruler />
              </div>
            </div>
            <div className="flex min-h-0 flex-1">
              <div className="w-14 shrink-0 border-r border-line">
                <PianoKeys />
              </div>
              <div className="min-w-0 flex-1">
                <NoteCanvas />
              </div>
            </div>
          </main>
          <aside className="w-[290px] shrink-0 border-l border-line bg-panel">
            <Inspector />
          </aside>
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <Welcome />
        </div>
      )}
      <StatusBar />
      <ModelManager />
      <SeparateDialog />
      <ExportDialog />
      <BatchDialog />
      <RecordDialog />
      <FxRackDialog />
      <StorageDialog />
      <Manual />
      <Diagnostics />
      <Toasts />
    </div>
  );
}
