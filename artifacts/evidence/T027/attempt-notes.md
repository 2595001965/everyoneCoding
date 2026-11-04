# T027 验证过程记录

- 类型检查第一轮发现新 registry schema 的只读字段不能赋值；改用受控可变容器。第二轮发现 string UUID 与共享 StableId 品牌类型不兼容；注册节点统一通过 mappingSchema 校验，未复制身份类型。
- 第一轮构建/lint 暴露 JSX 日志模板字符串缺少结束符，修正后构建通过。
- 第一次源码专项 1/3 passed：测试样本错误地链接根 node_modules，而 React 在 desktop workspace 安装，真实 Vite 返回导入失败，不能计为映射成功。修正样本为实际已安装包的独立链接后 3/3 passed。补充缺依赖和显式 UUID 实际重编译，第三轮 4/4 passed。
- 桌面 attempt-1：实际源码已打开，但范围切换会恢复该项目布局，旧项目面板定位器隐藏；改为等待实际范围并明确重读工作台。截图/失败正文/JSON 保存在 attempt-1。
- 桌面 attempt-2/3：已建立真实 Vite、DOM 和开发标记。隐藏窗口输入发生在 native view 滚动尺寸更新前，选择没有产生。改为等待产品设置的 visible/nonzero bounds，并通过 Chromium CDP trusted input 验证实际事件，未用 element.click 或假选择响应。失败记录在 attempt-2/3。
- 桌面 attempt-4：实际选择和精确源码成立，但测试在 UI 获得最新目标前输入草稿，目标保护正确拒绝。textarea 在没有目标时禁用，验收等待实际 UI 的目标 ID 后填写，保留草稿保护与断言。失败记录在 attempt-4。
- 桌面 attempt-5：全部五项通过。随后补充真实可用的跨源 backend iframe 被拒绝（没有 /private-frame 请求）、开放 Shadow DOM 无源码的实际备注及刷新待关联；attempt-6 五项通过。早期成功截图在 attempt-5，最终标准聚合将再次执行全部相关检查。
- 首次静态检查之后追加 handoff 工具仅处理证据与状态；最终另运行静态检查核对。所有失败日志保留，没有删除失败用例、降低断言或取消移动首发要求。
