// misc dictionary — misc (keys without a page prefix).
// Split from the former monolithic zh-CN.ts / en-US.ts base catalogs.
// Keys stay flat ('prefix.name'); merge order lives in src/i18n/index.ts.

import type { LocaleDictionary } from '../../types';

export const miscZh = {
  'block.data_file.title': '选择数据文件',
  'block.data_file.project': '项目数据',
  'block.data_file.examples': '示例数据',
  'block.data_file.empty_project': '项目中还没有数据文件',
  'block.data_file.empty_examples': '没有可用的示例数据',
  'empty.project.title': '需要先打开项目',
  'empty.project.desc': '该工具依赖项目数据，请新建一个空白项目，或打开已有的 .clproj 项目文件。',
  'empty.project.back': '返回首页',
} satisfies LocaleDictionary;

export const miscEn = {
  'block.data_file.title': 'Choose a data file',
  'block.data_file.project': 'Project data',
  'block.data_file.examples': 'Example data',
  'block.data_file.empty_project': 'No data files in this project yet',
  'block.data_file.empty_examples': 'No example data available',
  'empty.project.title': 'Open a project first',
  'empty.project.desc': 'This tool works with project data. Create a blank project or open an existing .clproj file.',
  'empty.project.back': 'Back to home',
} satisfies LocaleDictionary;
