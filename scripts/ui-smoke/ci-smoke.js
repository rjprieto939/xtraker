// Automated end-to-end test of the installed app (run through XTRAKER_AUTOMATION).
// Placeholders are replaced by scripts/ui-smoke/prepare.py.
(async () => {
  const SONG = __SONG__, RESULT = __RESULT__, SHOTS = __SHOTS__;
  window.XT_MAX_SECONDS = __MAXSEC__;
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
    const preset = result.models.presets.find((p) => p.key === "fast" && p.ready);
    if (!preset) throw new Error("el preset Rápido no está listo tras la preparación");
    step("separando con " + preset.key);
    const t0 = Date.now();
    const done = actions.openAndSeparate(SONG, preset.key, {});
    // the song must be open and playable right away, before separation finishes
    await until(() => s().project && s().project.layers.some((l) => l.id === "mix") && window.__xt.player().buffers.has("mix"), 60000, "apertura inmediata");
    result.openSeconds = Math.round((Date.now() - t0) / 1000);
    step(`canción abierta y reproducible en ${result.openSeconds} s`);
    const tick = setInterval(() => { const j = s().jobs.map((x) => `${x.label} ${Math.round(x.pct)}% ${x.message ?? ""}`).join(" | "); if (j) step(j); }, 20000);
    await done;
    await until(() => !s().jobs.some((j) => j.id === "sep") && !s().project.layers.some((l) => l.id === "mix") && s().project.layers.length && s().project.layers.every((l) => l.status !== "detecting") && s().project.analysis, 1500000, "separación");
    clearInterval(tick);
    result.separationSeconds = Math.round((Date.now() - t0) / 1000);
    if (window.XT_MAX_SECONDS && result.separationSeconds > window.XT_MAX_SECONDS) throw new Error(`demasiado lento: ${result.separationSeconds} s`);
    result.layers = s().project.layers.map((l) => ({ id: l.id, notes: l.notes.length }));
    step("capas " + JSON.stringify(result.layers));
    const bass = s().project.layers.find((l) => l.id === "bass") || s().project.layers.find((l) => l.notes.length);
    s().set("activeLayerId", bass.id);
    s().select(bass.notes.slice(1, 3).map((n) => n.id));
    editing.transpose(2);
    s().setView({ pxPerSec: 140, scrollT: 0, topMidi: 70, pxPerSemi: 12 });
    await until(() => s().project.layers.find((l) => l.id === bass.id).renderedPath, 300000, "render de edición");
    step("edición renderizada");
    // ---- the rest of the features, through the same code paths the buttons use
    const E = window.xtraker.engine;
    const p = s().project;
    const out = (n) => p.sessionDir + "/smoke-out/" + n;
    s().select(bass.notes.slice(0, 4).map((n) => n.id));
    editing.autoPitch(0.8, 0.6, true);
    editing.generateHarmony("third", false);
    const harm = s().project.layers.find((l) => l.parentId);
    if (!harm || !harm.notes.length) throw new Error("no se generó la armonía");
    await until(() => s().project.layers.find((l) => l.id === harm.id).renderedPath, 300000, "render de armonía");
    step("armonía generada y renderizada (" + harm.notes.length + " notas)");
    const before = s().dirtyLayers[bass.id] ?? 0;
    s().updateLayer(bass.id, { erase: [{ id: "e1", t0: 1.0, t1: 1.2, f0: 0, f1: 22050, mode: "heal", amount: 80 }] });
    await until(() => (s().dirtyLayers[bass.id] ?? 0) > before && s().project.layers.find((l) => l.id === bass.id).status === "idle" && s().project.layers.find((l) => l.id === bass.id).renderedPath?.includes(`_${s().dirtyLayers[bass.id]}.wav`), 300000, "borrador espectral");
    step("borrador espectral aplicado");
    s().updateLayer(bass.id, { fx: [{ id: "fx1", type: "compressor", enabled: true, params: { threshold: -18, ratio: 3 } }, { id: "fx2", type: "reverb", enabled: true, params: { wet: 0.2 } }] });
    const layers = actions.mixerPayload(s().project.layers);
    const checks = {};
    checks.wav = (await E.call("export.mix", { layers, out: out("mezcla.wav"), format: "wav24", masterFx: [{ type: "limiter", enabled: true, params: {} }] })).path;
    checks.mp3 = (await E.call("export.mix", { layers, out: out("mezcla.mp3"), format: "mp3" })).path;
    checks.stems = (await E.call("export.stems", { layers, outDir: out("stems"), format: "flac", withFx: true })).paths.length;
    const tracks = s().project.layers.filter((l) => l.notes.length).map((l) => ({ id: l.id, name: l.name, kind: l.kind, notes: l.notes }));
    checks.midi = (await E.call("export.midi", { tracks, out: out("notas.mid"), bpm: s().project.analysis.tempo.bpm })).path;
    const saved = (await E.call("project.save", { state: s().project, out: out("proyecto.xtrk") })).path;
    const loaded = await E.call("project.load", { path: saved, workDir: p.sessionDir + "/smoke-reopen" });
    checks.reopenedLayers = loaded.layers.length;
    if (loaded.layers.length !== s().project.layers.length) throw new Error("el proyecto reabierto no tiene las mismas capas");
    const diag = await E.call("diagnose");
    checks.diagnose = diag.checks.map((c) => (c.ok ? "OK " : "ERROR ") + c.name).join(", ");
    if (diag.checks.some((c) => !c.ok && c.name !== "Modelos de IA")) throw new Error("diagnóstico con errores: " + JSON.stringify(diag.checks));
    result.features = checks;
    step("exportar/guardar/abrir/diagnóstico OK " + JSON.stringify(checks));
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
