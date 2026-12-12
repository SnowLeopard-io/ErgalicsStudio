# @ergalics/ui

Studio 共用的 React 19 组件库。工作区直接使用 TypeScript 源码，Base UI 依赖集中在本包。宿主入口在全局基础样式之后、页面样式之前加载一次组件样式。

```tsx
import '@ergalics/ui/styles.css';
import { Button, NumField } from '@ergalics/ui';

function IterationLimit({ value, onChange, reset }: {
  value: number;
  onChange: (value: number) => void;
  reset: () => void;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor="limit">迭代上限</label>
      <NumField id="limit" value={value} onChange={onChange} />
      <Button size="sm" onClick={reset}>恢复默认值</Button>
    </div>
  );
}
```

## 组件与边界

| 导出 | 实现 | 使用约定 |
| --- | --- | --- |
| `Button`、`IconButton` | Base UI Button | 默认 `type="button"`。提交表单时显式设置 `type="submit"`。纯图标按钮提供 `aria-label`。 |
| `Input`、`NumField` | Base UI Input | `Input` 传递原始事件。数值框保留编辑中的文本，仅将可解析为有限数值的输入传给 `onChange`，失焦后重新显示受控值。 |
| `Dropdown` | Base UI Menu | 通过 `items` 定义操作和分组，按需开启 `filterable` 并提供搜索提示。菜单挂在触发器所在容器，沿用工具栏的样式和全屏上下文。 |
| `Modal` | Base UI Dialog | 受控 `open` 与 `onClose`。在 Studio 中使用 `@/components/Modal`，它提供本地化关闭文案和图标。 |
| `Select`、`Textarea`、`Checkbox`、`Slider` | 原生表单控件 | 保留选项分组、移动端选择器、DOM 引用以及 `checked`、`valueAsNumber` 和连续输入事件。 |

单位换算、精度规则、参数可见性和计算回调留在业务层。文件、颜色和本地日期时间等系统选择器由宿主直接使用。组件库不依赖 Studio 的状态、翻译或插件。

## 样式

- `src/tokens.css` 集中定义颜色、字体、间距、圆角和动效。根元素的 `data-theme` 支持 `light` 和 `dark`，未设置时使用深色。Studio 继续负责加载和覆盖 `.cstheme` 主题包。
- 按钮使用 `variant`、`size`、`fullWidth`。切换按钮设置 `active` 时同步设置 `aria-pressed`。标签页和自定义图块等需要完全自定义外观时才使用 `unstyled`。
- 宿主负责全局排版、盒模型、焦点环和页面布局。新增通用外观优先扩充包内样式和组件属性。页面样式只处理该页面的差异。

## 验证

在仓库根目录执行 `pnpm typecheck`。以下测试覆盖控件事件、数值编辑、单位换算、菜单、弹窗、无障碍标签和明暗主题对比度。

```sh
pnpm exec vitest run tests/components/ui-controls.test.tsx tests/components/ui-menu.test.tsx tests/components/ui-modal.test.tsx tests/a11y.test.ts tests/contrast.test.ts
pnpm --filter @ergalics/studio build
node scripts/e2e-run.mjs smoke ui
```

浏览器检查使用本机 Chromium。可通过 `BROWSER_PATH` 指定浏览器可执行文件。
