import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';
import N_7f7855a7_1b14_459a_8f6d_517c2b5eb0ff from './N_7f7855a7_1b14_459a_8f6d_517c2b5eb0ff';
import N_930c5389_1211_44aa_8685_47c434ac9661 from './N_930c5389_1211_44aa_8685_47c434ac9661';
export default function N_cc37927c_4338_4a55_8be3_bc3275ed374d({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<form data-ec-node="cc37927c-4338-4a55-8be3-bc3275ed374d"
    data-ec-name={"新建事项"}
    data-ec-instance={instancePath}
    aria-label={"新建事项"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "cc37927c-4338-4a55-8be3-bc3275ed374d", "visible", true, item, null))}
    onSubmit={event => { event.preventDefault(); act(ctx, [{"action":"submit","targetId":"00f66593-30b6-4dc3-91ea-52a8c2fa8d88"}], event.currentTarget); }}><N_7f7855a7_1b14_459a_8f6d_517c2b5eb0ff item={item} overrides={overrides} instancePath={instancePath} />
<N_930c5389_1211_44aa_8685_47c434ac9661 item={item} overrides={overrides} instancePath={instancePath} /></form>);
}
