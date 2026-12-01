/**
 * Supervises the Python engine process and speaks its JSON-lines RPC protocol.
 * Low latency: one persistent process, stdin/stdout pipes, no HTTP stack, no polling.
 */
import { ChildProcessWithoutNullStreams, spawn } from "child_process";
import { EventEmitter } from "events";
import fs from "fs";
import path from "path";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; method: string };

export class EngineClient extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, Pending>();
  private buffer = "";
  private nextId = 1;
  private readyPromise: Promise<void> | null = null;
  private stderrTail: string[] = [];

  logFile: string | null = null;
  lastError: string | null = null;

  constructor(private resourcesPath: string, private appRoot: string, private isPackaged: boolean) {
    super();
  }

  private log(text: string) {
    if (!this.logFile) return;
    try {
      fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
      if (fs.existsSync(this.logFile) && fs.statSync(this.logFile).size > 5_000_000) fs.renameSync(this.logFile, this.logFile + ".old");
      fs.appendFileSync(this.logFile, text);
    } catch {
      /* logging must never break the app */
    }
  }

  enginePath(): string {
    return this.command().cmd;
  }

  private command(): { cmd: string; args: string[]; cwd: string } {
    if (this.isPackaged) {
      const exe = process.platform === "win32" ? "xtraker-engine.exe" : "xtraker-engine";
      const dir = path.join(this.resourcesPath, "engine");
      return { cmd: path.join(dir, exe), args: [], cwd: dir };
    }
    const local = path.join(this.appRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    const py = process.env.XTRAKER_PYTHON || (fs.existsSync(local) ? local : process.platform === "win32" ? "python" : "python3");
    return { cmd: py, args: ["-m", "xtraker_engine"], cwd: path.join(this.appRoot, "engine") };
  }

  start(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise((resolve, reject) => {
      const { cmd, args, cwd } = this.command();
      this.log(`\n===== ${new Date().toISOString()} iniciando motor: ${cmd}\n`);
      if (this.isPackaged && !fs.existsSync(cmd)) {
        this.lastError =
          `No se encuentra el motor de audio:\n${cmd}\n\nNormalmente es el antivirus (Windows Defender u otro) que lo puso en cuarentena. ` +
          "Restaura el archivo desde el historial de protección del antivirus, añade la carpeta de Xtraker a sus exclusiones y vuelve a instalar.";
        this.log(this.lastError + "\n");
        this.readyPromise = null;
        reject(new Error(this.lastError));
        return;
      }
      this.proc = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" } });
      const timer = setTimeout(() => {
        // give up on this process so the next call starts a fresh one
        this.readyPromise = null;
        try {
          this.proc?.kill();
        } catch {
          /* ignore */
        }
        reject(new Error("El motor no respondió a tiempo.\n" + this.stderrTail.slice(-30).join("")));
      }, 180_000);
      this.proc.stdout.setEncoding("utf8");
      this.proc.stdout.on("data", (chunk: string) => {
        this.buffer += chunk;
        let nl: number;
        while ((nl = this.buffer.indexOf("\n")) >= 0) {
          const line = this.buffer.slice(0, nl).trim();
          this.buffer = this.buffer.slice(nl + 1);
          if (!line) continue;
          let msg: any;
          try {
            msg = JSON.parse(line);
          } catch {
            continue;
          }
          if (msg.event === "ready") {
            clearTimeout(timer);
            resolve();
            this.emit("ready", msg.data);
          } else if (msg.event) {
            this.emit("event", msg);
          } else if (typeof msg.id === "number") {
            const p = this.pending.get(msg.id);
            if (!p) continue;
            this.pending.delete(msg.id);
            if (msg.error) {
              const err = new Error(msg.error.message);
              (err as any).trace = msg.error.trace;
              p.reject(err);
            } else p.resolve(msg.result);
          }
        }
      });
      this.proc.stderr.setEncoding("utf8");
      this.proc.stderr.on("data", (d: string) => {
        this.stderrTail.push(d);
        if (this.stderrTail.length > 200) this.stderrTail.shift();
        this.log(d);
        this.emit("log", d);
      });
      this.proc.on("error", (e) => {
        clearTimeout(timer);
        this.lastError =
          `No se pudo iniciar el motor de audio (${e.message}).\n` +
          "Si tienes antivirus, añade la carpeta de Xtraker a sus exclusiones y reinicia la app.";
        this.log(this.lastError + "\n");
        this.readyPromise = null;
        reject(new Error(this.lastError));
      });
      this.proc.on("exit", (code) => {
        clearTimeout(timer);
        const err = new Error(`El motor se cerró inesperadamente (código ${code}).\n${this.stderrTail.slice(-20).join("")}`);
        this.lastError = err.message;
        this.log(`motor terminó con código ${code}\n`);
        for (const p of this.pending.values()) p.reject(err);
        this.pending.clear();
        this.proc = null;
        this.readyPromise = null;
        this.emit("exit", code);
        reject(err);
      });
    });
    return this.readyPromise;
  }

  async call(method: string, params: unknown = {}, id?: number): Promise<unknown> {
    await this.start();
    const rid = id ?? this.nextId++;
    if (rid >= this.nextId) this.nextId = rid + 1;
    return new Promise((resolve, reject) => {
      this.pending.set(rid, { resolve, reject, method });
      this.proc!.stdin.write(JSON.stringify({ id: rid, method, params }) + "\n");
    });
  }

  allocateId(): number {
    return this.nextId++;
  }

  cancel(target: number) {
    if (this.proc) this.proc.stdin.write(JSON.stringify({ id: this.nextId++, method: "cancel", params: { target } }) + "\n");
  }

  stop() {
    if (this.proc) {
      this.proc.stdin.end();
      this.proc.kill();
    }
  }
}
