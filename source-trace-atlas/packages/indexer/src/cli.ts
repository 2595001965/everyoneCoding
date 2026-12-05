import { parseArgs } from 'node:util';
import { writeIndex } from './index.js';

const help = `用法
  tsx packages/indexer/src/cli.ts --project <tsconfig> --out <输出目录>

选项
  -p, --project  要分析的 TypeScript 项目配置
  -o, --out      构建快照及运行清单的根目录
  -h, --help     显示帮助

分析范围
  收录 tsconfig 选中及导入的项目内 TypeScript 实现文件，开启 allowJs 可分析 JavaScript。
  支持 Fastify 的 get、post、put、patch、delete、head、options、trace 字面量路由。
  解析模块顶层和函数体中的调用、具有实现的项目方法、类构造和字段初始化，以及 if/else。
  无法确定实现的动态调用和外部调用保留调用位置，目标显示为未知。
  支持共享探针的字面量键，at 的回调直接返回调用，decision 包住 if 的条件。`;

try {
  const { values } = parseArgs({
    options: {
      project: { type: 'string', short: 'p' },
      out: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(help);
  } else {
    if (!values.project || !values.out) throw new Error('请提供 --project 和 --out，完整说明见 --help');
    const { snapshot, snapshotPath, manifestPath } = await writeIndex(values.project, values.out);
    console.log(`构建标识 ${snapshot.buildId}\n源码快照 ${snapshotPath}\n运行清单 ${manifestPath}`);
  }
} catch (error) {
  console.error(`索引失败 ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
