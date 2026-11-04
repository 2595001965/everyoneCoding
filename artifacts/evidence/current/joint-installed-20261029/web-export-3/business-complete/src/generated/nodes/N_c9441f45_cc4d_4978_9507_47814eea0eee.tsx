import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_77928ac8_d14b_4660_8a7b_62090a2917a6 from './N_77928ac8_d14b_4660_8a7b_62090a2917a6';
export default function N_c9441f45_cc4d_4978_9507_47814eea0eee({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<div data-ec-node="c9441f45-cc4d-4978-9507-47814eea0eee"
    data-ec-name={"列表卡片实例"}
    data-ec-instance={instancePath}
    aria-label={"列表卡片实例"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "c9441f45-cc4d-4978-9507-47814eea0eee", "visible", true, item, null))}><N_77928ac8_d14b_4660_8a7b_62090a2917a6 item={item} overrides={{...overrides, ...{"d97f5dde-2bc6-4912-9fdc-9fca438389f5":{"text":"列表共享标题"}}}} instancePath={instancePath + "/" + "c9441f45-cc4d-4978-9507-47814eea0eee"} /></div>);
}
