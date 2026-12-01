// Runs inside the renderer (XTRAKER_AUTOMATION). Returns "file@delayMs" screenshots for main to capture.
(async () => {
  const { useStore, actions, editing } = window.__xt;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 900000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error("timeout"); await wait(300); } };
  await wait(2500);
  await actions.openAndSeparate(window.XT_SONG || "/tmp/xtdata/song.wav", "fast", {});
  const s = () => useStore.getState();
  await until(() => s().project && s().project.layers.every((l) => l.status !== "detecting") && s().project.analysis);
  const bass = s().project.layers.find((l) => l.id === "bass");
  s().set("activeLayerId", "bass");
  s().select(bass.notes.slice(2, 4).map((n) => n.id));
  editing.transpose(2);
  editing.autoPitch(0.8, 0.6, true);
  s().setView({ pxPerSec: 150, scrollT: 0, topMidi: 66, pxPerSemi: 13 });
  s().set("position", 1.3);
  await until(() => s().project.layers.find((l) => l.id === "bass").renderedPath, 120000);
  return ["/tmp/shot-editor.png@500"];
})();
