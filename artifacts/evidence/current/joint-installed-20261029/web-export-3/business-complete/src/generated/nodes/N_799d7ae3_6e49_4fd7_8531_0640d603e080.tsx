import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_799d7ae3_6e49_4fd7_8531_0640d603e080({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<span data-ec-node="799d7ae3-6e49-4fd7-8531-0640d603e080"
    data-ec-name={"事项行标题"}
    data-ec-instance={instancePath}
    aria-label={"事项行标题"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "799d7ae3-6e49-4fd7-8531-0640d603e080", "visible", true, item, null))}>{display(value(ctx, null, overrides, "799d7ae3-6e49-4fd7-8531-0640d603e080", "text", "", item, ["title"]))}</span>);
}
