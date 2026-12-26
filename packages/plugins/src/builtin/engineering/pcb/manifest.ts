
import type { PluginManifest } from '@ergalics/plugin-sdk';
import { BOARD_EXTENSIONS } from './formats';

export const pcbManifest: PluginManifest = {
  id: 'example.eng-pcb',
  entry: 'example.eng-pcb',
  name: 'PCB Analysis',
  nameI18n: { 'zh-CN': 'PCB 工程分析', 'en-US': 'PCB Analysis' },
  description: 'Inspect Gerber and Excellon in 3D, check component clearance, and solve PCB copper DC voltage drop.',
  descriptionI18n: {
    'zh-CN': '以 3D 查看 Gerber 和 Excellon，检查元件间隙并分析 PCB 铜层直流压降。',
    'en-US': 'Inspect Gerber and Excellon in 3D, check component clearance, and solve PCB copper DC voltage drop.',
  },
  version: '1.0.0',
  author: 'Ergalics',
  license: 'MIT',
  category: 'scientific',
  research: {
    tier: 'quasi-research',
    units: { pitch: 'mm', voltage: 'V', current: 'A', power: 'W' },
    reproducible: true,
    notesI18n: {
      'zh-CN': '直流分析使用栅格化铜层和孔壁电阻模型。窄走线的计算精度受铜层分辨率和网格步长影响。',
      'en-US': 'DC analysis uses rasterized copper layers and resistive barrels. Accuracy on narrow traces depends on copper resolution and mesh pitch.',
    },
  },
  sandbox: 'trusted',
  icon: '▤',
  // Generic archives and .nc datasets keep the host's normal routing.
  formats: BOARD_EXTENSIONS.filter((extension) => extension !== '.zip' && extension !== '.nc')
    .map((extension) => ({ extension, mimeTypes: [] })),
};
