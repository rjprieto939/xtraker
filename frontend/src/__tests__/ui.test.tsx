import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Inspector from "../components/Inspector";
import { joinSelected, splitAtPlayhead } from "../components/editing";
import { makeLayer } from "../lib/defaults";
import { blankNote } from "../lib/noteOps";
import { useStore } from "../store/project";

beforeEach(() => {
  const l = makeLayer("vocals", "Voz", "mono", "/tmp/v.wav");
  l.notes = [blankNote({ layer: "vocals", start: 0, end: 1, pitch: 60.12, id: "a", curve: new Array(200).fill(60.12) })];
  useStore.getState().setProject({
    name: "t", sessionDir: "/tmp", sourcePath: "", mix: null, duration: 2, sr: 44100, layers: [l], analysis: null, masterFx: [], masterVolume: 0,
  });
});
afterEach(cleanup);

const note = () => useStore.getState().project!.layers[0].notes;

describe("Inspector and editing tools", () => {
  it("shows tool help without selection", () => {
    render(<Inspector />);
    expect(screen.getByText(/Herramientas/)).toBeTruthy();
  });

  it("shows note name with cents and transposes", () => {
    useStore.getState().select(["a"]);
    render(<Inspector />);
    expect(screen.getByText("C4")).toBeTruthy();
    expect(screen.getByText(/\+12/)).toBeTruthy();
    fireEvent.click(screen.getByText("+1"));
    expect(note()[0].pitchOffset).toBe(1);
    fireEvent.click(screen.getByText("Corregir afinación"));
    expect(note()[0].correction.strength).toBeCloseTo(0.8);
    expect(note()[0].correction.target).toBe(60);
  });

  it("split (S) at the playhead and join (J) restore one note", () => {
    useStore.setState({ position: 0.4, selection: ["a"] });
    splitAtPlayhead();
    expect(note().length).toBe(2);
    useStore.getState().select(note().map((n) => n.id));
    joinSelected();
    expect(note().length).toBe(1);
    expect(note()[0].end).toBeCloseTo(1);
  });
});

import Manual from "../components/Manual";

describe("Manual", () => {
  it("opens on a section and navigates", () => {
    useStore.getState().setDialog("help", "inicio");
    render(<Manual />);
    expect(screen.getAllByText("1. Primeros pasos").length).toBeGreaterThan(0);
    expect(screen.getByText(/Instalar y usar en un disco externo/)).toBeTruthy();
    fireEvent.click(screen.getByText("Siguiente →"));
    expect(screen.getAllByText(/Rápido/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText("Acerca de Xtraker"));
    expect(screen.getByText("Versión de la app")).toBeTruthy();
    useStore.getState().setDialog("help", false);
  });
});
