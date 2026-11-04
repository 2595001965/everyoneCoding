import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_7f7855a7_1b14_459a_8f6d_517c2b5eb0ff({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<input data-ec-node="7f7855a7-1b14-459a-8f6d-517c2b5eb0ff"
    data-ec-name={"事项标题"}
    data-ec-instance={instancePath}
    aria-label={"事项标题"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "7f7855a7-1b14-459a-8f6d-517c2b5eb0ff", "visible", true, item, null))}
    type="text"
    name={"title"}
    placeholder={display(value(ctx, null, overrides, "7f7855a7-1b14-459a-8f6d-517c2b5eb0ff", "placeholder", "", item, null))}
    disabled={Boolean(value(ctx, null, overrides, "7f7855a7-1b14-459a-8f6d-517c2b5eb0ff", "disabled", false, item, null))}
    required={true}
    minLength={2}
    value={display(value(ctx, {"stateId":"bca81208-c1d4-4863-9acb-b7f2339909f2","path":[]}, overrides, "7f7855a7-1b14-459a-8f6d-517c2b5eb0ff", "value", "", item, null))}
    onChange={event => {ctx.set("bca81208-c1d4-4863-9acb-b7f2339909f2", [], event.currentTarget.value); act(ctx, [], event.currentTarget); }} />);
}
