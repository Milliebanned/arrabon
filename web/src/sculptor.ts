import { carve, shapes } from "./sculpt.js";

// Runs beside the page, so that shaping the figures never holds up scrolling or typing.
const solids = { human: carve(shapes.human()), agent: carve(shapes.agent()) };
const buffers = Object.values(solids).flatMap((s) => [s.position.buffer, s.normal.buffer, s.index.buffer]) as ArrayBuffer[];
(self as unknown as { postMessage(m: unknown, transfer: Transferable[]): void }).postMessage(solids, buffers);
