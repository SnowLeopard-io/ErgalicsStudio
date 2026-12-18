// ==========================================================================
// Protein Interactions manifest — pure data, split from the plugin file so
// builtin/index.ts can import it statically without dragging the plugin
// implementation (and its dependency graph) into the first-screen bundle.
// ==========================================================================

import type { PluginManifest } from '@ergalics/plugin-sdk';

export const proteinManifest: PluginManifest = {
  id: 'example.protein',
  name: 'Protein Interactions',
  nameI18n: { 'zh-CN': '蛋白质交互网络', 'en-US': 'Protein Interactions' },
  version: '1.0.0',
  author: 'Ergalics',
  description: 'Protein-protein interaction network + force-directed layout.',
  descriptionI18n: {
    'zh-CN': '蛋白质-蛋白质交互网络与力导向布局计算，输出度分布与连通分量等生物学指标。',
    'en-US': 'PPI network with force-directed layout; reports degree, components, modules.',
  },
  license: 'MIT',
  entry: 'example.protein',
  // Parameter-driven computation: the figure is the result, with no
  // dataset and no routine scienceOutput publish; keep figure export live.
  computationOnly: true,
  research: {
    tier: 'research',
    benchmarks: ['ppi-topology-closed-form', 'ppi-enrichment-hypergeometric'],
    reproducible: true,
    notes:
      'Topology metrics (degree, clustering, Brandes betweenness, components) are validated on closed-form graphs (K5, star, path, empty); over-representation p-values use the exact hypergeometric tail. The bundled network is illustrative rather than a live STRING query — record the data source and version with every result. No embedded STRING topology cross-check yet.',
    notesI18n: {
      'zh-CN':
        '拓扑指标（度数、聚类系数、Brandes 中介中心性、连通分量）在闭式图上对拍（K5、星形、路径、空图）；富集 p 值采用精确超几何尾概率。内置网络仅为示例，非实时 STRING 查询——发表结果必须记录数据源与版本。当前未内嵌 STRING 拓扑对拍。',
      'en-US':
        'Topology metrics (degree, clustering, Brandes betweenness, components) are validated on closed-form graphs (K5, star, path, empty); over-representation p-values use the exact hypergeometric tail. The bundled network is illustrative rather than a live STRING query — record the data source and version with every result. No embedded STRING topology cross-check yet.',
    },
  },
  formats: [
    { extension: '.json', mimeTypes: ['application/json'], description: 'Protein interaction network' },
  ],
};
