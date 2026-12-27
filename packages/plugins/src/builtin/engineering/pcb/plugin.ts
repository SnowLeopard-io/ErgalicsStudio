
import * as T from 'three';
import type { ContainerCapabilities, ParamDefinition, Plugin, PluginApi, PluginHostStatus, Scene3DHandle } from '@ergalics/plugin-sdk';
import { actionButton, actionFired, drawEmptyCanvas, exportRowsCsv } from '@ergalics/plugin-sdk/tools';
import { disposeObjectTree, fitCameraToObject } from '@ergalics/sci-kernels/gpu/three-utils';
import { pcbManifest } from './manifest';
import { BOARD_EXTENSIONS, MAX_UPLOAD } from './formats';
import { copperAt, type DcOptions, type DcResult, type Terminal } from './dc';
import { csvLabel, dcVtu, exportDcCsv } from './exports';
import { createField, type FieldMode } from './field';
import { boardPosition, configureBoardScene, createBoardScene, layerHeight, orderBoardLayers, replaceComponents, type BoardScene } from './scene';
import type { Clearance } from './clearance';
import type { Board, Component, InputFile } from './types';
import type { ImportResult, Request } from './worker';
import { COMPONENT_FORMATS, MAX_MODEL_BYTES, componentKey, loadComponentModel,
  placeComponentModel, type ComponentModel } from './component-model';

const DEFAULTS = {
  realModels: true, missingEnvelopes: false,
  body: true, holes: true, components: true, section: 'off', sectionAt: 50, thickness: 1.6, envelope: 1,
  minimum: 0.25, field: 'voltage', pitch: 0.28, current: 1, copperMicrons: 35, barrelMicrons: 25,
} as const;

type Setting = keyof typeof DEFAULTS;
type Tool = 'orbit' | 'source' | 'sink' | 'probe';
type Settings = { [K in Setting]: typeof DEFAULTS[K] extends number ? number : typeof DEFAULTS[K] extends boolean ? boolean : string };
const LIMITS: Partial<Record<Setting, [number, number, number]>> = {
  sectionAt: [0, 100, 1], thickness: [0.1, 10, 0.1], envelope: [0.05, 40, 0.05], minimum: [0, 20, 0.05],
  pitch: [0.005, 10, 0.005], current: [0.001, 100, 0.01], copperMicrons: [1, 500, 1], barrelMicrons: [1, 100, 1],
};
const CHOICES = {
  section: [['off', 'Off', '关闭'], ['x', 'X plane', 'X 剖面'], ['y', 'Y plane', 'Y 剖面']],
  field: [['voltage', 'Voltage (V)', '电压（V）'], ['density', 'Current density (A/m²)', '电流密度（A/m²）'],
    ['watts', 'Element loss (W)', '单元损耗（W）']],
};

export class PcbPlugin implements Plugin {
  readonly manifest = pcbManifest;
  private api!: PluginApi;
  private container?: ContainerCapabilities;
  private scene?: Scene3DHandle;
  private board?: Board;
  private view?: BoardScene;
  private field?: T.Group;
  private markers?: T.Group;
  private files: InputFile[] = [];
  private models = new Map<string, ComponentModel>();
  private modelRef = '';
  private modelScale = 1;
  private pickLayer = '';
  private settings: Settings = { ...DEFAULTS };
  private hidden = new Set<string>();
  private clearances?: Clearance[];
  private result?: DcResult;
  private source?: Terminal;
  private sink?: Terminal;
  private worker?: Worker;
  private rejectWorker?: (error: Error) => void;
  private sequence = 0;
  private operationPending = false;
  private disconnectCancel?: () => void;
  private tool: Tool = 'orbit';
  private enabled = false;
  private fitPending = false;
  private down: [number, number] = [0, 0];
  private ray = new T.Raycaster();
  private plane = new T.Plane();

  init(api: PluginApi) {
    this.api = api;
    this.loadSettings();
    this.disconnectCancel = api.onCancel?.(() => this.cancel());
  }

  activate({ container }: { container: ContainerCapabilities }) {
    this.enabled = true;
    this.render(container);
  }

  deactivate() {
    this.cancel();
    this.enabled = false;
    this.tool = 'orbit';
    this.view?.root.removeFromParent();
    this.scene?.setVisible(false);
    this.detachScene();
  }

  destroy() {
    this.deactivate();
    this.disconnectCancel?.();
    this.release();
  }

  onProjectLoad() {
    this.cancel();
    this.release();
    this.files = [];
    this.hidden.clear();
    this.loadSettings();
    this.show();
  }

  render(container: ContainerCapabilities) {
    this.container = container;
    if (container.three) this.renderToScene(container.three);
    else this.show();
  }

  renderToScene(scene: Scene3DHandle) {
    if (this.scene !== scene) {
      this.detachScene();
      this.scene = scene;
      scene.controls.addEventListener('change', this.onCameraMove);
      scene.renderer.domElement.addEventListener('pointerdown', this.onDown);
      scene.renderer.domElement.addEventListener('pointerup', this.onUp);
    }
    this.show();
  }

  private detachScene() {
    const scene = this.scene;
    if (!scene) return;
    scene.controls.removeEventListener('change', this.onCameraMove);
    scene.renderer.domElement.removeEventListener('pointerdown', this.onDown);
    scene.renderer.domElement.removeEventListener('pointerup', this.onUp);
    this.scene = undefined;
  }

  private msg(en: string, zh: string) { return this.api.locale === 'zh-CN' ? zh : en; }

  private loadSettings() {
    this.settings = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as Setting[]) this.set(key, this.api.getParam(key), false);
    const hidden = this.api.getParam('hiddenLayers');
    this.hidden = new Set(Array.isArray(hidden) ? hidden.filter((name): name is string => typeof name === 'string') : []);
  }

  private set(key: Setting, value: unknown, persist: boolean): boolean {
    const range = LIMITS[key];
    if (typeof value !== typeof DEFAULTS[key]) return false;
    if (typeof value === 'number' && (!range || !Number.isFinite(value) || value < range[0] || value > range[1])) return false;
    if (typeof value === 'string') {
      const choices = CHOICES[key as keyof typeof CHOICES];
      if (!choices?.some(([option]) => option === value)) return false;
    }
    if (this.settings[key] === value) return false;
    Object.assign(this.settings, { [key]: value });
    if (persist) this.api.setParam(key, value);
    return true;
  }

  getSupportedFormats() { return pcbManifest.formats ?? []; }

  getParams(): ParamDefinition[] {
    const button = actionButton;
    const params = [button('open', 'Import fabrication files', '导入 Gerber / Excellon', 'primary')];
    if (!this.board) return params;
    params.push(button('bom', 'Add EasyEDA Interactive BOM', '添加嘉立创交互 BOM'));
    params.push(button('reset', 'Clear board', '清空板件'));
    const make = (key: Setting, en: string, zh: string): ParamDefinition => {
      const value = this.settings[key];
      const labelI18n = { 'zh-CN': zh, 'en-US': en };
      if (typeof value === 'boolean') return { key, label: en, labelI18n, type: 'checkbox', value };
      if (typeof value === 'number') {
        const [min, max, step] = LIMITS[key]!;
        return { key, label: en, labelI18n, type: key === 'sectionAt' ? 'range' : 'number', min, max, step, value };
      }
      return { key, label: en, labelI18n, type: 'select', value,
        options: CHOICES[key as keyof typeof CHOICES].map(([value, label, cn]) =>
          ({ value: value!, label: label!, labelI18n: { 'en-US': label!, 'zh-CN': cn! } })) };
    };
    params.push(button('fit', 'Fit board', '适应视图'));
    if (this.board.warnings.length) params.push(button('diagnostics', 'Import details', '导入详情'));
    params.push(make('body', 'Substrate', '基板'), make('holes', 'Drill walls', '钻孔孔壁'));
    for (const layer of this.board.layers) {
      params.push({ key: 'layer/' + layer.name, label: layer.name, type: 'checkbox', value: !this.hidden.has(layer.name) });
    }
    params.push(make('thickness', 'Board thickness (mm)', '板厚（mm）'));
    params.push(make('section', 'Vertical section', '垂直剖面'), {
      ...make('sectionAt', 'Section position (%)', '剖面位置（%）'), visibleWhen: { key: 'section', notIn: ['off'] },
    });
    if (this.board.components.length) {
      if (this.view?.models.length) {
        params.push(make('components', 'Components', '显示元件'), make('realModels', 'BOM 3D models', 'BOM 三维模型'),
          make('missingEnvelopes', 'Envelopes for missing models', '缺失模型显示包络'));
      } else params.push(make('components', 'Component envelopes', '元件包络'));
      params.push(make('envelope', 'Envelope height (mm)', '包络高度（mm）'),
        make('minimum', 'Minimum clearance (mm)', '最小间隙（mm）'), button('clearance', 'Check footprint clearance', '检查封装间隙'));
      params.push({ key: 'modelRef', type: 'select', label: 'Model placement',
        labelI18n: { 'zh-CN': '模型绑定元件', 'en-US': 'Model placement' },
        options: this.board.components.map((component) => ({ value: componentKey(component), label: componentKey(component) })),
        value: this.modelRef || componentKey(this.board.components[0]!) },
      { key: 'modelScale', type: 'number', min: 0.0001, max: 1000, step: 0.001, value: this.modelScale,
        label: 'Model scale (mm per unit)', labelI18n: { 'zh-CN': '模型比例（毫米/单位）', 'en-US': 'Model scale (mm per unit)' },
        hint: this.msg('Use 1 for millimetres and 1000 for metres (standard glTF).', '毫米模型填 1，米制模型（如标准 glTF）填 1000。') },
      button('addModel', 'Attach OBJ / WRL / glTF / STL', '绑定 OBJ / WRL / glTF / STL 模型'));
      if (this.models.has(this.modelRef || componentKey(this.board.components[0]!))) {
        params.push(button('removeModel', 'Remove component model', '移除元件模型'));
      }
      if (this.clearances?.length) params.push(button('clearanceCsv', 'Export clearance CSV', '导出间隙 CSV'));
    }
    const copper = this.board.layers.filter(({ kind }) => kind === 'copper');
    if (copper.length) {
      params.push({
        key: 'pickLayer', type: 'select', label: 'DC terminal layer',
        labelI18n: { 'zh-CN': '直流端子拾取层', 'en-US': 'DC terminal layer' },
        options: copper.map(({ name }) => ({ value: name, label: name })),
        value: this.pickLayer || copper[0]!.name,
      });
      const terminalLabel = (terminal?: Terminal) => terminal ? ' (' + terminal.x.toFixed(2) + ', ' + terminal.y.toFixed(2) + ')' : '';
      params.push(
        button('source', 'Pick DC source' + terminalLabel(this.source), '拾取直流源端' + terminalLabel(this.source)),
        button('sink', 'Pick DC return' + terminalLabel(this.sink), '拾取直流回流端' + terminalLabel(this.sink)),
        make('current', 'Source current (A)', '注入电流（A）'),
        { ...make('pitch', 'Mesh pitch (mm)', '网格步长（mm）'),
          hint: this.msg('Fine solves preserve copper pixel boundaries. The DC summary reports the effective pitch.',
            '细网格沿铜层像素边界细分。直流摘要会显示实际步长。') },
        make('copperMicrons', 'Copper thickness (µm)', '铜厚（µm）'),
        make('barrelMicrons', 'Via plating (µm)', '过孔镀铜厚度（µm）'),
        button('solve', 'Solve DC', '求解直流', 'primary'),
      );
      if (this.result) {
        params.push(make('field', 'DC field', '直流场量'), button('probe', 'Probe DC field', '探测直流场'),
          button('report', 'DC summary', '直流结果摘要'), button('dcCsv', 'Export DC CSV', '导出直流 CSV'),
          button('vtu', 'Export VTU', '导出 VTU'), button('clearDc', 'Clear DC results', '清除直流结果'));
      }
    }
    return params;
  }

  async updateParams(params: Record<string, unknown>) {
    const actions = new Set<string>();
    for (const key of Object.keys(params)) {
      const value = params[key];
      if (typeof value === 'object' && value !== null && actionFired(params, key)) {
        actions.add(key);
        // Host snapshots can persist button payloads alongside parameter values.
        this.api.setParam(key, null);
      }
    }
    const fired = (key: string) => actions.has(key) || params[key] === true;
    if (fired('open') || fired('bom')) {
      const accept = fired('bom') ? '.html' : BOARD_EXTENSIONS.join(',');
      const file = await this.api.openFile(accept);
      if (file) await this.loadData(file);
      return;
    }
    if (!this.board) return;
    if (fired('reset')) {
      this.cancel();
      this.release();
      this.files = [];
      this.show();
      return;
    }
    for (const key of Object.keys(DEFAULTS) as Setting[]) {
      if (!this.set(key, params[key], true)) continue;
      if (key === 'field') this.rebuildField();
      if (key === 'minimum') {
        this.cancel();
        this.clearances = undefined;
      }
      if (key === 'pitch' || key === 'current' || key === 'copperMicrons' || key === 'barrelMicrons' || key === 'thickness') {
        this.cancel();
        this.result = undefined;
        if (key === 'thickness') this.runMarkers();
        this.rebuildField();
      }
    }
    let visibilityChanged = false;
    for (const layer of this.board.layers) {
      const value = params['layer/' + layer.name];
      if (typeof value !== 'boolean' || value === !this.hidden.has(layer.name)) continue;
      if (value) this.hidden.delete(layer.name);
      else this.hidden.add(layer.name);
      visibilityChanged = true;
    }
    if (visibilityChanged) this.api.setParam('hiddenLayers', [...this.hidden]);
    for (const tool of ['source', 'sink', 'probe'] as const) {
      if (!fired(tool)) continue;
      this.tool = tool;
      this.api.notify('info', tool === 'probe' ? this.msg('Click a visible heatmap surface.', '点击可见的直流热力图。')
        : this.msg('Click a visible copper layer. Hide obstructing layers if needed.', '点击可见的铜层，必要时可隐藏遮挡层。'));
    }
    if (typeof params.pickLayer === 'string' && this.board.layers.some(({ kind, name }) => kind === 'copper' && name === params.pickLayer)) {
      this.pickLayer = params.pickLayer;
    }
    if (typeof params.modelRef === 'string' && this.board.components.some((component) => componentKey(component) === params.modelRef)) {
      this.modelRef = params.modelRef;
    }
    if (typeof params.modelScale === 'number' && Number.isFinite(params.modelScale) && params.modelScale >= 0.0001 && params.modelScale <= 1000) {
      this.modelScale = params.modelScale;
    }
    if (fired('addModel')) await this.attachModel();
    const firstComponent = this.board?.components[0];
    if (fired('removeModel') && firstComponent) this.removeModel(this.modelRef || componentKey(firstComponent));
    if (!this.board) return;
    if (fired('fit')) this.fitPending = true;
    if (fired('diagnostics')) this.api.notify('warning', this.board.warnings.slice(0, 8).join('\n'));
    if (fired('clearance')) await this.clearance();
    if (fired('clearanceCsv') && this.clearances) {
      exportRowsCsv(this.api, 'pcb-clearance', ['component_a', 'component_b', 'side', 'gap_mm'],
        this.clearances.map(({ first, second, side, gap }) => [csvLabel(first), csvLabel(second), side, gap]));
    }
    if (fired('solve')) await this.solve();
    if (fired('report') && this.result) this.report(this.result);
    if (fired('dcCsv') && this.result) {
      exportDcCsv(this.api, this.result);
      const { vias, platedHoles } = this.result;
      const barrelHeader = ['x_mm', 'y_mm', 'current_top_to_bottom_A', 'loss_W'];
      if (vias.length) exportRowsCsv(this.api, 'pcb-vias', barrelHeader,
        vias.map(({ position, amps, watts }) => [...position, amps, watts]));
      if (platedHoles.length) exportRowsCsv(this.api, 'pcb-plated-holes', barrelHeader,
        platedHoles.map(({ position, amps, watts }) => [...position, amps, watts]));
    }
    if (fired('vtu') && this.result) {
      const heights = this.result.layers.map((name) => {
        const layer = this.board!.layers.find((layer) => layer.name === name)!;
        return layerHeight(this.board!, layer, this.settings.thickness);
      });
      this.api.exportFile('pcb-dc.vtu', dcVtu(this.result, heights), 'application/xml');
    }
    if (fired('clearDc')) {
      this.result = undefined;
      this.rebuildField();
    }
    this.show();
  }

  async loadData(file: File) {
    if (file.size > MAX_UPLOAD) {
      this.api.notify('error', this.msg('PCB import limit is 32 MiB per file.', '每个导入文件最多 32 MiB。'));
      return;
    }
    this.cancel();
    const id = this.sequence;
    this.setOperationStatus('loading');
    try {
      const bytes = await this.api.readBinary(file);
      if (id !== this.sequence) return;
      const kind = file.name.toLowerCase();
      if (kind.endsWith('.html')) {
        await this.addBom({ name: file.name, bytes }, id);
        return;
      }
      const files = kind.endsWith('.zip') ? [] : this.files.filter((old) => old.name !== file.name);
      files.push({ name: file.name, bytes });
      if (files.reduce((sum, source) => sum + source.bytes.byteLength, 0) > 64 * 1024 * 1024) {
        throw new Error('Combined PCB inputs exceed 64 MiB.');
      }
      const { board, body, coverage } = await this.run<ImportResult>({ kind: 'import', files });
      if (id !== this.sequence) return;
      if (board.warnings.some((warn) => warn.startsWith(file.name + ' — '))) {
        throw new Error(board.warnings.find((warn) => warn.startsWith(file.name + ' — ')));
      }
      const view = createBoardScene(board, body, coverage);
      this.release();
      this.files = files;
      this.board = board;
      this.view = view;
      this.fitPending = true;
      this.api.reportDataScale(board.layers.length + board.drills.length + board.components.length);
      this.setOperationStatus('ready');
      this.api.notify(board.warnings.length ? 'warning' : 'success', this.msg(
        'Imported ' + board.layers.length + ' layers, ' + board.drills.length + ' drill features, ' + board.components.length + ' components.'
          + (board.warnings.length ? ' See Import details for warnings.' : ''),
        '已导入 ' + board.layers.length + ' 层、' + board.drills.length + ' 个钻孔特征和 ' + board.components.length + ' 个元件。'
          + (board.warnings.length ? ' 可在“导入详情”查看警告。' : ''),
      ));
      this.show();
    } catch (error) {
      if (id === this.sequence) this.failure(error);
    }
  }

  private async addBom(file: InputFile, id: number) {
    const board = this.board;
    const view = this.view;
    if (!board || !view) throw new Error(this.msg('Load Gerber before adding a BOM.', '请先导入 Gerber，再添加 BOM。'));
    const files = this.files.filter(({ name }) => !name.toLowerCase().endsWith('.html'));
    if (files.reduce((sum, source) => sum + source.bytes.byteLength, file.bytes.byteLength) > 64 * 1024 * 1024) {
      throw new Error('Combined PCB inputs exceed 64 MiB.');
    }
    const components = await this.run<Component[]>({ kind: 'bom', bytes: file.bytes });
    if (id !== this.sequence) return;
    const [left, bottom, right, top] = board.bounds;
    const outside = components.some(({ x, y }) => x < left || x > right || y < bottom || y > top);
    for (const key of this.models.keys()) this.removeModel(key);
    this.modelRef = '';
    this.clearances = undefined;
    this.files = [...files, file];
    board.components = components;
    replaceComponents(view, components);
    const matched = components.filter((part) => part.model).length;
    this.api.reportDataScale(board.layers.length + board.drills.length + components.length);
    this.setOperationStatus('ready');
    this.api.notify(outside ? 'warning' : 'success', this.msg(
      `Imported ${components.length} BOM components, ${matched} with 3D models.` + (outside ? ' Some components lie outside the Gerber bounds.' : ''),
      `已导入 ${components.length} 个 BOM 元件，其中 ${matched} 个有三维模型。` + (outside ? ' 部分元件坐标在 Gerber 范围之外。' : ''),
    ));
    this.show();
  }

  private async attachModel() {
    const board = this.board;
    const component = board?.components.find((item) => componentKey(item) === this.modelRef) ?? board?.components[0];
    if (!board || !component) return;
    if (this.models.size >= 32 && !this.models.has(componentKey(component))) {
      this.api.notify('warning', this.msg('The board supports up to 32 attached component models.', '每块板最多绑定 32 个元件模型。'));
      return;
    }
    const file = await this.api.openFile(COMPONENT_FORMATS);
    if (!file || board !== this.board) return;
    if (file.size > MAX_MODEL_BYTES) {
      this.api.notify('error', this.msg('Component models are limited to 8 MiB.', '每个元件模型最多 8 MiB。'));
      return;
    }
    this.cancel();
    const id = this.sequence;
    this.setOperationStatus('loading');
    try {
      const model = await loadComponentModel(file.name, await this.api.readBinary(file), component, this.modelScale);
      if (id !== this.sequence || !this.view) {
        disposeObjectTree(model.root);
        return;
      }
      const key = componentKey(component);
      this.removeModel(key);
      this.models.set(key, model);
      this.view.root.add(model.root);

      this.setOperationStatus('ready');
    } catch (error) {
      if (id === this.sequence) this.failure(error);
    }
  }

  private removeModel(key: string) {
    const model = this.models.get(key);
    if (!model) return;
    model.root.removeFromParent();
    disposeObjectTree(model.root);
    this.models.delete(key);
  }

  private async clearance() {
    const components = this.board?.components;
    if (!components?.length) return;
    this.cancel();
    const id = this.sequence;
    this.setOperationStatus('computing');
    try {
      const footprints = components.map(({ ref, side, x, y, width, depth, angle }) => ({ ref, side, x, y, width, depth, angle }));
      const clearances = await this.run<Clearance[]>({ kind: 'clearance', components: footprints, minimum: this.settings.minimum });
      if (id !== this.sequence) return;
      this.clearances = clearances;
      this.api.notify(clearances.length ? 'warning' : 'success', this.msg(
        clearances.length + ' footprint pairs at or below the clearance threshold.',
        clearances.length + ' 对元件封装的间隙达到或低于阈值。',
      ));
      this.setOperationStatus('ready');
    } catch (error) {
      if (id === this.sequence) this.failure(error);
    }
  }

  private async solve() {
    if (!this.board || !this.source || !this.sink) {
      this.api.notify('info', this.msg('Pick both copper terminals to solve DC.', '请先拾取铜层上的直流源端和回流端。'));
      return;
    }
    this.cancel();
    const id = this.sequence;
    const { current, thickness, pitch, copperMicrons, barrelMicrons } = this.settings;
    const options: DcOptions = { source: this.source, sink: this.sink, current, thickness, pitch, copperMicrons, barrelMicrons };
    this.setOperationStatus('computing');
    try {
      const result = await this.run<DcResult>({ kind: 'dc', board: { ...this.board, components: [] }, options });
      if (id !== this.sequence) return;
      this.result = result;
      this.rebuildField();
      this.setOperationStatus('ready');
      this.report(result);
    } catch (error) {
      if (id === this.sequence) this.failure(error);
    }
  }

  private report(result: DcResult) {
    this.api.notify('success', this.msg('DC drop ', '直流压降 ') + (1000 * result.drop).toPrecision(5) + ' mV · '
      + this.msg('loss ', '损耗 ') + result.power.toPrecision(5) + ' W · '
      + result.density.length + this.msg(' triangles · ', ' 个三角单元 · ') + result.vias.length + this.msg(' vias · ', ' 个过孔 · ')
      + result.platedHoles.length + this.msg(' plated holes · mesh ', ' 个镀通孔 · 网格 ') + result.pitch.toPrecision(3) + ' mm');
  }

  private run<V>(request: Request): Promise<V> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      this.rejectWorker = reject;
      const finish = () => {
        worker.terminate();
        if (this.worker === worker) {
          this.worker = undefined;
          this.rejectWorker = undefined;
        }
      };
      worker.onmessage = (event: MessageEvent<{ result?: V; error?: string }>) => {
        finish();
        if (event.data.error) reject(new Error(event.data.error));
        else resolve(event.data.result!);
      };
      worker.onmessageerror = () => {
        finish();
        reject(new Error('PCB worker response could not be read.'));
      };
      worker.onerror = (event) => {
        finish();
        reject(new Error(event.message || 'PCB worker failed.'));
      };
      try {
        worker.postMessage(request);
      } catch (error) {
        finish();
        reject(error);
      }
    });
  }

  private cancel() {
    this.sequence++;
    this.worker?.terminate();
    this.rejectWorker?.(new Error('PCB operation cancelled.'));
    if (this.operationPending) this.setOperationStatus('ready');
    this.worker = undefined;
    this.rejectWorker = undefined;
  }

  private setOperationStatus(status: PluginHostStatus) {
    this.operationPending = status === 'loading' || status === 'computing';
    this.api.setStatus(status);
  }

  private failure(error: unknown) {
    this.setOperationStatus('error');
    this.api.notify('error', error instanceof Error ? error.message : String(error));
  }

  private release() {
    if (this.view) {
      this.view.root.removeFromParent();
      this.view.root.traverse((node) => { if (node instanceof T.InstancedMesh) node.dispose(); });
      disposeObjectTree(this.view.root);
    }
    this.models.clear();
    this.modelRef = '';
    this.pickLayer = '';
    this.board = undefined;
    this.view = undefined;
    this.field = undefined;
    this.markers = undefined;
    this.source = undefined;
    this.sink = undefined;
    this.clearances = undefined;
    this.result = undefined;
    this.tool = 'orbit';
  }

  private rebuildField() {
    if (this.field) {
      this.field.removeFromParent();
      disposeObjectTree(this.field);
      this.field = undefined;
    }
    if (this.board && this.view && this.result) {
      this.field = createField(this.board, this.result, this.settings.thickness, this.settings.field as FieldMode);
      this.view.root.add(this.field);
    }
  }

  private runMarkers() {
    if (this.markers) {
      this.markers.removeFromParent();
      disposeObjectTree(this.markers);
    }
    if (!this.board || !this.view) return;
    this.markers = new T.Group();
    for (const [terminal, color] of [[this.source, 0xff6b54], [this.sink, 0x57d8ff]] as const) {
      if (!terminal) continue;
      const layer = this.board.layers.find(({ name }) => name === terminal.layer);
      if (!layer) continue;
      const mesh = new T.Mesh(new T.SphereGeometry(0.37, 12, 8), new T.MeshBasicMaterial({ color }));
      const z = layerHeight(this.board, layer, this.settings.thickness) + (layer.side === 'bottom' ? -0.4 : 0.4);
      mesh.position.copy(boardPosition(this.board, [terminal.x, terminal.y], z));
      mesh.name = terminal.layer;
      this.markers.add(mesh);
    }
    this.view.root.add(this.markers);
  }

  private show() {
    if (!this.enabled) return;
    const scene = this.scene;
    const board = this.board;
    const view = this.view;
    if (!scene || !board || !view) {
      scene?.setVisible(false);
      drawEmptyCanvas(this.api, this.container?.canvas2d, {
        hint: 'Import a Gerber ZIP or add Gerber and Excellon layers in the right panel.',
        hintZh: '在右侧导入 Gerber ZIP，或依次添加 Gerber 和 Excellon 图层。',
        title: board ? 'WebGL is unavailable' : 'No PCB loaded',
        titleZh: board ? 'WebGL 不可用' : '尚未导入 PCB',
      });
      return;
    }
    if (view.root.parent !== scene.scene) scene.scene.add(view.root);
    const highlight = new Set((this.clearances ?? []).flatMap(({ first, second, side }) => [side + ':' + first, side + ':' + second]));
    configureBoardScene(board, view, this.settings.thickness, this.settings.envelope, highlight, this.models,
      this.settings.realModels, this.settings.missingEnvelopes);
    for (const { mesh } of view.models) mesh.visible = this.settings.components && this.settings.realModels;
    for (const model of this.models.values()) {
      placeComponentModel(board, model, this.settings.thickness);
      model.root.visible = this.settings.components;
    }
    if (view.substrate) view.substrate.visible = this.settings.body;
    for (const drill of view.drills) drill.visible = this.settings.holes;
    if (view.components) view.components.visible = this.settings.components;
    for (const mesh of [...view.layers, ...(this.field?.children ?? []), ...(this.markers?.children ?? [])]) {
      mesh.visible = !this.hidden.has(mesh.name);
    }
    const section = this.settings.section;
    const axis = section === 'x' ? 0 : 1;
    const length = board.bounds[axis + 2]! - board.bounds[axis]!;
    this.plane.normal.set(section === 'x' ? -1 : 0, 0, section === 'y' ? 1 : 0);
    this.plane.constant = length * (this.settings.sectionAt / 100 - 0.5);
    view.root.traverse((object) => {
      if (!(object instanceof T.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.clippingPlanes = section === 'off' ? null : [this.plane];
    });
    if (this.fitPending) {
      fitCameraToObject(view.root, scene.camera, scene.controls, { direction: new T.Vector3(0.46, 1.25, 0.75) });
      this.fitPending = false;
    }
    orderBoardLayers(view, scene.camera.position.y);
    scene.setVisible(true);
    scene.render();
  }

  private onCameraMove = () => {
    if (this.view && this.scene) orderBoardLayers(this.view, this.scene.camera.position.y);
  };

  private onDown = (event: PointerEvent) => { this.down = [event.clientX, event.clientY]; };

  private onUp = (event: PointerEvent) => {
    if (this.tool === 'orbit' || event.button !== 0 || !this.scene || !this.board || !this.view
      || Math.hypot(event.clientX - this.down[0], event.clientY - this.down[1]) > 4) return;
    const rect = this.scene.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new T.Vector2(2 * (event.clientX - rect.left) / rect.width - 1,
      1 - 2 * (event.clientY - rect.top) / rect.height), this.scene.camera);
    const board = this.board;
    const mx = (board.bounds[0] + board.bounds[2]) / 2;
    const my = (board.bounds[1] + board.bounds[3]) / 2;
    const allowed = (hit: T.Intersection) => hit.object.visible
      && (this.settings.section === 'off' || this.plane.distanceToPoint(hit.point) >= 0);
    if (this.tool === 'probe' && this.field && this.result) {
      const hit = this.ray.intersectObjects(this.field.children, false).find(allowed);
      if (hit?.faceIndex === undefined || hit.faceIndex === null) return;
      const element = (hit.object.userData.elements as Uint32Array)[hit.faceIndex]!;
      const vertices = [0, 1, 2].map((j) => {
        const index = this.result!.triangles[3 * element + j]!;
        const point = boardPosition(board, [this.result!.points[3 * index]!, this.result!.points[3 * index + 1]!], hit.point.y);
        return { point, voltage: this.result!.voltage[index]! };
      });
      const [a, b, c] = vertices;
      const weights = T.Triangle.getBarycoord(hit.point, a!.point, b!.point, c!.point, new T.Vector3());
      const voltage = weights ? weights.x * a!.voltage + weights.y * b!.voltage + weights.z * c!.voltage : a!.voltage;
      let nearby: { label: string; amps: number } | undefined;
      let nearestDistance = Infinity;
      for (const [barrels, distance, label] of [
        [this.result.vias, 0.25, this.msg('via ', '过孔 ')],
        [this.result.platedHoles, 0.7, this.msg('plated hole ', '镀通孔 ')],
      ] as const) {
        for (const { position: [x, y], amps } of barrels) {
          const gap = Math.hypot(hit.point.x + mx - x, my - hit.point.z - y);
          if (gap > Math.max(this.result.pitch, distance) || gap >= nearestDistance) continue;
          nearby = { label, amps };
          nearestDistance = gap;
        }
      }
      this.api.notify('info', (hit.point.x + mx).toFixed(3) + ', ' + (my - hit.point.z).toFixed(3)
        + ' mm · ' + voltage.toPrecision(4) + ' V · ' + this.result.density[element]!.toPrecision(4)
        + ' A/m² · ' + this.result.watts[element]!.toPrecision(4) + ' W'
        + (nearby ? ' · ' + nearby.label + nearby.amps.toPrecision(4) + ' A' : ''));
      return;
    }
    if (this.tool !== 'source' && this.tool !== 'sink') return;
    const selected = this.pickLayer || board.layers.find(({ kind }) => kind === 'copper')?.name;
    const hit = this.ray.intersectObjects(this.view.layers.filter((mesh) => mesh.name === selected), false)
      .find((hit) => {
        const layer = board.layers.find(({ name }) => hit.object.name === name);
        return allowed(hit) && layer !== undefined && copperAt(board, layer, hit.point.x + mx, my - hit.point.z);
      });
    if (!hit) {
      this.api.notify('warning', this.msg('Click copper on the selected terminal layer.', '请点击所选拾取层上的铜焊盘或走线。'));
      return;
    }
    const terminal = { layer: hit.object.name, x: hit.point.x + mx, y: my - hit.point.z };
    this[this.tool] = terminal;
    this.tool = 'orbit';
    this.cancel();
    this.result = undefined;
    this.rebuildField();
    this.runMarkers();
    this.show();
    this.api.notify('info', terminal.layer + ' · ' + terminal.x.toFixed(3) + ', ' + terminal.y.toFixed(3) + ' mm');
  };
}
