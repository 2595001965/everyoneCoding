import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_b9428274_019e_4b60_bd61_46b5cf9a8546({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<button data-ec-node="b9428274-019e-4b60-bd61-46b5cf9a8546"
    data-ec-name={"打开详情"}
    data-ec-instance={instancePath}
    aria-label={"打开详情"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "b9428274-019e-4b60-bd61-46b5cf9a8546", "visible", true, item, null))}
    type="button"
    disabled={Boolean(value(ctx, null, overrides, "b9428274-019e-4b60-bd61-46b5cf9a8546", "disabled", false, item, null))}
    onClick={event => act(ctx, [{"action":"navigate","targetId":"ba6ff3bb-2497-495a-961c-dbca7eaaa794"}], event.currentTarget)}>{display(value(ctx, null, overrides, "b9428274-019e-4b60-bd61-46b5cf9a8546", "text", "打开详情", item, null))}</button>);
}
