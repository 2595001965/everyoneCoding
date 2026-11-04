import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_c6c9fc41_9ef2_4a10_8a3a_38273dafd3b3 from './N_c6c9fc41_9ef2_4a10_8a3a_38273dafd3b3';
import N_a1e4422e_9ebc_4d3e_b7c2_9327297b871b from './N_a1e4422e_9ebc_4d3e_b7c2_9327297b871b';
export default function N_178eb8b7_9f81_498f_9117_82d8f1333562({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<div data-ec-node="178eb8b7-9f81-498f-9117-82d8f1333562"
    data-ec-name={"详情容器"}
    data-ec-instance={instancePath}
    aria-label={"详情容器"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "178eb8b7-9f81-498f-9117-82d8f1333562", "visible", true, item, null))}><N_c6c9fc41_9ef2_4a10_8a3a_38273dafd3b3 item={item} overrides={overrides} instancePath={instancePath} />
<N_a1e4422e_9ebc_4d3e_b7c2_9327297b871b item={item} overrides={overrides} instancePath={instancePath} /></div>);
}
