import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_a1e4422e_9ebc_4d3e_b7c2_9327297b871b({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<span data-ec-node="a1e4422e-9ebc-4d3e-b7c2-9327297b871b"
    data-ec-name={"详情内容"}
    data-ec-instance={instancePath}
    aria-label={"详情内容"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "a1e4422e-9ebc-4d3e-b7c2-9327297b871b", "visible", true, item, null))}>{display(value(ctx, null, overrides, "a1e4422e-9ebc-4d3e-b7c2-9327297b871b", "text", "详情页面正常运行", item, null))}</span>);
}
