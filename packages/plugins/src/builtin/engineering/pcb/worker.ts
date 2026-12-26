
import { checkClearance } from './clearance';
import { parseBom } from './bom';
import { solveDc, type DcOptions, type DcResult } from './dc';
import { readBoard } from './import';
import { buildSubstrate, type SubstrateGeometry } from './substrate';
import type { Board, Component, InputFile } from './types';

export type Request =
  | { kind: 'import'; files: InputFile[] }
  | { kind: 'bom'; bytes: ArrayBuffer }
  | { kind: 'clearance'; components: Component[]; minimum: number }
  | { kind: 'dc'; board: Board; options: DcOptions };

export interface ImportResult {
  board: Board;
  body: SubstrateGeometry | undefined;
}

function dcBuffers(result: DcResult): ArrayBuffer[] {
  return [result.points, result.triangles, result.voltage, result.density, result.watts, ...(result.equations ? [result.equations] : [])]
    .map((view) => view.buffer as ArrayBuffer);
}

self.onmessage = (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    if (request.kind === 'import') {
      const board = readBoard(request.files);
      let body: SubstrateGeometry | undefined;
      try {
        body = buildSubstrate(board);
      } catch (error) {
        board.warnings.push('Substrate geometry — ' + (error instanceof Error ? error.message : String(error)));
      }
      const buffers = board.layers.map((layer) => layer.rgba.buffer as ArrayBuffer);
      if (body) buffers.push(body.position.buffer as ArrayBuffer, body.normal.buffer as ArrayBuffer, body.index.buffer as ArrayBuffer);
      self.postMessage({ result: { board, body } }, { transfer: buffers });
    } else if (request.kind === 'bom') {
      self.postMessage({ result: parseBom(new TextDecoder().decode(request.bytes)) });
    } else if (request.kind === 'clearance') {
      self.postMessage({ result: checkClearance(request.components, request.minimum) });
    } else {
      const result = solveDc(request.board, request.options);
      self.postMessage({ result }, { transfer: dcBuffers(result) });
    }
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
