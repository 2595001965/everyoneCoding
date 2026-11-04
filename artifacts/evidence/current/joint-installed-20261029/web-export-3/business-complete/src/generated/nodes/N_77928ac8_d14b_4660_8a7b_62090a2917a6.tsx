import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_d97f5dde_2bc6_4912_9fdc_9fca438389f5 from './N_d97f5dde_2bc6_4912_9fdc_9fca438389f5';
export default function N_77928ac8_d14b_4660_8a7b_62090a2917a6({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<div data-ec-node="77928ac8-d14b-4660-8a7b-62090a2917a6"
    data-ec-name={"共享卡片"}
    data-ec-instance={instancePath}
    aria-label={"共享卡片"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "77928ac8-d14b-4660-8a7b-62090a2917a6", "visible", true, item, null))}><N_d97f5dde_2bc6_4912_9fdc_9fca438389f5 item={item} overrides={overrides} instancePath={instancePath} /></div>);
}
