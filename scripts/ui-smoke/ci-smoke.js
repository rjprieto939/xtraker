// Automated end-to-end test of the installed app (run through XTRAKER_AUTOMATION).
// Placeholders are replaced by scripts/ui-smoke/prepare.py.
(async () => {
  const SONG = __SONG__, RESULT = __RESULT__, SHOTS = __SHOTS__;
  const { useStore, actions, editing } = window.__xt;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const s = () => useStore.getState();
  const result = { ok: false, steps: [] };
  const step = (m) => {
    result.steps.push(`${new Date().toISOString()} ${m}`);
    void save().catch(() => {});
  };
  const save = () => window.xtraker.fs.write(RESULT, new TextEncoder().encode(JSON.stringify(result, null, 2)));
  const until = async (fn, ms, what) => {
    const t = Date.now();
    while (!fn()) {
      if (Date.now() - t > ms) throw new Error("timeout: " + what);
      await wait(500);
    }
  };
  try {
    step("app abierta");
    const withTimeout = (pr, ms, what) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout " + what)), ms))]);
    for (let i = 0; i < 20 && !result.engine; i++) {
      try {
        result.engine = await withTimeout(window.xtraker.engine.call("info"), 120000, "info");
      } catch (e) {
        step("motor aún no responde: " + String(e).slice(0, 400));
        await wait(3000);
      }
    }
    if (!result.engine) throw new Error("el motor no respondió");
    // the app downloads PyTorch + base models by itself on first start; wait for it
    const { useSetup } = window.__xt;
    await until(() => ["ready", "engine-error", "download-error"].includes(useSetup.getState().phase), 1800000, "preparación automática");
    if (useSetup.getState().phase !== "ready") throw new Error("preparación automática falló: " + useSetup.getState().error);
    step("preparación automática terminada");
    result.app = await window.xtraker.app.info();
    result.models = await window.xtraker.engine.call("models.list");
    step("motor listo " + JSON.stringify({ device: result.engine.device, data: result.app.dataDir, mode: result.app.dataMode }));
    await wait(1000);
    const shots = [SHOTS + "/1-inicio.png@0"];
    // open + separate with the preset shipped in the installer (no downloads)
    const preset = result.models.presets.filter((p) => p.ready).sort((a, b) => b.models.length - a.models.length)[0];
    if (!preset) throw new Error("no hay ningún preset listo tras la preparación");
    step("separando con " + preset.key);
    const t0 = Date.now();
    await actions.openAndSeparate(SONG, preset.key, {});
    const tick = setInterval(() => { const j = s().jobs.map((x) => `${x.label} ${Math.round(x.pct)}% ${x.message ?? ""}`).join(" | "); if (j) step(j); }, 20000);
    await until(() => s().project && s().project.layers.length && s().project.layers.every((l) => l.status !== "detecting") && s().project.analysis, 1500000, "separación");
    clearInterval(tick);
    result.separationSeconds = Math.round((Date.now() - t0) / 1000);
    result.layers = s().project.layers.map((l) => ({ id: l.id, notes: l.notes.length }));
    step("capas " + JSON.stringify(result.layers));
    const bass = s().project.layers.find((l) => l.id === "bass") || s().project.layers.find((l) => l.notes.length);
    s().set("activeLayerId", bass.id);
    s().select(bass.notes.slice(1, 3).map((n) => n.id));
    editing.transpose(2);
    s().setView({ pxPerSec: 140, scrollT: 0, topMidi: 70, pxPerSemi: 12 });
    await until(() => s().project.layers.find((l) => l.id === bass.id).renderedPath, 300000, "render de edición");
    step("edición renderizada");
    result.toasts = s().toasts.map((t) => t.kind + ": " + t.text);
    result.ok = result.layers.length >= 3 && result.layers.some((l) => l.notes > 0) && !result.toasts.some((t) => t.startsWith("error"));
    await save();
    s().set("position", 1.2);
    setTimeout(() => s().setDialog("help", "inicio"), 1500);
    return [...shots, SHOTS + "/2-editor.png@800", SHOTS + "/3-manual.png@1500"];
  } catch (e) {
    result.error = String(e && e.stack ? e.stack : e);
    result.toasts = s().toasts.map((t) => t.kind + ": " + t.text);
    await save();
    return [SHOTS + "/error.png@0"];
  }
})();
