import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_799d7ae3_6e49_4fd7_8531_0640d603e080 from './N_799d7ae3_6e49_4fd7_8531_0640d603e080';
export default function N_e33149f6_d56d_466b_8963_2a9a1e91fbdd({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<div data-ec-node="e33149f6-d56d-466b-8963-2a9a1e91fbdd"
    data-ec-name={"真实事项列表"}
    data-ec-instance={instancePath}
    aria-label={"真实事项列表"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "e33149f6-d56d-466b-8963-2a9a1e91fbdd", "visible", true, item, null))}>{items(value(ctx, {"stateId":"40b6f1c4-dde3-46a9-9048-a842835f307f","path":[]}, overrides, "e33149f6-d56d-466b-8963-2a9a1e91fbdd", "items", [], item, null)).map((item, index) => <div key={index} data-ec-row={index}><N_799d7ae3_6e49_4fd7_8531_0640d603e080 item={item} overrides={overrides} instancePath={instancePath} /></div>)}</div>);
}
