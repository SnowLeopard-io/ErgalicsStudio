
import type { PluginApi } from '@ergalics/plugin-sdk';
import { exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import type { DcResult } from './dc';

export function csvLabel(value: string): string {
  return /^\s*[=+\-@]/.test(value) ? "'" + value : value;
}

export function exportDcCsv(api: PluginApi, result: DcResult) {
  function* elements() {
    for (let i = 0; i < result.triangles.length; i += 3) {
      const a = result.triangles[i]!;
      const b = result.triangles[i + 1]!;
      const c = result.triangles[i + 2]!;
      const center = (j: number) => (result.points[3 * a + j]! + result.points[3 * b + j]! + result.points[3 * c + j]!) / 3;
      yield [csvLabel(result.layers[result.points[3 * a + 2]!]!), center(0), center(1),
        (result.voltage[a]! + result.voltage[b]! + result.voltage[c]!) / 3, result.density[i / 3], result.watts[i / 3]];
    }
  }
  exportRowsCsv(api, 'pcb-dc-elements', ['layer', 'x_mm', 'y_mm', 'voltage_V', 'current_density_A_m2', 'loss_W'], elements());
}

export function dcVtu(result: DcResult, layerZ: number[]): Blob {
  const nodes = result.voltage.length;
  const cells = result.density.length;
  const chunks: BlobPart[] = [
    '<?xml version="1.0"?><VTKFile type="UnstructuredGrid" version="1.0" byte_order="LittleEndian"><UnstructuredGrid>',
    '<Piece NumberOfPoints="' + nodes + '" NumberOfCells="' + cells + '"><Points>',
    '<DataArray type="Float32" NumberOfComponents="3" format="ascii">\n',
  ];
  function append(count: number, format: (index: number) => string) {
    for (let start = 0; start < count; start += 2048) {
      const batch = [];
      for (let i = start; i < Math.min(start + 2048, count); i++) batch.push(format(i));
      chunks.push(batch.join(' ') + '\n');
    }
  }
  append(nodes, (i) => result.points[3 * i] + ' ' + result.points[3 * i + 1] + ' ' + (layerZ[result.points[3 * i + 2]!] ?? 0));
  chunks.push('</DataArray></Points><Cells><DataArray type="Int32" Name="connectivity" format="ascii">\n');
  append(result.triangles.length, (i) => String(result.triangles[i]));
  chunks.push('</DataArray><DataArray type="Int32" Name="offsets" format="ascii">\n');
  append(cells, (i) => String((i + 1) * 3));
  chunks.push('</DataArray><DataArray type="UInt8" Name="types" format="ascii">\n');
  append(cells, () => '5');
  chunks.push('</DataArray></Cells><PointData><DataArray type="Float32" Name="voltage_V" format="ascii">\n');
  append(nodes, (i) => String(result.voltage[i]));
  chunks.push('</DataArray></PointData><CellData><DataArray type="Float32" Name="current_density_A_m2" format="ascii">\n');
  append(cells, (i) => String(result.density[i]));
  chunks.push('</DataArray><DataArray type="Float32" Name="loss_W" format="ascii">\n');
  append(cells, (i) => String(result.watts[i]));
  chunks.push('</DataArray></CellData></Piece></UnstructuredGrid></VTKFile>');
  return new Blob(chunks, { type: 'application/xml' });
}
