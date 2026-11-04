import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_d97f5dde_2bc6_4912_9fdc_9fca438389f5({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<span data-ec-node="d97f5dde-2bc6-4912-9fdc-9fca438389f5"
    data-ec-name={"共享文字"}
    data-ec-instance={instancePath}
    aria-label={"共享文字"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "d97f5dde-2bc6-4912-9fdc-9fca438389f5", "visible", true, item, null))}>{display(value(ctx, null, overrides, "d97f5dde-2bc6-4912-9fdc-9fca438389f5", "text", "共享默认值", item, null))}</span>);
}
