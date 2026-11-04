export async function prepareContext(panel) {
  const inspector = panel.getByRole('region', { name: '对象上下文检查器', exact: true });
  await inspector.getByRole('button', { name: '检查并固定上下文', exact: true }).click();
  await inspector.getByRole('status').filter({ hasText: '固定快照已保存' }).waitFor();
  const decisions = inspector.getByLabel('上下文决策项', { exact: true });
  if (await decisions.count() && /pending|propose-change/.test(await decisions.innerText())) {
    await inspector.getByRole('button', { name: '遵循所列约束，再重新检查', exact: true }).click();
    await inspector.getByRole('button', { name: '检查并固定上下文', exact: true }).click();
    await inspector.getByRole('status').filter({ hasText: '固定快照已保存' }).waitFor();
  }
}
