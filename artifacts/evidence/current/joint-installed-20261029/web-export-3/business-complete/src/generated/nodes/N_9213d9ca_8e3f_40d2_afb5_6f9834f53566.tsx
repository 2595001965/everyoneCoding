import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_9213d9ca_8e3f_40d2_afb5_6f9834f53566({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<button data-ec-node="9213d9ca-8e3f-40d2-afb5-6f9834f53566"
    data-ec-name={"刷新列表"}
    data-ec-instance={instancePath}
    aria-label={"刷新列表"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "9213d9ca-8e3f-40d2-afb5-6f9834f53566", "visible", true, item, null))}
    type="button"
    disabled={Boolean(value(ctx, null, overrides, "9213d9ca-8e3f-40d2-afb5-6f9834f53566", "disabled", false, item, null))}
    onClick={event => act(ctx, [{"action":"submit","targetId":"741aa9ee-df3a-4012-a487-eabbfaa25bf5"}], event.currentTarget)}>{display(value(ctx, null, overrides, "9213d9ca-8e3f-40d2-afb5-6f9834f53566", "text", "刷新列表", item, null))}</button>);
}
