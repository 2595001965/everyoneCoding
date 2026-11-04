import { useRuntime, value, display, items, act, type NodeProps } from '../../runtime';

export default function N_930c5389_1211_44aa_8685_47c434ac9661({ item, overrides = {}, instancePath = "" }: NodeProps) {
  const ctx = useRuntime();
  return (<button data-ec-node="930c5389-1211-44aa-8685-47c434ac9661"
    data-ec-name={"提交按钮"}
    data-ec-instance={instancePath}
    aria-label={"提交按钮"}
    style={{"display":"flex","flexDirection":"column","gap":8,"alignItems":"flex-start"}}
    hidden={!Boolean(value(ctx, null, overrides, "930c5389-1211-44aa-8685-47c434ac9661", "visible", true, item, null))}
    type="submit"
    disabled={Boolean(value(ctx, null, overrides, "930c5389-1211-44aa-8685-47c434ac9661", "disabled", false, item, null))}
    onClick={event => act(ctx, [], event.currentTarget)}>{customButtonTitle()}</button>);
}

// 手写业务原样保留
export const manualBusiness = (amount: number) => amount * 2;

function customButtonTitle() { return "复杂手工表达式优先"; }
