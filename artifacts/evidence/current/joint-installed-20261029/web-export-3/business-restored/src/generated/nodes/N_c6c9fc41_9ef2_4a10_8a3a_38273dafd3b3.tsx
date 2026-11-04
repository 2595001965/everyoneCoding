import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_77928ac8_d14b_4660_8a7b_62090a2917a6 from './N_77928ac8_d14b_4660_8a7b_62090a2917a6';
export default function N_c6c9fc41_9ef2_4a10_8a3a_38273dafd3b3({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<div data-ec-node="c6c9fc41-9ef2-4a10-8a3a-38273dafd3b3"
    data-ec-name={"详情卡片实例"}
    data-ec-instance={instancePath}
    aria-label={"详情卡片实例"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "c6c9fc41-9ef2-4a10-8a3a-38273dafd3b3", "visible", true, item, null))}><N_77928ac8_d14b_4660_8a7b_62090a2917a6 item={item} overrides={{...overrides, ...{"d97f5dde-2bc6-4912-9fdc-9fca438389f5":{"text":"详情共享标题"}}}} instancePath={instancePath + "/" + "c6c9fc41-9ef2-4a10-8a3a-38273dafd3b3"} /></div>);
}
